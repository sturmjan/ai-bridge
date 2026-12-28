/**
 * AI Bridge daemon — Express HTTP(S) server, ktery vystavuje:
 *
 *   POST /api/chat   — main endpoint pro CA. Bearer token + approval check.
 *   GET  /api/ping   — healthcheck (CA "Otestovat" tlacitko).
 *
 *   GUI (lokalne na PC, neautorizovany endpoint):
 *   GET  /ui          — webove rozhrani pro spravu (token, approvals, log).
 *   GET  /ui/api/state — JSON stav pro polling z UI.
 *   POST /ui/api/approve  — schvalit pending request / token na X sekund.
 *   POST /ui/api/deny     — zamitnout pending request.
 *   POST /ui/api/revoke   — zrusit aktivni schvaleni.
 *   POST /ui/api/regen-token — vygenerovat novy Bearer token.
 *   POST /ui/api/save-config — ulozit URL/whitelist/TLS settings.
 *
 * Bezpecnost: GUI endpointy jsou bind na 127.0.0.1 only. CA endpointy bezi
 * na 0.0.0.0 (pristup zvenku). Toto je rozdelene do dvou listeneru.
 *
 * Modul je pouzitelny dvema zpusoby:
 *  - CLI: `node src/server.js` (auto-start oboucich serveru)
 *  - Electron: `import { startServer, stopServer } from './server.js'`
 *    a rizeni z main procesu (start/stop pres tray menu).
 */
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import crypto from 'node:crypto';
import {
  loadConfig, saveConfig, regenerateToken, ROOT,
} from './config.js';
import { tr, setLanguage, language, LANGUAGES } from './i18n.js';
import {
  isApproved, getApproval, approve, revoke,
  addPending, listPending, denyPending, listApprovals, logRequest, getLog,
  onPendingChange, requestsToday,
} from './state.js';
import {
  PROVIDERS, PROVIDER_IDS, RESTRICTED_TOOL_WHITELIST, CODEX_SANDBOXES, GEMINI_MODES,
} from './providers/index.js';
import { killAll } from './cli.js';
import { tempDir } from './providers/common.js';
import {
  findKey, keyHashes, publicKeys, checkKey, createKey, deleteKey, isExpired, parseLimits, setKeyLimits, keyByHash,
} from './keys.js';
import {
  startCloudflare, stopCloudflare, setTailscale, remoteStatus, CLOUDFLARE_MODES,
} from './remote.js';
import { logAccess, queryEvents } from './events.js';
import { guarded, refresh, snapshot, violation, normalizeLimits, UsageLimitError } from './usage.js';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
export const VERSION = '1.0.0';

let extServer = null;
let guiServer = null;
let _config = null;
let _events = null; // EventEmitter pro Electron (bridge:pending, bridge:approved, bridge:request)

export function getConfig() { return _config; }
export function getEvents() { return _events; }

export async function startServer({ events = null } = {}) {
  if (extServer || guiServer) {
    return { alreadyRunning: true };
  }
  _config = loadConfig();
  _events = events;
  setLanguage(_config.language);

  // Pro kontejner: publikovany port nedosahne na loopback uvnitr, takze adresy
  // jdou prebit z prostredi. Panel mimo loopback jen s heslem.
  const listenHost = process.env.AIBRIDGE_HOST || _config.host;
  // Okno Electronu se na heslo zeptat neumi, tam panel zustava na loopbacku.
  const desktop = !!process.versions.electron;
  const guiHost = (!desktop && process.env.AIBRIDGE_GUI_HOST) || '127.0.0.1';
  const panelPassword = (!desktop && process.env.AIBRIDGE_PANEL_PASSWORD) || '';
  if (!['127.0.0.1', '::1', 'localhost'].includes(guiHost) && panelPassword.length < 12) {
    throw new Error(tr('A panel outside loopback needs AIBRIDGE_PANEL_PASSWORD with at least 12 characters.',
      'Panel mimo loopback potřebuje AIBRIDGE_PANEL_PASSWORD o délce aspoň 12 znaků.'));
  }

  // Pokud je predan EventEmitter, propojime ho na state notifikace.
  if (_events) {
    onPendingChange((kind, payload) => _events.emit('bridge:' + kind, payload));
  }

  // ── App: external (CA) ────────────────────────────────────────────────
  const ext = express();
  // Skutecnou adresu klienta verime jen proxy na tomto pocitaci (cloudflared, Tailscale).
  // V kontejneru prijde proxy z hostitele z adresy Docker brany.
  const inContainer = process.env.AIBRIDGE_CONTAINER === '1';
  ext.set('trust proxy', inContainer ? 'loopback, uniquelocal' : 'loopback');
  // Log pristupu: odmitnute pokusy a pingy (pozadavky na chat zapisuje audit).
  // Pred express.json, aby se zachytilo i nevalidni telo. Token se nikdy neloguje.
  ext.use((req, res, next) => {
    let error = null;
    const json = res.json.bind(res);
    res.json = (body) => { error = body?.error || null; return json(body); };
    res.on('finish', () => {
      const code = res.statusCode;
      const kind = code === 401 || (code === 429 && !req.key) ? 'auth_failed'
        : [400, 403, 404, 413].includes(code) ? 'rejected'
        : code === 200 && req.path === '/api/ping' ? 'ping' : null;
      if (!kind) return;
      try {
        logAccess(kind, {
          ip: req.ip,
          userAgent: req.headers['user-agent'],
          detail: { path: String(req.path).slice(0, 200), status: code, error },
        });
      } catch (e) {
        console.warn('[log] failed to write access log:', e.message);
      }
    });
    next();
  });
  ext.use(express.json({ limit: '4mb' }));

  // Hadani tokenu: po 20 neuspesich za 10 minut adresu na chvili odmitame.
  const failures = new Map();
  const WINDOW_MS = 10 * 60_000;

  function authMiddleware(req, res, next) {
    const auth = req.headers['authorization'] || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const token = m ? m[1].trim() : '';
    let seen = failures.get(req.ip);
    if (seen && Date.now() - seen.since > WINDOW_MS) { failures.delete(req.ip); seen = null; }
    // Po prekroceni limitu uz token ani neporovnavame.
    if (seen && seen.n >= 20) {
      return res.status(429).json({ error: tr('Too many invalid tokens. Try again later.', 'Příliš mnoho neplatných tokenů. Zkus to později.') });
    }
    const key = findKey(_config, token);
    if (!key) {
      if (failures.size > 1000) failures.clear();
      failures.set(req.ip, { since: seen?.since || Date.now(), n: (seen?.n || 0) + 1 });
      return res.status(401).json({ error: tr('Invalid token.', 'Neplatný token.') });
    }
    if (isExpired(key)) {
      return res.status(401).json({ error: tr('This key has expired.', 'Platnost tohoto klíče skončila.') });
    }
    // Pres tunel prijde pozadavek z loopbacku s hlavickou X-Forwarded-For.
    // V kontejneru staci samotna hlavicka, proxy na hostiteli loopback nema.
    const viaProxy = !!req.headers['x-forwarded-for']
      && (inContainer || /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || ''));
    if (viaProxy && key.mode === 'full' && !key.remote) {
      return res.status(403).json({ error: tr('This full-access key is not allowed through a tunnel. Allow it in the panel (Keys tab).', 'Tento klíč s plným přístupem nesmí přicházet tunelem. Povol to v panelu (záložka Klíče).') });
    }
    req.key = key;
    next();
  }

  ext.get('/api/ping', authMiddleware, (req, res) => {
    const { key } = req;
    res.json({
      ok: true,
      version: VERSION,
      approval_status: isApproved(key.tokenHash) ? 'approved' : 'unapproved',
      approval: getApproval(key.tokenHash),
      key: {
        name: key.name,
        mode: key.mode,
        expires_at: key.expires_at || null,
        daily_limit: key.daily_limit || 0,
        used_today: requestsToday(key.tokenHash),
      },
      // Cesty na disku se omezenym klicum neprozrazuji nad ramec jejich slozky.
      allowed_workdirs: key.mode === 'full' ? _config.allowed_workdirs : (key.mode === 'read' ? [key.workdir] : []),
      // Klient podle toho pozna, ze muze poslat `tools` a bezet bez
      // bypassPermissions. Stara verze pole nema => klient odmitne bezet.
      features: ['restricted_tools', 'providers', 'usage_limits', 'key_modes'],
      restricted_tools: key.mode === 'chat' ? [] : RESTRICTED_TOOL_WHITELIST,
      default_provider: _config.default_provider,
      providers: _config.enabled_providers
        .filter(id => PROVIDERS[id] && (key.mode === 'full' || PROVIDERS[id].features.includes('restricted_tools')))
        .map(id => ({
          id,
          available: !!PROVIDERS[id].resolve(),
          features: PROVIDERS[id].features,
          usage: snapshot(id),
        })),
    });
  });

  /** Lezi `dir` uvnitr nektere z povolenych slozek? */
  function isInside(dir, roots) {
    // Symlinky rozbalime, aby odkaz uvnitr povolene slozky nevedl ven.
    // Na Linuxu zalezi na velikosti pismen.
    const canon = (p) => {
      let r = path.resolve(p);
      try { r = fs.realpathSync(r); } catch { /* neexistuje */ }
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    const norm = canon(dir);
    return roots.some(root => {
      const a = canon(root);
      return norm === a || norm.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
    });
  }

  function inWhitelist(workdir) {
    if (!_config.allowed_workdirs || _config.allowed_workdirs.length === 0) return true;
    if (!workdir) return false;
    return isInside(workdir, _config.allowed_workdirs);
  }

  // Bezici dotazy jeste nejsou v auditu, bez nich by soubezne pozadavky strop prekrocily.
  const running = new Map();

  function overDailyLimit(req, res) {
    const { key } = req;
    if (!key.daily_limit || requestsToday(key.tokenHash) + (running.get(key.tokenHash) || 0) < key.daily_limit) return false;
    const error = tr(`This key has reached its limit of ${key.daily_limit} requests per day.`,
      `Klíč vyčerpal svůj denní strop ${key.daily_limit} dotazů.`);
    logAccess('rejected', { ip: req.ip, userAgent: req.headers['user-agent'], detail: { path: req.path, status: 429, error, key: key.name } });
    res.status(429).json({ error, key_limit: true, daily_limit: key.daily_limit });
    return true;
  }

  ext.post('/api/chat', authMiddleware, async (req, res) => {
    const body = req.body || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    // Bez `workdir` by CLI bezelo v adresari bridge a whitelist by se obesel.
    const { key } = req;
    const shared = key.mode !== 'full';
    const allowed = _config.allowed_workdirs || [];
    // Klic jen na cteni ma za hranici svou slozku, textovy klic zadnou nepotrebuje.
    let workdir = String(body.workdir || '').trim()
      || (key.mode === 'read' ? key.workdir : '')
      || (shared ? '' : allowed.find(d => fs.existsSync(d)) || allowed[0] || '');
    const maxTurns = Math.max(1, Math.min(50, Number(body.max_turns) || 8));
    const ttl      = Math.max(60, Math.min(7 * 24 * 3600, Number(body.auth_ttl) || 28800));
    const sessionId = body.session_id ? String(body.session_id) : null;
    // Jde do argumentu CLI, takze zadne mezery, uvozovky ani pomlcka na zacatku.
    if (sessionId && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(sessionId)) {
      return res.status(400).json({ error: tr('session_id has an invalid format.', 'session_id má neplatný formát.') });
    }
    const providerId = body.provider ? String(body.provider) : _config.default_provider;
    if (!PROVIDER_IDS.includes(providerId)) {
      return res.status(400).json({ error: tr('provider must be one of: ', 'provider smí být jen: ') + PROVIDER_IDS.join(', ') + '.' });
    }
    if (!_config.enabled_providers.includes(providerId)) {
      return res.status(403).json({ error: tr(`Provider ${providerId} is not enabled in the bridge.`, `Poskytovatel ${providerId} není v bridge povolený.`) });
    }
    const provider = PROVIDERS[providerId];
    // Omezeny klic si nesmi vybrat, za koho bude v aplikaci jednat.
    const userId    = shared ? 0 : parseInt(body.user_id, 10) || 0;
    const modelRaw  = String(body.model || '').trim();
    // Jak predat system prompt: `prefix` (vychozi, vlozi se do zpravy) nebo `replace`
    // (--system-prompt-file, nahradi vychozi system prompt Claude Code; pro chatboty).
    const systemMode = body.system_mode === undefined ? 'prefix' : String(body.system_mode);
    if (!['prefix', 'replace'].includes(systemMode)) {
      return res.status(400).json({ error: tr('system_mode must be prefix or replace.', 'system_mode smí být jen prefix nebo replace.') });
    }
    // Omezeny rezim: klient vyjmenuje nastroje (jen cteci z whitelistu) a Claude
    // pobezi bez bypassPermissions, bez MCP a se soubory jen v `workdir`.
    // Bez pole `tools` zustava puvodni chovani (CA).
    let restrictedTools = null;
    if (body.tools !== undefined) {
      if (!Array.isArray(body.tools) || body.tools.length === 0
          || !body.tools.every(t => typeof t === 'string' && RESTRICTED_TOOL_WHITELIST.includes(t))) {
        return res.status(400).json({ error: tr('tools may only contain: ', 'tools smí obsahovat jen: ') + RESTRICTED_TOOL_WHITELIST.join(', ') + '.' });
      }
      if (!shared && !String(body.workdir || '').trim()) {
        return res.status(400).json({ error: tr('Restricted mode (tools) requires workdir.', 'Omezený režim (tools) vyžaduje workdir.') });
      }
      if (sessionId) {
        return res.status(400).json({ error: tr('Restricted mode (tools) does not support session_id.', 'Omezený režim (tools) nepodporuje session_id.') });
      }
      restrictedTools = [...new Set(body.tools)];
    }

    if (shared) {
      const modeTools = key.mode === 'read' ? RESTRICTED_TOOL_WHITELIST : [];
      if (restrictedTools && !restrictedTools.every(t => modeTools.includes(t))) {
        return res.status(403).json({ error: tr('This key may not use these tools.', 'Tento klíč tyto nástroje použít nesmí.') });
      }
      restrictedTools = restrictedTools || modeTools;
      if (sessionId) {
        return res.status(400).json({ error: tr('This key cannot resume sessions. Send the history in messages.', 'Tento klíč neumí navazovat relace. Posílej historii v messages.') });
      }
      if (key.mode === 'read' && !isInside(workdir, [key.workdir])) {
        return res.status(403).json({ error: tr('Working directory is outside the folder of this key.', 'Working directory je mimo složku tohoto klíče.') });
      }
      if (!provider.features.includes('restricted_tools')) {
        return res.status(403).json({ error: tr(`A ${key.mode} key works only with Claude.`, `Klíč ${key.mode} funguje jen s Claude.`) });
      }
    }

    // Co poskytovatel neumi, odmitneme: tiche ignorovani by klienta oklamalo
    // (napr. `tools` = omezeny rezim by bezel bez omezeni).
    if (restrictedTools && !provider.features.includes('restricted_tools')) {
      return res.status(400).json({ error: tr(`Provider ${providerId} does not support restricted mode (tools).`, `Poskytovatel ${providerId} neumí omezený režim (tools).`) });
    }
    if (systemMode === 'replace' && !provider.features.includes('system_replace')) {
      return res.status(400).json({ error: tr(`Provider ${providerId} does not support system_mode=replace.`, `Poskytovatel ${providerId} neumí system_mode=replace.`) });
    }

    if (!shared && workdir && !inWhitelist(workdir)) {
      return res.status(403).json({ error: tr('Working directory is outside the bridge whitelist.', 'Working directory je mimo whitelist na bridge.') });
    }
    // Whitelist znaku — jde primo do argv `--model <hodnota>` predaneho CLI,
    // takze musime vyloucit napr. hodnotu zacinajici pomlckou (jiny flag).
    if (modelRaw && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(modelRaw)) {
      return res.status(400).json({ error: tr('model has an invalid format.', 'model má neplatný formát.') });
    }
    const model = modelRaw || _config.provider_models?.[providerId] || null;
    if (messages.length === 0) {
      return res.status(400).json({ error: tr('messages is empty.', 'messages je prázdné.') });
    }

    // Pred zadosti o schvaleni, at majitele neobtezuje vycerpany klic.
    if (overDailyLimit(req, res)) return;

    if (!isApproved(key.tokenHash)) {
      if (listPending().filter(p => p.tokenHash === key.tokenHash).length >= 5) {
        return res.status(429).json({ error: tr('Too many requests are waiting for approval.', 'Na schválení už čeká příliš mnoho požadavků.') });
      }
      const summary = String(messages[messages.length - 1]?.content || '').slice(0, 200);
      const waiting = new AbortController();
      const timer = setTimeout(() => waiting.abort(), 300_000);
      res.on('close', () => waiting.abort());
      const verdictPromise = addPending({
        signal: waiting.signal,
        tokenHash: key.tokenHash,
        key: key.name,
        mode: key.mode,
        fromIp: req.ip,
        source: 'API',
        summary,
        workdir,
        ttl,
      });
      const verdict = await verdictPromise;
      clearTimeout(timer);
      if (verdict === 'timeout') {
        logAccess('approval_timeout', { ip: req.ip, userAgent: req.headers['user-agent'], detail: { summary, workdir, key: key.name } });
      }
      if (verdict !== 'approved') {
        const reasons = {
          denied:  tr('The user denied the connection in the local panel.', 'Uživatel zamítl připojení v lokálním panelu.'),
          revoked: tr('The approval was revoked while waiting.', 'Schválení bylo zrušeno během čekání.'),
          timeout: tr('The user did not approve the connection within 5 minutes.', 'Uživatel neschválil připojení do 5 minut.'),
        };
        return res.status(202).json({
          error: reasons[verdict] || tr('Connection not approved.', 'Připojení neschváleno.'),
          pending_approval: true,
        });
      }
    }

    const t0 = Date.now();
    // Textovy klic bezi v prazdne docasne slozce, at nema v pracovnim adresari nic.
    const sandbox = key.mode === 'chat' ? tempDir('aibridge-chat-') : null;
    if (sandbox) workdir = sandbox.dir;
    // Nastroje vlastni aplikace (MCP) jen kdyz je klic povoluje; klientske `tools`
    // u plneho klice znamena omezeny rezim bez nich.
    const useCa = shared ? key.ca : !restrictedTools && key.ca;
    // Behem cekani mohl klic vyprset nebo mu majitel zmenil omezeni.
    const current = keyByHash(_config, key.tokenHash);
    if (!current || isExpired(current)) {
      sandbox?.cleanup();
      return res.status(401).json({ error: tr('This key has expired.', 'Platnost tohoto klíče skončila.') });
    }
    key.daily_limit = current.daily_limit;
    // Znovu: behem cekani na schvaleni mohly dobehnout dalsi dotazy. Mezi kontrolou a zapoctenim neni await.
    if (overDailyLimit(req, res)) return sandbox?.cleanup();
    running.set(key.tokenHash, (running.get(key.tokenHash) || 0) + 1);
    // Preruseny beh uz kvotu spotreboval, do denniho stropu se pocita.
    let started = false;
    try {
      const result = await guarded(provider, normalizeLimits(_config.limits), ({ onUsage, signal }) => (started = true, provider.run({
        messages,
        workdir: workdir || undefined,
        maxTurns,
        sessionId,
        model,
        ca: useCa ? { caUrl: _config.ca_url || null, caToolToken: _config.ca_tool_token || null, userId } : {},
        shared,
        restrictedTools,
        systemMode,
        sandbox: providerId === 'codex' ? _config.codex_sandbox : _config.gemini_mode,
        onUsage,
        signal,
      })));
      result.tokens = result.usage.total || null;
      const lastMsg = messages[messages.length - 1]?.content || '';
      logRequest({
        provider: providerId,
        tokenHash: key.tokenHash,
        keyName: key.name,
        fromIp: req.ip,
        fromIpRaw: req.socket?.remoteAddress || null,
        userAgent: req.headers['user-agent'],
        caUserId: userId || null,
        sessionId: result.session_id || sessionId || null,
        summary: String(lastMsg).slice(0, 200),
        prompt: String(lastMsg),
        response: result.content,
        workdir,
        model: result.model,
        maxTurns,
        usage: result.usage,
        tokens: result.tokens,
        cost_usd: result.cost_usd,
        duration_ms: result.duration_ms || (Date.now() - t0),
        toolCalls: result.tool_calls,
        tool_count: result.tool_calls.length,
        startedAt: t0,
        status: 'ok',
      });
      if (_events) _events.emit('bridge:request', { status: 'ok' });
      res.json({
        success: true,
        provider: providerId,
        content: result.content,
        tool_calls: result.tool_calls,
        session_id: result.session_id,
        // Skutecne pouzity model a rozpad tokenu po slozkach — integrujici
        // aplikace si z toho spocita realnou cenu (kazda slozka ma jinou sazbu)
        // a pozna, kolik usetrila cache. Pole `tokens` zustava jako soucet.
        model: result.model,
        usage: result.usage,
        tokens: result.tokens,
        cost_usd: result.cost_usd,
        permission_mode: result.permission_mode,
        permission_denials: result.permission_denials,
      });
    } catch (e) {
      const lastMsgErr = messages[messages.length - 1]?.content || '';
      const limited = e instanceof UsageLimitError;
      logRequest({
        provider: providerId,
        tokenHash: key.tokenHash,
        keyName: key.name,
        fromIp: req.ip,
        fromIpRaw: req.socket?.remoteAddress || null,
        userAgent: req.headers['user-agent'],
        caUserId: userId || null,
        summary: String(lastMsgErr).slice(0, 200),
        prompt: String(lastMsgErr),
        workdir,
        maxTurns,
        startedAt: t0,
        duration_ms: Date.now() - t0,
        status: limited ? 'usage_limit' : 'error',
        errorCode: limited && started ? 'cut_off' : null,
        error: e.message,
      });
      if (_events) _events.emit('bridge:request', { status: 'error', error: e.message });
      if (limited) {
        return res.status(429).json({ error: e.message, usage_limit: true, provider: providerId, resets_at: e.resetsAt });
      }
      // Chyby CLI obsahuji cesty a nastaveni tohoto pocitace.
      res.status(500).json({ error: shared
        ? tr('The request failed. The owner of the bridge can see details in the access log.', 'Požadavek selhal. Podrobnosti vidí majitel bridge v logu přístupů.')
        : e.message });
    } finally {
      running.set(key.tokenHash, running.get(key.tokenHash) - 1);
      sandbox?.cleanup();
    }
  });

  // ── App: internal (lokalni GUI, jen 127.0.0.1) ────────────────────────
  const gui = express();
  // Bez AIBRIDGE_PANEL_PASSWORD chrani panel jen loopback. Cizi web v prohlizeci by ho jinak
  // mohl ovladat (formular = CSRF, DNS rebinding = cteni tokenu).
  gui.use((req, res, next) => {
    const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
    const origin = req.headers.origin;
    const badOrigin = origin && !local.test(origin.replace(/^https?:\/\//i, ''));
    const badType = req.method === 'POST' && !req.is('application/json');
    if (!local.test(req.headers.host || '') || badOrigin || badType) {
      return res.status(403).json({ error: tr('The panel is only available locally.', 'Panel je dostupný jen lokálně.') });
    }
    next();
  });
  if (panelPassword) {
    const digest = (v) => crypto.createHash('sha256').update(v).digest();
    const expected = digest(panelPassword);
    const wrong = new Map();
    gui.use((req, res, next) => {
      const ip = req.socket.remoteAddress;
      let seen = wrong.get(ip);
      if (seen && Date.now() - seen.since > WINDOW_MS) { wrong.delete(ip); seen = null; }
      if (seen && seen.n >= 20) {
        return res.status(429).json({ error: tr('Too many wrong passwords. Try again later.', 'Příliš mnoho špatných hesel. Zkus to později.') });
      }
      const m = String(req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
      // Jmeno se ignoruje, rozhoduje heslo za prvni dvojteckou.
      const given = m ? Buffer.from(m[1], 'base64').toString('utf8').replace(/^[^:]*:/, '') : '';
      if (m && crypto.timingSafeEqual(digest(given), expected)) return next();
      // Prvni dotaz prohlizece hlavicku nema, ten se nepocita.
      if (m) {
        wrong.set(ip, { since: seen?.since || Date.now(), n: (seen?.n || 0) + 1 });
        try {
          logAccess('auth_failed', { ip, userAgent: req.headers['user-agent'], detail: { path: 'panel', status: 401 } });
        } catch (e) {
          console.warn('[log] failed to write access log:', e.message);
        }
      }
      res.set('WWW-Authenticate', 'Basic realm="AI Bridge", charset="UTF-8"');
      return res.status(401).json({ error: tr('Wrong panel password.', 'Špatné heslo k panelu.') });
    });
  }
  gui.use(express.json());
  gui.use(express.static(path.join(ROOT, 'public')));

  gui.get('/ui', (_req, res) => {
    res.sendFile(path.join(ROOT, 'public', 'index.html'));
  });

  gui.get('/ui/api/state', (_req, res) => {
    res.json({
      version: VERSION,
      config: {
        port: _config.port,
        host: listenHost,
        tls_enabled: _config.tls.enabled,
        token: _config.token,
        allowed_workdirs: _config.allowed_workdirs,
        ca_url: _config.ca_url || '',
        ca_tool_token: _config.ca_tool_token || '',
        default_provider: _config.default_provider,
        enabled_providers: _config.enabled_providers,
        provider_models: _config.provider_models || {},
        codex_sandbox: _config.codex_sandbox,
        gemini_mode: _config.gemini_mode,
        limits: normalizeLimits(_config.limits),
        language: language(),
      },
      keys: publicKeys(_config).map((k, i) => ({ ...k, used_today: requestsToday(keyHashes(_config)[i]) })),
      providers: PROVIDER_IDS.map(id => ({
        id,
        label: PROVIDERS[id].label,
        install: PROVIDERS[id].install,
        available: !!PROVIDERS[id].resolve(),
        usage: snapshot(id),
        blocked: violation(id, normalizeLimits(_config.limits))?.message || null,
      })),
      pending: listPending(),
      approvals: listApprovals(),
      log: getLog().slice(0, 30),
    });
  });

  gui.get('/ui/api/events', (req, res) => {
    res.json(queryEvents(req.query));
  });

  gui.post('/ui/api/approve', (req, res) => {
    const { id, ttl_sec } = req.body || {};
    const ttlNum = Math.max(60, Math.min(7 * 24 * 3600, Number(ttl_sec) || 28800));
    if (id) {
      const p = listPending().find(x => x.id === id);
      if (!p) return res.status(404).json({ error: tr('No such pending request.', 'Čekající žádost neexistuje.') });
      approve(p.tokenHash, ttlNum, 'manual');
      return res.json({ ok: true });
    }
    for (const hash of keyHashes(_config)) approve(hash, ttlNum, 'manual-preauth');
    res.json({ ok: true });
  });

  gui.post('/ui/api/deny', (req, res) => {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: tr('id is missing.', 'Chybí id.') });
    const ok = denyPending(id);
    res.json({ ok });
  });

  gui.post('/ui/api/revoke', (_req, res) => {
    for (const hash of keyHashes(_config)) revoke(hash);
    res.json({ ok: true });
  });

  gui.post('/ui/api/regen-token', (_req, res) => {
    revoke(keyHashes(_config)[0]);
    const newTok = regenerateToken();
    _config.token = newTok;
    res.json({ ok: true, token: newTok });
  });

  const keyError = (code) => ({
    workdir: tr('A read key needs an existing folder.', 'Klíč pro čtení potřebuje existující složku.'),
    expires: tr('The expiry date must be today or later.', 'Datum platnosti musí být dnes nebo později.'),
    daily_limit: tr('Requests per day must be a whole number from 0 to 100000.', 'Dotazů za den musí být celé číslo od 0 do 100000.'),
  }[code] || tr('Unknown key mode.', 'Neznámý režim klíče.'));

  gui.post('/ui/api/keys/create', (req, res) => {
    const body = req.body || {};
    const bad = checkKey(body);
    if (bad) return res.status(400).json({ error: keyError(bad) });
    const limits = parseLimits(body);
    if (limits.error) return res.status(400).json({ error: keyError(limits.error) });
    const { token } = createKey(_config, { ...body, ...limits });
    saveConfig(_config);
    res.json({ ok: true, token });
  });

  gui.post('/ui/api/keys/delete', (req, res) => {
    const hash = deleteKey(_config, req.body?.id);
    if (!hash) return res.status(404).json({ error: tr('No such key.', 'Klíč neexistuje.') });
    revoke(hash);
    saveConfig(_config);
    res.json({ ok: true });
  });

  gui.post('/ui/api/keys/limits', (req, res) => {
    const limits = parseLimits(req.body || {});
    if (limits.error) return res.status(400).json({ error: keyError(limits.error) });
    if (!setKeyLimits(_config, req.body.id, limits)) return res.status(404).json({ error: tr('No such key.', 'Klíč neexistuje.') });
    saveConfig(_config);
    res.json({ ok: true });
  });

  gui.post('/ui/api/keys/main', (req, res) => {
    const { mode, workdir = '', remote, ca } = req.body || {};
    const bad = checkKey({ mode, workdir });
    if (bad) return res.status(400).json({ error: keyError(bad) });
    // Schvaleni platilo pro puvodni rezim.
    if (mode !== _config.token_mode) revoke(keyHashes(_config)[0]);
    Object.assign(_config, { token_mode: mode, token_workdir: workdir, token_remote: !!remote, token_ca: !!ca });
    saveConfig(_config);
    res.json({ ok: true });
  });

  gui.get('/ui/api/remote', async (_req, res) => {
    res.json(await remoteStatus(_config));
  });

  gui.post('/ui/api/remote', async (req, res) => {
    const body = req.body || {};
    try {
      if (!process.env.AIBRIDGE_HOST && (body.listen === '127.0.0.1' || body.listen === '0.0.0.0')) {
        _config.host = body.listen;
        saveConfig(_config);
      }
      if (CLOUDFLARE_MODES.includes(body.cloudflare)) {
        const token = String(body.cloudflare_token || '').trim() || _config.remote?.cloudflare_token || '';
        _config.remote = { ..._config.remote, cloudflare: body.cloudflare, cloudflare_token: token };
        saveConfig(_config);
        startCloudflare(_config);
      }
      if (typeof body.tailscale === 'boolean') {
        await setTailscale(_config, body.tailscale);
        saveConfig(_config);
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  gui.post('/ui/api/refresh-usage', async (req, res) => {
    const provider = PROVIDERS[req.body?.provider];
    if (!provider) return res.status(400).json({ error: tr('Unknown provider.', 'Neznámý poskytovatel.') });
    await refresh(provider, { maxAgeMs: 0 });
    res.json({ ok: true, usage: snapshot(provider.id) });
  });

  gui.post('/ui/api/save-config', (req, res) => {
    const body = req.body || {};
    if (Array.isArray(body.allowed_workdirs)) {
      _config.allowed_workdirs = body.allowed_workdirs.filter(x => typeof x === 'string' && x.trim() !== '');
    }
    if (typeof body.port === 'number' && body.port > 0 && body.port < 65536) {
      _config.port = body.port;
    }
    if (body.tls && typeof body.tls === 'object') {
      _config.tls.enabled = !!body.tls.enabled;
      if (typeof body.tls.cert === 'string') _config.tls.cert = body.tls.cert;
      if (typeof body.tls.key === 'string')  _config.tls.key  = body.tls.key;
    }
    // CA endpoint pro MCP tools - propojeni Claude Code s CA AiTools.
    if (typeof body.ca_url === 'string') {
      _config.ca_url = body.ca_url.trim().replace(/\/+$/, '');
    }
    if (typeof body.ca_tool_token === 'string') {
      _config.ca_tool_token = body.ca_tool_token.trim();
    }
    if (Array.isArray(body.enabled_providers)) {
      const list = body.enabled_providers.filter(id => PROVIDER_IDS.includes(id));
      if (list.length) _config.enabled_providers = list;
    }
    if (PROVIDER_IDS.includes(body.default_provider)) _config.default_provider = body.default_provider;
    // Vychozi poskytovatel musi byt vzdy mezi povolenymi.
    if (!_config.enabled_providers.includes(_config.default_provider)) {
      _config.default_provider = _config.enabled_providers[0];
    }
    if (body.provider_models && typeof body.provider_models === 'object') {
      _config.provider_models = Object.fromEntries(PROVIDER_IDS
        .map(id => [id, String(body.provider_models[id] || '').trim()])
        .filter(([, m]) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(m)));
    }
    if (CODEX_SANDBOXES.includes(body.codex_sandbox)) _config.codex_sandbox = body.codex_sandbox;
    if (GEMINI_MODES.includes(body.gemini_mode)) _config.gemini_mode = body.gemini_mode;
    if (body.limits && typeof body.limits === 'object') _config.limits = normalizeLimits(body.limits);
    if (LANGUAGES.includes(body.language)) {
      _config.language = body.language;
      setLanguage(body.language);
      _events?.emit('bridge:language');
    }
    saveConfig(_config);
    res.json({ ok: true, restart_required: false }); // CA zmeny nevyzaduji restart - aplikuji se per request
  });

  // ── Boot ────────────────────────────────────────────────────────────
  const guiPort = (_config.port || 7777) + 1;

  await new Promise((resolve, reject) => {
    if (_config.tls.enabled && _config.tls.cert && _config.tls.key) {
      try {
        const opts = {
          cert: fs.readFileSync(_config.tls.cert),
          key:  fs.readFileSync(_config.tls.key),
        };
        extServer = https.createServer(opts, ext);
      } catch (e) {
        console.error('[bridge] TLS error, falling back to HTTP:', e.message);
        extServer = http.createServer(ext);
      }
    } else {
      extServer = http.createServer(ext);
    }
    extServer.once('error', reject);
    extServer.listen(_config.port, listenHost, () => {
      console.log(`[bridge] external on ${listenHost}:${_config.port}`);
      resolve();
    });
  });

  await new Promise((resolve, reject) => {
    guiServer = http.createServer(gui);
    guiServer.once('error', reject);
    guiServer.listen(guiPort, guiHost, () => {
      console.log(`[bridge] GUI on http://127.0.0.1:${guiPort}/ui`);
      resolve();
    });
  });

  startCloudflare(_config);

  return {
    extPort: _config.port,
    guiPort,
    token: _config.token,
    tlsEnabled: _config.tls.enabled,
  };
}

export async function stopServer() {
  killAll();
  stopCloudflare();
  const closeOne = (s) => new Promise(r => s ? s.close(() => r()) : r());
  await Promise.all([closeOne(extServer), closeOne(guiServer)]);
  extServer = null;
  guiServer = null;
}

export function isRunning() {
  return !!(extServer && guiServer);
}

// CLI mode — pokud spousteni napriko `node src/server.js`.
const isMainEntry = import.meta.url === url.pathToFileURL(process.argv[1] || '').href;
if (isMainEntry) {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => { killAll(); stopCloudflare(); process.exit(0); });
  }
  startServer().catch(e => {
    console.error('[bridge] start failed:', e.message);
    process.exit(1);
  });
}
