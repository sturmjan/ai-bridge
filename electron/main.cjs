/**
 * Electron main proces — desktop wrapper kolem bridge daemonu.
 *
 * - Spousti bridge server (Express) inside Electron procesu.
 * - Tray ikona s menu (Otevrit, Schvalit dalsi, Restart, Quit).
 * - Hlavni okno = lokalni Web UI nactene z http://127.0.0.1:<gui_port>/ui.
 * - Native OS notifikace pri pending requestu — pridano beepnuti a automaticke
 *   vyskoceni hlavniho okna, aby schvaleni neuslo (klik na notifikaci okno taky otevre).
 * - Autostart pri prihlaseni (Windows) — toggle v menu i v configu.
 *
 * Server importujeme dynamicky (ESM modul), takze tento main file
 * je CommonJS (Electron preferuje .cjs pro main proces v ESM projektu).
 */
const { app, BrowserWindow, Tray, Menu, Notification, shell, nativeImage, dialog, ipcMain, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { EventEmitter } = require('node:events');

const APP_NAME = 'AI Bridge';
const APP_USER_MODEL_ID = 'cz.sturm.aibridge';
// Puvodni identita aplikace, kvuli uklidu stare polozky autostartu.
const OLD_APP_USER_MODEL_ID = 'cz.centrani.claudecodebridge';
const ROOT = path.resolve(__dirname, '..');

// Stejna slozka, jakou pouziva src/config.js.
const DATA_DIR = process.env.AIBRIDGE_DATA_DIR || path.join(app.getPath('appData'), 'AIBridge');

// Windows toast notifikace vyzaduji nastaveny AppUserModelID + zaregistrovanou
// aplikaci v registru. Bez toho se nezobrazi nazev aplikace ani nepoji s ikonou.
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

let mainWindow = null;
let tray = null;
let serverInfo = null;
const serverEvents = new EventEmitter();
let serverApi = null;
// Preklad z src/i18n.js (ESM), k dispozici po nacteni serveru.
let tr = (en) => en;
let isQuitting = false;
let lastStatus = 'idle'; // 'idle' | 'pending' | 'approved'

// Single instance — aby uzivatel omylem nespustil dve instance
// (port konflikt + dva traye).
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  bootstrap();
}

/**
 * Spustil appku clovek (dvojklik na zastupce), nebo Windows pri prihlaseni?
 *
 * Zastupce na plose posila `--ccb-show`. Autostart ho neposila, takze tam
 * appka zustane nenapadne v trayy. Bez tohoto rozliseni se po dvojkliku
 * neukazalo vubec nic a vypadalo to, ze se nespustila.
 */
function spustilClovek() {
  // 1) Zastupce na plose posila tenhle prepinac — jednoznacny signal.
  if (process.argv.includes('--ccb-show')) return true;
  // 2) Jinak se ridime tim, jestli appku nastartoval Windows pri prihlaseni.
  //    Kdyz ne, spustil ji clovek (napr. z nabidky Start) a chce videt okno.
  try {
    return app.getLoginItemSettings().wasOpenedAtLogin !== true;
  } catch {
    return false;
  }
}

function bootstrap() {
  app.whenReady().then(async () => {
    await startBridge();
    createTray();
    applyAutostartFromConfig();
    // Pri autostartu zustavame jen v trayy; pri rucnim spusteni ukazeme okno,
    // aby uzivatel videl, ze appka bezi.
    if (spustilClovek()) showWindow();
  });

  app.on('window-all-closed', (e) => {
    // Nezavirat — bridge bezi dal v trayy.
    e.preventDefault();
  });

  app.on('before-quit', () => { isQuitting = true; });
}

async function loadServerModule() {
  // Dynamic import ESM modulu z CJS main procesu. Na Windows musi byt
  // absolutni cesta prevedena na file:// URL, jinak Node hodi
  // ERR_UNSUPPORTED_ESM_URL_SCHEME (holy "d:\..." neni platne schema).
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'server.js')).href);
  return mod;
}

async function startBridge() {
  serverApi = await loadServerModule();
  tr = (await import(pathToFileURL(path.join(ROOT, 'src', 'i18n.js')).href)).tr;
  try {
    serverInfo = await serverApi.startServer({ events: serverEvents });
  } catch (e) {
    dialog.showErrorBox(
      tr('The bridge failed to start', 'Bridge se nepodařilo spustit'),
      tr('The port is probably taken.', 'Pravděpodobně je port obsazený.') + `\n\nDetail: ${e.message}\n\n` +
      tr('Change the port and try again. File:', 'Změň port a zkus to znovu. Soubor:') + ` ${path.join(DATA_DIR, 'bridge-config.json')}`
    );
    app.quit();
    return;
  }

  serverEvents.on('bridge:pending', (entry) => {
    showApprovalNotification(entry);
    setStatus('pending');
  });
  serverEvents.on('bridge:approved', () => setStatus('approved'));
  serverEvents.on('bridge:denied',   () => fetchStatusFromGui());
  serverEvents.on('bridge:revoked',  () => setStatus('idle'));
  serverEvents.on('bridge:language', () => updateTrayBadge());

}

async function fetchStatusFromGui() {
  try {
    const port = serverInfo?.guiPort;
    if (!port) return;
    const r = await fetch(`http://127.0.0.1:${port}/ui/api/state`);
    if (!r.ok) return;
    const s = await r.json();
    if ((s.pending || []).length > 0) setStatus('pending');
    else if ((s.approvals || []).length > 0) setStatus('approved');
    else setStatus('idle');
  } catch { /* ignore */ }
}

setInterval(fetchStatusFromGui, 5000);

function setStatus(status) {
  if (status === lastStatus) return;
  lastStatus = status;
  updateTrayBadge();
}

function showApprovalNotification(entry) {
  shell.beep();
  showWindow();
  if (!Notification.isSupported()) return;
  const notif = new Notification({
    title: tr('An app is asking to connect', 'Aplikace žádá o připojení'),
    body: (entry.summary || tr('(no description)', '(žádný popis)')).slice(0, 200),
    silent: false,
    urgency: 'critical',
    icon: getIconPath('idle'),
  });
  notif.on('click', () => showWindow());
  notif.show();
}

function getGuiUrl() {
  const port = serverInfo?.guiPort || 7778;
  return `http://127.0.0.1:${port}/ui`;
}

function createMainWindow() {
  if (mainWindow) {
    showWindow();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 720,
    minHeight: 480,
    title: APP_NAME,
    backgroundColor: '#f1f5f9',
    autoHideMenuBar: true,
    icon: getIconPath('idle'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(getGuiUrl());

  // Closing okna ho jen schova do trayy (klasicke chovani daemon appu).
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });

  // Externi linky otviraj v default browseru, ne v Electronu.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function showWindow() {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/**
 * Vrati cestu k tray ikone podle statusu. Pokud konkretni stavova ikona
 * neexistuje, fallback na zakladni icon.ico/icon.png.
 */
function getIconPath(status) {
  const statusFiles = {
    idle:     ['tray-idle.ico', 'tray-idle.png'],
    pending:  ['tray-pending.ico', 'tray-pending.png'],
    approved: ['tray-approved.ico', 'tray-approved.png'],
  };
  const candidates = [];
  for (const f of (statusFiles[status] || [])) {
    candidates.push(path.join(ROOT, 'electron', f));
  }
  candidates.push(path.join(ROOT, 'electron', 'icon.ico'));
  candidates.push(path.join(ROOT, 'electron', 'icon.png'));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return p;
      }
    } catch (_) {}
  }
  return undefined;
}

function buildTrayMenu() {
  const cfg = serverApi?.getConfig?.() || {};
  const autostartChecked = !!cfg.autostart;
  return Menu.buildFromTemplate([
    {
      label: lastStatus === 'pending'
        ? tr('⚠ Request waiting for approval - open', '⚠ Čekající žádost o schválení - otevřít')
        : (lastStatus === 'approved' ? tr('✓ Approved · open panel', '✓ Schváleno · otevřít panel') : tr('Open panel', 'Otevřít panel')),
      click: () => showWindow(),
    },
    { type: 'separator' },
    { label: tr('Pre-approve for 8 h', 'Předem schválit na 8 h'),  click: () => preauthorize(28800) },
    { label: tr('Pre-approve for 30 min', 'Předem schválit na 30 min'), click: () => preauthorize(1800) },
    { label: tr('Revoke active approval', 'Zrušit aktivní schválení'),  click: () => revokeApproval() },
    { type: 'separator' },
    {
      label: serverInfo
        ? tr('Running on port', 'Běží na portu') + ` ${serverInfo.extPort} (TLS: ${serverInfo.tlsEnabled ? 'on' : 'off'})`
        : tr('Bridge is not running', 'Bridge neběží'),
      enabled: false,
    },
    { label: tr('Copy Bearer token', 'Kopírovat Bearer token'), click: () => copyToken() },
    { label: tr('Restart bridge', 'Restartovat bridge'),     click: () => restartBridge() },
    { type: 'separator' },
    {
      label: tr('Start at sign-in', 'Spouštět při přihlášení'),
      type: 'checkbox',
      checked: autostartChecked,
      click: (item) => toggleAutostart(item.checked),
    },
    { type: 'separator' },
    { label: tr('About', 'O aplikaci'), click: () => showAbout() },
    { label: tr('Quit', 'Ukončit'), click: () => quitApp() },
  ]);
}

function updateTrayBadge() {
  if (!tray) return;
  const iconPath = getIconPath(lastStatus);
  if (iconPath) {
    tray.setImage(nativeImage.createFromPath(iconPath));
  }
  tray.setContextMenu(buildTrayMenu());
  const tip = lastStatus === 'pending'
    ? `${APP_NAME} - ` + tr('waiting for approval', 'čeká na schválení')
    : lastStatus === 'approved'
      ? `${APP_NAME} - ` + tr('approved, bridge running', 'schváleno, bridge běží')
      : `${APP_NAME} - ` + tr('running in the background', 'běží na pozadí');
  tray.setToolTip(tip);
}

async function preauthorize(ttlSec) {
  try {
    const port = serverInfo?.guiPort;
    const res = await fetch(`http://127.0.0.1:${port}/ui/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl_sec: ttlSec }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    new Notification({
      title: APP_NAME,
      body: tr('Approved for', 'Schváleno na') + ` ${Math.round(ttlSec / 60)} min.`,
      icon: getIconPath('approved'),
    }).show();
    setStatus('approved');
  } catch (e) {
    dialog.showErrorBox(APP_NAME, tr('Approval failed: ', 'Schválení selhalo: ') + e.message);
  }
}

async function revokeApproval() {
  try {
    const port = serverInfo?.guiPort;
    await fetch(`http://127.0.0.1:${port}/ui/api/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    new Notification({ title: APP_NAME, body: tr('Approval revoked.', 'Schválení zrušeno.') }).show();
    setStatus('idle');
  } catch (_) {}
}

function copyToken() {
  const cfg = serverApi?.getConfig?.();
  if (!cfg?.token) return;
  clipboard.writeText(cfg.token);
  new Notification({ title: APP_NAME, body: tr('Token copied to the clipboard.', 'Token zkopírován do schránky.') }).show();
}

async function restartBridge() {
  try {
    await serverApi.stopServer();
    serverInfo = await serverApi.startServer({ events: serverEvents });
    if (mainWindow) mainWindow.loadURL(getGuiUrl());
    new Notification({ title: APP_NAME, body: tr('Bridge restarted.', 'Bridge restartován.') }).show();
  } catch (e) {
    dialog.showErrorBox(APP_NAME, tr('Restart failed: ', 'Restart selhal: ') + e.message);
  }
}

function showAbout() {
  const cfg = serverApi?.getConfig?.() || {};
  const lines = [
    `${APP_NAME}`,
    tr('version', 'verze') + `: ${app.getVersion()}`,
    '',
    tr('Configuration', 'Konfigurace') + `: ${DATA_DIR}`,
    `External port: ${serverInfo?.extPort || '?'}`,
    `GUI port:      ${serverInfo?.guiPort || '?'}`,
    `TLS:           ${cfg.tls?.enabled ? 'on' : 'off'}`,
    `Autostart:     ${cfg.autostart ? tr('yes', 'ano') : tr('no', 'ne')}`,
  ];
  dialog.showMessageBox({
    type: 'info',
    title: tr('About', 'O aplikaci'),
    message: APP_NAME,
    detail: lines.join('\n'),
    buttons: [tr('Close', 'Zavřít')],
  });
}

/**
 * Aplikuje autostart preference z configu na OS uroven.
 * Volame pri startu i pri toggle v menu.
 */
function applyAutostartFromConfig() {
  const cfg = serverApi?.getConfig?.();
  if (!cfg) return;
  setAutostart(!!cfg.autostart);
}

function setAutostart(enabled) {
  if (process.platform === 'linux') return setLinuxAutostart(enabled);
  // Pri behu ze zdrojaku je execPath holy electron.exe a potrebuje cestu k appce.
  const args = app.isPackaged ? [] : [`"${ROOT}"`];
  if (process.platform === 'win32') {
    app.setLoginItemSettings({ openAtLogin: false, name: OLD_APP_USER_MODEL_ID });
  }
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, path: process.execPath, args });
}

/** Electron na Linuxu autostart neumi, pouzijeme XDG autostart soubor. */
function setLinuxAutostart(enabled) {
  const base = process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config');
  const file = path.join(base, 'autostart', 'ai-bridge.desktop');
  try {
    if (!enabled) return fs.rmSync(file, { force: true });
    const quote = (s) => `"${s.replace(/(["\\`$])/g, '\\$1')}"`;
    const exec = process.env.APPIMAGE
      ? quote(process.env.APPIMAGE)
      : app.isPackaged ? quote(process.execPath) : `${quote(process.execPath)} ${quote(ROOT)}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, ['[Desktop Entry]', 'Type=Application', `Name=${APP_NAME}`,
      `Exec=${exec}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n'));
  } catch (e) {
    console.warn('[autostart] ' + e.message);
  }
}

function toggleAutostart(enabled) {
  setAutostart(enabled);
  // Persist do bridge configu pres existujici save-config endpoint.
  const cfg = serverApi?.getConfig?.();
  if (cfg) {
    cfg.autostart = !!enabled;
    try {
      // Zapis primo pres saveConfig (nemame na to HTTP endpoint, jen save-config
      // ktery zname schema). Pouzijeme dynamic import na config.js.
      import(pathToFileURL(path.join(ROOT, 'src', 'config.js')).href).then(m => {
        m.saveConfig(cfg);
      }).catch(e => console.warn('[autostart] saveConfig failed:', e.message));
    } catch (e) { /* ignore */ }
  }
  new Notification({
    title: APP_NAME,
    body: enabled ? tr('Autostart enabled.', 'Autostart zapnut.') : tr('Autostart disabled.', 'Autostart vypnut.'),
  }).show();
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function quitApp() {
  isQuitting = true;
  if (serverApi) {
    serverApi.stopServer().finally(() => app.quit());
  } else {
    app.quit();
  }
}

function createTray() {
  let trayIcon;
  const iconPath = getIconPath('idle');
  if (iconPath) {
    trayIcon = nativeImage.createFromPath(iconPath);
    if (process.platform === 'darwin') {
      trayIcon = trayIcon.resize({ width: 16, height: 16 });
      trayIcon.setTemplateImage(true);
    }
  } else {
    trayIcon = nativeImage.createEmpty();
  }
  tray = new Tray(trayIcon);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => showWindow());
  tray.on('double-click', () => showWindow());
}

ipcMain.on('show-window', () => showWindow());
