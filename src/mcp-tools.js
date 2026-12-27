#!/usr/bin/env node
/**
 * Stdio MCP server, ktery vystavuje CA AiTools (list_sites, propose_article_brief,
 * draft_article, wp_create_post, search_stock_photos, wp_set_featured_image,
 * wp_get_categories) jako native MCP tools pro Claude Code CLI.
 *
 * Spousti se jako child proces claude.cmd skrz --mcp-config (viz claude.js).
 * Komunikuje stdio JSON-RPC s rodicovskym Claude procesem.
 *
 * Pro kazdy tool call udela HTTP POST na CA endpoint:
 *   POST {CA_URL}/?page=ai_bridge_tools&action=call
 *   Authorization: Bearer {CA_TOOL_TOKEN}
 *   Body: { name, args, user_id }
 *
 * Env vars (nastavuje claude.js):
 *   CA_URL          - napr. http://localhost/centrani-app
 *   CA_TOOL_TOKEN   - Bearer token z ai_settings.ai_bridge_tools_token
 *   CA_USER_ID      - id prihlaseneho uzivatele v CA (pro session-bound tools)
 *
 * Pri startu se synchronne pres definitions endpoint pretahnou aktualni
 * tool schemata, takze MCP server vzdy zrcadli to, co CA umi.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const CA_URL = (process.env.CA_URL || '').replace(/\/+$/, '');
const CA_TOOL_TOKEN = process.env.CA_TOOL_TOKEN || '';
const CA_USER_ID = parseInt(process.env.CA_USER_ID || '0', 10) || 0;

// Validace - pokud chybi, server odpovida chybou na kazdy call.
const configErrors = [];
if (!CA_URL) configErrors.push('CA_URL env var is not set');
if (!CA_TOOL_TOKEN) configErrors.push('CA_TOOL_TOKEN env var is not set');

/** Stahne tool schemata z CA. Volame jen pri startu. */
async function fetchToolDefinitions() {
  if (configErrors.length) {
    throw new Error('Configuration error: ' + configErrors.join(', '));
  }
  const url = `${CA_URL}/?page=ai_bridge_tools&action=definitions`;
  const resp = await fetch(url, {
    headers: { 'Authorization': 'Bearer ' + CA_TOOL_TOKEN, 'Accept': 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`CA definitions endpoint returned HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (!data.success) {
    throw new Error(data.error || 'CA returned success=false');
  }
  return Array.isArray(data.tools) ? data.tools : [];
}

/** Zavola tool na CA a vrati strukturovany vysledek. */
async function callCaTool(name, args) {
  if (configErrors.length) {
    return { success: false, error: 'Bridge configuration error: ' + configErrors.join(', ') };
  }
  const url = `${CA_URL}/?page=ai_bridge_tools&action=call`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + CA_TOOL_TOKEN,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({ name, args, user_id: CA_USER_ID }),
    });
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch {
      return { success: false, error: `CA returned a non-JSON response (HTTP ${resp.status}): ${text.slice(0, 300)}` };
    }
    if (!resp.ok && !data.error) {
      data.error = `HTTP ${resp.status}`;
    }
    return data;
  } catch (e) {
    return { success: false, error: 'HTTP error: ' + (e.message || String(e)) };
  }
}

/** Pretransformuj CA definici (parameters: JSON Schema) na MCP Tool descriptor. */
function toMcpTool(def) {
  // CA pouziva 'parameters' (OpenAI format), MCP chce 'inputSchema'.
  let inputSchema = def.parameters || { type: 'object', properties: {} };
  // CA nekdy dava stdClass() pro empty properties — JSON to serializuje na {}.
  if (inputSchema.properties === null || inputSchema.properties === undefined) {
    inputSchema = { ...inputSchema, properties: {} };
  }
  return {
    name: def.name,
    description: def.description || '',
    inputSchema,
  };
}

async function main() {
  let toolDefs = [];
  let initError = null;
  try {
    toolDefs = await fetchToolDefinitions();
    console.error(`[mcp-tools] Loaded ${toolDefs.length} CA tools from ${CA_URL}`);
  } catch (e) {
    initError = e;
    console.error('[mcp-tools] Initialization failed: ' + e.message);
  }

  const server = new Server(
    { name: 'centrani-app', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (initError) {
      return { tools: [] };
    }
    return { tools: toolDefs.map(toMcpTool) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args } = req.params;
    if (initError) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'MCP server: initialization failed: ' + initError.message }],
      };
    }
    const result = await callCaTool(name, args || {});
    // Vratime jako structured JSON content - Claude si to umi precist.
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      isError: !result.success,
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[mcp-tools] MCP server connected over stdio');
}

main().catch(err => {
  console.error('[mcp-tools] Fatal error:', err);
  process.exit(1);
});
