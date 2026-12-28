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
- Several keys, each limited to text only, reading one folder, or full access. Each extra key can expire and have a cap of requests per day.
- Remote access over Tailscale or Cloudflare Tunnel. See [docs/REMOTE_ACCESS.md](docs/REMOTE_ACCESS.md).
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

## Security: how it is built and what you risk

> [!CAUTION]
> The bridge runs under your user account and **is not a sandbox**. A **full** key equals handing over your computer. `chat` and `read` keys are limited only by the Claude CLI's permission flags, not by the operating system.

| Risk | Recommendation |
| --- | --- |
| Full key: files, commands, network, even approving itself | Never share it |
| The folder whitelist only checks the starting folder | Do not rely on it |
| Other people spend your subscription and may break the provider's terms | Check the terms, set limits |
| A text-key holder can get your account e-mail out of the model | Separate sign-in or account |
| Prompts and answers are logged unencrypted | Tell your users |
| `0.0.0.0` means unencrypted HTTP on your network | Listen on `127.0.0.1`, use a tunnel |

**How to run it:** for yourself, on `127.0.0.1` (plus Tailscale for your other devices). For other people, in a [container](docs/CONTAINER.md) with one `chat` key per person, approval on and a stop limit. Full analysis: [docs/SECURITY.md](docs/SECURITY.md).

## Data

| OS | Folder |
| --- | --- |
| Windows | `%APPDATA%\AIBridge\` |
| Linux | `~/.config/AIBridge/` |
| macOS | `~/Library/Application Support/AIBridge/` |

Set another path with `AIBRIDGE_DATA_DIR`.

## Documentation

[Keys and remote access](docs/REMOTE_ACCESS.md) · [Container](docs/CONTAINER.md) · [Providers](docs/PROVIDERS.md) · [Limits](docs/LIMITS.md) · [Linux](docs/LINUX.md) · [API](docs/API.md) · [Integration](docs/INTEGRATION.md) · [Configuration](docs/CONFIGURATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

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
- Víc klíčů, každý omezený na jen text, čtení jedné složky, nebo plný přístup. Dalším klíčům jde nastavit platnost a počet dotazů za den.
- Vzdálený přístup přes Tailscale nebo Cloudflare Tunnel. Viz [docs/cs/REMOTE_ACCESS.md](docs/cs/REMOTE_ACCESS.md).
- Ruční schválení s dobou platnosti, whitelist pracovních složek, log přístupů s filtry.
- Panel, tray menu a hlášky česky i anglicky.
- Nástroje vlastní aplikace přes MCP (Claude a Codex).

**Rychlý start**

Potřebuješ Node.js 20+ a aspoň jedno z uvedených CLI. Spuštění: `npm install` a `npm start` (tray s panelem) nebo `npm run headless` (jen server, panel na `http://127.0.0.1:7778/ui`). Potom v panelu zkopíruj **Bearer token** do své aplikace, vyber **poskytovatele**, nastav **limity** a vyplň **whitelist** složek.

### Bezpečnost: jak je to postavené a co riskuješ

> [!CAUTION]
> Bridge běží pod tvým uživatelským účtem a **není to sandbox**. **Plný** klíč znamená totéž co předat počítač. Klíče `chat` a `read` omezují jen přepínače oprávnění Claude CLI, ne operační systém.

| Riziko | Doporučení |
| --- | --- |
| Plný klíč: soubory, příkazy, síť, i schválení sebe sama | Nikdy ho nesdílej |
| Whitelist složek kontroluje jen výchozí složku | Nespoléhej na něj |
| Cizí lidé čerpají tvé předplatné a můžeš porušit podmínky poskytovatele | Ověř podmínky, nastav limity |
| Držitel textového klíče může z modelu dostat e-mail účtu | Oddělené přihlášení nebo účet |
| Dotazy a odpovědi se logují nešifrovaně | Řekni to uživatelům |
| `0.0.0.0` znamená nešifrované HTTP v síti | Poslouchej na `127.0.0.1`, použij tunel |

**Jak to provozovat:** pro sebe na `127.0.0.1` (plus Tailscale pro další zařízení). Pro jiné lidi v [kontejneru](docs/cs/CONTAINER.md), každému vlastní `chat` klíč, schvalování zapnuté a stop limit. Celý rozbor: [docs/cs/SECURITY.md](docs/cs/SECURITY.md).

**Dokumentace česky:** [přehled](docs/cs/README.md) · [Klíče a vzdálený přístup](docs/cs/REMOTE_ACCESS.md) · [Kontejner](docs/cs/CONTAINER.md) · [API](docs/cs/API.md) · [Integrace](docs/cs/INTEGRATION.md) · [Konfigurace](docs/cs/CONFIGURATION.md) · [Bezpečnost](docs/cs/SECURITY.md) · [Řešení potíží](docs/cs/TROUBLESHOOTING.md)
