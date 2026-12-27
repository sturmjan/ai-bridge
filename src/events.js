/**
 * Log pristupu: kdo se pripojoval, co se s tim stalo a proc.
 * Sklada `auth_events` (prihlaseni, odmitnuti, schvalovani) a `requests`.
 */
import { all, get, run } from './db/index.js';
import { ensureDb, logAuthEvent } from './state.js';

/** Stejnou udalost ze stejne adresy zapiseme nejvys jednou za minutu. */
const THROTTLE_MS = 60_000;
/** Zaznamy, ktere umi vyrabet i cizi clovek bez tokenu, drzime v mezich. */
const MAX_NOISE = 10_000;
const recent = new Map();

export function logAccess(kind, { ip = null, userAgent = null, detail = null } = {}) {
  const key = `${kind}|${ip}|${detail?.path}|${detail?.error}`;
  const now = Date.now();
  if (now - (recent.get(key) || 0) < THROTTLE_MS) return;
  if (recent.size > 1000) recent.clear();
  recent.set(key, now);
  logAuthEvent(kind, { ip, userAgent: userAgent ? String(userAgent).slice(0, 200) : null, detail });
  if (kind === 'auth_failed' || kind === 'rejected') {
    run(`DELETE FROM auth_events WHERE kind IN ('auth_failed','rejected') AND id <= (
           SELECT id FROM auth_events WHERE kind IN ('auth_failed','rejected') ORDER BY id DESC LIMIT 1 OFFSET ?)`, [MAX_NOISE]);
  }
}

export const EVENT_KINDS = [
  'request', 'ping', 'auth_failed', 'rejected', 'approval_required',
  'approval_granted', 'approval_denied', 'approval_timeout', 'approval_revoked',
];
export const EVENT_RESULTS = ['ok', 'blocked', 'error', 'waiting'];

const UNION = `
  SELECT 'r' || id AS key, started_at AS at, 'request' AS kind,
         CASE status WHEN 'ok' THEN 'ok' WHEN 'error' THEN 'error' ELSE 'blocked' END AS result,
         from_ip AS ip, user_agent, provider, model, workdir, total_tokens AS tokens, duration_ms,
         error, prompt_preview AS summary, response_preview AS response, key_name, NULL AS detail
    FROM requests
  UNION ALL
  SELECT 'a' || id, at, kind,
         CASE WHEN kind IN ('approval_granted','ping','approval_revoked') THEN 'ok'
              WHEN kind = 'approval_required' THEN 'waiting' ELSE 'blocked' END,
         ip, user_agent, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, detail_json
    FROM auth_events`;

/** Filtrovany a strankovany vypis. Vsechny hodnoty jdou do SQL jako parametry. */
export function queryEvents(f = {}) {
  ensureDb();
  const where = [];
  const params = [];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };

  if (EVENT_KINDS.includes(f.kind)) add('kind = ?', f.kind);
  if (EVENT_RESULTS.includes(f.result)) add('result = ?', f.result);
  if (f.provider) add('provider = ?', String(f.provider));
  if (f.ip) add('instr(ip, ?) > 0', String(f.ip));
  if (Number(f.from)) add('at >= ?', Number(f.from));
  if (Number(f.to)) add('at <= ?', Number(f.to));
  if (f.q) {
    const cols = ['summary', 'response', 'error', 'workdir', 'detail', 'user_agent', 'model', 'key_name'];
    add('(' + cols.map(c => `instr(ulower(${c}), ulower(?)) > 0`).join(' OR ') + ')',
      ...cols.map(() => String(f.q)));
  }

  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const size = Math.max(1, Math.min(200, Number(f.size) || 50));
  const total = get(`SELECT COUNT(*) AS n FROM (${UNION})${clause}`, params).n;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.max(1, Math.min(pages, Number(f.page) || 1));
  const rows = all(`SELECT * FROM (${UNION})${clause} ORDER BY at DESC, key DESC LIMIT ? OFFSET ?`,
    [...params, size, (page - 1) * size]);

  return {
    total,
    page,
    pages,
    rows: rows.map(r => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })),
  };
}
