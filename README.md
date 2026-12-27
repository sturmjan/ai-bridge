# AI Bridge

**English** · [Česky](#česky)

A local bridge between your own apps and the AI tools you are signed in to on your computer. An app sends an HTTP request, the bridge passes it to the chosen CLI once you approve it, and returns the answer. Runs on **Windows and Linux**, in the tray or as a service on a server. Linux support has not been verified yet.

| Provider | CLI | Sign in |
| --- | --- | --- |
| Claude Code (Anthropic) | `claude` | `claude` |
| OpenAI Codex | `codex` | `codex login` |
| Google Gemini | `agy` (Antigravity CLI) | `agy` |

The bridge stores no AI API keys. It uses the sign-in of each CLI.

```mermaid
graph LR
  A[Your app] -->|HTTP + Bearer token| B[AI Bridge]
  B -->|approval| U[You in the panel]
  B --> C[claude]
  B --> D[codex]
  B --> E[agy]
```

## Features

- Choose the provider in the panel or per request (`provider`).
- **Limit protection:** set how much of your session limit the bridge may use and when it stops. See [docs/LIMITS.md](docs/LIMITS.md).
- Manual approval with an expiry time, a whitelist of working folders, an access log with filters.
- Panel, tray menu and messages in English and Czech.
- Tools of your own app over MCP (Claude and Codex).

## Quick start

You need Node.js 20+ and at least one of the CLIs above.

```bash
npm install
npm start          # tray app with the panel
npm run headless   # server only, panel at http://127.0.0.1:7778/ui
```

- **Windows:** `create-desktop-shortcut.bat` creates a desktop shortcut. Installer: `npm run build:win`.
- **Linux:** `./linux/install.sh` (desktop) or `./linux/install.sh --headless`. See [docs/LINUX.md](docs/LINUX.md).

Then:

1. Copy the **Bearer token** from the panel and paste it into the app that will call the bridge.
2. Pick the **providers** and set the **limits**.
3. Fill in the **whitelist** of working folders.

## Calling it

```bash
curl http://127.0.0.1:7777/api/chat \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"provider":"codex","workdir":"/srv/project","messages":[{"role":"user","content":"What is in the README?"}]}'
```

The first request waits until you approve it in the panel. Full reference: [docs/API.md](docs/API.md).

## Security

A token plus your approval means the caller can read, write and (depending on the permissions you set) run commands on your computer. The folder whitelist only limits the starting working folder, **it is not a sandbox**. The API listens on all network interfaces by default (`host: 0.0.0.0`), so do not expose it to the internet without TLS and an allow list of known addresses. The panel listens on `127.0.0.1` only. Details: [docs/SECURITY.md](docs/SECURITY.md).

## Data

| OS | Folder |
| --- | --- |
| Windows | `%APPDATA%\AIBridge\` |
| Linux | `~/.config/AIBridge/` |
| macOS | `~/Library/Application Support/AIBridge/` |

Set another path with `AIBRIDGE_DATA_DIR`.

## Documentation

[Providers](docs/PROVIDERS.md) · [Limits](docs/LIMITS.md) · [Linux](docs/LINUX.md) · [API](docs/API.md) · [Integration](docs/INTEGRATION.md) · [Configuration](docs/CONFIGURATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

## Development

```bash
npm test   # the whole bridge over HTTP with fake CLIs, costs no tokens
```

Source code comments are in Czech. License: [MIT](LICENSE). Author: Jan Sturm.

---

## Česky

Lokální most mezi tvými aplikacemi a AI nástroji, které máš na počítači přihlášené. Aplikace pošle HTTP požadavek, bridge ho po tvém schválení předá vybranému CLI (Claude Code, OpenAI Codex nebo Google Gemini přes `agy`) a vrátí odpověď. Běží na **Windows i Linuxu**, v tray nebo jako služba na serveru. Podpora Linuxu zatím není ověřená.

Bridge neukládá žádné API klíče k AI službám. Používá přihlášení, které má dané CLI.

**Co umí**

- Volba poskytovatele v panelu i v každém požadavku (`provider`).
- **Ochrana limitů:** kolik % session limitu smí bridge spotřebovat a při kolika % se zastaví. Viz [docs/cs/LIMITS.md](docs/cs/LIMITS.md).
- Ruční schválení s dobou platnosti, whitelist pracovních složek, log přístupů s filtry.
- Panel, tray menu a hlášky česky i anglicky.
- Nástroje vlastní aplikace přes MCP (Claude a Codex).

**Rychlý start**

Potřebuješ Node.js 20+ a aspoň jedno z uvedených CLI. Spuštění: `npm install` a `npm start` (tray s panelem) nebo `npm run headless` (jen server, panel na `http://127.0.0.1:7778/ui`). Potom v panelu zkopíruj **Bearer token** do své aplikace, vyber **poskytovatele**, nastav **limity** a vyplň **whitelist** složek.

**Bezpečnost**

Token plus schválení znamená, že volající může na tvém počítači číst, zapisovat a (podle nastaveného oprávnění) spouštět příkazy. Whitelist složek omezuje jen výchozí pracovní složku, **není to sandbox**. API ve výchozím stavu poslouchá na všech síťových rozhraních, nevystavuj ho do internetu bez TLS a omezení na známé adresy. Panel poslouchá jen na `127.0.0.1`.

**Dokumentace česky:** [přehled](docs/cs/README.md) · [API](docs/cs/API.md) · [Integrace](docs/cs/INTEGRATION.md) · [Konfigurace](docs/cs/CONFIGURATION.md) · [Bezpečnost](docs/cs/SECURITY.md) · [Řešení potíží](docs/cs/TROUBLESHOOTING.md)
