/** Cely bridge pres HTTP s falesnymi CLI: poskytovatele, limity, ochrana panelu. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aibridge-test-'));
const work = path.join(dir, 'work');
fs.mkdirSync(work);
const fake = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url));
const pctFile = path.join(dir, 'pct');
const PORT = 17877;

Object.assign(process.env, {
  AIBRIDGE_DATA_DIR: dir,
  AIBRIDGE_LANG: 'en',
  CLAUDE_CODE_PATH: fake,
  CODEX_PATH: fake,
  AGY_PATH: fake,
  FAKE_PCT_FILE: pctFile,
});
fs.writeFileSync(path.join(dir, 'bridge-config.json'), JSON.stringify({
  port: PORT, host: '127.0.0.1', token: 'test-token', allowed_workdirs: [work],
  enabled_providers: ['claude', 'codex', 'gemini'], limits: { share_pct: 30, stop_pct: 85 },
}));

let server;
let usage;

const gui = (p, body, headers = {}) => fetch(`http://127.0.0.1:${PORT + 1}${p}`, {
  method: body ? 'POST' : 'GET',
  headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
  body: body ? JSON.stringify(body) : undefined,
});

async function chat(extra = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'ahoj' }], workdir: work, ...extra }),
  });
  return { status: r.status, body: await r.json() };
}

/** Novy limit "okna", aby se testy neovlivnovaly. */
async function setUsage(pct, limits = {}) {
  await usage.settled();
  fs.writeFileSync(pctFile, String(pct));
  const { run, ensureDb } = { run: (await import('../src/db/index.js')).run, ensureDb: (await import('../src/state.js')).ensureDb };
  ensureDb();
  run("DELETE FROM meta WHERE key LIKE 'usage:%'");
  await gui('/ui/api/save-config', { limits: { share_pct: 30, stop_pct: 85, ...limits } });
}

before(async () => {
  fs.writeFileSync(pctFile, '10');
  server = await import('../src/server.js');
  usage = await import('../src/usage.js');
  await server.startServer();
  await gui('/ui/api/approve', { ttl_sec: 600 });
});

after(async () => {
  await usage.settled();
  await server.stopServer();
  (await import('../src/db/index.js')).closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('claude je vychozi poskytovatel', async () => {
  const { status, body } = await chat();
  assert.equal(status, 200, body.error);
  assert.equal(body.provider, 'claude');
  assert.equal(body.content, 'claude: ahoj');
  assert.equal(body.session_id, 'sess-1');
  assert.equal(body.tokens, 7);
});

test('codex: odpoved, nastroje, tokeny bez cache navic', async () => {
  const { status, body } = await chat({ provider: 'codex' });
  assert.equal(status, 200, body.error);
  assert.equal(body.content, 'codex: ahoj');
  assert.equal(body.session_id, 'thread-1');
  assert.equal(body.tool_calls[0].name, 'command_execution');
  assert.deepEqual(body.usage, { input: 60, output: 5, cache_creation: 0, cache_read: 40, total: 105 });
});

test('gemini: odpoved a nastroje', async () => {
  const { status, body } = await chat({ provider: 'gemini' });
  assert.equal(status, 200, body.error);
  assert.equal(body.content, 'gemini: ahoj');
  assert.equal(body.tool_calls[0].name, 'view_file');
  assert.equal(body.usage.output, 3);
});

test('nepodporovane funkce se odmitnou, ne ignoruji', async () => {
  assert.equal((await chat({ provider: 'codex', tools: ['Read'] })).status, 400);
  assert.equal((await chat({ provider: 'gemini', system_mode: 'replace' })).status, 400);
  assert.equal((await chat({ provider: 'mistral' })).status, 400);
  assert.equal((await chat({ session_id: 'x & calc' })).status, 400);
  assert.equal((await chat({ workdir: os.tmpdir() })).status, 403);
});

test('zakazany poskytovatel vraci 403', async () => {
  await gui('/ui/api/save-config', { enabled_providers: ['claude'] });
  assert.equal((await chat({ provider: 'codex' })).status, 403);
  await gui('/ui/api/save-config', { enabled_providers: ['claude', 'codex', 'gemini'] });
});

for (const provider of ['claude', 'codex', 'gemini']) {
  test(`${provider}: nad stop prahem se nespusti`, async () => {
    await setUsage(90);
    const { status, body } = await chat({ provider });
    assert.equal(status, 429, JSON.stringify(body));
    assert.equal(body.usage_limit, true);
  });
}

test('podil bridge: po vycerpani dalsi pozadavek neprojde', async () => {
  await setUsage(10, { share_pct: 15 });
  process.env.FAKE_STEP = '20';
  // Prekroceni behem behu -> beh se ukonci s 429.
  const first = await chat();
  assert.equal(first.status, 429, JSON.stringify(first.body));
  assert.match(first.body.error, /Bridge has already used 20 %/);
  assert.equal((await chat()).status, 429);
  delete process.env.FAKE_STEP;
});

test('bezici proces se pri prekroceni ukonci hned', async () => {
  await setUsage(10, { share_pct: 5 });
  Object.assign(process.env, { FAKE_STEP: '10', FAKE_HANG: '1' });
  const t0 = Date.now();
  assert.equal((await chat()).status, 429);
  assert.ok(Date.now() - t0 < 30_000);
  delete process.env.FAKE_STEP;
  delete process.env.FAKE_HANG;
});

test('spotreba nahlasena az po dobehnuti se bridge zapocita', async () => {
  await setUsage(10);
  Object.assign(process.env, { FAKE_STEP: '7', FAKE_LATE: '1' });
  assert.equal((await chat()).status, 200);
  await usage.settled();
  assert.equal(usage.snapshot('claude').bridge_pct, 7);
  delete process.env.FAKE_STEP;
  delete process.env.FAKE_LATE;
});

test('bez workdir bezi v povolene slozce', async () => {
  await setUsage(10);
  assert.equal((await chat({ workdir: '' })).status, 200);
  assert.equal((await chat({ workdir: '', tools: ['Read'] })).status, 400);
});

test('vypnuta ochrana nic neblokuje', async () => {
  await setUsage(99, { enabled: false });
  assert.equal((await chat()).status, 200);
});

test('narust mimo beh bridge se do jeho podilu nepocita', async () => {
  await setUsage(10);
  const win = (pct) => ({ session: { pct, resetsAt: Date.now() + 3600_000 } });
  usage.observe('claude', win(10));
  usage.observe('claude', win(50));
  assert.equal(usage.snapshot('claude').bridge_pct, 0);
});

test('log pristupu zachyti i odmitnute pokusy a filtruje', async () => {
  const base = `http://127.0.0.1:${PORT}`;
  await fetch(base + '/api/ping', { headers: { Authorization: 'Bearer spatny-token', 'User-Agent': 'utocnik/1.0' } });
  await fetch(base + '/api/ping', { headers: { Authorization: 'Bearer test-token' } });
  const log = async (q) => (await gui('/ui/api/events?' + new URLSearchParams(q))).json();

  const failed = await log({ kind: 'auth_failed' });
  assert.equal(failed.total, 1);
  assert.equal(failed.rows[0].result, 'blocked');
  assert.equal(failed.rows[0].user_agent, 'utocnik/1.0');
  assert.ok(!JSON.stringify(failed).includes('spatny-token'), 'token nesmi byt v logu');
  assert.equal((await log({ kind: 'ping' })).total, 1);
  assert.equal((await log({ q: 'utocnik' })).total, 1);
  await chat({ messages: [{ role: 'user', content: 'Úkol č. 1' }] });
  assert.equal((await log({ q: 'úkol Č' })).total, 1);
  assert.ok((await log({ kind: 'request', provider: 'codex' })).rows.every(r => r.provider === 'codex'));
  assert.equal((await log({ from: Date.now() + 60_000 })).total, 0);
  assert.equal((await log({ q: "' OR 1=1 --" })).total, 0);
  const page = await log({ size: 2, page: 2 });
  assert.equal(page.rows.length, 2);
  assert.equal(page.page, 2);
});

test('panel odmitne cizi web', async () => {
  const form = await fetch(`http://127.0.0.1:${PORT + 1}/ui/api/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1',
  });
  assert.equal(form.status, 403);
  assert.equal((await gui('/ui/api/revoke', {}, { Origin: 'https://evil.example' })).status, 403);
  const rebind = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: PORT + 1, path: '/ui/api/state', headers: { Host: 'evil.example' } }, resolve);
  });
  rebind.resume();
  assert.equal(rebind.statusCode, 403);
});
