# MCP Tools — bridge ↔ CA proxy

Jak Bridge MCP server propojí Claude CLI s CA tools API přes Model Context Protocol.

## Co je MCP

[Model Context Protocol](https://modelcontextprotocol.io) — standard od Anthropicu pro propojení LLM klientů s tool servery. Bridge implementuje **MCP server** (stdio transport) a **klienta CA HTTP API**.

Claude CLI je MCP **klient** — když nastavíš v `~/.config/claude/settings.json` MCP server, Claude ho spustí jako child process a může volat jeho tooly.

## Architektura

```mermaid
flowchart LR
  Claude[claude CLI] -->|stdio JSON-RPC| MCP[mcp-tools.js MCP server]
  MCP -->|HTTPS+Bearer cabt_*| CA[CA: ?page=ai_bridge_tools]
  CA -->|SQL| DB[(MySQL)]
  CA -->|REST| WP[WordPress sajty]
```

Bridge MCP server NENÍ HTTP server — je to **stdio process** spawnnutý Claudem. Claude posílá `tool_call` přes stdin, MCP server odpovídá přes stdout (formát: JSON-RPC 2.0 over newline-delimited JSON).

## Konfigurace pro Claude CLI

Bridge si při spawnu `claude` automaticky předá MCP config:

```bash
claude --print \
  --output-format stream-json \
  --mcp-config '{
    "mcpServers": {
      "centrani": {
        "command": "node",
        "args": ["C:/path/to/ai-bridge/src/mcp-tools.js"],
        "env": {
          "BRIDGE_CONFIG_PATH": "%APPDATA%/AIBridge/bridge-config.json"
        }
      }
    }
  }'
```

V asar packagi je cesta upravena přes `process.resourcesPath`. `mcp-tools.js` je v `asarUnpack`, takže ho lze spawnovat jako Node child.

## `src/mcp-tools.js`

Bridge MCP server — využívá `@modelcontextprotocol/sdk`.

### Lifecycle

1. **Start**: Načte `bridge-config.json` (přes `BRIDGE_CONFIG_PATH` env), získá `ca_url` + `ca_tool_token`.
2. **Discover tools**: GET `<ca_url>/index.php?page=ai_bridge_tools&action=schemas` s `Bearer cabt_*` → vrátí JSON schema všech CA tools.
3. **Register tools**: pro každý schema vytvoří MCP `Tool` handler.
4. **Listen stdio**: čeká na `tool_call` z Claude.
5. **Proxy call**: pro každý `tool_call`:
   - Validuje input proti schemě.
   - POST `<ca_url>/index.php?page=ai_bridge_tools&action=<tool_name>` s body = input + Bearer auth.
   - Vrátí response jako `tool_result`.

### Pseudokód

```js
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import fs from 'fs';

const config = JSON.parse(fs.readFileSync(process.env.BRIDGE_CONFIG_PATH, 'utf8'));
const { ca_url, ca_tool_token } = config;

if (!ca_url || !ca_tool_token) {
  console.error('CA tools not configured, MCP server idle');
  process.exit(0);
}

// 1. Načti tool schemas z CA
const schemas = await fetch(`${ca_url}/index.php?page=ai_bridge_tools&action=schemas`, {
  headers: { 'Authorization': `Bearer ${ca_tool_token}` },
}).then(r => r.json());

// 2. Vytvor MCP server
const server = new Server({ name: 'centrani', version: '0.2.0' }, { capabilities: { tools: {} } });

server.setRequestHandler('tools/list', () => ({
  tools: schemas.map(s => ({ name: s.name, description: s.description, inputSchema: s.input })),
}));

server.setRequestHandler('tools/call', async ({ params }) => {
  const { name, arguments: args } = params;
  const res = await fetch(`${ca_url}/index.php?page=ai_bridge_tools&action=${name}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${ca_tool_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const data = await res.json();
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
});

// 3. Start stdio
await server.connect(new StdioServerTransport());
```

### Prefix stripping

Claude CLI některé tooly registruje pod prefix `mcp__centrani__list_sites`. Bridge proxy stripne prefix při forwardu na CA (tam je tool jen `list_sites`).

## Aktuální tool list (CA-side)

Z `AiBridgeToolsController::getToolSchemas()`:

| Tool | Popis |
| --- | --- |
| `list_sites` | Seznam WP sajt (id, domain, name) |
| `get_site` | Detail jedné sajty (params: site_id) |
| `propose_article_brief` | Vygeneruje brief článku (LLM call, params: site_id, topic, keywords) |
| `draft_article` | Napíše full draft z briefu (params: brief_id) |
| `wp_create_post` | Pošle do WP přes REST API (params: site_id, title, content, status, ...) |
| `wp_update_post` | Update existujícího postu |
| `list_briefs` | Seznam briefs (params: site_id?, status?) |
| `get_brief` | Detail briefu (params: brief_id) |
| `list_drafts` | Seznam draftů |
| `get_draft` | Detail draftu |
| `propose_image_prompt` | Vygeneruje prompt pro image gen |
| `generate_image` | Vygeneruje image (DALL-E / SD) |
| `list_categories` | WP kategorie z target sajty |
| `list_tags` | WP tagy |
| `set_cron_control` | Bidirectional cron sync s UX1 modulem |

(plus další podle aktuálního stavu — viz `controllers/AiBridgeToolsController.php` pro authoritative list)

## Přidání nového toolu

### Krok 1 — CA-side

V `controllers/AiBridgeToolsController.php`:

```php
private function getToolSchemas(): array {
  return [
    // ...existující
    [
      'name' => 'my_new_tool',
      'description' => 'Co tool dela. Co vrati. Kdy ho pouzit.',
      'input' => [
        'type' => 'object',
        'properties' => [
          'site_id' => ['type' => 'integer'],
          'param_x' => ['type' => 'string', 'description' => 'Vysvetleni'],
        ],
        'required' => ['site_id'],
      ],
    ],
  ];
}

public function actionMyNewTool() {
  $this->requireBridgeAuth();
  $body = json_decode(file_get_contents('php://input'), true);
  
  // ... business logic
  
  $result = [
    'ok' => true,
    'data' => [...],
  ];
  
  $this->logToolCall('my_new_tool', $body, $result);
  $this->json($result);
}
```

### Krok 2 — Routing

V `index.php` (nebo router):
```php
case 'ai_bridge_tools':
  $controller = new AiBridgeToolsController();
  $action = $_GET['action'] ?? '';
  // dispatch:
  if ($action === 'my_new_tool') $controller->actionMyNewTool();
  // ...
```

### Krok 3 — Test

1. Restartuj bridge (tray menu → Restartovat) — MCP server reloadne schemas.
2. V CA AI chatu pošli prompt: „Použij `my_new_tool` se site_id 1".
3. Sleduj `ai_tool_calls` log + bridge log.

> **Žádný change v `mcp-tools.js`** není potřeba — proxy je generická, bere schema z CA.

## Debug

### Standalone test MCP serveru

```bash
cd ai-bridge
$env:BRIDGE_CONFIG_PATH="$env:APPDATA\AIBridge\bridge-config.json"
node src/mcp-tools.js
```

Stdin (newline-delimited JSON):
```json
{"jsonrpc":"2.0","method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{}},"id":1}
{"jsonrpc":"2.0","method":"tools/list","id":2}
{"jsonrpc":"2.0","method":"tools/call","params":{"name":"list_sites","arguments":{}},"id":3}
```

### Trace volání

V `mcp-tools.js` přidej dočasně:
```js
console.error('[MCP] tool call:', name, args); // stderr nezasáhne stdout protokol
console.error('[MCP] result:', data);
```

`stderr` se zachytí Claudem ale neporušuje JSON-RPC protokol.

### Bridge log

V tray panelu → Log sekce. Bridge loguje:
- Spawn MCP child.
- Each tool_call (název + duration).
- Errors (CA HTTP error, JSON parse error).

### CA log

`ai_tool_calls` tabulka → každé volání má input/output/status/duration.

## Limity

- **Pomalu**: každý tool call = full HTTP roundtrip claude→bridge→MCP→CA. Pro rychlé tools (e.g. seznam) ~50-200ms.
- **Žádný streaming**: tool result je atomic JSON, žádné progressive chunks.
- **Single tenant**: bridge má jeden CA URL + token. Pro multi-tenant by bylo třeba více bridge instancí nebo proxy s tenant routingem.
- **Schema reload**: pouze při restartu bridge. Změna schemy v CA se neaplikuje za běhu.

## Viz také

- [API.md](API.md) — `/api/chat` HTTP API
- [CA_INTEGRATION.md](CA_INTEGRATION.md) — PHP-side
- [SECURITY.md](SECURITY.md) — `cabt_*` token security
