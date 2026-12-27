# Instalace — AI Bridge

End-user walkthrough pro instalaci `.exe` instalátoru na Windows.

> Pro vývojáře / dev mod (`npm start`) viz [DEVELOPMENT.md](DEVELOPMENT.md).

## Předpoklady

- **Windows 10 / 11** (x64).
- Internetové připojení (instalátor stahuje Node.js, pokud chybí).
- Účet s pravomocí instalovat aplikace (instalátor je per-user, NEvyžaduje admin pro instalaci do `%LOCALAPPDATA%\Programs\`; pokud zvolíš `Program Files`, admin bude potřeba).

## Krok 1 — Stažení

Z `dist/` (po `npm run build:win` — viz [RELEASE.md](RELEASE.md)) získáš:

- `AI-Bridge-Setup-1.0.0.exe` (cca 85–120 MB)

## Krok 2 — Spuštění instalátoru

Dvojklik. Pokud Windows zobrazí **„Windows protected your PC"** (SmartScreen), klikni:
1. **More info** (Více informací)
2. **Run anyway** (Přesto spustit)

Důvod: instalátor není code-signed (chybí EV cert).

## Krok 3 — Pre-install kontroly

Instalátor postupně zkontroluje:

### 3.1 Node.js ≥ 20

- **Pokud chybí**: zeptá se, zda stáhnout a nainstalovat **Node.js 22 LTS** (cca 30 MB z `nodejs.org`).
  - **Yes** → stáhne `node-v22.13.0-x64.msi` a tiše ho nainstaluje (`msiexec /qn /norestart`).
  - **No** → instalace se přeruší (bez Node.js bridge nepoběží).
- **Pokud je verze < 20** (TOO_OLD): nabídne upgrade. Můžeš odmítnout a pokračovat na vlastní riziko.
- **Pokud je verze ≥ 20**: proklouzne tichým zkontrolováním.

### 3.2 Claude CLI (`@anthropic-ai/claude-code`)

- **Pokud chybí**: instalátor nabídne `npm install -g @anthropic-ai/claude-code`.
  - **Yes** → spustí npm.
  - **No** → můžeš ho doinstalovat sám později. Bez claude CLI nebude bridge umět nic poslat do Claude.

### 3.3 Volný port 7777 (a 7778 pro lokální GUI)

- Instalátor přes `netstat` zkontroluje, zda port 7777 poslouchá.
- **Pokud BUSY**: nabídne **port 7780**. Pokud i ten je obsazený, **port 7790**.
- Vybraný port se uloží do `%APPDATA%\AIBridge\preferred-port.txt` a bridge ho při prvním startu načte.

### 3.4 Firewall

Automaticky přidá pravidlo:

```
netsh advfirewall firewall add rule name="AI Bridge ($port)"
  dir=in action=allow protocol=TCP localport=$port
```

Pokud máš jiný firewall (Norton, Kaspersky, Bitdefender), pridej pravidlo manuálně.

## Krok 4 — Volba instalační složky

Můžeš přepsat default (`%LOCALAPPDATA%\Programs\AI Bridge\`) přes **Browse...**. Pro `Program Files` si instalátor vyžádá admin práva.

## Krok 5 — Hotovo

Instalátor automaticky:

- ✅ Vytvoří **zkratku v Start menu**.
- ✅ Vytvoří **zkratku na Desktopu**.
- ✅ Zaregistruje **autostart při přihlášení** (`HKCU\...\Run\AI Bridge`).
- ✅ Spustí aplikaci (runAfterFinish).

Najdeš ji v **system tray** vedle hodin (možná pod šipkou „Show hidden icons"). Defaultní ikona je **šedá** (idle stav).

## Krok 6 — První spuštění

### 6.1 `claude login`

Bridge umí volat jen autorizovaný `claude` CLI. Otevři terminál (`cmd` / PowerShell):

```bash
claude login
```

Browser se otevře na anthropic.com → přihlásíš se → autorizace se uloží do `%USERPROFILE%\.config\claude\`.

> Pokud `claude login` skončí chybou „command not found", zkus zavřít a znova otevřít terminál (PATH se aktualizuje až v novém procesu po instalaci Node.js).

### 6.2 Otevření panelu

- **Dvojklik** na tray ikonu → otevře se okno bridge GUI.
- Nebo **pravý klik** → **Otevřít panel**.

V panelu uvidíš:
- **Bearer token** — `cabr_...` (auto-generovaný, klikni **Kopírovat**).
- **Whitelist working directories** — defaultně prázdný (= BEZ omezení, před používáním doplň své cesty).
- **Pending requests** — prázdné.
- **Log** — posledních 30 událostí.

### 6.3 Whitelist

Přidej cesty, kam Claude Code smí. Doporučeno minimálně:

- `C:\projekty\mojeapp` (tvůj working dir)
- NEPŘIDÁVEJ `C:\` celý — Claude by se dostal kamkoliv.

Save.

## Krok 7 — Propojení s CA

Otevři Centrální aplikaci → **Nastavení → AI asistent**.

| Pole | Hodnota |
| --- | --- |
| Provider | **Claude Code (lokální PC)** |
| Bridge URL | `http://<tvoje-public-ip>:7777` (nebo `http://localhost:7777` pro lokální testy) |
| Bearer token | Z panelu (Kopírovat) |
| Default working directory | `C:/projekty/mojeapp` (musí být ve whitelistu) |
| Doba platnosti schválení | 8 h (default) / 30 min / atd. |
| (volitelné) **Bridge tools API token** | `cabt_...` z `?page=ai_settings` v CA |

Klik **Otestovat** → očekáváno `Bridge funguje (vX.X.X)`. Save.

> **Port forward**: Pokud CA běží na hostingu mimo tvou síť, otevři port 7777 na routeru → tvé PC. Bezpečnost: bridge je za Bearer tokenem, ale TLS nemá (viz [SECURITY.md](SECURITY.md)).

## Krok 8 — První dotaz

V CA otevři **AI chat** a pošli zprávu.

1. Bridge tray ikona zčervená a začne **pulsovat**.
2. Vyskočí **Windows toast notifikace**: „Centrální aplikace žádá o připojení". Klik na ni otevře panel.
3. V panelu klikni **Schválit (na 8 h)**.
4. Tray ikona zezelená.
5. CA dostane odpověď.

Po dobu TTL (8 h) bude každý další request bez ptaní.

## Update na novou verzi

> Auto-update zatím není podporován (manuální).

1. Stáhni nový `AI-Bridge-Setup-1.0.0.exe`.
2. Spusť. Stará verze se přepíše, **`%APPDATA%\AIBridge\` zůstává nedotčená** (token, whitelist, schválení se zachovají).

## Odinstalace

`Settings → Apps → AI Bridge → Uninstall`. Konfigurace v `%APPDATA%\AIBridge\` zůstane (lze smazat ručně).

## Co dál

- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — pokud něco nefunguje.
- [CONFIGURATION.md](CONFIGURATION.md) — pokročilá konfigurace (TLS, custom port, log level).
- [SECURITY.md](SECURITY.md) — co rotovat, jak chránit token.
