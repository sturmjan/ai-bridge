/**
 * Vzdaleny pristup: Cloudflare Tunnel (proces cloudflared jako potomek bridge)
 * a Tailscale Serve (nastaveni v bezicim Tailscale). Ven se pousti jen API port,
 * panel nikdy.
 */
import { spawn, execFile } from 'node:child_process';
import { findExecutable, childEnv } from './cli.js';
import { tr } from './i18n.js';

export const CLOUDFLARE_MODES = ['off', 'quick', 'token'];

export const INSTALL = {
  cloudflared: process.platform === 'win32'
    ? 'winget install Cloudflare.cloudflared'
    : 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
  tailscale: 'https://tailscale.com/download',
};

let tunnel = null;
let tunnelState = { running: false, url: '', error: '' };

const localUrl = (config) => `${config.tls?.enabled ? 'https' : 'http'}://127.0.0.1:${config.port}`;

// Verejny tunel nesmi prezit bridge, ani kdyz skonci jinak nez pres stopServer.
process.on('exit', () => tunnel?.kill());

export function stopCloudflare() {
  const proc = tunnel;
  tunnel = null;
  tunnelState = { running: false, url: '', error: '' };
  proc?.kill();
}

export function startCloudflare(config) {
  stopCloudflare();
  const { cloudflare: mode, cloudflare_token: token } = config.remote || {};
  if (mode !== 'quick' && mode !== 'token') return;
  const bin = findExecutable('cloudflared', 'CLOUDFLARED_PATH');
  if (!bin) { tunnelState.error = tr('cloudflared is not installed.', 'cloudflared není nainstalovaný.'); return; }
  if (mode === 'token' && !token) { tunnelState.error = tr('The tunnel token is missing.', 'Chybí token tunelu.'); return; }

  const args = ['tunnel', '--no-autoupdate'];
  if (mode === 'quick') {
    args.push('--url', localUrl(config));
    if (config.tls?.enabled) args.push('--no-tls-verify');
  } else {
    args.push('run');
  }
  // Token pres env, aby nebyl videt v seznamu procesu.
  const env = mode === 'token' ? { ...childEnv(), TUNNEL_TOKEN: token } : childEnv();
  const proc = spawn(bin, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  tunnel = proc;
  tunnelState = { running: true, url: '', error: '' };

  let tail = '';
  const read = (chunk) => {
    tail = (tail + chunk).slice(-2000);
    const url = tail.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
    if (mode === 'quick' && url && tunnel === proc) tunnelState.url = url[0];
  };
  proc.stdout.on('data', read);
  proc.stderr.on('data', read);
  const ended = (message) => {
    if (tunnel !== proc) return;
    tunnel = null;
    tunnelState = { running: false, url: '', error: message };
  };
  proc.on('error', (e) => ended(e.message));
  proc.on('exit', (code) => ended(tr(`cloudflared exited with code ${code}.`, `cloudflared skončil s kódem ${code}.`) + ' ' + tail.trim().slice(-300)));
}

const run = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout: 20_000, windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(new Error((stderr || stdout || err.message).trim().slice(0, 500)));
    else resolve(stdout);
  });
});

async function tailscaleStatus(config) {
  const bin = findExecutable('tailscale', 'TAILSCALE_PATH');
  if (!bin) return { installed: false };
  try {
    const status = JSON.parse(await run(bin, ['status', '--json']));
    const host = String(status.Self?.DNSName || '').replace(/\.$/, '');
    const serve = JSON.parse((await run(bin, ['serve', 'status', '--json'])) || '{}');
    const root = serve.Web?.[`${host}:443`]?.Handlers?.['/']?.Proxy || '';
    // I po zmene portu pozname, co jsme zverejnili sami.
    const ours = new RegExp(`(127\\.0\\.0\\.1|localhost):${config.port}$`).test(root)
      || (!!root && root === config.remote?.tailscale_target);
    return {
      installed: true,
      connected: status.BackendState === 'Running',
      enabled: ours,
      // Cizi nastaveni na portu 443 neprepisujeme.
      occupied: !!serve.TCP?.['443'] && !ours,
      url: ours ? `https://${host}` : '',
    };
  } catch (e) {
    return { installed: true, connected: false, error: e.message };
  }
}

export async function setTailscale(config, enabled) {
  const status = await tailscaleStatus(config);
  if (!status.installed) throw new Error(tr('Tailscale is not installed.', 'Tailscale není nainstalovaný.'));
  if (status.occupied) throw new Error(tr('Tailscale Serve already publishes something else on port 443. Change it in Tailscale first.', 'Tailscale Serve už na portu 443 publikuje něco jiného. Nejdřív to uprav v Tailscale.'));
  const bin = findExecutable('tailscale', 'TAILSCALE_PATH');
  const target = localUrl(config).replace(/^https:/, 'https+insecure:');
  if (enabled) await run(bin, ['serve', '--bg', target]);
  else if (status.enabled) await run(bin, ['serve', '--https=443', 'off']);
  config.remote = { ...config.remote, tailscale_target: enabled ? target : '' };
}

export async function remoteStatus(config) {
  return {
    listen: process.env.AIBRIDGE_HOST || config.host,
    listen_locked: !!process.env.AIBRIDGE_HOST,
    port: config.port,
    tls: !!config.tls?.enabled,
    install: INSTALL,
    cloudflare: {
      installed: !!findExecutable('cloudflared', 'CLOUDFLARED_PATH'),
      mode: config.remote?.cloudflare || 'off',
      has_token: !!config.remote?.cloudflare_token,
      ...tunnelState,
    },
    tailscale: await tailscaleStatus(config),
  };
}
