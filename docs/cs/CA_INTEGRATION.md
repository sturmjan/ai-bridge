# CA Integration — PHP-side

Jak se Centrální aplikace (CA) napojuje na bridge a jak fungují pomocné CA endpointy, které bridge volá zpět přes MCP.

## Architektura

```mermaid
flowchart LR
  subgraph CA[Centrální aplikace - PHP]
    UI[AI chat UI]
    Provider[ClaudeCodeProvider]
    AiClient[AiClient dispatch]
    BridgeTools[AiBridgeToolsController]
    Settings[AiSettingsController]
    DB[(MySQL)]
  end
  subgraph PC[Tvoje PC]
    Bridge[Bridge :7777]
    MCP[MCP server stdio]
    Claude[claude CLI]
  end

  UI --> AiClient --> Provider
  Provider -->|HTTP+Bearer cabr_*| Bridge
  Bridge --> Claude
  Claude --> MCP
  MCP -->|HTTP+Bearer cabt_*| BridgeTools
  BridgeTools --> DB
  Settings --> DB
```

Dva tokeny:
- **`cabr_*`** (Bridge token): CA → bridge, autorizuje `/api/chat`. Generován bridgem.
- **`cabt_*`** (Bridge tools token): bridge MCP → CA, autorizuje `/index.php?page=ai_bridge_tools`. Generován v CA.

## CA komponenty

### `controllers/AiSettingsController.php`

Stránka `?page=ai_settings`, sekce „Claude Code (lokální PC)".

Pole:
- **Bridge URL** (`claude_code_bridge_url`) — např. `http://192.168.1.10:7777`
- **Bearer token** (`claude_code_token`) — `cabr_*` z tray panelu
- **Default working directory** (`claude_code_default_workdir`) — např. `C:/projekty/app`
- **Max turns** (`claude_code_max_turns`) — default 8
- **Doba platnosti schválení** (`claude_code_auth_ttl_ms`) — 8 h / 30 min / atd
- **Bridge tools API token** (`bridge_tools_token`) — `cabt_*`, generuje CA, vlož do bridge configu

Tlačítko **Otestovat** → AJAX request na vlastní endpoint, který volá `GET <bridge_url>/api/ping`.

Tabulka v DB: `ai_settings` (key-value, encrypted columns pro tokeny).

### `models/AiClient.php`

Centrální dispatcher pro AI providery (OpenAI, Anthropic, Claude Code).

```php
// Pseudokód
function chat(array $messages, array $opts) {
  $provider = $this->settings['provider']; // 'openai' | 'anthropic' | 'claude_code'
  switch ($provider) {
    case 'claude_code':
      return (new ClaudeCodeProvider($this->settings))->chat($messages, $opts);
    // ...
  }
}
```

### `models/ClaudeCodeProvider.php`

Implementuje provider rozhraní pro `claude_code`.

Klíčové metody:
- `chat($messages, $opts)` → POST `/api/chat` na bridge.
- `ping()` → GET `/api/ping`.
- `parseStream($response)` → parsuje NDJSON ze streamu, převádí na progress events pro UI (text chunks, tool calls, results).

Příklad request:
```php
$ch = curl_init($bridgeUrl . '/api/chat');
curl_setopt_array($ch, [
  CURLOPT_HTTPHEADER => [
    'Authorization: Bearer ' . $token,
    'Content-Type: application/json',
  ],
  CURLOPT_POST => true,
  CURLOPT_POSTFIELDS => json_encode([
    'messages' => $messages,
    'workdir' => $workdir,
    'max_turns' => $maxTurns,
    'session_id' => $sessionId,
    'auth_ttl' => $authTtl,
  ]),
  CURLOPT_WRITEFUNCTION => function($ch, $chunk) use (&$buf, $callback) {
    $buf .= $chunk;
    while (($pos = strpos($buf, "\n")) !== false) {
      $line = substr($buf, 0, $pos);
      $buf = substr($buf, $pos + 1);
      if ($line) $callback(json_decode($line, true));
    }
    return strlen($chunk);
  },
]);
```

### `controllers/AiBridgeToolsController.php`

Endpoint `?page=ai_bridge_tools&action=<tool_name>` — bridge MCP server volá tady.

Auth: `Authorization: Bearer cabt_*` (z `bridge_tools_token` v `ai_settings`).

Tools:
- `list_sites` — vrátí seznam WP sajt z `sites` tabulky.
- `get_site` — detail jedné sajty.
- `propose_article_brief` — vygeneruje brief (LLM volání).
- `draft_article` — napíše draft (LLM volání).
- `wp_create_post` — pošle do WP přes REST API (volá `WpClient`).
- `list_briefs` / `get_brief` — z `article_briefs` tabulky.
- `list_drafts` / `get_draft` — z `article_drafts` tabulky.
- `propose_image_prompt` / `generate_image` — pro článkové ilustrace (DALL-E / SD).
- atd.

Každý tool má:
- JSON schema input.
- PHP handler.
- Audit log v `ai_tool_calls` tabulce.

### `models/AiBridgeToolsClient.php` (volitelné)

Helper třída pro CA → bridge tools (pokud admin UI volá tooly přímo). Ne pro produkční flow (claude → bridge → CA), to jde přes MCP.

## Tabulky v DB

```sql
-- Provider settings
CREATE TABLE ai_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value TEXT,
  encrypted TINYINT(1) DEFAULT 0,
  updated_at DATETIME
);

-- Audit log volání tools
CREATE TABLE ai_tool_calls (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tool_name VARCHAR(64),
  user_id INT UNSIGNED,
  site_id INT UNSIGNED,
  input JSON,
  output JSON,
  status ENUM('ok', 'error'),
  error_message TEXT,
  duration_ms INT,
  created_at DATETIME
);
```

Pro tokeny v `ai_settings` použij encrypted columns (`encrypt()/decrypt()` přes `MYSQL_AES_KEY`).

## Flow: CA chat → Claude Code

```mermaid
sequenceDiagram
  participant U as User (CA UI)
  participant CA as CA backend (PHP)
  participant B as Bridge (PC)
  participant C as claude CLI
  participant M as MCP server
  participant CAtools as CA tools API

  U->>CA: Pošle prompt v AI chatu
  CA->>CA: AiClient → ClaudeCodeProvider
  CA->>B: POST /api/chat<br/>Bearer cabr_*
  B->>B: Verify token, workdir
  alt Není approval
    B->>U: Toast notif
    U->>B: Approve (lokál GUI)
  end
  B->>C: spawn claude --print
  C-->>B: NDJSON stream
  B-->>CA: chunked NDJSON
  
  Note over C,M: Pokud Claude potřebuje tool<br/>(např. list_sites)
  C->>M: tool_call list_sites
  M->>CAtools: GET ?page=ai_bridge_tools&action=list_sites<br/>Bearer cabt_*
  CAtools-->>M: JSON sites[]
  M-->>C: tool_result
  C->>C: Pokračuje v generování
  C-->>B: text chunks
  B-->>CA: NDJSON stream
  CA-->>U: Progress events (UI)
```

## Konfigurace v CA

1. `?page=ai_settings` → sekce **Provider**.
2. Vyber **Claude Code (lokální PC)**.
3. Vyplň všechna pole.
4. **Generovat Bridge tools API token** (klikni tlačítko) → zkopíruj `cabt_*` token.
5. **Otevři tray panel bridge** → vlož `cabt_*` do pole **CA tools token**.
6. **Vyplň CA URL** v bridge → tvá CA URL (např. `https://ca.example.com`).
7. **Save** v obou aplikacích.
8. **Otestovat** v CA → mělo by být OK.

## Přidání nového CA toolu

Viz [MCP_TOOLS.md](MCP_TOOLS.md) — popisuje, jak přidat tool do `mcp-tools.js`. Pak v CA:

1. Přidej handler do `AiBridgeToolsController::handleToolName()`.
2. Přidej JSON schema do `AiBridgeToolsController::getToolSchemas()`.
3. Schema endpoint `?page=ai_bridge_tools&action=schemas` → bridge MCP server načte při startu (cache + reload na config change).
4. Migrace DB pokud potřeba.
5. Rebuild bridge instalátor (kvůli `mcp-tools.js` změnám).

## Debug

### CA logy

Pohled na request → response:
- `logs/ai_chat_<date>.log` (pokud máš logger nastavený).
- Browser DevTools → Network → AJAX request na `?page=ai_chat&action=stream`.

### Bridge logy

Tray panel → Log sekce. Posledních 30 entries. Pro plný log: `console.log` v terminálu (musí běžet `npm start` ne tray app).

### CA tools logy

Tabulka `ai_tool_calls` — full audit. SQL:
```sql
SELECT * FROM ai_tool_calls
WHERE created_at > NOW() - INTERVAL 1 HOUR
ORDER BY created_at DESC;
```

### MCP debug

Bridge spawne `node src/mcp-tools.js` jako stdio child. Pro standalone:
```bash
cd ai-bridge
node src/mcp-tools.js
# vstup z stdin: { "jsonrpc": "2.0", "method": "tools/list", "id": 1 }
```

ENV `BRIDGE_CONFIG_PATH` ukazuje na config (proxy získá CA URL + token odtud).

## Viz také

- [API.md](API.md) — bridge HTTP API
- [MCP_TOOLS.md](MCP_TOOLS.md) — MCP server detail
- [SECURITY.md](SECURITY.md) — token rotace
