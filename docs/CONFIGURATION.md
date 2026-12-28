# Configuration - `bridge-config.json`

Reference for all keys in the bridge configuration file.

## Location

| Platform | Path |
| --- | --- |
| Windows | `%APPDATA%\AIBridge\bridge-config.json` (typically `C:\Users\<user>\AppData\Roaming\AIBridge\`) |
| macOS | `~/Library/Application Support/AIBridge/bridge-config.json` |
| Linux | `~/.config/AIBridge/bridge-config.json` |

> Can be overridden with the env var `AIBRIDGE_DATA_DIR=<path>` (useful for tests with an isolated config).

Environment variables for headless and [container](CONTAINER.md) runs: `AIBRIDGE_HOST` overrides `host`; `AIBRIDGE_GUI_HOST` moves the panel off `127.0.0.1` and then requires `AIBRIDGE_PANEL_PASSWORD` (12+ characters). A password, when set, is required on loopback too. The panel still only answers requests addressed to `127.0.0.1` or `localhost`, so reach it through a port forward or an SSH tunnel. The desktop app ignores both panel variables.

## Automatic creation

On first start the bridge:

1. If no config exists → creates `bridge-config.json` with defaults and a random Bearer token (`cabr_<48 hex>`).
2. If a legacy config exists in `ai-bridge/bridge-config.json` (pre-Electron) → migrates it to `%APPDATA%` and renames the original to `.migrated`.
3. If the NSIS installer wrote `preferred-port.txt`, the port from that file is used as the default.

## Providers and limits

These are set in the panel and take effect immediately, without a restart.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled_providers` | `["claude"]` | Which providers a client may use |
| `default_provider` | `claude` | Used when the request does not name another one |
| `provider_models` | `{}` | Default model per provider |
| `codex_sandbox` | `workspace-write` | `read-only`, `workspace-write`, `danger-full-access` |
| `gemini_mode` | `accept-edits` | `plan`, `accept-edits`, `full` |
| `limits` | see [LIMITS.md](LIMITS.md) | `enabled`, `share_pct`, `stop_pct`, `weekly_stop_pct`, `block_when_unknown` |

## Schema

```json
{
  "port": 7777,
  "host": "0.0.0.0",
  "tls": {
    "enabled": false,
    "cert": null,
    "key": null
  },
  "token": "cabr_abc123...",
  "allowed_workdirs": [
    "C:\\projects\\myapp",
    "D:\\code"
  ],
  "log_level": "info",
  "ca_url": "https://ca.example.com",
  "ca_tool_token": "cabt_xyz789...",
  "autostart": true,
  "language": ""
}
```

## Key reference

```config
title: bridge-config.json
port | 7777 | number | Port of the external API (CA → bridge). If it is taken, NSIS offers 7780/7790.
host | 0.0.0.0 | string | Bind address. 0.0.0.0 = all interfaces. For local tests you can use 127.0.0.1.
tls.enabled | false | boolean | Use HTTPS instead of HTTP. Requires cert + key.
tls.cert | null | string | Path to a PEM certificate (self-signed or Let's Encrypt).
tls.key | null | string | Path to a PEM private key.
token | cabr_<random> | string | Bearer token CA must send in the `Authorization` header. Auto-generated on first start.
allowed_workdirs | [] | array | Whitelist of working directories. An empty array means NO restriction (the default, set it before use). Windows-style paths with backslashes.
log_level | info | enum | `debug` / `info` / `warn` / `error`. Currently used only for `console.*` filtering.
ca_url | "" | string | Base URL of CA. For MCP tools that call back into CA. Without a trailing slash.
ca_tool_token | "" | string | Bearer token for the CA tools API (`cabt_*`). From `?page=ai_settings` in CA.
autostart | true | boolean | Start at Windows sign-in. Synchronized with `app.setLoginItemSettings()`. | DEFAULT
language | "" | string | Language of the panel, tray menu and messages: `en`, `cs`, or `""` for auto (follows the system language). The env var `AIBRIDGE_LANG` overrides it.
```

## Details

### `port`

- Default `7777`. If the port is taken, the NSIS installer falls back to `7780` → `7790` during installation.
- Changing it later: tray panel → Whitelist & Network → change → Save → restart the bridge.
- The local GUI (the Express server for `/ui/*`) runs on **`port + 1`** (default 7778) on `127.0.0.1`.

### `host`

- Default `0.0.0.0` (listens on all interfaces). Required if CA runs outside your PC (port forward through the router).
- For local-only tests use `127.0.0.1`.

### `tls.*`

Disabled by default (`enabled: false`). Enabling it is **recommended** for production (CA → bridge over the internet without TLS = MITM risk).

#### Self-signed cert

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=bridge.local"
```

```json
{
  "tls": {
    "enabled": true,
    "cert": "C:/certs/cert.pem",
    "key":  "C:/certs/key.pem"
  }
}
```

Then use the Bridge URL `https://...:7777` in CA (CA must accept the self-signed certificate, see `php` `CURLOPT_SSL_VERIFYPEER`, but turning it off in production is **NOT RECOMMENDED**).

#### Let's Encrypt

For a public IP with a domain: `certbot certonly --standalone -d bridge.yourdomain.com` → put the paths into the config.

### `token`

- Format: `cabr_<48 hex chars>`.
- Auto-generated with `crypto.randomBytes(24).toString('hex')` on first start.
- Regeneration: tray panel → **Generate new** (invalidates the old one, **you must update it in CA**!).
- A device holding the token gets full shell access → guard it like a password.

### `allowed_workdirs`

Whitelist. When CA sends a request with `workdir`, the bridge verifies that `workdir` is **inside** one of the whitelisted paths (`path.relative()` must not start with `..`).

- **Empty array = no restriction** (the default after first start, add your paths).
- Do **NOT** add `C:\`, Claude would have access to everything.
- Recommended: one specific project, 2-3 paths at most.

Windows format: `C:\\projects\\myapp` (doubled backslashes in JSON) or `C:/projects/myapp` (forward slashes, Node handles them).

### `log_level`

Currently only a cosmetic value (filters the `console.*` output in `server.js`). The full structured log is kept in an in-memory ring buffer and in `bridge-state.json`.

- `debug`: verbose, including received payloads
- `info`: default, normal requests + errors
- `warn`: warnings + errors only
- `error`: errors only

### `ca_url` + `ca_tool_token`

For the **MCP integration**: Claude Code calls the CA tools API through the bridge MCP server.

- `ca_url`: base URL of CA (e.g. `https://ca.example.com`).
- `ca_tool_token`: a `cabt_*` token from `?page=ai_settings` → section "Claude Code → Bridge tools API token".

If you leave them empty → the MCP integration is inactive, Claude only has the standard filesystem/bash tools (Read, Edit, Bash, Grep, Glob, Write, Agent) and **cannot** call `list_sites`, `propose_article_brief`, `draft_article`, `wp_create_post` and so on.

### `autostart`

- `true` (default): Electron registers the application in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` on start.
- Toggle in the tray menu → **Start at sign-in**.
- Persisted both in the config and in the OS, synchronized both ways.

## State file - `bridge-state.json`

Next to the config the bridge stores its runtime state:

```json
{
  "approval": {
    "approvedUntil": 1714502400000,
    "ttlMs": 28800000
  },
  "pending": [],
  "log": [
    { "t": 1714498800000, "type": "info", "msg": "Server started on :7777" },
    ...
  ]
}
```

| Key | Meaning |
| --- | --- |
| `approval.approvedUntil` | Unix ms timestamp until which the current approval is valid. `null` = none. |
| `approval.ttlMs` | TTL of the last approval (8 h / 30 min / etc.). |
| `pending` | Array of waiting requests (with ID, prompt summary, timestamp). |
| `log` | The last 30 records (rolling buffer). |

The state is loaded after a restart (an approval survives a restart if its TTL is still valid).

## Editing the config by hand

```bash
# Win
notepad %APPDATA%\AIBridge\bridge-config.json
```

After editing → tray → **Restart bridge**.

> **Warning**: if you edit the config while the bridge is running, the Express server overwrites your changes on the next save from the GUI. Always close or restart the bridge before editing manually.

## Reset to defaults

```bash
# Win
del %APPDATA%\AIBridge\bridge-config.json
del %APPDATA%\AIBridge\bridge-state.json
```

Restart the bridge → it creates a new config with a new random token.

## See also

- [SECURITY.md](SECURITY.md): secure setup, token rotation
- [INSTALLATION.md](INSTALLATION.md): first-run setup
- [API.md](API.md): what the token authorizes
