/**
 * Poskytovatel OpenAI Codex: `codex exec --json`, limity pres `codex app-server`.
 * Overeno na codex-cli 0.180.0.
 */
import { tr } from '../i18n.js';
import { findExecutable, spawnCli, readNdjson, killTree, nodeEnv } from '../cli.js';
import {
  MCP_SERVER_KEY, MCP_TOOL_PREFIX, MCP_SCRIPT, flattenMessages, withSystem, assertWorkdir,
  caEnv, parseMaybeJson, toolCall, usageTotals,
} from './common.js';

export const CODEX_SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];

const resolve = () => findExecutable('codex', 'CODEX_PATH');

/** TOML hodnota pro `-c klic=hodnota` (JSON retezce a pole jsou platny TOML). */
const toml = (v) => JSON.stringify(v);

function buildArgs({ sessionId, model, sandbox, mcpEnv }) {
  const args = ['exec'];
  if (sessionId) args.push('resume');
  args.push(
    '--json', '--skip-git-repo-check',
    // Osobni config.toml (pluginy, computer-use, MCP) se do bridge nenacita.
    '--ignore-user-config',
    '-c', `approval_policy=${toml('never')}`,
    // `resume` nezna --sandbox, pres -c funguje v obou pripadech.
    '-c', `sandbox_mode=${toml(sandbox)}`,
  );
  // Bez user configu Codex na Windows nema zadny sandbox a zamita kazdy prikaz.
  if (process.platform === 'win32') args.push('-c', `windows.sandbox=${toml('unelevated')}`);
  if (model) args.push('-m', model);
  if (mcpEnv) {
    const key = `mcp_servers.${MCP_SERVER_KEY}`;
    args.push(
      '-c', `${key}.command=${toml(process.execPath)}`,
      '-c', `${key}.args=${toml([MCP_SCRIPT])}`,
      // Jen JMENA promennych, aby token nebyl videt v seznamu procesu.
      '-c', `${key}.env_vars=${toml([...Object.keys(mcpEnv), ...Object.keys(nodeEnv())])}`,
      '-c', `${key}.default_tools_approval_mode=${toml('approve')}`,
    );
  }
  if (sessionId) args.push(sessionId);
  args.push('-');
  return args;
}

/** Limity uctu. Nestoji zadne tokeny. */
async function probe() {
  const bin = resolve();
  if (!bin) return null;
  const proc = spawnCli(bin, ['app-server'], { keepStdin: true });
  const send = (o) => proc.stdin.write(JSON.stringify(o) + '\n');
  let limits = null;
  const done = readNdjson(proc, (msg) => {
    if (msg.id === 1) {
      send({ method: 'initialized' });
      send({ id: 2, method: 'account/rateLimits/read' });
    } else if (msg.id === 2) {
      limits = msg.result?.rateLimits || null;
      killTree(proc);
    }
  }, { timeoutMs: 30_000 });
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-bridge', version: '1.0.0' } } });
  await done;
  if (!limits) return null;
  const one = (w) => (w && typeof w.usedPercent === 'number'
    ? { pct: w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null, minutes: w.windowDurationMins || null }
    : null);
  // primary = kratsi okno (u placenych tarifu 5 h), secondary = tydenni.
  return { session: one(limits.primary), weekly: one(limits.secondary) };
}

async function run({
  messages, workdir, sessionId = null, model = null, ca = {}, sandbox = 'workspace-write', signal,
}) {
  const bin = resolve();
  if (!bin) throw new Error(tr('Codex CLI not found. Install it: npm i -g @openai/codex and run `codex login`.', 'Codex CLI nenalezeno. Nainstaluj: npm i -g @openai/codex a spusť `codex login`.'));
  assertWorkdir(workdir);

  const { system, prompt } = flattenMessages(messages);
  const mcpEnv = caEnv(ca);
  const toolCalls = [];
  const texts = [];
  let session = sessionId;
  let usage = {};
  let error = null;
  let completed = false;

  const proc = spawnCli(bin, buildArgs({ sessionId, model, sandbox, mcpEnv }), {
    cwd: workdir || process.cwd(),
    env: mcpEnv ? { ...mcpEnv, ...nodeEnv() } : {},
    input: withSystem(system, prompt),
  });

  const { code, stderr } = await readNdjson(proc, (msg) => {
    const item = msg.item;
    if (msg.type === 'thread.started') {
      session = msg.thread_id || session;
    } else if (msg.type === 'item.started' || msg.type === 'item.completed') {
      if (item.type === 'agent_message') {
        if (msg.type === 'item.completed') texts.push(item.text || '');
        return;
      }
      if (item.type === 'reasoning' || item.type === 'error') return;
      let tc = toolCalls.find(t => t.id === item.id);
      if (!tc) {
        const isMcp = item.type === 'mcp_tool_call';
        const name = isMcp
          ? (item.server === MCP_SERVER_KEY ? MCP_TOOL_PREFIX + item.tool : `mcp__${item.server}__${item.tool}`)
          : item.type;
        tc = toolCall(item.id, item.type === 'tool_call' && item.tool ? item.tool : name, isMcp ? item.arguments : (item.command ? { command: item.command } : item));
        toolCalls.push(tc);
      }
      if (msg.type === 'item.completed') {
        const output = item.aggregated_output ?? item.result?.content?.map(c => c.text || '').join('') ?? item.error?.message ?? null;
        tc.result = output == null ? null : parseMaybeJson(output);
        tc.is_error = item.status === 'failed' || item.status === 'declined' || !!item.error;
        tc.duration_ms = Date.now() - tc.started_at;
      }
    } else if (msg.type === 'turn.completed') {
      completed = true;
      usage = msg.usage || {};
    } else if (msg.type === 'turn.failed') {
      error = msg.error?.message || tr('Codex ended with an error.', 'Codex skončil chybou.');
    } else if (msg.type === 'error') {
      // Prubezne chyby (reconnect) nejsou konec; rozhodne turn.failed / exit code.
      error = error || msg.message;
    }
  }, { signal });

  if (!completed) {
    throw new Error(error || tr(`Codex CLI exited with code ${code}.`, `Codex CLI skončil s exit code ${code}.`) + (stderr ? '\nstderr: ' + stderr.slice(-500) : ''));
  }

  const cached = usage.cached_input_tokens || 0;
  return {
    content: (texts[texts.length - 1] || '').trim(),
    tool_calls: toolCalls,
    session_id: session,
    model,
    usage: usageTotals({
      input: Math.max(0, (usage.input_tokens || 0) - cached),
      output: usage.output_tokens || 0,
      cache_creation: usage.cache_write_input_tokens || 0,
      cache_read: cached,
    }),
    duration_ms: null,
    cost_usd: null,
    permission_mode: sandbox,
    permission_denials: [],
  };
}

export default {
  id: 'codex',
  label: 'OpenAI Codex',
  install: 'npm i -g @openai/codex && codex login',
  features: ['resume', 'ca_tools'],
  freeProbe: true,
  resolve,
  probe,
  run,
};
