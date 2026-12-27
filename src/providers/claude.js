/**
 * Poskytovatel Claude Code: `claude --print --output-format stream-json`.
 *
 * Claude Agent SDK zamerne nepouzivame (na Windows padal na `spawn EINVAL`),
 * CLI spoustime sami a prompt posilame pres stdin.
 */
import { tr } from '../i18n.js';
import { writeFileSync, readFileSync } from 'node:fs';
import { USER_DATA_DIR } from '../config.js';
import path from 'node:path';
import { findExecutable, spawnCli, readNdjson, nodeEnv } from '../cli.js';
import {
  MCP_SERVER_KEY, MCP_TOOL_PREFIX, MCP_SCRIPT, flattenMessages, withSystem, assertWorkdir,
  tempDir, caEnv, parseMaybeJson, toolCall, usageTotals,
} from './common.js';

/**
 * Nastroje, ktere smi klient vyzadat v omezenem rezimu (`tools` v requestu).
 * Jen cteni souboru — zadny nastroj, ktery spousti kod, zapisuje nebo jde na sit.
 */
export const RESTRICTED_TOOL_WHITELIST = ['Read', 'Glob', 'Grep'];

/** Pojistka navic k --tools/--restricted: explicitni deny ma prednost pred allow. */
const RESTRICTED_DENY = [
  'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch',
  'Agent', 'Task', 'Skill', 'Workflow', 'Monitor',
];

/**
 * Argumenty pro omezeny rezim. Overeno na CLI 2.1.283:
 *  --restricted        odebere nastroje spoustejici kod, ignoruje user/project/local
 *                      settings, omezi souborove nastroje na cwd a odmitne bypassPermissions
 *  --strict-mcp-config bez --mcp-config = zadne MCP servery
 *  --tools             jedine dostupne vestavene nastroje
 *  dontAsk + --permission-prompts none  co neni predem povolene, je zamitnute
 */
function restrictedArgs(tools) {
  return [
    '--restricted',
    '--strict-mcp-config',
    '--tools', tools.join(','),
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--disallowedTools', RESTRICTED_DENY.join(','),
    '--no-session-persistence',
  ];
}

/** Z `rate_limit_event` udela jednotny tvar mereni. */
function readRateLimit(msg) {
  const w = msg.rate_limit_info?.unifiedWindows;
  if (!w) return null;
  const one = (x) => (x && typeof x.utilization === 'number'
    ? { pct: x.utilization * 100, resetsAt: x.resetsAt ? x.resetsAt * 1000 : null }
    : null);
  return { session: one(w.five_hour), weekly: one(w.seven_day) };
}

const resolve = () => findExecutable('claude', 'CLAUDE_CODE_PATH');

/**
 * CLI samo pridava do kontextu e-mail prihlaseneho uctu. Kdyz majitel ulozi
 * token z `claude setup-token` do souboru `claude-shared-token` v datove slozce,
 * sdilene klice bezi s oddelenym nastavenim a timto tokenem.
 */
function sharedEnv() {
  const env = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' };
  try {
    const token = readFileSync(path.join(USER_DATA_DIR, 'claude-shared-token'), 'utf8').trim();
    if (token) Object.assign(env, { CLAUDE_CODE_OAUTH_TOKEN: token, CLAUDE_CONFIG_DIR: path.join(USER_DATA_DIR, 'claude-shared') });
  } catch { /* soubor neni */ }
  return env;
}

/**
 * Zjisti aktualni vytizeni limitu miniaturnim dotazem (~700 tokenu na Haiku).
 * Jina cesta, jak se k cislu dostat bez cteni prihlasovacich udaju, neni.
 */
async function probe() {
  const bin = resolve();
  if (!bin) return null;
  const proc = spawnCli(bin, [
    '--print', '--output-format', 'stream-json', '--verbose', '--max-turns', '1',
    '--model', 'haiku', '--tools', '', '--strict-mcp-config', '--system-prompt', 'Reply with 1.',
    '--no-session-persistence', '--setting-sources', '',
  ], { input: '1' });
  let reading = null;
  await readNdjson(proc, (msg) => {
    if (msg.type === 'rate_limit_event') reading = readRateLimit(msg) || reading;
  }, { timeoutMs: 60_000 });
  return reading;
}

async function run({
  messages, workdir, maxTurns = 8, sessionId = null, model = null, ca = {},
  restrictedTools = null, systemMode = 'prefix', shared = false, onUsage, signal,
}) {
  const bin = resolve();
  if (!bin) throw new Error(tr('Claude CLI not found. Install it: npm i -g @anthropic-ai/claude-code', 'Claude CLI nenalezeno. Nainstaluj: npm i -g @anthropic-ai/claude-code'));
  assertWorkdir(workdir);

  const restricted = Array.isArray(restrictedTools);
  const { system, prompt } = flattenMessages(messages);
  const args = [
    '--print', '--output-format', 'stream-json', '--verbose',
    '--max-turns', String(maxTurns),
    // Bez `tools` v requestu puvodni chovani pro CA (bypassPermissions).
    ...(restricted ? restrictedArgs(restrictedTools) : ['--permission-mode', 'bypassPermissions']),
  ];
  if (sessionId) args.push('--resume', sessionId);
  if (model) args.push('--model', model);

  const tmp = tempDir('aibridge-claude-');
  try {
    // shared = klic pro nekoho jineho: zadne CLAUDE.md a pokud to jde, oddelene prihlaseni.
    let env = shared ? sharedEnv() : {};
    const mcpEnv = caEnv(ca);
    if (mcpEnv) {
      const cfgPath = path.join(tmp.dir, '.mcp.json');
      writeFileSync(cfgPath, JSON.stringify({
        mcpServers: {
          [MCP_SERVER_KEY]: { command: process.execPath, args: [MCP_SCRIPT], env: { ...mcpEnv, ...nodeEnv() } },
        },
      }, null, 2), 'utf8');
      args.push('--mcp-config', cfgPath, '--allowedTools', `${MCP_TOOL_PREFIX}*`);
      env = { ...env, ...mcpEnv };
    }

    // `replace`: system prompt ze souboru NAHRADI vychozi osobnost Claude Code.
    // Sdileny klic nedostane vychozi system prompt Claude Code (popisuje tento pocitac).
    const replace = shared || (systemMode === 'replace' && system);
    let input = withSystem(system, prompt);
    if (replace) {
      const file = path.join(tmp.dir, 'system.txt');
      writeFileSync(file, system || 'You are a helpful assistant.', 'utf8');
      args.push('--system-prompt-file', file);
      input = prompt;
    }

    const toolCalls = [];
    let content = '';
    let result = null;
    let session = null;
    let usedModel = null;

    const proc = spawnCli(bin, args, { cwd: workdir || process.cwd(), env, input });
    const { code, stderr } = await readNdjson(proc, (msg) => {
      if (msg.type === 'rate_limit_event') {
        const reading = readRateLimit(msg);
        if (reading) onUsage?.(reading);
      } else if (msg.type === 'system' && msg.subtype === 'init') {
        session = msg.session_id || session;
        usedModel = msg.model || usedModel;
      } else if (msg.type === 'assistant') {
        usedModel = msg.message?.model || usedModel;
        for (const b of msg.message?.content || []) {
          if (b.type === 'text') content += b.text;
          else if (b.type === 'tool_use') toolCalls.push(toolCall(b.id, b.name || '', b.input));
        }
      } else if (msg.type === 'user') {
        for (const b of Array.isArray(msg.message?.content) ? msg.message.content : []) {
          if (b.type !== 'tool_result') continue;
          const tc = toolCalls.find(t => t.id === b.tool_use_id);
          if (!tc) continue;
          const text = typeof b.content === 'string' ? b.content
            : Array.isArray(b.content) ? b.content.map(c => (typeof c === 'string' ? c : (c?.text || ''))).join('')
            : JSON.stringify(b.content);
          tc.result = parseMaybeJson(text);
          tc.duration_ms = Date.now() - tc.started_at;
          tc.is_error = b.is_error === true;
        }
      } else if (msg.type === 'result') {
        result = msg;
        session = msg.session_id || session;
        if (typeof msg.result === 'string' && msg.result.trim()) content = msg.result;
      }
    }, { signal });

    if (!result && code !== 0) {
      throw new Error(tr(`Claude CLI exited with code ${code}.`, `Claude CLI skončil s exit code ${code}.`) + (stderr ? '\nstderr: ' + stderr.slice(0, 500) : ''));
    }
    if (result?.is_error) throw new Error(result.error || result.result || tr('Claude Code ended with an error.', 'Claude Code skončil chybou.'));

    const raw = result?.usage || {};
    return {
      content: content.trim(),
      tool_calls: toolCalls,
      session_id: session,
      model: usedModel,
      usage: usageTotals({
        input: raw.input_tokens || 0,
        output: raw.output_tokens || 0,
        cache_creation: raw.cache_creation_input_tokens || 0,
        cache_read: raw.cache_read_input_tokens || 0,
      }),
      duration_ms: result?.duration_ms || null,
      cost_usd: result?.total_cost_usd || null,
      permission_mode: restricted ? 'restricted' : 'bypassPermissions',
      permission_denials: (result?.permission_denials || []).map(d => ({ tool: d.tool_name, input: d.tool_input })),
    };
  } finally {
    tmp.cleanup();
  }
}

export default {
  id: 'claude',
  label: 'Claude Code',
  install: 'npm i -g @anthropic-ai/claude-code',
  features: ['resume', 'restricted_tools', 'system_replace', 'ca_tools', 'max_turns'],
  /** Mereni limitu stoji tokeny, takze se behem behu neopakuje (CLI ho posila samo). */
  freeProbe: false,
  resolve,
  probe,
  run,
};
