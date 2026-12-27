/**
 * Pristupove klice. Rezim urcuje majitel u klice, volajici ho nemuze rozsirit:
 *
 *   chat  jen text, zadne nastroje ani soubory
 *   read  cteni souboru v jedne slozce
 *   full  vse, co dovoli opravneni poskytovatele
 *
 * Hlavni token zustava v configu (panel ho ukazuje), dalsi klice se ukladaji
 * jen jako SHA-256 a token se ukaze jednou pri vytvoreni.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

export const KEY_MODES = ['chat', 'read', 'full'];

const sha = (t) => crypto.createHash('sha256').update(t || '').digest('hex');
// Stejnych 16 znaku pouziva state.js jako identitu pro schvaleni.
const short = (hash) => hash.slice(0, 16);

function mainKey(config) {
  const mode = KEY_MODES.includes(config.token_mode) ? config.token_mode : 'chat';
  return {
    id: 'main', name: 'main', hash: sha(config.token),
    mode,
    workdir: config.token_workdir || '',
    // Plny token mel nastroje aplikace vzdy; omezeny je dostane jen vyslovne.
    ca: mode === 'full' ? config.token_ca !== false : config.token_ca === true,
    remote: config.token_remote === true,
  };
}

const allKeys = (config) => [mainKey(config), ...(config.keys || [])];

export function findKey(config, token) {
  const h = Buffer.from(sha(token));
  const key = allKeys(config).find(k => crypto.timingSafeEqual(h, Buffer.from(k.hash)));
  return key ? { ...key, tokenHash: short(key.hash) } : null;
}

export const keyHashes = (config) => allKeys(config).map(k => short(k.hash));

/** Bez hashe, pro panel. */
export const publicKeys = (config) => allKeys(config).map(({ hash, ...k }) => k);

/** Vraci chybovy kod, nebo null. */
export function checkKey({ mode, workdir }) {
  if (!KEY_MODES.includes(mode)) return 'mode';
  if (mode === 'read') {
    try { if (!fs.statSync(workdir).isDirectory()) return 'workdir'; } catch { return 'workdir'; }
  }
  return null;
}

export function createKey(config, { name, mode, workdir = '', ca = false, remote = false }) {
  const token = 'cabr_' + crypto.randomBytes(24).toString('hex');
  const key = {
    id: crypto.randomBytes(6).toString('hex'),
    name: String(name || '').trim().slice(0, 60) || mode,
    hash: sha(token),
    mode,
    workdir: mode === 'read' ? workdir : '',
    ca: !!ca,
    remote: !!remote,
    created_at: Date.now(),
  };
  config.keys = [...(config.keys || []), key];
  return { token, key };
}

/** Vraci zkraceny hash smazaneho klice (k odvolani schvaleni), nebo null. */
export function deleteKey(config, id) {
  const key = (config.keys || []).find(k => k.id === id);
  if (!key) return null;
  config.keys = config.keys.filter(k => k.id !== id);
  return short(key.hash);
}
