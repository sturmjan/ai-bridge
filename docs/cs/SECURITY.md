# Security — AI Bridge

> ⚠️ **Bridge daemon poskytuje plný shell + filesystem přístup k tvému PC.** Cokoliv, kdo má Bearer token a síťový přístup k portu, může spouštět jakékoliv příkazy ve whitelisted složkách.

## Threat model

### Aktiva

| Aktivum | Hodnota | Důsledek kompromitace |
| --- | --- | --- |
| **Bearer token** (`cabr_*`) | Plný přístup k bridge | Útočník spustí libovolný `claude` prompt (= shell + filesystem) |
| **CA tools token** (`cabt_*`) | Přístup k CA endpointům | Útočník vytvoří/edituje WP posty, briefs, atd. |
| **Whitelisted složky** | Source code, secrets v `.env` | Exfiltrace, modifikace, smazání |
| **`claude login` credentials** | Anthropic API access | Útočník účtuje na tvůj Anthropic účet |

### Aktoři

- **Externí útočník** přes internet (port 7777 forwardnutý na router).
- **Lokální malware** na tvém PC.
- **Insider** s fyzickým přístupem k zařízení.

### Hranice důvěry

```mermaid
flowchart LR
  subgraph Internet
    CA[CA hosting]
    Attacker[Útočník]
  end
  subgraph PC [Tvé PC]
    Bridge[Bridge daemon :7777]
    BridgeGUI[GUI :7778 lokál]
    Claude[claude CLI]
    FS[Filesystem]
  end

  CA -->|HTTPS+Bearer| Bridge
  Attacker -.->|HTTP+Bearer| Bridge
  Bridge --> Claude --> FS
  Bridge -.->|jen 127.0.0.1| BridgeGUI

  style Attacker fill:#fee
  style Bridge fill:#fef9c3
```

Trust boundaries:
- **Internet → Bridge**: chráněno Bearer tokenem + (volitelné) TLS.
- **Bridge → Claude**: žádné — bridge volá claude jako subprocess s plnými právy uživatele.
- **GUI → Bridge**: localhost only, bez auth — předpokládá se že kdo má fyzický přístup k tvému PC, má i tvé heslo.

## Bezpečnostní mechanismy

### 1. Bearer token (`cabr_*`)

- 24 random bytů (192 bit) → hex (`cabr_<48 chars>`).
- Generovaný `crypto.randomBytes()` (CSPRNG).
- **Brute-force odolnost**: 2^192 ≈ ∞.
- Drží se v plaintextu v `bridge-config.json` (`%APPDATA%\AIBridge\`) — defaultní permissions Win = jen aktuální uživatel.

**Jak útočník token získá:**
- Phishing/social engineering — uživatel si ho zkopíruje na napadnutý web/Slack.
- Lokální malware čte `%APPDATA%`.
- Síťové sniffování pokud TLS vypnuté + komunikace přes nezabezpečenou síť.

**Mitigace:**
- Token NIKDY necopy-pasteuj jinam než do CA admin sekce (nejlépe přes Settings → AI asistent).
- Drž TLS zapnuté pro produkční provoz (viz níže).
- Při podezření **regeneruj** přes tray panel.

### 2. Whitelist working directories

Bridge před spuštěním CLI porovná `workdir` s whitelistem (`inWhitelist()` v `src/server.js`). Symlinky se nejdřív rozbalí a prázdný seznam znamená bez omezení.

- Požadavek si nemůže zvolit výchozí složku mimo whitelist.
- NEOMEZUJE, co CLI dělá potom: podle oprávnění poskytovatele může číst, zapisovat a spouštět příkazy i jinde.

> **Důsledek**: whitelist NENÍ kompletní sandbox. Pokud útočník dostane Claude k běhu, může přes Bash uniknout. Mitigace: drž `claude --permission-mode` nebo (lépe) drž token tak, aby se k němu nedostal nikdo nepovolaný.

### 3. TTL approvalu

Defaultně 8 h. Po vypršení další request → 202 + nová pending notifikace.

**Doporučená konfigurace**:
- **Pracovní den**: 8 h (default).
- **Citlivé operace**: 30 min.
- **Před začátkem práce**: tray menu → „Předem schválit na 30 min".
- **Po práci**: tray menu → „Zrušit aktivní schválení".

### 4. Localhost-only GUI

`/ui/*` poslouchá na `127.0.0.1` (ne `0.0.0.0`). Útočník z internetu se k schvalovacímu rozhraní **nedostane**, i kdyby měl token. Pouze:
- Lokální procesy.
- Útočník s fyzickým přístupem.
- (Riziko) Lokální malware zfalšující HTTP request na `127.0.0.1:7778`.

### 5. Single-instance lock

`app.requestSingleInstanceLock()` — spuštění druhé instance se neukáže. Brání duplicitnímu listenování na stejných portech.

### 6. Autostart se „openAsHidden"

Při Windows přihlášení bridge startuje **bez okna** (jen tray). Window se otevře jen na uživatelskou akci (dvojklik tray, toast click). Snižuje attack surface — uživatel nemůže omylem nechat panel otevřený neuzamčené pracovní stanici.

## Hardening — co udělat

### Povinně

- [x] Token ≥ 192 bit (✅ default).
- [x] Whitelist nastaven na minimum (✅ default = prázdný, uživatel přidá).
- [x] Firewall pravidlo jen na bridge port (✅ instalátor přidává).
- [ ] **TLS pro produkci** (❌ default off — viz níže).

### TLS setup pro produkci

Self-signed cert (jednodušší, nejistější):

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=bridge.tvuj-host.cz"
```

`bridge-config.json`:
```json
{
  "tls": {
    "enabled": true,
    "cert": "C:/certs/cert.pem",
    "key": "C:/certs/key.pem"
  }
}
```

V CA: Bridge URL `https://...:7777`. **CA musí akceptovat self-signed** (PHP `CURLOPT_SSL_VERIFYPEER=true` + cert do trust storu, NE `CURLOPT_SSL_VERIFYPEER=false` v produkci).

#### Lepší: Let's Encrypt + reverse proxy

Pro veřejnou IP s doménou:

```
Internet ──HTTPS──> nginx (cert z LE) ──HTTP──> 127.0.0.1:7777 (bridge)
```

nginx config:
```nginx
server {
  listen 443 ssl;
  server_name bridge.tvojadomena.cz;
  ssl_certificate     /etc/letsencrypt/live/bridge.tvojadomena.cz/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/bridge.tvojadomena.cz/privkey.pem;
  location / {
    proxy_pass http://127.0.0.1:7777;
    proxy_buffering off;
    proxy_read_timeout 300s;
  }
}
```

> Pozor: Nginx → bridge přes HTTP. Pokud nginx běží na **stejném** PC, ok. Pokud ne, bridge musí mít TLS sám.

### Doporučeno

- [ ] **Síťová izolace**: pokud možno NEFORWARDOVAT port 7777 na router. Místo toho VPN (Tailscale, WireGuard) → bridge poslouchá jen na VPN interface.
- [ ] **TTL ≤ 1 h** pro citlivé projekty.
- [ ] **Regenerace tokenu** každé 3 měsíce.
- [ ] **Audit log review** — každý týden projdi `/ui/api/state.log` (posledních 30 entries) — netypické requesty?
- [ ] **Whitelist co nejmenší** — jen 1-2 cesty, NIKDY `C:\`, `%USERPROFILE%`, atd.
- [ ] **`.env` mimo whitelisted složky** — pokud Claude má read access k whitelisted složce a tam je `.env`, **prozradí secrets**.

### Volitelně (paranoia level)

- [ ] **Code-signing** instalátoru (~$200/rok EV cert) — eliminuje SmartScreen warning.
- [ ] **Container isolation** — bridge v Docker/Hyper-V VM s read-only filesystem mountem.
- [ ] **Monitoring** — fail2ban-like na 401/403 spike (manuálně, log review).

## Co rotovat při kompromitaci

| Co se stalo | Co rotovat |
| --- | --- |
| Token unikl | `cabr_*` token (regen v tray) + token v CA |
| `cabt_*` (CA tools token) unikl | V CA: `?page=ai_settings` → regen Bridge tools API token |
| Anthropic credentials uniknu | `claude logout` + `claude login` znovu, revoke API key v Anthropic console |
| Celé PC kompromitované | Reinstal Win, nový bridge install s novým tokenem |

## Známá omezení

- **Bash tool útěk**: Claude má plný shell. Whitelist chrání jen `cwd`, ne `cd`. Mitigace = nedávat token nikomu nepovolanému.
- **No audit chain**: log je in-memory ringbuffer (30 entries) + `bridge-state.json`. Po restartu se starší logy ztratí. Pro long-term audit přidej forward do externího sink (Loki, Datadog).
- **TLS default off**: pohodlí > security pro lokální dev. Pro produkci zapnout.
- **Localhost GUI bez auth**: lokální malware může zneužít. Mitigace = OS-level malware protection.
- **`%APPDATA%\AIBridge\bridge-config.json` v plaintextu**: token je čitelný pro každý proces běžící pod tvým účtem. Win ACL chrání před jinými uživateli, ne před malware.
- **Žádný rate limit**: brute-force tokenu je 2^192 — irrelevantní. Brute-force `claude` API je problém Anthropic.

## Reportování chyb

Bezpečnostní bug → použij soukromé hlášení zranitelnosti na GitHubu (záložka Security, „Report a vulnerability“). NE veřejné issues.

## Viz také

- [CONFIGURATION.md](CONFIGURATION.md) — TLS setup detail
- [API.md](API.md) — auth flow
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — 401/403 debug
