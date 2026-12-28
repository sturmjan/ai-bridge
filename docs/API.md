# API Reference: AI Bridge

> Keys have modes (`chat`, `read`, `full`), see [REMOTE_ACCESS.md](REMOTE_ACCESS.md). `GET /api/ping` returns `key: {name, mode}` and the `key_modes` feature. A restricted key gets 403 for tools, providers or folders outside its mode and 400 for `session_id`. A full key arriving through a tunnel gets 403 unless allowed. Too many invalid tokens or pending approvals give 429. A key may have an expiry date and a daily cap: ping returns `key.expires_at`, `key.daily_limit` and `key.used_today`, an expired key gets 401 and a used-up one 429 with `key_limit: true`.

A precise reference of both HTTP interfaces. All examples are **copied from a real run** of
version `0.1.0` (verified 23 September 2026). Fields for providers and limits were added in
version `1.0.0`.

> Want to connect your own application? Start with the [INTEGRATION.md](INTEGRATION.md) guide.
> This document is just the dry reference.

Two separate groups:

| | External API | Panel (internal) |
| --- | --- | --- |
| Paths | `/api/*` | `/ui`, `/ui/api/*` |
| Bind | `0.0.0.0:<port>` (default 7777) | `127.0.0.1:<port+1>` (default 7778) |
| Auth | `Authorization: Bearer <token>` | **none**, protected only by the localhost bind |
| For whom | integrating applications | the tray panel on the same PC |

---

## External API

### `GET /api/ping`

Health check. Typical use: a "Test connection" button.

```bash
curl http://127.0.0.1:7777/api/ping -H "Authorization: Bearer cabr_..."
```

**200**, without an active approval:
```json
{"ok":true,"version":"0.1.0","approval_status":"unapproved","approval":null,"allowed_workdirs":[]}
```

**200**, with an approval:
```json
{"ok":true,"version":"0.1.0","approval_status":"approved",
 "approval":{"approvedAt":1790155692428,"expiresAt":1790156592428,"ttl":900,"source":"manual-preauth"},
 "allowed_workdirs":["C:/Users/you/AppData/Local/Temp/ccb-doc"]}
```

| Field | Meaning |
| --- | --- |
| `approval_status` | `"approved"` / `"unapproved"` |
| `approval` | `null`, or an object; `ttl` is in **seconds**, times are epoch ms |
| `allowed_workdirs` | whitelist; **an empty array = anything is allowed** |

Since version 1.0.0 the response also contains `features`, `restricted_tools`, `default_provider` and `providers`: for each enabled one `id`, `available`, `features` and `usage` (`session`, `weekly`, `bridge_pct`).

**401**: `{"error":"Invalid token."}`

---

### `POST /api/chat`

The main endpoint. **Returns a single JSON object, it does not stream.** It runs as long as
the AI takes (commonly 10-60 s); while waiting for approval it holds the connection **for up
to 300 s**.

**Body:**
```json
{
  "messages": [{"role":"user","content":"Read data.txt and return only that number."}],
  "workdir": "C:/Users/you/projects/web",
  "max_turns": 3,
  "auth_ttl": 28800,
  "session_id": null,
  "user_id": 12,
  "model": "claude-haiku-4-5-20251001"
}
```

| Field | Type | Required | Default | Note |
| --- | --- | --- | --- | --- |
| `messages` | array | **yes** | - | `{role, content}`. `system` is joined into the system instruction, the rest into the history. Empty → 400. |
| `workdir` | string | no | cwd of the bridge process | Checked against the whitelist. Empty with a non-empty whitelist = the first existing allowed folder. |
| `max_turns` | number | no | `8` | Clamped to 1-50. |
| `auth_ttl` | number | no | `28800` | **SECONDS.** Clamped to 60-604800. Stored with the pending request; the approval length is set in the panel. |
| `provider` | string | no | from the panel | `claude`, `codex`, `gemini`. Not enabled → 403. See [PROVIDERS.md](PROVIDERS.md). |
| `session_id` | string | no | `null` | Continues a conversation, only with the provider that issued it. Characters `[A-Za-z0-9_-]`. |
| `tools` | array | no | - | Restricted mode, only `Read`, `Glob`, `Grep`. `claude` only, requires `workdir`, no `session_id`. |
| `system_mode` | string | no | `prefix` | `replace` replaces the system prompt, `claude` only. |
| `user_id` | number | no | `0` | Passed to the MCP tools. **The bridge does not verify it.** |
| `model` | string | no | the panel's model for the provider, otherwise the CLI configuration on the bridge machine | Passed as the model to the provider's CLI (for Claude e.g. `claude-sonnet-5`, `claude-opus-5`, `claude-haiku-4-5-20251001`, or an alias such as `sonnet`/`opus`/`haiku`). Allowed characters `[a-zA-Z0-9._-]`, must not start with a hyphen → otherwise 400. An invalid or unknown model name is rejected only by the CLI itself, with an error. |

**200:**
```json
{
  "success": true,
  "content": "7788",
  "model": "claude-sonnet-5",
  "usage": {"input":4,"output":261,"cache_creation":23859,"cache_read":79945,"total":104069},
  "tokens": 104069,
  "cost_usd": 0.115014,
  "session_id": "…",
  "tool_calls": [
    {"name":"Read","raw_name":"Read","is_mcp":false,
     "id":"toolu_01VNfmQJSAy63QvqnRJ1EP6v",
     "args":{"file_path":"C:\\Users\\you\\...\\data.txt"},
     "result":"1\tVault password: 7788.\n",
     "is_error":false,"started_at":1790155737350,"duration_ms":541}
  ]
}
```

| Response field | Note |
| --- | --- |
| `content` | Final text. |
| `model` | The model actually used. |
| `usage` | Token breakdown. **Use this for billing**, not `tokens`: cache has a different rate. |
| `tokens` | Sum of all components (backward compatibility). |
| `cost_usd` | Computed by the Claude CLI. In subscription mode it is an indicative conversion. |
| `tool_calls[].name` | For MCP tools without the `mcp__<server>__` prefix; the full name is in `raw_name`. |

**202**, waiting or was waiting for approval (**not a success**, although it is 2xx):
```json
{"error":"The user did not approve the connection within 5 minutes.","pending_approval":true}
```
The text differs by cause: denied by the user, revoked while waiting, or 5 minutes elapsed.

The response also contains `provider`, `permission_mode` and `permission_denials`. Only `claude` returns `cost_usd`.

**400:** `{"error":"messages is empty."}`, a feature the provider does not support, an invalid field format
**401:** `{"error":"Invalid token."}`
**403:** `{"error":"Working directory is outside the bridge whitelist."}`, or a provider that is not enabled
**429:** `{"error":"…","usage_limit":true,"provider":"claude","resets_at":1798360200000}` - stopped by [limit protection](LIMITS.md)
**500:** `{"error":"<error text from the CLI>"}`

> The error body always has `error` (429 adds the fields above).
> Branch on the HTTP status code, not on the text.

---

## Panel (internal API)

Bound to `127.0.0.1:<port+1>`, **no password**. Since 1.0.0 it additionally requires a local
`Host` and `Origin`, and `Content-Type: application/json` for `POST`, otherwise 403. It is
used by `public/index.html`. New is `POST /ui/api/refresh-usage` with `{"provider":"codex"}`;
`save-config` also accepts `enabled_providers`, `default_provider`, `provider_models`,
`codex_sandbox`, `gemini_mode`, `limits`, `language`.

### `GET /ui`
Static HTML of the panel.

### `GET /ui/api/state`
The complete state for the panel; the frontend calls it every 2 s.

```json
{
  "version": "0.1.0",
  "config": {
    "port": 7777, "host": "0.0.0.0", "tls_enabled": false,
    "token": "cabr_…",
    "allowed_workdirs": ["C:/…"],
    "ca_url": "", "ca_tool_token": ""
  },
  "pending": [
    {"id":"a1b2…","tokenHash":"ec72fe83c91327ed","fromIp":"::1","source":"CA chat",
     "summary":"…","workdir":"C:/…","ttl":28800,"createdAt":1790155000000}
  ],
  "approvals": [
    {"tokenHash":"ec72fe83c91327ed","approvedAt":1790155692428,"expiresAt":1790156592428,
     "ttl":900,"source":"manual-preauth","remainingSec":870}
  ],
  "log": [
    {"id":"rq_…","t":1790155737000,"status":"ok","summary":"…","tokens":104069,
     "cost_usd":0.115014,"duration_ms":13050,"tool_count":2,"workdir":"C:/…",
     "model":"claude-sonnet-5","fromIp":"::1","error":null}
  ]
}
```

Since 1.0.0 `config` also contains the provider, limit and language settings, and the response
has a `providers` array.

### `GET /ui/api/events`
Access log. Optional parameters: `kind`, `result` (`ok`, `blocked`, `error`, `waiting`), `provider`, `ip` (part of the address), `q` (text), `from` and `to` (epoch ms), `page`, `size` (max 200).
Returns `{total, page, pages, rows}`. The token is never written to the log. A repeated identical event from one address is recorded at most once per minute.

### `POST /ui/api/approve`
Approves a pending request, or pre-authorizes the token.

```json
{ "id": "a1b2…", "ttl_sec": 28800 }
```

| Field | Note |
| --- | --- |
| `id` | Optional. Without it this is a pre-approval. **The `id` is currently only checked for existence**: the token is approved globally. P2 will fix this. |
| `ttl_sec` | **Seconds.** Clamped to 60-604800, default 28800. |

**200:** `{"ok":true}` · **404:** `{"error":"No such pending request."}`

### `POST /ui/api/deny`
`{"id":"a1b2…"}` → `{"ok":true}`, or `{"ok":false}` if it no longer exists.
The waiting request gets 202.

### `POST /ui/api/revoke`
Body `{}`. Immediately revokes the active approval. → `{"ok":true}`

### `POST /ui/api/regen-token`
Body `{}`. → `{"ok":true,"token":"cabr_…"}`

> The old token stops working immediately: the integrating application starts getting 401
> until you paste the new one into it.

### `POST /ui/api/save-config`
Saves the whitelist, port, TLS and the connection to the application with MCP tools. Accepts a partial body too.

```json
{
  "allowed_workdirs": ["C:/projects/web"],
  "port": 7777,
  "tls": {"enabled": false, "cert": null, "key": null},
  "ca_url": "https://app.example.com",
  "ca_tool_token": "cabt_…"
}
```

**200:** `{"ok":true,"restart_required":false}`

> A change of `port` or `tls` takes effect only after restarting the bridge (tray menu →
> *Restart bridge*); however, `restart_required` is currently hardcoded to `false`.

---

## Authorization flow

```mermaid
sequenceDiagram
  participant App as Integrating application
  participant Ext as Bridge :7777
  participant Ui as Panel :7778
  participant U as User
  participant C as claude CLI

  App->>Ext: POST /api/chat + Bearer
  Ext->>Ext: token == config.token?
  alt invalid
    Ext-->>App: 401
  end
  Ext->>Ext: workdir on the whitelist?
  alt outside
    Ext-->>App: 403
  end
  alt no valid approval
    Ext->>U: toast + red tray icon
    U->>Ui: POST /ui/api/approve
    Ui-->>Ext: approved
    Note over Ext,App: the connection is held for max 300 s
  else nobody clicks
    Ext-->>App: 202 pending_approval
  end
  Ext->>C: spawn claude --print --output-format stream-json
  C-->>Ext: NDJSON on stdout (parsed internally)
  Ext-->>App: a single JSON object
```

> The Claude CLI streams NDJSON, but **the bridge parses it and sends out a single object**.
> There is no stream towards the integrating application.

## Limitations: things that do NOT exist today

For the record, so that nobody counts on them:

- **No rate limit** and no queue. Every concurrent request starts its own CLI process.
- **No per-client quotas** in tokens or money (there is only a [cap based on the account limit](LIMITS.md)).
- **No IP-based restrictions.**
- **No panel authentication**, only the localhost bind.
- **TLS off** by default.

## See also

- [INTEGRATION.md](INTEGRATION.md): guide to connecting your own application, with examples
- [ARCHITECTURE.md](ARCHITECTURE.md): how it works inside
- [SECURITY.md](SECURITY.md): threat model, token rotation, TLS
- [MCP_TOOLS.md](MCP_TOOLS.md): how Claude calls tools back into your application
