# Connecting your own application to AI Bridge

A guide for anyone who wants to send tasks from **any application** (a PHP website, a Node
service, a WordPress plugin, a script...) through this bridge to the `claude` CLI running on a
Windows PC.

All response examples in this document are **copied from a real run**, not made up. Verified
against bridge version `0.1.0` on 23 September 2026.

---

## The unpleasant part first

> [!CAUTION]
> The bridge runs Claude with `--permission-mode bypassPermissions`. That means Claude
> **asks for no confirmation**: if it decides to delete a file or run a shell command, it
> does it. Anyone who has the Bearer token and network access to the port can do anything on
> that PC that the user account running the bridge can do.
>
> The working directory whitelist is **not a sandbox**: it only restricts the starting
> directory of the session, and the Bash tool can get out of it (verified: during a test
> Claude ran `find` over `/c/Users/you`). Treat the token as the equivalent of an SSH key to
> that computer.

If your application runs on third-party hosting and the bridge runs at home, **do not open a
port on your router for it**. Use a tunnel (Tailscale Funnel, Cloudflare Tunnel). See
[SECURITY.md](SECURITY.md).

---

## What you need to have ready

| Item | Where to get it |
| --- | --- |
| Running bridge | `npm start` on the PC, or the "AI Bridge" shortcut |
| **Bearer token** | Bridge panel → **Overview** tab → "Bearer token" section → *Copy* |
| **URL** | `http://<pc-ip>:7777` (the port is set in the config, default 7777) |
| Working directory | Must be on the whitelist in the panel, otherwise you get 403 |
| Signed-in `claude` CLI | `claude auth login` on that PC |

The panel runs on **`port + 1`** (default `127.0.0.1:7778`) and is reachable from localhost only.

---

## The interface has just two endpoints

### `GET /api/ping`: is it alive and can I send?

```bash
curl http://127.0.0.1:7777/api/ping -H "Authorization: Bearer cabr_..."
```

Without an active approval:
```json
{"ok":true,"version":"0.1.0","approval_status":"unapproved","approval":null,"allowed_workdirs":[]}
```

With an approval:
```json
{"ok":true,"version":"0.1.0","approval_status":"approved",
 "approval":{"approvedAt":1790155692428,"expiresAt":1790156592428,"ttl":900,"source":"manual-preauth"},
 "allowed_workdirs":["C:/Users/you/AppData/Local/Temp/ccb-doc"]}
```

Use it as "Test connection" in your settings. `allowed_workdirs` tells you right away which
paths you may send.

### `POST /api/chat`: the actual work

**Returns a single JSON object, not a stream.** The request lasts as long as Claude takes
(commonly 10-60 s, minutes for more complex tasks), so account for that in your timeouts.

Request body:

```json
{
  "messages": [{"role": "user", "content": "Read data.txt and return only that number."}],
  "workdir": "C:/Users/you/projects/web",
  "max_turns": 3,
  "auth_ttl": 28800,
  "session_id": null,
  "user_id": 12,
  "model": "claude-haiku-4-5-20251001"
}
```

| Field | Required | Default | Note |
| --- | --- | --- | --- |
| `messages` | **yes** | - | Array of `{role, content}`. `system` roles are joined into the system instruction, `assistant` and `tool` are inserted as history. An empty array → 400. |
| `workdir` | no | first existing whitelisted folder | With an empty whitelist, the default is the working directory of the bridge process. Send it explicitly so you know where Claude runs. |
| `max_turns` | no | `8` | Number of tool rounds. Clamped to 1-50. |
| `auth_ttl` | no | `28800` | **IN SECONDS**, not milliseconds. Clamped to 60-604,800. It is stored with the pending request, but **the length of an approval is currently set by the person in the panel** (the duration selector next to "Pre-approve token", default 8 hours), not by this field. |
| `session_id` | no | `null` | Continues a previous conversation (`claude --resume`). Store the returned `session_id` and send it next time, it saves tokens. |
| `user_id` | no | `0` | Passed to the tools on your application's side. **The bridge does not verify it in any way**, see "What to watch out for". |
| `model` | no | the model set in the panel, otherwise the CLI default on the bridge machine | Passed as `--model <value>` (a full name such as `claude-opus-5`, or an alias `sonnet`/`opus`/`haiku`. An alias always points to the latest version, so send the full name for reproducibility). The bridge only validates the format (`[a-zA-Z0-9._-]`, must not start with a hyphen) → 400 if malformed. **The bridge does not currently restrict which models a particular client may choose**: whoever knows the token can pick any model available to that CLI. |
| `provider` | no | default from the panel | `claude`, `codex` or `gemini`, see [PROVIDERS.md](PROVIDERS.md). Status `429` with `usage_limit: true` means [limit protection](LIMITS.md) kicked in: try again after `resets_at`. |
| `system_mode` | no | `prefix` | `prefix` inserts the system instruction into the user message as `[SYSTEM INSTRUCTIONS]` (the original behavior). `replace` writes it to a temporary file and passes it via `--system-prompt-file`: it **replaces** the default Claude Code system prompt. Meant for chatbots, where Claude Code otherwise rejects an inserted instruction with RAG context as "prompt injection" and answers "I am Claude Code in a repository". Note: with `replace` Claude Code also loses its own tool instructions, so keep `prefix` for agents with tools. |

Successful response (real, `tool_calls` shortened):

```json
{
  "success": true,
  "content": "7788",
  "model": "claude-sonnet-5",
  "usage": { "input": 4, "output": 261, "cache_creation": 23859, "cache_read": 79945, "total": 104069 },
  "tokens": 104069,
  "cost_usd": 0.115014,
  "session_id": "…",
  "tool_calls": [
    {
      "name": "Read", "raw_name": "Read", "is_mcp": false,
      "id": "toolu_01VNfmQJSAy63QvqnRJ1EP6v",
      "args": { "file_path": "C:\\Users\\you\\...\\data.txt" },
      "result": "1\tVault password: 7788.\n",
      "is_error": false, "started_at": 1790155737350, "duration_ms": 541
    }
  ]
}
```

> [!TIP]
> **Use `usage` for billing, not `tokens`.** The example above totals 104,069 tokens, but the
> actual new content is only 265 (`input` + `output`). The rest is cache, which has a
> completely different rate. The flat `tokens` sum would distort your cost statistics.
> `cost_usd` is computed by the Claude CLI itself and is the most reliable value.

---

## Approval: the main thing you have to handle

The bridge is deliberately designed so that **the first request waits until a person at that
PC clicks to approve it**. While no approval is valid, you get `202`:

```json
{"error":"The user did not approve the connection within 5 minutes.","pending_approval":true}
```

```mermaid
sequenceDiagram
  participant App as Your application
  participant B as Bridge :7777
  participant U as User at the PC

  App->>B: POST /api/chat
  alt No valid approval
    B->>U: toast + red tray icon
    Note over B,App: the connection is held for up to 5 minutes
    U->>B: click "Approve (for 8 hours)"
    B-->>App: 200 with the result
  else User does not click / denies
    B-->>App: 202 pending_approval
  end
  Note over App,B: for the next 8 h requests pass straight through
```

**What to do about it in your application:**

1. `202` is **not an error to log and forget**. It means "tell the user to open the panel and
   click Approve, then try again". Distinguish it from `4xx`/`5xx`.
2. `202` also arrives after **5 minutes of waiting** (the bridge holds the connection that
   long). Set your HTTP client timeout to **more than 300 s**, otherwise you disconnect
   before the bridge answers.
3. For regular automated runs (nightly generation and the like), have the user click
   **"Pre-approve for 8 h"** in the tray menu beforehand, otherwise the night batch fails
   with 202.

---

## Examples

### curl

```bash
TOKEN="cabr_..."
curl -m 400 -X POST http://127.0.0.1:7777/api/chat \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "messages": [{"role":"user","content":"Summarize README.md in three sentences."}],
        "workdir": "C:/projects/web",
        "max_turns": 3
      }'
```

### PHP

```php
<?php
function bridgeChat(string $url, string $token, array $messages, array $opts = []): array
{
    $body = ['messages' => $messages] + [
        'workdir'   => $opts['workdir']   ?? null,
        'max_turns' => $opts['max_turns'] ?? 8,
        'auth_ttl'  => $opts['auth_ttl']  ?? 28800,   // SECONDS
    ];
    if (!empty($opts['session_id'])) $body['session_id'] = $opts['session_id'];
    $body = array_filter($body, fn($v) => $v !== null);

    $ch = curl_init(rtrim($url, '/') . '/api/chat');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => json_encode($body, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $token,
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 400,  // Claude can easily run for minutes; 202 waits up to 300 s
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_IPRESOLVE      => CURL_IPRESOLVE_V4, // see "What to watch out for"
    ]);
    $raw  = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err  = curl_error($ch);
    curl_close($ch);

    if ($raw === false) {
        return ['ok' => false, 'msg' => 'Connection failed: ' . $err];
    }
    $j = json_decode($raw, true) ?: [];

    // Handle the status code BEFORE checking for success: 202 is 2xx but is NOT a success.
    if ($code === 202) {
        return ['ok' => false, 'pending' => true,
                'msg' => 'Waiting for approval in the bridge panel. Approve and try again.'];
    }
    if ($code !== 200) {
        return ['ok' => false, 'msg' => $j['error'] ?? ('HTTP ' . $code)];
    }

    return [
        'ok'      => true,
        'text'    => $j['content'] ?? '',
        'model'   => $j['model'] ?? null,
        'usage'   => $j['usage'] ?? null,     // use this for billing
        'cost'    => $j['cost_usd'] ?? null,
        'session' => $j['session_id'] ?? null,
        'tools'   => $j['tool_calls'] ?? [],
    ];
}
```

### Node.js

```js
export async function bridgeChat(url, token, messages, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 400_000);
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messages,
        workdir: opts.workdir,
        max_turns: opts.maxTurns ?? 8,
        auth_ttl: opts.authTtl ?? 28800,          // seconds
        ...(opts.sessionId ? { session_id: opts.sessionId } : {}),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 202) {
      return { ok: false, pending: true, msg: 'Waiting for approval in the bridge panel.' };
    }
    if (!res.ok) return { ok: false, msg: body.error || `HTTP ${res.status}` };
    return { ok: true, ...body };
  } finally {
    clearTimeout(timer);
  }
}
```

### Python

```python
import requests

def bridge_chat(url, token, messages, workdir=None, max_turns=8, session_id=None):
    payload = {"messages": messages, "max_turns": max_turns, "auth_ttl": 28800}
    if workdir:    payload["workdir"] = workdir
    if session_id: payload["session_id"] = session_id

    r = requests.post(
        url.rstrip("/") + "/api/chat",
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=(10, 400),          # connect, read: 202 waits up to 300 s
    )
    body = r.json() if r.content else {}

    if r.status_code == 202:
        return {"ok": False, "pending": True,
                "msg": "Waiting for approval in the bridge panel."}
    if r.status_code != 200:
        return {"ok": False, "msg": body.get("error", f"HTTP {r.status_code}")}
    return {"ok": True, **body}
```

---

## Status codes

| Code | Body | What it means and what to do |
| --- | --- | --- |
| `200` | `{"success":true, …}` | Done. |
| `202` | `{"error":"…","pending_approval":true}` | **Not a success.** It is waiting or was waiting for approval. Prompt the user and retry. |
| `400` | `{"error":"messages is empty."}` | Invalid request body. |
| `401` | `{"error":"Invalid token."}` | Wrong or missing Bearer token. |
| `403` | `{"error":"Working directory is outside the bridge whitelist."}` | Add the path to the whitelist in the panel (**Folders and tools** tab). Also returned for a provider that is not enabled. |
| `429` | `{"error":"…","usage_limit":true,"provider":"claude","resets_at":…}` | Stopped by [limit protection](LIMITS.md). Try again after `resets_at`. |
| `500` | `{"error":"<error text>"}` | The CLI failed (not installed, nonexistent workdir, limit expired...). |

The error body contains `{"error": "text"}` (429 adds the fields shown above). There are no
machine error codes and no `details`. Do not rely on the text, branch on the HTTP status code.

---

## What to watch out for

| Trap | Why, and what to do |
| --- | --- |
| **`auth_ttl` is in seconds and does not set the approval length** | The duration is chosen by the person who approves in the panel. Do not rely on your `auth_ttl` to limit how long an approval lasts. |
| **A missing `workdir` is filled in for you** | The bridge uses the first existing whitelisted folder. With an empty whitelist, Claude runs in the bridge's own directory. Always send it explicitly. |
| **An empty whitelist = everything is allowed** | If there is no path in the panel, any `workdir` passes. Set one. |
| **Short timeouts** | Claude commonly runs 10-60 s, and 202 holds the connection for up to 300 s. A timeout under 300 s will reliably break the approval flow. |
| **Dual-stack and IPv6** | If your server prefers IPv6 and IP restrictions are later enabled on the bridge, an IPv4 rule silently never matches. In PHP use `CURLOPT_IPRESOLVE_V4`. |
| **TLS is off** | The default is plain HTTP. Over the internet, send only through a tunnel or with TLS enabled. |
| **No rate limit** | The bridge has no cap on concurrent requests, each one starts its own `claude` process. Limit this on your side. |
| **`user_id` is not verified** | If you send it, the bridge passes it unchanged to your application's tools as the caller's identity. So anyone with the token can impersonate anyone. **Do not trust it** on your application's side: verify it yourself, or sign it. |
| **Token regeneration** | Clicking "Generate new" in the panel immediately invalidates the old token. Your application starts getting 401 until you paste the new one in. |

---

## Quick checklist

- [ ] Settings: bridge URL, Bearer token, default working directory
- [ ] The "Test" button calls `GET /api/ping` and shows `approval_status`
- [ ] HTTP timeout **above 300 s**
- [ ] `202` has its own clear message ("approve in the panel and try again"), not a generic error
- [ ] Branching on the HTTP status code, not on the error text
- [ ] `workdir` is always sent
- [ ] Costs are based on `usage` and `cost_usd`, not the flat `tokens`
- [ ] `session_id` is stored and sent back if you continue a conversation
- [ ] The token is stored encrypted, not in the repository

---

## See also

- [API.md](API.md): full reference of both interfaces including the panel
- [SECURITY.md](SECURITY.md): threat model, TLS, token rotation
- [CA_INTEGRATION.md](CA_INTEGRATION.md): a concrete case, CA (the client application)
- [MCP_TOOLS.md](MCP_TOOLS.md): how Claude calls tools back into your application
