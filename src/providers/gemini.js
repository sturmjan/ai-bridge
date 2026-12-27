/**
 * Poskytovatel Google Gemini pres Antigravity CLI (`agy`).
 *
 * Gemini CLI prestalo 18. 6. 2026 obsluhovat osobni ucty, nahradilo ho `agy`.
 * Format: https://antigravity.google/docs/cli/headless
 */
import { tr } from '../i18n.js';
import { findExecutable, spawnCli, readNdjson } from '../cli.js';
import {
  flattenMessages, withSystem, assertWorkdir, parseMaybeJson, toolCall, usageTotals,
} from './common.js';

export const GEMINI_MODES = ['plan', 'accept-edits', 'full'];

const resolve = () => findExecutable('agy', 'AGY_PATH');

/**
 * Kvota uctu z `agy -p /usage`. Potrebuje agy 1.1.11+; starsi verze by
 * "/usage" poslala modelu jako otazku, proto verzi nejdriv overime.
 */
async function probe() {
  const bin = resolve();
  if (!bin) return null;
  const output = async (args) => {
    const proc = spawnCli(bin, args);
    let out = '';
    proc.stdout.on('data', (c) => { out += c; });
    await readNdjson(proc, () => {}, { timeoutMs: 45_000 });
    return out;
  };
  const [major, minor, patch] = (await output(['--version'])).match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) || [0, 0, 0];
  if (major < 1 || (major === 1 && (minor < 1 || (minor === 1 && patch < 11)))) return null;
  const raw = await output(['-p', '/usage', '--output-format', 'json']);
  return parseQuota(parseMaybeJson(raw.slice(raw.indexOf('{'))));
}

/**
 * Z odpovedi /usage vybere nejvic vycerpany kratky a tydenni limit.
 * Schema neni oficialne popsane, proto se hleda rekurzivne kazdy objekt
 * s `remaining_fraction`; okno se pozna z nazvu nebo doby do obnovy.
 */
export function parseQuota(data) {
  // Ucet muze mit vic skupin modelu; poskytovatel "gemini" sleduje tu svou.
  const own = data?.command?.data?.groups?.filter(g => /gemini/i.test(g.name || ''));
  const source = own?.length ? own : data;
  const found = [];
  const walk = (node, label) => {
    if (!node || typeof node !== 'object') return;
    const name = [label, node.name, node.display_name, node.window, node.title, node.id]
      .filter(x => typeof x === 'string').join(' ');
    const rem = node.remaining_fraction ?? node.remainingFraction;
    if (typeof rem === 'number') {
      const reset = node.reset_time ?? node.resetTime;
      const resetsAt = reset ? Date.parse(reset) || null : null;
      const weekly = /week|7\s?d|tyden/i.test(name)
        || (!/5\s?h|five|hour|session/i.test(name) && resetsAt !== null && resetsAt - Date.now() > 24 * 3600_000);
      found.push({ pct: Math.max(0, Math.min(100, (1 - rem) * 100)), resetsAt, weekly });
    }
    for (const [k, v] of Object.entries(node)) walk(v, `${name} ${k}`);
  };
  walk(source, '');
  const worst = (weekly) => {
    const list = found.filter(f => f.weekly === weekly).sort((a, b) => b.pct - a.pct);
    return list.length ? { pct: list[0].pct, resetsAt: list[0].resetsAt } : null;
  };
  if (!found.length) return null;
  const short = worst(false);
  const long = worst(true);
  // Osobni ucet muze mit jen tydenni okno: pak je to to nejkratsi, co existuje,
  // a plati pro nej i strop podilu bridge.
  return short ? { session: short, weekly: long } : { session: { ...long, minutes: 7 * 24 * 60 }, weekly: null };
}

async function run({ messages, workdir, sessionId = null, model = null, sandbox = 'accept-edits', signal }) {
  const bin = resolve();
  if (!bin) throw new Error(tr('Antigravity CLI (agy) not found. See https://antigravity.google/docs/cli and run `agy` to sign in.', 'Antigravity CLI (agy) nenalezeno. Viz https://antigravity.google/docs/cli a spusť `agy` pro přihlášení.'));
  assertWorkdir(workdir);

  const { system, prompt } = flattenMessages(messages);
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--print-timeout', '30m'];
  if (sandbox === 'full') args.push('--dangerously-skip-permissions');
  else args.push('--mode', sandbox);
  if (model) args.push('--model', model);
  if (sessionId) args.push('--conversation', sessionId);

  const toolCalls = [];
  let text = '';
  let result = null;
  let session = sessionId;
  let usedModel = model;

  const input = JSON.stringify({ event: 'user', message: { content: withSystem(system, prompt) } }) + '\n';
  const proc = spawnCli(bin, args, { cwd: workdir || process.cwd(), input });
  const { code, stderr } = await readNdjson(proc, (msg) => {
    if (msg.event === 'init') {
      session = msg.conversation_id || session;
      usedModel = msg.init?.model || usedModel;
    } else if (msg.event === 'step_update') {
      const s = msg.step_update || {};
      if (s.step_type === 'agent_response' && s.text_delta) text += s.text_delta;
      if (s.step_type === 'tool') {
        const id = `step_${s.step_index}`;
        let tc = toolCalls.find(t => t.id === id);
        if (!tc) toolCalls.push(tc = toolCall(id, s.tool_info?.name || s.tool_name || 'tool', s.tool_info?.parameters));
        if (s.state === 'DONE') {
          const out = s.tool_info?.output ?? s.tool_info?.error?.message ?? null;
          tc.result = typeof out === 'string' ? parseMaybeJson(out) : out;
          tc.is_error = !!s.tool_info?.error;
          tc.duration_ms = Date.now() - tc.started_at;
        }
      }
    } else if (msg.event === 'result') {
      result = msg.result || {};
      session = result.conversation_id || session;
    }
  }, { signal });

  if (!result || result.status !== 'SUCCESS') {
    const hint = /not logged into/i.test(stderr) || result?.num_turns === 1 && !result?.usage?.total_tokens
      ? tr(' Check that you are signed in: run `agy` in a terminal.', ' Zkontroluj přihlášení: spusť `agy` v terminálu.') : '';
    throw new Error((result?.error || tr(`agy exited with code ${code}.`, `agy skončil s exit code ${code}.`) + ' ' + stderr.slice(-500)) + hint);
  }

  const u = result.usage || {};
  return {
    content: String(result.response || text).trim(),
    tool_calls: toolCalls,
    session_id: session,
    model: usedModel,
    usage: usageTotals({
      input: u.input_tokens || 0,
      output: (u.output_tokens || 0) + (u.thinking_tokens || 0),
      cache_read: u.cache_read_tokens || 0,
    }),
    duration_ms: result.duration_seconds ? Math.round(result.duration_seconds * 1000) : null,
    cost_usd: null,
    permission_mode: sandbox,
    permission_denials: [],
  };
}

export default {
  id: 'gemini',
  label: 'Google Gemini (agy)',
  get install() { return tr('https://antigravity.google/docs/cli, then run `agy` and sign in', 'https://antigravity.google/docs/cli, pak spustit `agy` a přihlásit se'); },
  features: ['resume'],
  freeProbe: true,
  resolve,
  probe,
  run,
};
