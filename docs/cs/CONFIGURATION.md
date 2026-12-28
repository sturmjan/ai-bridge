# Configuration — `bridge-config.json`

Reference pro všechny klíče v konfiguračním souboru bridge.

## Umístění

| Platform | Cesta |
| --- | --- |
| Windows | `%APPDATA%\AIBridge\bridge-config.json` (typicky `C:\Users\<user>\AppData\Roaming\AIBridge\`) |
| macOS | `~/Library/Application Support/AIBridge/bridge-config.json` |
| Linux | `~/.config/AIBridge/bridge-config.json` |

> Lze přepsat env var `AIBRIDGE_DATA_DIR=<cesta>` (užitečné pro testy s izolovaným configem).

Proměnné prostředí pro běh bez GUI a v [kontejneru](CONTAINER.md): `AIBRIDGE_HOST` přebije `host`; `AIBRIDGE_GUI_HOST` přesune panel mimo `127.0.0.1` a pak vyžaduje `AIBRIDGE_PANEL_PASSWORD` (12+ znaků). Nastavené heslo se vyžaduje i na loopbacku. Panel i tak odpovídá jen na požadavky adresované na `127.0.0.1` nebo `localhost`, takže se k němu dostaneš přes přesměrování portu nebo SSH tunel. Desktopová aplikace obě proměnné panelu ignoruje.

## Auto-vytvoření

Při prvním spuštění bridge:

1. Pokud config neexistuje → vytvoří `bridge-config.json` s defaulty + náhodný Bearer token (`cabr_<48 hex>`).
2. Pokud existuje legacy config v `ai-bridge/bridge-config.json` (pre-Electron) → migruje do `%APPDATA%`, originál se přejmenuje na `.migrated`.
3. Pokud NSIS instalátor zapsal `preferred-port.txt`, port z toho souboru se použije jako default.

## Poskytovatelé a limity

Nastavují se v panelu a platí hned, bez restartu.

| Klíč | Výchozí | Význam |
| --- | --- | --- |
| `enabled_providers` | `["claude"]` | Které smí klient použít |
| `default_provider` | `claude` | Když požadavek neřekne jiného |
| `provider_models` | `{}` | Výchozí model per poskytovatel |
| `codex_sandbox` | `workspace-write` | `read-only`, `workspace-write`, `danger-full-access` |
| `gemini_mode` | `accept-edits` | `plan`, `accept-edits`, `full` |
| `limits` | viz [LIMITS.md](LIMITS.md) | `enabled`, `share_pct`, `stop_pct`, `weekly_stop_pct`, `block_when_unknown` |

## Schéma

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
    "C:\\projekty\\mojeapp",
    "D:\\code"
  ],
  "log_level": "info",
  "ca_url": "https://ca.example.com",
  "ca_tool_token": "cabt_xyz789...",
  "autostart": true,
  "language": ""
}
```

## Reference klíčů

```config
title: bridge-config.json
port | 7777 | number | Port pro externí API (CA → bridge). Pokud obsazen, NSIS nabídne 7780/7790.
host | 0.0.0.0 | string | Bind address. 0.0.0.0 = všechny interfacy. Pro lokální testy lze 127.0.0.1.
tls.enabled | false | boolean | Zapnout HTTPS místo HTTP. Vyžaduje cert + key.
tls.cert | null | string | Cesta k PEM certifikátu (self-signed nebo Let's Encrypt).
tls.key | null | string | Cesta k PEM private key.
token | cabr_<random> | string | Bearer token, který CA musí poslat v `Authorization` hlavičce. Auto-gen při prvním spuštění.
allowed_workdirs | [] | array | Whitelist working directories. Prázdné pole = BEZ omezení (výchozí stav, před používáním vyplň). Cesty Windows-style se zpětnými lomítky.
log_level | info | enum | `debug` / `info` / `warn` / `error`. Aktuálně se používá jen pro `console.*` filtrování.
ca_url | "" | string | Base URL Centrální aplikace. Pro MCP tools, které volají zpět do CA. Bez koncového lomítka.
ca_tool_token | "" | string | Bearer token pro CA tools API (`cabt_*`). Z `?page=ai_settings` v CA.
autostart | true | boolean | Spouštět při přihlášení do Windows. Synchronizováno s `app.setLoginItemSettings()`. | DEFAULT
language | "" | string | Jazyk panelu, tray menu a hlášek: `en`, `cs`, nebo `""` = automaticky (podle jazyka systému). Env var `AIBRIDGE_LANG` má přednost.
```

## Detaily

### `port`

- Default `7777`. Pokud port je obsazen, NSIS instalátor během instalace fallbackuje na `7780` → `7790`.
- Změna za běhu: panel v tray → Whitelist & Network → změň → Save → restart bridge.
- Lokální GUI (Express server pro `/ui/*`) běží na **`port + 1`** (default 7778) na `127.0.0.1`.

### `host`

- Default `0.0.0.0` (poslouchá na všech interfacech). Nutné pokud CA běží mimo tvé PC (port forward přes router).
- Pro lokální-only testy `127.0.0.1`.

### `tls.*`

Default vypnuté (`enabled: false`). Pro produkční provoz **doporučeno zapnout** (CA → bridge přes internet bez TLS = MITM riziko).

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

V CA pak Bridge URL `https://...:7777` (CA musí akceptovat self-signed — viz `php` `CURLOPT_SSL_VERIFYPEER`, ale **NEDOPORUČUJE SE vypnout** v produkci).

#### Let's Encrypt

Pro veřejnou IP s doménou: `certbot certonly --standalone -d bridge.tvojadomena.cz` → cesty do configu.

### `token`

- Formát: `cabr_<48 hex chars>`.
- Auto-generovaný `crypto.randomBytes(24).toString('hex')` při prvním spuštění.
- Regenerace: tray panel → **Vygenerovat nový token** (zneplatní starý, **musíš updatnout v CA**!).
- Zařízení s tokenem dostane plný shell přístup → drž ho jako heslo.

### `allowed_workdirs`

Whitelist. Když CA pošle request s `workdir`, bridge ověří, že `workdir` je **uvnitř** některé whitelisted cesty (`path.relative()` nesmí začínat `..`).

- **Prázdné pole = bez omezení** (výchozí stav po prvním spuštění, doplň své cesty).
- **NEPŘIDÁVEJ** `C:\` — Claude by měl přístup ke všemu.
- Doporučeno: jeden konkrétní projekt, max. 2-3 cesty.

Format Windows: `C:\\projekty\\mojeapp` (zdvojené backslashe v JSON) nebo `C:/projekty/mojeapp` (forward slashe — Node si poradí).

### `log_level`

Aktuálně jen kosmetická hodnota (filtruje `console.*` výstup v `server.js`). Plný strukturovaný log se ukládá v ringbufferu v paměti a v `bridge-state.json`.

- `debug` — verbose, včetně přijatých payloadů
- `info` — default, normální requesty + chyby
- `warn` — jen varování + chyby
- `error` — jen chyby

### `ca_url` + `ca_tool_token`

Pro **MCP integraci** — Claude Code přes bridge MCP server volá CA tools API.

- `ca_url`: base URL CA (např. `https://ca.example.com`).
- `ca_tool_token`: token typu `cabt_*` z `?page=ai_settings` → sekce „Claude Code → Bridge tools API token".

Pokud nevyplníš → MCP integrace neaktivní, Claude má jen standardní filesystem/bash tools (Read, Edit, Bash, Grep, Glob, Write, Agent), ale **nemůže** volat `list_sites`, `propose_article_brief`, `draft_article`, `wp_create_post` atd.

### `autostart`

- `true` (default) — Electron při startu zaregistruje aplikaci do `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
- Toggle z tray menu → **Spouštět při přihlášení**.
- Persistuje se v configu i v OS — oboustranná synchronizace.

## State soubor — `bridge-state.json`

Vedle configu bridge ukládá runtime state:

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

| Klíč | Význam |
| --- | --- |
| `approval.approvedUntil` | Unix ms timestamp, do kdy je aktuální schválení platné. `null` = žádné. |
| `approval.ttlMs` | TTL z posledního schválení (8h / 30min / atd). |
| `pending` | Pole čekajících requestů (s ID, prompt summary, timestamp). |
| `log` | Posledních 30 záznamů (rolovací buffer). |

State se po restartu načte (schválení přežije restart, pokud TTL ještě platí).

## Ruční úprava configu

```bash
# Win
notepad %APPDATA%\AIBridge\bridge-config.json
```

Po editaci → tray → **Restartovat bridge**.

> **Pozor**: pokud editujš config za běhu bridge, Express server přepíše tvoje změny při dalším save z GUI. Vždy zavři/restartuj bridge před ručním editem.

## Reset do default

```bash
# Win
del %APPDATA%\AIBridge\bridge-config.json
del %APPDATA%\AIBridge\bridge-state.json
```

Restart bridge → vytvoří nový config s novým náhodným tokenem.

## Viz také

- [SECURITY.md](SECURITY.md) — bezpečné nastavení, rotace tokenů
- [INSTALLATION.md](INSTALLATION.md) — first-run setup
- [API.md](API.md) — co token autorizuje
