/**
 * Jedine misto, ktere sahá na databazi primo.
 *
 * Zbytek aplikace pouziva jen funkce odsud, takze vymena enginu (napr. za
 * better-sqlite3 nebo vestavene node:sqlite, az bude v Electronu k dispozici)
 * znamena prepsat tenhle soubor a nic jineho.
 *
 * Proc node-sqlite3-wasm: stejna binarka musi bezet ve trech runtimech —
 * Electron 33 (Node 20), kontejner (Node 22) a lokalni dev (Node 24). WASM je
 * ABI-nezavisly, takze odpada node-gyp, VS Build Tools i electron-rebuild.
 * Overeno merenim v obou prostredich: 5000 radku + GROUP BY agregace do 25 ms.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MIGRATIONS } from './migrations.js';

// node-sqlite3-wasm je cisty CommonJS bez ESM exportu, takze `import { Database }`
// spadne na "does not provide an export named 'Database'". createRequire je
// spolehlivejsi nez default import — funguje stejne v Node i v Electronu.
const require = createRequire(import.meta.url);
const { Database } = require('node-sqlite3-wasm');

let _db = null;
let _file = null;

/** Vrati otevrenou databazi, nebo vyhodi chybu kdyz jeste nebyla otevrena. */
export function getDb() {
  if (!_db) throw new Error('Databaze neni otevrena — zavolej openDb() pri startu.');
  return _db;
}

export function getDbFile() { return _file; }
export function isOpen() { return !!_db; }

/**
 * Otevre (a pri prvnim spusteni zalozi) databazi a dozene migrace.
 * @param {string} dir adresar pro ulozeni; vytvori se, pokud neexistuje
 * @param {string} [filename]
 */
export function openDb(dir, filename = 'bridge.db') {
  if (_db) return _db;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  _file = path.join(dir, filename);
  _db = new Database(_file);

  // WAL je v prostredi bez sdilene pameti nedostupny — zkusime ho, ale pad
  // nesmi shodit start. DELETE mod je pro jednoprocesovy zapis plne dostacujici.
  try { _db.exec('PRAGMA journal_mode = WAL'); } catch { /* fallback na default */ }
  _db.exec('PRAGMA foreign_keys = ON');
  _db.exec('PRAGMA synchronous = NORMAL');

  runMigrations();
  // Vestavene lower() umi jen ASCII; hledani musi zvladnout i ceska pismena.
  _db.function('ulower', (s) => String(s ?? '').toLocaleLowerCase('cs'), { deterministic: true });
  return _db;
}

export function closeDb() {
  if (_db) { try { _db.close(); } catch { /* ignore */ } }
  _db = null;
}

/** Aktualni verze schematu (0 = prazdna databaze). */
export function schemaVersion() {
  try {
    const row = _db.get("SELECT value FROM meta WHERE key = 'schema_version'");
    return row ? parseInt(row.value, 10) || 0 : 0;
  } catch {
    return 0; // tabulka meta jeste neexistuje
  }
}

function runMigrations() {
  const current = schemaVersion();
  const pending = MIGRATIONS.filter(m => m.version > current).sort((a, b) => a.version - b.version);
  if (pending.length === 0) return;

  for (const m of pending) {
    // Kazda migrace je vlastni transakce — kdyz spadne, nezustane pulka schematu.
    _db.exec('BEGIN');
    try {
      _db.exec(m.sql);
      _db.run(
        "INSERT INTO meta(key, value) VALUES ('schema_version', ?) " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [String(m.version)]
      );
      _db.exec('COMMIT');
      console.log(`[db] migrace ${m.version} (${m.name}) aplikovana`);
    } catch (e) {
      try { _db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw new Error(`Migrace ${m.version} (${m.name}) selhala: ${e.message}`);
    }
  }
}

// ── Tenke obalky, aby volajici nemusel znat konkretni engine ────────────

export function run(sql, params = []) { return getDb().run(sql, params); }
export function get(sql, params = []) { return getDb().get(sql, params); }
export function all(sql, params = []) { return getDb().all(sql, params); }
export function exec(sql) { return getDb().exec(sql); }

/**
 * Spusti `fn` v transakci. Vnorene volani se pripoji k uz otevrene transakci
 * misto aby zakladalo dalsi (SQLite vnorene transakce nepodporuje).
 */
export function transaction(fn) {
  const db = getDb();
  if (db.inTransaction) return fn();
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

/** Hodnota z tabulky meta. */
export function metaGet(key, fallback = null) {
  const row = get('SELECT value FROM meta WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

export function metaSet(key, value) {
  run(
    'INSERT INTO meta(key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

/** Nahodne verejne ID do URL (napr. pro requests.public_id). */
export function publicId(prefix = '') {
  const s = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  return prefix ? `${prefix}_${s}` : s;
}
