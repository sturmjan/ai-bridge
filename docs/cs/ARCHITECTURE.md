# Architektura

```mermaid
graph TD
  K[Klientská aplikace] -->|POST /api/chat| S[server.js :7777]
  P[Panel public/index.html] -->|/ui/api, jen 127.0.0.1:7778| S
  E[electron/main.cjs: tray, notifikace, autostart] --> S
  S --> ST[state.js: schvalování a audit]
  S --> U[usage.js: hlídání limitů]
  U --> PR[providers/]
  PR --> CLI[cli.js: spuštění procesu]
  CLI --> C[claude / codex / agy]
  C -.MCP stdio.-> M[mcp-tools.js] -->|HTTP| CA[Centrální aplikace]
  ST --> DB[(bridge.db, SQLite WASM)]
  U --> DB
```

## Soubory

| Soubor | Úloha |
| --- | --- |
| `src/server.js` | Dva HTTP servery: API pro klienty a panel. Validace vstupu. |
| `src/providers/` | Adaptér pro každé CLI: argumenty, čtení výstupu, měření limitu. |
| `src/cli.js` | Nalezení CLI, spuštění bez shellu, NDJSON, ukončení stromu procesů. |
| `src/usage.js` | Prahy, podíl bridge, přerušení běhu. |
| `src/state.js`, `src/db/` | Schválení, čekající žádosti, audit v SQLite. |
| `src/config.js` | `bridge-config.json` a umístění dat. |
| `src/mcp-tools.js` | MCP server s nástroji Centrální aplikace, viz [MCP_TOOLS.md](MCP_TOOLS.md). |
| `electron/main.cjs` | Desktopový obal. Server běží i bez něj (`npm run headless`). |

## Průběh požadavku

1. Ověření tokenu, validace polí, výběr poskytovatele, kontrola whitelistu.
2. Bez platného schválení čeká až 5 minut na rozhodnutí v panelu.
3. `usage.js` obnoví měření. Nad prahem vrací `429`.
4. Adaptér spustí CLI, prompt posílá přes stdin (limit délky příkazové řádky na Windows).
5. Během běhu se hlídá limit, při překročení se ukončí celý strom procesů.
6. Zápis do auditu a jednotná odpověď pro všechny poskytovatele.

## Zásady

- Do argumentů CLI jdou z požadavku jen hodnoty prošlé kontrolou formátu (`model`, `session_id`, `tools`).
- Co poskytovatel neumí, se odmítá, neignoruje.
- Tokeny nástrojů CA se předávají přes prostředí nebo dočasný soubor, ne jako argument u Codexu.
- Data aplikace jsou mimo repozitář.
