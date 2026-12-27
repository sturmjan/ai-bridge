/**
 * Ochrana limitu predplatneho.
 *
 * Dva prahy nad "session" oknem, tj. nejkratsim oknem, ktere poskytovatel hlasi
 * (Claude 5 h; u jinych uctu i tyden nebo mesic):
 *  - stop_pct   : celkove vytizeni uctu, pri kterem bridge prestane (vc. tve vlastni prace)
 *  - share_pct  : kolik procentnich bodu okna smi spotrebovat samotny bridge
 * a weekly_stop_pct pro tydenni okno.
 *
 * Podil bridge = narust vytizeni mezi merenimi, kdyz bridge neco pocita. Pokud
 * soubezne pracujes sam, pricte se i tvoje spotreba — cislo je horni odhad.
 */
import { tr } from './i18n.js';
import { metaGet, metaSet, run as dbRun } from './db/index.js';
import { ensureDb } from './state.js';

export const DEFAULT_LIMITS = {
  enabled: true,
  share_pct: 30,
  stop_pct: 85,
  weekly_stop_pct: 95,
  // Kdyz spotrebu nejde zmerit: false = pustit, true = odmitnout.
  block_when_unknown: false,
};

const FRESH_MS = 60_000;
const POLL_MS = 30_000;
const inflight = new Map();
const probing = new Map();
const attempted = new Map();
const settling = new Set();

/** Pocka na domereni po dobehnutych pozadavcich (testy, ukonceni). */
export const settled = () => Promise.all(settling);

export class UsageLimitError extends Error {
  constructor(message, resetsAt = null) {
    super(message);
    this.name = 'UsageLimitError';
    this.resetsAt = resetsAt;
  }
}

/** Sanitizace nastaveni z UI / configu. */
export function normalizeLimits(input = {}) {
  const pct = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.max(1, Math.min(100, Number(v))) : d);
  return {
    enabled: input.enabled === undefined ? DEFAULT_LIMITS.enabled : !!input.enabled,
    share_pct: pct(input.share_pct, DEFAULT_LIMITS.share_pct),
    stop_pct: pct(input.stop_pct, DEFAULT_LIMITS.stop_pct),
    weekly_stop_pct: pct(input.weekly_stop_pct, DEFAULT_LIMITS.weekly_stop_pct),
    block_when_unknown: !!input.block_when_unknown,
  };
}

function load(provider) {
  ensureDb();
  try { return JSON.parse(metaGet(`usage:${provider}`, 'null')) || {}; } catch { return {}; }
}

function save(provider, s) {
  ensureDb();
  metaSet(`usage:${provider}`, JSON.stringify(s));
}

/** Okno, ktere se mezitim obnovilo, uz nic nerika: vytizeni je od nuly. */
function expired(win) {
  return !!(win?.resetsAt && win.resetsAt <= Date.now());
}

const round = (n) => Math.round(n * 10) / 10;

export function snapshot(provider) {
  const s = load(provider);
  const view = (w) => (!w ? null : expired(w)
    ? { pct: 0, resetsAt: null }
    : { pct: round(w.pct), resetsAt: w.resetsAt, minutes: w.minutes ?? null });
  return {
    session: view(s.session),
    weekly: view(s.weekly),
    bridge_pct: s.session && !expired(s.session) ? round(s.consumed || 0) : 0,
    measured_at: s.at || null,
  };
}

/** Zapise mereni a pripocte narust do podilu bridge, pokud zrovna neco bezi. */
export function observe(provider, reading) {
  if (!reading?.session && !reading?.weekly) return;
  const s = load(provider);
  const next = reading.session;
  if (next) {
    const prev = s.session;
    // Obnova okna: stare uplynulo, nebo vytizeni kleslo a posunul se cas obnovy.
    // (Samotny posun nestaci: klouzava okna ho posouvaji pri kazdem pouziti.)
    const newWindow = !prev || expired(prev)
      || (next.pct < prev.pct && Math.abs((next.resetsAt || 0) - (prev.resetsAt || 0)) > 10 * 60_000);
    if (newWindow) s.consumed = 0;
    else if (inflight.get(provider) > 0 && next.pct > prev.pct) s.consumed = (s.consumed || 0) + (next.pct - prev.pct);
    s.session = next;
  }
  if (reading.weekly !== undefined) s.weekly = reading.weekly;
  s.at = Date.now();
  save(provider, s);
}

/** Vrati duvod zastaveni, nebo null kdyz se smi pokracovat. */
export function violation(provider, limits) {
  if (!limits.enabled) return null;
  const u = snapshot(provider);
  if (!u.session && !u.weekly) {
    return limits.block_when_unknown
      ? { kind: 'unknown', message: tr(`Usage of provider ${provider} cannot be measured and the bridge is set to reject in that case.`, `Spotřebu poskytovatele ${provider} nejde změřit a bridge má v tom případě odmítat.`), resetsAt: null }
      : null;
  }
  if (u.session && u.session.pct >= limits.stop_pct) {
    return { kind: 'stop', message: tr(`${provider} session limit is at ${u.session.pct} % (stops at ${limits.stop_pct} %).`, `Session limit ${provider} je na ${u.session.pct} % (stop při ${limits.stop_pct} %).`), resetsAt: u.session.resetsAt, used: u.session.pct };
  }
  if (u.session && u.bridge_pct >= limits.share_pct) {
    return { kind: 'share', message: tr(`Bridge has already used ${u.bridge_pct} % of the ${provider} session limit (maximum ${limits.share_pct} %).`, `Bridge už spotřeboval ${u.bridge_pct} % session limitu ${provider} (maximum ${limits.share_pct} %).`), resetsAt: u.session.resetsAt, used: u.bridge_pct };
  }
  if (u.weekly && u.weekly.pct >= limits.weekly_stop_pct) {
    return { kind: 'weekly', message: tr(`${provider} weekly limit is at ${u.weekly.pct} % (stops at ${limits.weekly_stop_pct} %).`, `Týdenní limit ${provider} je na ${u.weekly.pct} % (stop při ${limits.weekly_stop_pct} %).`), resetsAt: u.weekly.resetsAt, used: u.weekly.pct };
  }
  return null;
}

/** Zeptat se poskytovatele; soubezne dotazy sdili jeden probe. Chyba = bez mereni. */
export function refresh(adapter, { maxAgeMs = FRESH_MS } = {}) {
  // Pamatujeme si i neuspesny pokus, jinak by se nemeritelny ucet meril pred kazdym pozadavkem.
  const at = Math.max(load(adapter.id).at || 0, attempted.get(adapter.id) || 0);
  if (maxAgeMs && Date.now() - at < maxAgeMs) return Promise.resolve();
  if (!probing.has(adapter.id)) {
    probing.set(adapter.id, adapter.probe()
      .then((r) => {
        if (r?.session || r?.weekly) attempted.delete(adapter.id);
        else attempted.set(adapter.id, Date.now());
        observe(adapter.id, r);
      })
      .catch((e) => {
        attempted.set(adapter.id, Date.now());
        console.warn(`[usage] measuring ${adapter.id} failed: ${e.message}`);
      })
      .finally(() => probing.delete(adapter.id)));
  }
  return probing.get(adapter.id);
}

function logStop(provider, v) {
  ensureDb();
  dbRun('INSERT INTO budget_events(at, kind, window_kind, used_pct, detail_json) VALUES (?,?,?,?,?)',
    [Date.now(), 'circuit_open', v.kind === 'weekly' ? '7d' : '5h', v.used ?? null, JSON.stringify({ provider, reason: v.kind })]);
}

/**
 * Obali beh poskytovatele: pred startem zkontroluje limit, behem behu ho hlida
 * a pri prekroceni proces ukonci.
 *
 * @param {object} adapter poskytovatel
 * @param {object} limits  normalizovane limity
 * @param {(hooks: {onUsage: Function, signal: AbortSignal}) => Promise<any>} job
 */
export async function guarded(adapter, limits, job) {
  const id = adapter.id;
  const controller = new AbortController();
  const check = () => {
    const v = violation(id, limits);
    if (v && !controller.signal.aborted) {
      logStop(id, v);
      controller.abort(new UsageLimitError(v.message, v.resetsAt));
    }
  };

  if (limits.enabled) {
    await refresh(adapter);
    const v = violation(id, limits);
    if (v) { logStop(id, v); throw new UsageLimitError(v.message, v.resetsAt); }
  }

  inflight.set(id, (inflight.get(id) || 0) + 1);
  const poll = limits.enabled && adapter.freeProbe
    ? setInterval(() => refresh(adapter, { maxAgeMs: POLL_MS - 1000 }).then(check), POLL_MS)
    : null;
  try {
    return await job({
      signal: controller.signal,
      onUsage: (reading) => { observe(id, reading); check(); },
    });
  } finally {
    clearInterval(poll);
    // Domerime spotrebu tohoto behu, dokud se pocita jako bezici; prubezne
    // hlaseni ji cele neobsahuje. Odpoved klientovi na to neceka.
    const after = (limits.enabled ? refresh(adapter, { maxAgeMs: 0 }) : Promise.resolve())
      .finally(() => { inflight.set(id, inflight.get(id) - 1); settling.delete(after); });
    settling.add(after);
  }
}
