/**
 * Spolecne veci pro vsechny poskytovatele: nalezeni CLI, spusteni procesu bez
 * shellu (kde to jde), cteni NDJSON a ukonceni celeho stromu procesu.
 */
import { tr } from './i18n.js';
import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const isWin = process.platform === 'win32';
const cache = new Map();
const missing = new Map();
const running = new Set();

/** Prostredi pro spoustene programy: heslo k panelu jim nepatri. */
export function childEnv() {
  const { AIBRIDGE_PANEL_PASSWORD, ...env } = process.env;
  return env;
}

/** Ukonci vsechny rozdelane CLI procesy (vypnuti bridge). */
export function killAll() {
  for (const proc of running) killTree(proc);
}
process.on('exit', killAll);

/** Adresare, kde CLI byvaji, i kdyz je GUI aplikace nema v PATH (typicky Linux). */
export function extraBinDirs() {
  const home = os.homedir();
  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      path.join(home, '.local', 'bin'),
      path.join(appData, 'npm'),
      path.join(local, 'agy', 'bin'),
    ];
  }
  const dirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
    '/usr/local/bin', '/usr/bin', '/snap/bin', '/home/linuxbrew/.linuxbrew/bin',
  ];
  // nvm: kazda verze Node ma vlastni bin, nejnovejsi prvni.
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  try {
    for (const v of readdirSync(nvm).sort().reverse()) dirs.push(path.join(nvm, v, 'bin'));
  } catch { /* nvm neni */ }
  return dirs;
}

/** Winget instaluje claude.exe do verzovane podslozky, ktera neni v PATH. */
function wingetCandidates(name) {
  if (!isWin || name !== 'claude') return [];
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const root = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  const out = [];
  try {
    for (const entry of readdirSync(root)) {
      if (!/Anthropic.*ClaudeCode/i.test(entry)) continue;
      // claude.exe primo v balicku je reparse point, ktery Node spustit neumi.
      const pkg = path.join(root, entry);
      for (const sub of readdirSync(pkg)) {
        if (statSync(path.join(pkg, sub)).isDirectory()) out.push(path.join(pkg, sub, 'claude.exe'));
      }
    }
  } catch { /* winget neni */ }
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  out.push(
    path.join(programFiles, 'Anthropic', 'Claude Code', 'claude.exe'),
    path.join(local, 'Programs', 'claude-code', 'claude.exe'),
  );
  return out;
}

/**
 * Najde spustitelny soubor CLI. Poradi: env override, PATH, zname adresare.
 * @returns {string|null}
 */
export function findExecutable(name, envVar) {
  const override = envVar && process.env[envVar];
  if (override) return existsSync(override) ? override : null;
  if (cache.has(name)) return cache.get(name);
  // Hledani je synchronni a panel se pta kazde 2 s, neuspech si chvili pamatujeme.
  if (Date.now() - (missing.get(name) || 0) < 30_000) return null;

  const exts = isWin ? ['.exe', '.cmd'] : [''];
  const candidates = [];
  try {
    const out = execSync(isWin ? `where ${name}` : `command -v ${name}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    candidates.push(...out.filter(p => !isWin || /\.(exe|cmd)$/i.test(p)));
  } catch { /* neni v PATH */ }
  for (const dir of extraBinDirs()) for (const e of exts) candidates.push(path.join(dir, name + e));
  candidates.push(...wingetCandidates(name));

  const found = candidates.find(c => existsSync(c)) || null;
  if (found) cache.set(name, found);
  else missing.set(name, Date.now());
  return found;
}

/**
 * Z npm `.cmd` shimu udela primou cestu k JS souboru, aby slo spustit bez cmd.exe
 * (bez shellu nehrozi injekce pres argumenty ani problem s uvozovkami).
 */
function shimTarget(cmdPath) {
  const base = path.basename(cmdPath, path.extname(cmdPath));
  const known = {
    codex: ['@openai', 'codex', 'bin', 'codex.js'],
    claude: ['@anthropic-ai', 'claude-code', 'cli.js'],
  }[base];
  if (!known) return null;
  const js = path.join(path.dirname(cmdPath), 'node_modules', ...known);
  return existsSync(js) ? js : null;
}

/** Env, se kterym `process.execPath` funguje jako Node i uvnitr Electronu. */
export function nodeEnv() {
  return process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
}

function cmdQuote(s) {
  if (/^[A-Za-z0-9_\-.:=\\/]+$/.test(s)) return s;
  return `"${String(s).replace(/(["%])/g, '$1$1')}"`;
}

/**
 * Spusti CLI. `input` jde pres stdin (Windows ma limit delky argumentu), pokud
 * `keepStdin` neni true.
 */
export function spawnCli(bin, args, { cwd, env = {}, input, keepStdin = false } = {}) {
  let command = bin;
  let argv = args;
  let shell = false;
  let extraEnv = {};

  const js = /\.(c|m)?js$/i.test(bin) ? bin : (/\.cmd$/i.test(bin) ? shimTarget(bin) : null);
  if (js) {
    command = process.execPath;
    argv = [js, ...args];
    extraEnv = nodeEnv();
  } else if (isWin && /\.(cmd|bat)$/i.test(bin)) {
    command = cmdQuote(bin);
    argv = args.map(cmdQuote);
    shell = true;
  }

  const PATH = [process.env.PATH || process.env.Path || '', ...extraBinDirs()].join(path.delimiter);
  const fullEnv = { ...childEnv(), ...extraEnv, ...env };
  delete fullEnv.Path;
  fullEnv.PATH = PATH;

  const proc = spawn(command, argv, {
    cwd: cwd || os.tmpdir(),
    env: fullEnv,
    shell,
    windowsHide: true,
    // Na Linuxu vlastni skupina procesu, aby slo ukoncit i potomky.
    detached: !isWin,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  running.add(proc);
  proc.on('close', () => running.delete(proc));
  proc.on('error', () => running.delete(proc));
  proc.stdin.on('error', () => { /* EPIPE pri rychlem konci CLI */ });
  if (input !== undefined) proc.stdin.write(input);
  if (!keepStdin) proc.stdin.end();
  return proc;
}

export function killTree(proc) {
  if (!proc || proc.exitCode !== null || !proc.pid) return;
  try {
    if (isWin) spawn('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { windowsHide: true });
    else process.kill(-proc.pid, 'SIGKILL');
  } catch { proc.kill('SIGKILL'); }
}

/**
 * Cte NDJSON ze stdout a ceka na konec procesu.
 * @returns {Promise<{code: number|null, stderr: string}>}
 */
export function readNdjson(proc, onEvent, { signal, timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let buf = '';
    let stderr = '';
    let timer = null;
    let failure = null;

    const stop = (err) => { failure = err; killTree(proc); };
    const onAbort = () => stop(signal.reason instanceof Error ? signal.reason : new Error(tr('Cancelled.', 'Zrušeno.')));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs) timer = setTimeout(() => stop(new Error(tr('The CLI did not respond in time.', 'CLI neodpovědělo včas.'))), timeoutMs);

    const handle = (line) => {
      const t = line.trim();
      if (!t.startsWith('{')) return;
      let msg;
      try { msg = JSON.parse(t); } catch { return; }
      try { onEvent(msg); } catch (e) { stop(e); }
    };
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      lines.forEach(handle);
    });
    proc.stderr.on('data', (c) => { stderr = (stderr + c).slice(-4000); });
    proc.on('error', (e) => { done(); reject(new Error(tr('Failed to start the CLI: ', 'CLI se nepodařilo spustit: ') + e.message)); });
    proc.on('close', (code) => {
      done();
      handle(buf);
      if (failure) reject(failure);
      else resolve({ code, stderr });
    });
  });
}
