# MCP Tools: bridge ↔ CA proxy

How the bridge MCP server connects the Claude CLI to the tools API of CA (the client application) via the Model Context Protocol.

## What is MCP

[Model Context Protocol](https://modelcontextprotocol.io) is a standard from Anthropic for connecting LLM clients to tool servers. The bridge implements an **MCP server** (stdio transport) and a **client of the CA HTTP API**.

The Claude CLI is an MCP **client**: when an MCP server is configured, Claude starts it as a child process and can call its tools.

## Architecture

```mermaid
flowchart LR
  Claude[claude CLI] -->|stdio JSON-RPC| MCP[mcp-tools.js MCP server]
  MCP -->|HTTPS+Bearer cabt_*| CA[CA: ?page=ai_bridge_tools]
  CA -->|SQL| DB[(MySQL)]
  CA -->|REST| WP[WordPress sites]
```

The bridge MCP server is NOT an HTTP server. It is a **stdio process** spawned by Claude. Claude sends `tool_call` over stdin and the MCP server answers over stdout (format: JSON-RPC 2.0 over newline-delimited JSON).

## Configuration for the Claude CLI

When spawning `claude`, the bridge automatically passes it an MCP config. It does this only when both the CA URL and the CA tools token are set, and not in restricted mode (`tools`):

```bash
claude --print \
  --output-format stream-json \
  --mcp-config <temporary-dir>/.mcp.json \
  --allowedTools "mcp__centrani__*"
```

The temporary `.mcp.json` contains:

```json
{
  "mcpServers": {
    "centrani": {
      "command": "<path to the Node or Electron executable>",
      "args": ["C:/path/to/ai-bridge/src/mcp-tools.js"],
      "env": {
        "CA_URL": "https://ca.example.com",
        "CA_TOOL_TOKEN": "cabt_...",
        "CA_USER_ID": "12"
      }
    }
  }
}
```

Inside Electron, `ELECTRON_RUN_AS_NODE=1` is added to `env`. `mcp-tools.js` is listed in `asarUnpack`, so it can be spawned as a Node child. Codex gets the same server through `-c mcp_servers.centrani.*` options. Gemini does not support these tools.

## `src/mcp-tools.js`

The bridge MCP server, using `@modelcontextprotocol/sdk`.

### Lifecycle

1. **Start**: reads the `CA_URL`, `CA_TOOL_TOKEN` and `CA_USER_ID` environment variables.
2. **Discover tools**: GET `<CA_URL>/?page=ai_bridge_tools&action=definitions` with `Bearer cabt_*` → returns `{success, tools}` with the definitions of all CA tools.
3. **Register tools**: each definition becomes an MCP tool (`parameters` is mapped to `inputSchema`).
4. **Listen on stdio**: waits for `tool_call` from Claude.
5. **Proxy call**: for every `tool_call`:
   - POST `<CA_URL>/?page=ai_bridge_tools&action=call` with the body `{name, args, user_id}` and Bearer auth.
   - Returns the response as `tool_result` (`isError` when `success` is not true).

The bridge does not validate the input against the schema, CA has to do that. If loading the definitions fails, the server reports an empty tool list.

### Pseudocode

```js
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const { CA_URL, CA_TOOL_TOKEN, CA_USER_ID } = process.env;
const base = `${CA_URL}/?page=ai_bridge_tools`;
const auth = { 'Authorization': `Bearer ${CA_TOOL_TOKEN}` };

// 1. Load tool definitions from CA
const { tools } = await fetch(`${base}&action=definitions`, { headers: auth }).then(r => r.json());

// 2. Create the MCP server
const server = new Server({ name: 'centrani-app', version: '0.1.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
}));

server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const { name, arguments: args } = params;
  const res = await fetch(`${base}&action=call`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args, user_id: Number(CA_USER_ID) || 0 }),
  });
  const data = await res.json();
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: !data.success };
});

// 3. Start stdio
await server.connect(new StdioServerTransport());
```

### Prefix stripping

The Claude CLI registers MCP tools under a prefix, such as `mcp__centrani__list_sites`. CA receives the plain tool name (`list_sites`). In the `/api/chat` response the bridge also strips the prefix in `tool_calls[].name` and keeps the full name in `raw_name`.

## Current tool list (CA side)

From `AiBridgeToolsController::getToolSchemas()`:

| Tool | Description |
| --- | --- |
| `list_sites` | List of WP sites (id, domain, name) |
| `get_site` | Detail of one site (params: site_id) |
| `propose_article_brief` | Generates an article brief (LLM call, params: site_id, topic, keywords) |
| `draft_article` | Writes a full draft from a brief (params: brief_id) |
| `wp_create_post` | Sends to WP via the REST API (params: site_id, title, content, status, ...) |
| `wp_update_post` | Updates an existing post |
| `list_briefs` | List of briefs (params: site_id?, status?) |
| `get_brief` | Brief detail (params: brief_id) |
| `list_drafts` | List of drafts |
| `get_draft` | Draft detail |
| `propose_image_prompt` | Generates a prompt for image generation |
| `generate_image` | Generates an image (DALL-E / SD) |
| `list_categories` | WP categories of the target site |
| `list_tags` | WP tags |
| `set_cron_control` | Bidirectional cron sync with the UX1 module |

(plus others depending on the current state, see `controllers/AiBridgeToolsController.php` for the authoritative list)

## Adding a new tool

### Step 1: CA side

In `controllers/AiBridgeToolsController.php`:

```php
private function getToolSchemas(): array {
  return [
    // ...existing
    [
      'name' => 'my_new_tool',
      'description' => 'What the tool does. What it returns. When to use it.',
      'parameters' => [
        'type' => 'object',
        'properties' => [
          'site_id' => ['type' => 'integer'],
          'param_x' => ['type' => 'string', 'description' => 'Explanation'],
        ],
        'required' => ['site_id'],
      ],
    ],
  ];
}

public function actionMyNewTool(array $args) {
  // ... business logic

  $result = [
    'success' => true,
    'data' => [...],
  ];

  $this->logToolCall('my_new_tool', $args, $result);
  $this->json($result);
}
```

### Step 2: Routing

All tool calls arrive at `action=call`, so dispatch on the `name` field of the body:

```php
public function actionCall() {
  $this->requireBridgeAuth();
  $body = json_decode(file_get_contents('php://input'), true);
  // dispatch:
  if ($body['name'] === 'my_new_tool') $this->actionMyNewTool($body['args']);
  // ...
}
```

### Step 3: Test

1. No bridge restart is needed: the MCP server loads the definitions again for every chat request.
2. In the CA AI chat send a prompt: "Use `my_new_tool` with site_id 1".
3. Watch the `ai_tool_calls` log and the bridge access log.

> **No change in `mcp-tools.js`** is needed: the proxy is generic and takes the schema from CA.

## Debugging

### Standalone test of the MCP server

```powershell
cd ai-bridge
$env:CA_URL="https://ca.example.com"
$env:CA_TOOL_TOKEN="cabt_..."
node src/mcp-tools.js
```

Stdin (newline-delimited JSON):
```json
{"jsonrpc":"2.0","method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}},"id":1}
{"jsonrpc":"2.0","method":"tools/list","id":2}
{"jsonrpc":"2.0","method":"tools/call","params":{"name":"list_sites","arguments":{}},"id":3}
```

### Tracing calls

Temporarily add to `mcp-tools.js`:
```js
console.error('[MCP] tool call:', name, args); // stderr does not affect the stdout protocol
console.error('[MCP] result:', result);
```

`stderr` is captured by Claude but does not break the JSON-RPC protocol.

### Bridge log

In the tray panel → **Access log** tab. It shows requests and errors. The individual tool calls (name, arguments, duration, error flag) are stored in the `tool_calls` table of the bridge database and returned in the `/api/chat` response.

### CA log

The `ai_tool_calls` table: every call has input/output/status/duration.

## Limits

- **Slow**: every tool call is a full HTTP roundtrip claude → bridge → MCP → CA. About 50-200 ms for fast tools (e.g. a list).
- **No streaming**: a tool result is atomic JSON, no progressive chunks.
- **Single tenant**: the bridge has one CA URL and token. Multi-tenant use would need more bridge instances or a proxy with tenant routing.
- **Schema loading**: definitions are fetched at the start of every request, so a schema change in CA applies from the next request.

## See also

- [API.md](API.md): the `/api/chat` HTTP API
- [CA_INTEGRATION.md](CA_INTEGRATION.md): PHP side
- [SECURITY.md](SECURITY.md): `cabt_*` token security
