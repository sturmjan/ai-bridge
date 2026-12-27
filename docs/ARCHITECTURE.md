# Architecture

```mermaid
graph TD
  K[Client application] -->|POST /api/chat| S[server.js :7777]
  P[Panel public/index.html] -->|/ui/api, only 127.0.0.1:7778| S
  E[electron/main.cjs: tray, notifications, autostart] --> S
  S --> ST[state.js: approvals and audit]
  S --> U[usage.js: limit watching]
  U --> PR[providers/]
  PR --> CLI[cli.js: process spawning]
  CLI --> C[claude / codex / agy]
  C -.MCP stdio.-> M[mcp-tools.js] -->|HTTP| CA[CA - client application]
  ST --> DB[(bridge.db, SQLite WASM)]
  U --> DB
```

## Files

| File | Role |
| --- | --- |
| `src/server.js` | Two HTTP servers: the API for clients and the panel. Input validation. |
| `src/providers/` | An adapter for each CLI: arguments, output parsing, limit measurement. |
| `src/cli.js` | Finding the CLI, spawning without a shell, NDJSON, killing the process tree. |
| `src/usage.js` | Thresholds, the bridge's share, interrupting a run. |
| `src/state.js`, `src/db/` | Approvals, pending requests, audit in SQLite. |
| `src/config.js` | `bridge-config.json` and data location. |
| `src/mcp-tools.js` | MCP server with the tools of CA (the client application), see [MCP_TOOLS.md](MCP_TOOLS.md). |
| `electron/main.cjs` | Desktop wrapper. The server runs without it too (`npm run headless`). |

## Request lifecycle

1. Token verification, field validation, provider selection, whitelist check.
2. Without a valid approval it waits up to 5 minutes for a decision in the panel.
3. `usage.js` refreshes the measurement. Above a threshold it returns `429`.
4. The adapter starts the CLI and sends the prompt over stdin (because of the command line length limit on Windows).
5. The limit is watched during the run; when it is exceeded, the whole process tree is killed.
6. Audit record and a uniform response for all providers.

## Principles

- The only request values that go into CLI arguments are those that passed a format check (`model`, `session_id`, `tools`).
- What a provider cannot do is rejected, not ignored.
- CA tool tokens are passed through the environment or a temporary file, not as an argument for Codex.
- Application data lives outside the repository.
