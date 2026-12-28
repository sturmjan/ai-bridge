/**
 * Stav daemonu — schvaleni, cekajici zadosti a audit pozadavku.
 *
 * OD P1 JE ULOZISTEM SQLITE, ne `bridge-state.json`. Duvod: puvodni reseni
 * drzelo poslednich 100 zaznamu a pri kazdem zapisu prepisovalo cely soubor,
 * takze se z nej nedalo odpovedet na "jak casto / kolik tokenu / co delal" a
 * historie se po case ztracela.
 *
 * Exportovane funkce si SCHVALNE nechavaji puvodni signatury (vcetne klicovani
 * pres token), aby se `server.js` ani `electron/main.cjs` v teto fazi nemusely
 * menit. `logRequest()` navic prijima nova nepovinna pole (usage, model,
 * tool_calls, prompt…) — kdo je neposle, dostane stejne chovani jako driv.
 *
 * Cekajici zadosti zustavaji v pameti, protoze jsou to nevyrizene Promise
 * navazane na zive HTTP spojeni; restart je stejne zneplatni.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { STATE_PATH, USER_DATA_DIR } from './config.js';
import {
  openDb, isOpen, run, get, all, transaction, metaGet, metaSet, publicId,
} from './db/index.js';

let pending = new Map();
let pendingChangeListeners = [];

/** Databazi otevirame lenive, aby poradi importu modulu nehralo roli. */
export function ensureDb() { db(); }

function db() {
  if (!isOpen()) {
    openDb(USER_DATA_DIR);
    importLegacyStateOnce();
  }
}

/**
 * Registrace listeneru — volan z Electron main procesu, abychom mohli
 * vyhodit native notifikaci pri prichodu pending requestu.
 *   kind: 'pending' | 'approved' | 'denied' | 'revoked'
 */
export function onPendingChange(fn) {
  if (typeof fn === 'function') pendingChangeListeners.push(fn);
}

function notify(kind, payload) {
  for (const fn of pendingChangeListeners) {
    try { fn(kind, payload); } catch (_) {}
  }
}

export function tokenHash(token) {
  return crypto.createHash('sha256').update(token || '').digest('hex').slice(0, 16);
}

// ── Mapovani token → klient ─────────────────────────────────────────────
// Schema je klicovane na klienta, ale volajici v teto fazi zna jen token.
// Mapu drzime v `meta` jako JSON; P2 ji nahradi poradnou tabulkou client_tokens
// s HMAC hashem a tenhle klic smaze.

function legacyMap() {
  try { return JSON.parse(metaGet('legacy_client_map', '{}')) || {}; }
  catch { return {}; }
}

/** Vrati id klienta pro hash tokenu; pri prvnim pouziti ho zalozi. */
function clientIdFor(h) {
  db();
  const map = legacyMap();
  if (map[h]) return map[h];

  const now = Date.now();
  run(
    `INSERT INTO clients(public_id, name, description, approval_mode, created_at, updated_at)
     VALUES (?, ?, ?, 'ttl', ?, ?)`,
    [publicId('cl'), 'Default client (migrated)',
     'Created automatically when moving to SQLite.',
     now, now]
  );
  const id = get('SELECT id FROM clients ORDER BY id DESC LIMIT 1').id;
  map[h] = id;
  metaSet('legacy_client_map', JSON.stringify(map));
  return id;
}

// ── Schvaleni ───────────────────────────────────────────────────────────

export function isApproved(hash) {
  db();
  const cid = clientIdFor(hash);
  const row = get(
    `SELECT 1 FROM approvals
     WHERE client_id = ? AND revoked_at IS NULL AND expires_at > ?
     LIMIT 1`,
    [cid, Date.now()]
  );
  return !!row;
}

export function getApproval(hash) {
  db();
  const cid = clientIdFor(hash);
  const row = get(
    `SELECT granted_at, expires_at, ttl_sec, source FROM approvals
     WHERE client_id = ? AND revoked_at IS NULL AND expires_at > ?
     ORDER BY expires_at DESC LIMIT 1`,
    [cid, Date.now()]
  );
  if (!row) return null;
  return {
    approvedAt: row.granted_at,
    expiresAt:  row.expires_at,
    ttl:        row.ttl_sec,
    source:     row.source,
  };
}

export function approve(hash, ttlSec, source = 'unknown') {
  db();
  const ttl = Math.max(60, Math.min(7 * 24 * 3600, Number(ttlSec) || 28800));
  const cid = clientIdFor(hash);
  const now = Date.now();

  transaction(() => {
    // Starsi schvaleni zneplatnime, aby v tabulce nezustavaly prekryvajici se radky.
    run(`UPDATE approvals SET revoked_at = ?, revoke_reason = 'replaced'
         WHERE client_id = ? AND revoked_at IS NULL`, [now, cid]);
    run(`INSERT INTO approvals(client_id, granted_at, expires_at, ttl_sec, source)
         VALUES (?, ?, ?, ?, ?)`, [cid, now, now + ttl * 1000, ttl, source]);
    logAuthEvent('approval_granted', { clientId: cid, detail: { ttl, source } });
  });

  for (const [id, p] of pending) {
    if (p.tokenHash === hash && typeof p.resolve === 'function') {
      p.resolve('approved');
      pending.delete(id);
    }
  }
  notify('approved', { ttl, source });
}

export function revoke(hash) {
  db();
  const cid = clientIdFor(hash);
  const now = Date.now();
  transaction(() => {
    run(`UPDATE approvals SET revoked_at = ?, revoke_reason = 'revoked manually'
         WHERE client_id = ? AND revoked_at IS NULL`, [now, cid]);
    logAuthEvent('approval_revoked', { clientId: cid });
  });

  for (const [id, p] of pending) {
    if (p.tokenHash === hash && typeof p.resolve === 'function') {
      p.resolve('revoked');
      pending.delete(id);
    }
  }
}

export function listApprovals() {
  db();
  const now = Date.now();
  const rows = all(
    `SELECT client_id, granted_at, expires_at, ttl_sec, source FROM approvals
     WHERE revoked_at IS NULL AND expires_at > ? ORDER BY expires_at DESC`,
    [now]
  );
  const map = legacyMap();
  const byClient = {};
  for (const [h, cid] of Object.entries(map)) byClient[cid] = h;

  return rows.map(r => ({
    tokenHash:    byClient[r.client_id] || String(r.client_id),
    approvedAt:   r.granted_at,
    expiresAt:    r.expires_at,
    ttl:          r.ttl_sec,
    source:       r.source,
    remainingSec: Math.round((r.expires_at - now) / 1000),
  }));
}

// ── Cekajici zadosti (v pameti) ─────────────────────────────────────────

export function addPending(req) {
  db();
  const id = crypto.randomBytes(8).toString('hex');
  const entry = {
    id,
    tokenHash: req.tokenHash,
    key:       req.key,
    mode:      req.mode,
    fromIp:    req.fromIp,
    source:    req.source,
    summary:   req.summary || '',
    workdir:   req.workdir || '',
    ttl:       req.ttl,
    createdAt: Date.now(),
  };
  return new Promise((resolve) => {
    pending.set(id, { ...entry, resolve });
    // Po timeoutu nebo odpojeni klienta zadost zmizi, at neblokuje dalsi.
    req.signal?.addEventListener('abort', () => { if (pending.delete(id)) resolve('timeout'); });
    logAuthEvent('approval_required', {
      clientId: clientIdFor(req.tokenHash),
      ip: req.fromIp,
      detail: { summary: entry.summary.slice(0, 200), workdir: entry.workdir, key: entry.key },
    });
    notify('pending', entry);
  });
}

export function listPending() {
  return [...pending.values()].map(p => {
    const { resolve, ...rest } = p;
    return rest;
  });
}

export function denyPending(id) {
  const p = pending.get(id);
  if (p && typeof p.resolve === 'function') {
    p.resolve('denied');
    pending.delete(id);
    try { db(); logAuthEvent('approval_denied', { ip: p.fromIp, detail: { id, summary: p.summary, workdir: p.workdir } }); } catch { /* ignore */ }
    notify('denied', { id });
    return true;
  }
  return false;
}

// ── Audit ───────────────────────────────────────────────────────────────

export function logAuthEvent(kind, { clientId = null, tokenId = null, adminId = null, ip = null, userAgent = null, detail = null } = {}) {
  db();
  run(
    `INSERT INTO auth_events(at, kind, client_id, token_id, admin_id, ip, user_agent, detail_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [Date.now(), kind, clientId, tokenId, adminId, ip, userAgent,
     detail ? JSON.stringify(detail) : null]
  );
}

/** Dotazy klice od dnesni pulnoci, ktere opravdu bezely (pro denni strop). */
export function requestsToday(hash) {
  db();
  return get(
    `SELECT COUNT(*) AS n FROM requests
     WHERE client_id = ? AND started_at >= ? AND (status IN ('ok', 'error') OR error_code = 'cut_off')`,
    [clientIdFor(hash), new Date().setHours(0, 0, 0, 0)]
  ).n;
}

/** Den v lokalni zone jako YYYY-MM-DD (pro denni rollup a kvoty). */
function localDay(ts = Date.now()) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Zapise jeden pozadavek do auditu. Stara pole (tokenHash, fromIp, summary,
 * workdir, tokens, cost_usd, duration_ms, tool_count, status, error) funguji
 * jako driv; nova (usage, model, toolCalls, prompt, response, …) jsou nepovinna.
 */
export function logRequest(entry = {}) {
  db();
  const now = Date.now();
  const usage = entry.usage || {};
  const inTok    = usage.input          ?? null;
  const outTok   = usage.output         ?? null;
  const cacheC   = usage.cache_creation ?? null;
  const cacheR   = usage.cache_read     ?? null;
  const totalTok = usage.total ?? (entry.tokens ?? null);

  // Klienta odvodime z tokenu, kdyz je k dispozici; jinak z primo predaneho id.
  let clientId = entry.clientId ?? null;
  if (clientId == null && entry.tokenHash) clientId = clientIdFor(entry.tokenHash);

  const prompt   = entry.prompt   ?? null;
  const response = entry.response ?? null;
  const preview  = s => (s == null ? null : String(s).slice(0, 500));

  const started  = entry.startedAt ?? (entry.duration_ms ? now - entry.duration_ms : now);
  const rid = publicId('rq');

  transaction(() => {
    run(
      `INSERT INTO requests(
         public_id, client_id, started_at, finished_at, duration_ms,
         from_ip, from_ip_raw, ca_user_id, session_id, workdir, model, effort, max_turns,
         prompt_chars, prompt_preview, prompt_full,
         response_chars, response_preview, response_full,
         status, error_code, error,
         in_tokens, out_tokens, cache_create_tokens, cache_read_tokens, total_tokens,
         cost_usd, tool_count, provider, user_agent, key_name)
       VALUES (?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?, ?,?,?, ?,?,?, ?,?,?,?,?, ?,?,?,?,?)`,
      [
        rid, clientId, started, now, entry.duration_ms ?? (now - started),
        entry.fromIp ?? null, entry.fromIpRaw ?? null, entry.caUserId ?? null,
        entry.sessionId ?? null, entry.workdir || null, entry.model ?? null,
        entry.effort ?? null, entry.maxTurns ?? null,
        prompt == null ? null : String(prompt).length,
        preview(entry.summary ?? prompt), prompt,
        response == null ? null : String(response).length,
        preview(response), response,
        entry.status || 'ok', entry.errorCode ?? null, entry.error ?? null,
        inTok, outTok, cacheC, cacheR, totalTok,
        entry.cost_usd ?? null,
        entry.tool_count ?? (Array.isArray(entry.toolCalls) ? entry.toolCalls.length : null),
        entry.provider ?? null,
        entry.userAgent ? String(entry.userAgent).slice(0, 200) : null,
        entry.keyName ?? null,
      ]
    );
    const reqId = get('SELECT id FROM requests WHERE public_id = ?', [rid]).id;

    if (Array.isArray(entry.toolCalls)) {
      let seq = 0;
      for (const tc of entry.toolCalls) {
        const res = tc.result;
        const resText = res == null ? null
          : (typeof res === 'string' ? res : JSON.stringify(res));
        run(
          `INSERT INTO tool_calls(request_id, seq, name, raw_name, is_mcp, args_json,
                                  result_preview, result_chars, is_error, started_at, duration_ms)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [reqId, seq++, tc.name ?? null, tc.raw_name ?? null, tc.is_mcp ? 1 : 0,
           tc.args ? JSON.stringify(tc.args).slice(0, 4000) : null,
           resText ? resText.slice(0, 2000) : null,
           resText ? resText.length : null,
           tc.is_error ? 1 : 0, tc.started_at ?? null, tc.duration_ms ?? null]
        );
      }
    }

    // Denni rollup — pohani dashboard i kontrolu kvot bez skenovani historie.
    if (clientId != null) {
      run(
        `INSERT INTO usage_daily(day, client_id, model, requests, errors,
                                 in_tokens, out_tokens, cache_create_tokens, cache_read_tokens,
                                 cost_usd, tool_calls)
         VALUES (?,?,?,1,?,?,?,?,?,?,?)
         ON CONFLICT(day, client_id, model) DO UPDATE SET
           requests            = requests + 1,
           errors              = errors + excluded.errors,
           in_tokens           = in_tokens + excluded.in_tokens,
           out_tokens          = out_tokens + excluded.out_tokens,
           cache_create_tokens = cache_create_tokens + excluded.cache_create_tokens,
           cache_read_tokens   = cache_read_tokens + excluded.cache_read_tokens,
           cost_usd            = cost_usd + excluded.cost_usd,
           tool_calls          = tool_calls + excluded.tool_calls`,
        [localDay(started), clientId, entry.model ?? '',
         entry.status === 'ok' ? 0 : 1,
         inTok || 0, outTok || 0, cacheC || 0, cacheR || 0,
         entry.cost_usd || 0,
         entry.tool_count ?? (Array.isArray(entry.toolCalls) ? entry.toolCalls.length : 0)]
      );
    }
  });
}

/** Poslednich N pozadavku ve tvaru, ktery ocekava stavajici GUI. */
export function getLog(limit = 100) {
  db();
  const rows = all(
    `SELECT public_id, started_at, from_ip, workdir, status, error,
            total_tokens, cost_usd, duration_ms, tool_count, prompt_preview, model, provider
     FROM requests ORDER BY started_at DESC LIMIT ?`,
    [Math.max(1, Math.min(1000, limit))]
  );
  return rows.map(r => ({
    id:          r.public_id,
    t:           r.started_at,
    createdAt:   r.started_at,
    fromIp:      r.from_ip,
    workdir:     r.workdir,
    status:      r.status,
    error:       r.error,
    tokens:      r.total_tokens,
    cost_usd:    r.cost_usd,
    duration_ms: r.duration_ms,
    tool_count:  r.tool_count,
    summary:     r.prompt_preview,
    model:       r.model,
    provider:    r.provider,
  }));
}

// ── Jednorazovy import stareho bridge-state.json ────────────────────────

function importLegacyStateOnce() {
  if (metaGet('legacy_state_imported')) return;
  try {
    if (!fs.existsSync(STATE_PATH)) { metaSet('legacy_state_imported', String(Date.now())); return; }
    const old = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    const logs = Array.isArray(old.log) ? old.log : [];
    let imported = 0;

    transaction(() => {
      for (const l of logs) {
        const ts = l.t || l.createdAt || Date.now();
        run(
          `INSERT INTO requests(public_id, client_id, started_at, finished_at, duration_ms,
                                from_ip, workdir, status, error, total_tokens, cost_usd,
                                tool_count, prompt_preview)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [publicId('rq'), null, ts, ts, l.duration_ms ?? null,
           l.fromIp ?? null, l.workdir || null, l.status || 'ok', l.error ?? null,
           l.tokens ?? null, l.cost_usd ?? null, l.tool_count ?? null,
           (l.summary || '').slice(0, 500)]
        );
        imported++;
      }
      metaSet('legacy_state_imported', String(Date.now()));
      metaSet('legacy_state_imported_count', String(imported));
    });

    if (imported > 0) console.log(`[state] imported ${imported} records from the old bridge-state.json`);
    // Stary soubor nemazeme — zustava jako zaloha.
  } catch (e) {
    console.warn('[state] importing the old state failed:', e.message);
    metaSet('legacy_state_imported', String(Date.now()));
  }
}
