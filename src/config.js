/**
 * Konfigurace AI Bridge — JSON soubor `bridge-config.json`.
 *
 * Config i databaze ziji v uzivatelske slozce (prepsatelne pres AIBRIDGE_DATA_DIR):
 *
 *   Windows: %APPDATA%\AIBridge\
 *   macOS:   ~/Library/Application Support/AIBridge/
 *   Linux:   ~/.config/AIBridge/
 *
 * Data z drivejsiho nazvu (ClaudeCodeBridge) se pri prvnim startu zkopiruji.
 *
 * Token je v plaintextu, protoze daemon ho musi cist bez user prompt
 * (Bearer ovreni z CA chodi pri kazdem requestu).
 *
 * Nikdy nezapisuj soubor do gitu — obsahuje shared secret.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import url from 'node:url';
import os from 'node:os';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

/** Per-OS adresar s daty aplikaci (rodic nasi slozky). */
export function appDataBase() {
  const home = os.homedir();
  if (process.platform === 'win32') return process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(home, '.config');
}

function resolveUserDataDir() {
  return process.env.AIBRIDGE_DATA_DIR || path.join(appDataBase(), 'AIBridge');
}

export const USER_DATA_DIR = resolveUserDataDir();
export const CONFIG_PATH = path.join(USER_DATA_DIR, 'bridge-config.json');
export const STATE_PATH  = path.join(USER_DATA_DIR, 'bridge-state.json');

/** Legacy cesty (pre-Electron, nebo `node src/server.js` provoz v ROOT). */
const LEGACY_CONFIG_PATH = path.join(ROOT, 'bridge-config.json');
const LEGACY_STATE_PATH  = path.join(ROOT, 'bridge-state.json');

/** Zajisti, ze USER_DATA_DIR existuje. */
function ensureUserDataDir() {
  if (!fs.existsSync(USER_DATA_DIR)) {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  }
}

/** Jednorazove prevzeti dat z drivejsiho nazvu aplikace. Puvodni slozku nechavame. */
function migrateFromOldName() {
  if (process.env.AIBRIDGE_DATA_DIR || fs.existsSync(CONFIG_PATH)) return;
  const old = path.join(appDataBase(), 'ClaudeCodeBridge');
  if (!fs.existsSync(path.join(old, 'bridge-config.json'))) return;
  // Config az nakonec: kdyby kopie databaze selhala, priste se migrace zopakuje.
  for (const f of ['bridge.db', 'bridge.db-wal', 'bridge-state.json', 'bridge-config.json']) {
    const src = path.join(old, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(USER_DATA_DIR, f));
  }
  // Port zvoleny v instalatoru ma prednost pred portem ze stare instalace.
  const port = readInstallerPort();
  if (port) {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ ...cfg, port }, null, 2), 'utf8');
  }
  console.log('[config] Data imported from ' + old);
}

/** Migrate legacy config/state z ROOT do USER_DATA_DIR (jednorazove). */
function migrateLegacyIfNeeded() {
  ensureUserDataDir();
  migrateFromOldName();
  // Migrace pouze pokud cilovy soubor neexistuje a zdrojovy ano
  // (jinak by se prepsala novejsi data starymi).
  if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(LEGACY_CONFIG_PATH)) {
    try {
      fs.copyFileSync(LEGACY_CONFIG_PATH, CONFIG_PATH);
      // Stary soubor zaloznume s priponou .migrated, nemazem ho.
      fs.renameSync(LEGACY_CONFIG_PATH, LEGACY_CONFIG_PATH + '.migrated');
      console.log('[config] Legacy config moved from the app folder to the data folder.');
    } catch (e) {
      console.warn('[config] Config migration failed:', e.message);
    }
  }
  if (!fs.existsSync(STATE_PATH) && fs.existsSync(LEGACY_STATE_PATH)) {
    try {
      fs.copyFileSync(LEGACY_STATE_PATH, STATE_PATH);
      fs.renameSync(LEGACY_STATE_PATH, LEGACY_STATE_PATH + '.migrated');
    } catch (e) {
      console.warn('[config] State migration failed:', e.message);
    }
  }
}

const DEFAULTS = {
  port: 7777,
  host: '0.0.0.0',
  // TLS — pro produkcni provoz dopln cesty k cert/key (self-signed nebo Let's Encrypt).
  tls: {
    enabled: false,
    cert: null,
    key:  null,
  },
  // Bearer token, ktery musi CA poslat v Authorization hlavicce.
  // Auto-generuje se pri prvnim spusteni; lze regenerovat v GUI.
  token: null,
  // Whitelist working dirs — Claude Code se nesmi spustit mimo tyto cesty.
  // Prazdne pole = vypnuty kontroler (NEDOPORUCUJE SE).
  allowed_workdirs: [],
  // Rezim hlavniho tokenu (viz src/keys.js). Stare configy bez nej bezely s plnym
  // pristupem, nove instalace zacinaji na 'chat'.
  token_mode: 'full',
  token_workdir: '',
  // Smi hlavni token prichazet tunelem (pres proxy na tomto pocitaci)?
  token_remote: false,
  // Dalsi klice s vlastnim rezimem.
  keys: [],
  // Vzdaleny pristup, viz src/remote.js.
  remote: { cloudflare: 'off', cloudflare_token: '' },
  // Co loggovat:
  log_level: 'info',
  // Poskytovatele, ktere smi klient pouzit, a ten vychozi (kdyz request neposle `provider`).
  enabled_providers: ['claude'],
  default_provider: 'claude',
  // Vychozi model per poskytovatel; prazdne = vychozi model daneho CLI.
  provider_models: {},
  // Jak moc smi Codex a Gemini sahat na soubory.
  codex_sandbox: 'workspace-write',
  gemini_mode: 'accept-edits',
  // Ochrana limitu predplatneho, viz src/usage.js.
  limits: {},
  // CA endpoint pro MCP tools — odkud Claude Code (pres bridge MCP server)
  // bude volat list_sites, propose_article_brief, draft_article, atd.
  // Bez techto poli MCP integrace nebude aktivni a Claude bude mit jen
  // standardni Read/Edit/Bash/Grep/Glob/Write/Agent.
  ca_url: '',
  ca_tool_token: '',
  // Spustit po prihlaseni Windows (Electron `setLoginItemSettings`).
  autostart: true,
  // Jazyk panelu a hlasek: 'en', 'cs', prazdne = podle systemu.
  language: '',
};

/**
 * Pri prvni instalaci NSIS instalator zapise vybrany volny port do
 * `%APPDATA%\ClaudeCodeBridge\preferred-port.txt`. Tady ho jednorazove
 * nacteme jako default a pak soubor smazeme — pri pristim startu uz
 * platí hodnota z bridge-config.json.
 */
function readInstallerPort() {
  ensureUserDataDir();
  const flag = path.join(USER_DATA_DIR, 'preferred-port.txt');
  if (!fs.existsSync(flag)) return null;
  try {
    const txt = fs.readFileSync(flag, 'utf8').trim();
    const num = parseInt(txt, 10);
    fs.unlinkSync(flag);
    return Number.isFinite(num) && num > 0 && num < 65535 ? num : null;
  } catch {
    return null;
  }
}

export function loadConfig() {
  migrateLegacyIfNeeded();
  if (!fs.existsSync(CONFIG_PATH)) {
    ensureUserDataDir();
    const installerPort = readInstallerPort();
    const cfg = {
      ...DEFAULTS,
      // Nova instalace zacina zavrena: jen tento pocitac a klic jen na text.
      host: '127.0.0.1',
      token_mode: 'chat',
      token: 'cabr_' + crypto.randomBytes(24).toString('hex'),
      ...(installerPort ? { port: installerPort } : {}),
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    return cfg;
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return { ...DEFAULTS, ...raw, tls: { ...DEFAULTS.tls, ...(raw.tls || {}) } };
}

export function saveConfig(cfg) {
  ensureUserDataDir();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

export function regenerateToken() {
  const cfg = loadConfig();
  cfg.token = 'cabr_' + crypto.randomBytes(24).toString('hex');
  saveConfig(cfg);
  return cfg.token;
}
