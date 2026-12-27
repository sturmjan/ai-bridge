/** Pomocne funkce sdilene adaptery poskytovatelu. */
import { existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import url from 'node:url';
import { tr } from '../i18n.js';

export const MCP_SERVER_KEY = 'centrani';
export const MCP_TOOL_PREFIX = `mcp__${MCP_SERVER_KEY}__`;
export const MCP_SCRIPT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'mcp-tools.js');

/** Zplosteni zprav z klienta na system prompt + jeden uzivatelsky prompt. */
export function flattenMessages(messages) {
  const sysParts = [];
  const convo = [];
  for (const m of messages || []) {
    if (m.role === 'system') {
      sysParts.push(String(m.content || ''));
    } else if (m.role === 'tool') {
      convo.push(`<tool_result>${String(m.content || '')}</tool_result>`);
    } else {
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      convo.push(`<${role}>${String(m.content || '')}</${role}>`);
    }
  }
  const last = (convo[convo.length - 1] || '<user></user>').replace(/^<user>|<\/user>$/g, '');
  const history = convo.slice(0, -1).join('\n');
  return {
    system: sysParts.join('\n\n'),
    prompt: history ? `Previous conversation:\n${history}\n\nCurrent message:\n${last}` : last,
  };
}

/** System prompt jako prefix pro CLI, ktera nemaji vlastni prepinac. */
export function withSystem(system, prompt) {
  return system ? `[SYSTEM INSTRUCTIONS]\n${system}\n\n[USER MESSAGE]\n${prompt}` : prompt;
}

export function assertWorkdir(dir) {
  if (!dir) return;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(tr(`Working directory does not exist or is not a folder: "${dir}"`, `Working directory neexistuje nebo není adresář: "${dir}"`));
  }
}

export function tempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } } };
}

/** Env pro MCP server s nastroji Centralni aplikace, nebo null kdyz neni nastavena. */
export function caEnv({ caUrl, caToolToken, userId }) {
  if (!caUrl || !caToolToken) return null;
  return { CA_URL: caUrl, CA_TOOL_TOKEN: caToolToken, CA_USER_ID: String(userId || 0) };
}

export function parseMaybeJson(text) {
  try { return JSON.parse(text); } catch { return text; }
}

export function toolCall(id, rawName, args) {
  const isMcp = rawName.startsWith(MCP_TOOL_PREFIX);
  return {
    name: isMcp ? rawName.slice(MCP_TOOL_PREFIX.length) : rawName,
    raw_name: rawName,
    is_mcp: isMcp,
    args: args || {},
    id,
    result: null,
    is_error: false,
    started_at: Date.now(),
    duration_ms: null,
  };
}

export function usageTotals({ input = 0, output = 0, cache_creation = 0, cache_read = 0 }) {
  return { input, output, cache_creation, cache_read, total: input + output + cache_creation + cache_read };
}
