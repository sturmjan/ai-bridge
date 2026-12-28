# Security - AI Bridge

> [!CAUTION]
> AI Bridge lets a program on the other end of an HTTP request drive an AI agent on your computer. With a **full** key this equals handing over your user account. Read this page before you give anyone a key.

## How it is built

```mermaid
flowchart LR
  A[Caller] -->|Bearer key| B[API port 7777]
  A -.->|optional tunnel| B
  B --> C{Key mode + your approval}
  C --> D[claude / codex / agy]
  D --> E[Files and network]
  U[You] -->|127.0.0.1:7778| P[Panel]
  P --> C
```

- The bridge is a Node.js server that runs under **your user account** and starts the AI CLI as a child process, using that CLI's sign-in.
- The API port accepts requests with a Bearer key. The panel is a second port on `127.0.0.1` with no password (the container setup adds one).
- **The bridge is not a sandbox.** What the AI can touch is limited by the CLI's own permission flags, not by the operating system. Only the [container](CONTAINER.md) adds a real boundary.

## Keys

| Mode | What the holder can do | Enforced by | Give it to |
| --- | --- | --- | --- |
| `chat` | text in, text out; no tools, no files | Claude CLI flags | other people |
| `read` | read and search one folder | Claude CLI flags | people who may see everything in that folder |
| `full` | read, write, run commands, use the network | nothing | only yourself |

A request can narrow its key, never widen it. `chat` and `read` work only with Claude.

## What protects you

- Keys are 192-bit random values. Extra keys are stored only as SHA-256 and shown once. The main token is stored in plain text.
- Every key needs your approval, valid for a limited time (8 hours unless you choose otherwise).
- After 20 invalid tokens an address is refused for 10 minutes; a key may have at most 5 requests waiting.
- A full key is refused through a tunnel unless you allow it.
- The panel rejects other websites (Host, Origin and content-type checks).
- Shared keys cannot resume sessions or choose a user ID, and get no error details.
- Requests are written to an access log.
- Extra keys can expire and have a cap of requests per day (see [REMOTE_ACCESS.md](REMOTE_ACCESS.md)).
- Usage limits stop the bridge from draining your subscription (see [LIMITS.md](LIMITS.md)).

## Risks

| Risk | What it means | What to do |
| --- | --- | --- |
| Full key = your account | The holder can read `bridge-config.json`, use the panel on loopback, approve themselves and take everything your account can reach. | Never share a full key. Switch the main token to `chat` or `read` if your app does not need more. |
| Folder whitelist is not a boundary | It only checks the starting folder of a full key. An empty list allows any folder. | Do not rely on it. Use a container. |
| `chat` and `read` rely on the CLI | A bug or a changed flag in Claude Code could break the limit. | Use a container for strangers; test after CLI updates. |
| Secrets in a `read` folder | Everything in the folder can be read, including `.env` files. | Share a folder made for it, without secrets or links leading outside. |
| Approval covers a period, not a request | While approved, the key works without asking. | Approve for a short time and revoke when done. |
| Prompt injection | Text in files, web pages or messages can steer the model. With a full key that means commands. | Do not let a full key process untrusted content. |
| Your e-mail leaks | The Claude CLI puts the account e-mail into the model context, and a text-key holder can ask for it. | Set a separate sign-in (below) or use a separate account. |
| Plain HTTP on your network | With `host: 0.0.0.0` keys and texts travel unencrypted. The Windows installer also opens the port in the firewall. | Listen on `127.0.0.1` and use Tailscale or Cloudflare Tunnel. |
| Public tunnel | Anyone on the internet can try the address. | Prefer Tailscale; with Cloudflare add Access as a second lock. |
| The log holds contents | Prompts and answers are stored unencrypted in `bridge.db`. | Tell the people you share with. Protect the data folder. |
| Local malware | Programs under your account can read the config and call the panel. | Ordinary protection of your computer. |
| Your subscription | Other people spend your limits, and sharing may break the provider's terms. | Check the terms; let others use their own sign-in. |

## Recommended setups

| Situation | Setup |
| --- | --- |
| Only you, one computer | Listen on `127.0.0.1`. Main token in the narrowest mode your app works with. |
| You from your other devices | The above plus Tailscale. |
| Other people | [Container](CONTAINER.md), `chat` keys only (one per person), approval on, expiry date and daily cap on each key, stop limit set, delete keys nobody uses. |
| Other people need to see files | Container, `read` key, a mounted folder prepared for them. |

Do not publish the panel port and do not forward ports on your router.

### Separate sign-in for shared keys

Run `claude setup-token` and save the token to the file `claude-shared-token` in the data folder. The bridge then runs text and read keys with a separate configuration and that token. This has not been verified yet. Never put the token into git or a chat.

## TLS without a tunnel

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes -subj "/CN=bridge.your-host.com"
```

```json
{ "tls": { "enabled": true, "cert": "C:/certs/cert.pem", "key": "C:/certs/key.pem" } }
```

The calling app must trust the certificate; do not switch verification off.

## If something leaks

| What happened | What to do |
| --- | --- |
| A shared key | Delete it in the **Keys** tab. |
| The main token | Regenerate it in the panel and update your app. |
| A full key was used by a stranger | Treat the computer as compromised: change passwords and tokens stored on it, sign the CLIs out and in again. |
| CA tools token (`cabt_*`) | Regenerate it in your application. |

## Reporting bugs

Use private vulnerability reporting on GitHub (Security tab, "Report a vulnerability"), not public issues.
