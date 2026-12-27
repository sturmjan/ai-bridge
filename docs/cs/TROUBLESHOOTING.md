# Troubleshooting — AI Bridge

Časté problémy + řešení. Seřazeno podle frekvence.

## Connection / Auth

### CA hlásí `401 Unauthorized`

**Příčina**: Token v CA neodpovídá tomu v `bridge-config.json`.

**Řešení**:
1. Otevři tray panel → **Kopírovat Bearer token**.
2. V CA: `?page=ai_settings` → Claude Code → vlož token → Save.
3. Klik **Otestovat** → mělo by být `Bridge funguje (vX.X.X)`.

Pokud stále 401:
- Zkontroluj že kopírovaný token nemá leading/trailing whitespace.
- Zkontroluj `%APPDATA%\AIBridge\bridge-config.json` → pole `token`.
- Pokud nesedí, regen v panelu („Vygenerovat nový token") + update v CA.

### CA hlásí `202 Accepted` / „Čekám na schválení"

**Příčina**: Bridge je v idle stavu, čeká na user approval.

**Řešení**:
1. Klik na tray ikonu → **Otevřít panel**.
2. Klik **Schválit (na 8 h)**.
3. Nebo v tray menu → **Předem schválit na 8 h**.

Pokud notifikace nepřišla:
- Windows má disabled toast notifications? `Settings → Notifications → AI Bridge → On`.
- Tray ikona je červená a pulsuje? Pokud ne, restartuj bridge (tray menu → **Restartovat bridge**).

### CA hlásí `403 Forbidden`

**Příčina**: `workdir` mimo whitelist.

**Řešení**:
- V CA: pole **Default working directory** → cesta musí být uvnitř whitelisted složky v bridge.
- V tray panelu → Whitelist → přidej cestu nebo nech `claude_code_default_workdir` v CA prázdný (Claude pak běží v default workdir).

### CA hlásí `connect ECONNREFUSED`

**Příčina**: Bridge neběží nebo špatný port/host.

**Řešení**:
1. Tray ikona viditelná? Pokud ne, spusť app ze Start menu.
2. Test z vlastního PC: `curl http://localhost:7777/api/ping -H "Authorization: Bearer cabr_..."`.
3. Pokud z localhost OK, ale z CA `ECONNREFUSED`:
   - Port forward na routeru? (Public IP → tvé PC port 7777)
   - Firewall? `netsh advfirewall firewall show rule name="AI Bridge (7777)"`
   - `host` je `0.0.0.0` v `bridge-config.json`? (Ne `127.0.0.1` — to by zamezilo externímu přístupu.)

### `Bridge funguje (vX.X.X)` ale chat selže

**Příčina**: Auth OK, ale claude CLI / MCP / workdir má issue.

**Řešení**: zkontroluj log v tray panelu (Log sekce). Tam bude konkrétní chyba (`claude_error`, `claude_not_found`, atd).

---

## Claude CLI

### `Claude Code native binary not found`

**Příčina**: Bridge nemůže najít `claude` binary.

**Řešení**:
- `where claude` v cmd → mělo by vrátit cestu.
- Pokud chybí: `npm i -g @anthropic-ai/claude-code`.
- Pokud npm install OK, ale where ne: PATH se neaktualizoval. Zavři/otevři terminál, restartuj bridge.
- Override: env var `CLAUDE_CODE_PATH=C:\Users\<ty>\AppData\Roaming\npm\claude.cmd`.

### `claude: command not found` v bridge logu

**Příčina**: Stejné jako výše + bridge spawnuje subprocess s rodičovským PATH (ne uživatelským).

**Řešení**:
- Restartuj bridge přes tray menu (refresh PATH).
- Pokud nefunguje, restartuj **celé Windows** (autostart pak chytne updated PATH).
- Worst case: ručně doplň PATH v `electron/main.cjs`:
  ```js
  process.env.PATH = process.env.PATH + ';' + path.join(os.homedir(), 'AppData/Roaming/npm');
  ```

### `claude login` hlásí „not authenticated"

**Příčina**: Anthropic auth flow se nedokončil.

**Řešení**:
1. V cmd: `claude logout` (pro jistotu).
2. `claude login` → otevře browser → přihlas se.
3. Restartuj bridge.

### Claude vrací nesmyslné odpovědi / pomalé

**Příčina**: může to být model issue, ne bridge.

**Řešení**:
- Ověř že máš aktivní Anthropic účet s creditem (Anthropic console).
- Test mimo bridge: v terminálu `claude --print "Hello"`. Pokud i to selhává, problém není v bridge.
- Pokud bridge log obsahuje truncated stream → zkus zvětšit `max_turns` v CA setttings (default 8).

---

## Porty / Network

### `EADDRINUSE` při startu

**Příčina**: Port 7777 (nebo 7778 GUI) obsazen jiným procesem.

**Řešení**:
1. `netstat -ano | findstr :7777` → najdi PID.
2. `tasklist /FI "PID eq <PID>"` → co to je?
3. Pokud lze, ukončit. Jinak změň port:
   - Tray panel → Network sekce → změň port na 7780.
   - Nebo edituj `%APPDATA%\AIBridge\bridge-config.json` → `port: 7780` → restart.
   - Pamatuj updatnout firewall pravidlo + CA URL.

### Toast notifikace nepřicházejí

**Příčina**: Windows toast vyžaduje:
- `app.setAppUserModelId('cz.sturm.aibridge')` (✅ nastaveno).
- Notifications enabled v Settings.
- Aplikace má Start Menu shortcut (✅ instalátor vytváří).

**Řešení**:
1. `Settings → System → Notifications → AI Bridge → On`.
2. Reinstal instalátor (občas restart Windows fixne registraci).
3. Test: `New-BurntToastNotification` v PowerShell — pokud i to selhává, je to OS-level issue.

### Tray ikona neukazuje stav

**Příčina**: Stav nesedí s vykresleným ikonem.

**Řešení**:
- Tray menu → **Restartovat bridge**.
- Pokud ikona zmizela: tray menu → **Ukončit** + Start menu → spusť znova.
- Pokud setrvává problém, smaž `electron/tray-*.ico` + spusť `npm run build:icons` (vyžaduje dev install).

---

## Whitelist / Workdir

### `403 Working directory mimo whitelist`

**Příčina**: CA poslal `workdir`, který není uvnitř `allowed_workdirs`.

**Řešení**:
- Tray panel → Whitelist → přidej cestu, kterou CA posílá.
- Cesty case-sensitive na unix-like, na Win nezáleží — ale **slashes**: `C:\projekty\app` i `C:/projekty/app` fungují.
- Prázdné `allowed_workdirs: []` povolí každou složku (NEDOPORUČENO).

### Claude říká „I don't have permission to read that file"

**Příčina**: Cesta je mimo claude `cwd` (whitelist neřeší read-mimo-cwd).

**Řešení**:
- V Claude prompt přidej kontext: „read /full/absolute/path".
- Nebo posuň `workdir` v CA výš v hierarchii.

---

## Konfigurace / Persistence

### Konfigurace zmizela po reinstall

**Příčina**: Buď legacy migrace nebo špatný adresář.

**Řešení**:
- Hledej v `%APPDATA%\AIBridge\bridge-config.json` (default).
- Pokud existuje `bridge-config.json.migrated` v ROOT projektu (legacy), přejmenuj zpět na `bridge-config.json`.
- Pokud nic, smůla — token byl ztracen, regen + update v CA.

### Změny v configu přes panel se neukládají

**Příčina**: Permission issue na `%APPDATA%`.

**Řešení**:
- Spusť app jako admin (one-time test).
- Pokud OK: tvůj user nemá write na AppData (vzácné). Resetuj permissions: `icacls %APPDATA%\AIBridge /grant %USERNAME%:F /T`.

### Autostart se nezapíná

**Příčina**: `setLoginItemSettings` selhává tiše.

**Řešení**:
1. Tray menu → odškrtni → znovu zaškrtni.
2. `regedit` → `HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run` → měla by tam být položka `AI Bridge`.
3. Pokud ne, ručně: `New → String Value` → name `AI Bridge` → data cesta k `.exe`.

---

## Build / Dev

### `npm install` selhává na sharp

**Příčina**: sharp vyžaduje VS Build Tools / Python.

**Řešení**:
```bash
npm install --build-from-source=false sharp
```
Nebo nainstaluj VS Build Tools 2022 (Workload „Desktop development with C++").

### `npm run build:win` selhává

**Příčina**: chybí cert / sign nebo electron-builder bug.

**Řešení**:
- Pro local build (bez signing): mělo by jít out-of-box.
- Pokud `code signing failed`: máš nastavený `CSC_LINK`/`CSC_KEY_PASSWORD`? Pro local dev odstraň.
- Pokud `EBUSY ico`: zavři Explorer s otevřeným `dist/` adresářem.

### `electron .` startuje, ale crashne

**Příčina**: missing `public/dist/styles.css` (Tailwind nebyl buildnutý).

**Řešení**: `npm run build:css`.

---

## Diagnostické příkazy

### Kompletní health check

```bash
# 1. Node + claude
node --version
claude --version

# 2. Bridge port listening
netstat -ano | findstr :7777
netstat -ano | findstr :7778

# 3. Firewall
netsh advfirewall firewall show rule name="AI Bridge (7777)"

# 4. Bridge ping (lokál)
curl http://localhost:7777/api/ping -H "Authorization: Bearer cabr_..."

# 5. Bridge state (lokál GUI)
curl http://localhost:7778/ui/api/state

# 6. Config soubor
type %APPDATA%\AIBridge\bridge-config.json
```

### Reset do default

```bash
# 1. Ukončit bridge (tray menu → Ukončit).
# 2. Smazat config + state:
del %APPDATA%\AIBridge\bridge-config.json
del %APPDATA%\AIBridge\bridge-state.json
# 3. Spustit znovu — vytvoří fresh config s novým tokenem.
```

### Zapnout debug log

V tray panelu → změň `log_level` na `debug` (TODO: pokud není v UI, edituj config ručně + restart).

Log v `bridge-state.json.log[]` (posledních 30) + `console.log` v terminálu pokud spuštěno z `npm start`.

## Viz také

- [INSTALLATION.md](INSTALLATION.md) — first-run flow
- [CONFIGURATION.md](CONFIGURATION.md) — config reference
- [SECURITY.md](SECURITY.md) — security warnings
