# Troubleshooting - AI Bridge

Common problems and solutions, ordered by frequency.

## Connection / Auth

### CA reports `401 Unauthorized`

**Cause**: The token in CA does not match the one in `bridge-config.json`.

**Solution**:
1. Open the tray panel → **Overview** → **Bearer token** → **Copy**.
2. In CA (the client application): `?page=ai_settings` → Claude Code → paste the token → Save.
3. Click **Test** → you should get `Bridge works (vX.X.X)`.

If you still get 401:
- Check that the copied token has no leading or trailing whitespace.
- Check `%APPDATA%\AIBridge\bridge-config.json` → field `token`.
- If it does not match, regenerate it in the panel (**Generate new**) and update it in CA.

### CA reports `202 Accepted` / "Waiting for approval"

**Cause**: The bridge is idle and waiting for user approval.

**Solution**:
1. Click the tray icon → **Open panel**.
2. Click **Approve (for 8 hours)**.
3. Or in the tray menu → **Pre-approve for 8 h**.

If no notification arrived:
- Are Windows toast notifications disabled? `Settings → Notifications → AI Bridge → On`.
- Is the tray icon red and pulsing? If not, restart the bridge (tray menu → **Restart bridge**).

### CA reports `403 Forbidden`

**Cause**: `workdir` is outside the whitelist.

**Solution**:
- In CA: field **Default working directory** → the path must be inside a whitelisted folder of the bridge.
- In the tray panel → **Folders and tools** → **Whitelist working directories** → add the path, or leave `claude_code_default_workdir` empty in CA (Claude then runs in the default workdir).

### CA reports `connect ECONNREFUSED`

**Cause**: The bridge is not running, or the port/host is wrong.

**Solution**:
1. Is the tray icon visible? If not, start the app from the Start menu.
2. Test from your own PC: `curl http://localhost:7777/api/ping -H "Authorization: Bearer cabr_..."`.
3. If localhost works but CA gets `ECONNREFUSED`:
   - Port forward on the router? (Public IP → your PC, port 7777)
   - Firewall? `netsh advfirewall firewall show rule name="AI Bridge (7777)"`
   - Is `host` set to `0.0.0.0` in `bridge-config.json`? (Not `127.0.0.1`, that would block external access.)

### `Bridge works (vX.X.X)` but the chat fails

**Cause**: Auth is OK, but there is a problem with the claude CLI, MCP or workdir.

**Solution**: check the log in the tray panel (**Access log** tab). It contains the specific error (`claude_error`, `claude_not_found`, etc.).

---

## Claude CLI

### `Claude Code native binary not found`

**Cause**: The bridge cannot find the `claude` binary.

**Solution**:
- `where claude` in cmd → should return a path.
- If it is missing: `npm i -g @anthropic-ai/claude-code`.
- If npm install succeeded but `where` finds nothing: PATH was not refreshed. Close and reopen the terminal, restart the bridge.
- Override: env var `CLAUDE_CODE_PATH=C:\Users\<you>\AppData\Roaming\npm\claude.cmd`.

### `claude: command not found` in the bridge log

**Cause**: Same as above, plus the bridge spawns the subprocess with the parent PATH (not the user's).

**Solution**:
- Restart the bridge from the tray menu (refreshes PATH).
- If that does not help, restart **Windows** (autostart then picks up the updated PATH).
- Worst case: extend PATH manually in `electron/main.cjs`:
  ```js
  process.env.PATH = process.env.PATH + ';' + path.join(os.homedir(), 'AppData/Roaming/npm');
  ```

### `claude login` reports "not authenticated"

**Cause**: The Anthropic auth flow did not finish.

**Solution**:
1. In cmd: `claude logout` (to be safe).
2. `claude login` → opens the browser → sign in.
3. Restart the bridge.

### Claude returns nonsense or is slow

**Cause**: it may be a model issue, not the bridge.

**Solution**:
- Check that you have an active Anthropic account with credit (Anthropic console).
- Test outside the bridge: run `claude --print "Hello"` in a terminal. If that fails too, the problem is not in the bridge.
- If the bridge log shows a truncated stream → try increasing `max_turns` in the CA settings (default 8).

---

## Ports / Network

### `EADDRINUSE` on start

**Cause**: Port 7777 (or 7778 for the GUI) is used by another process.

**Solution**:
1. `netstat -ano | findstr :7777` → find the PID.
2. `tasklist /FI "PID eq <PID>"` → what is it?
3. Stop it if you can. Otherwise change the port:
   - Tray panel → Network section → change the port to 7780.
   - Or edit `%APPDATA%\AIBridge\bridge-config.json` → `port: 7780` → restart.
   - Remember to update the firewall rule and the URL in CA.

### Toast notifications do not arrive

**Cause**: Windows toasts require:
- `app.setAppUserModelId('cz.sturm.aibridge')` (✅ set).
- Notifications enabled in Settings.
- A Start menu shortcut for the application (✅ created by the installer).

**Solution**:
1. `Settings → System → Notifications → AI Bridge → On`.
2. Reinstall with the installer (sometimes a Windows restart fixes the registration).
3. Test: `New-BurntToastNotification` in PowerShell. If that fails too, it is an OS-level issue.

### The tray icon does not reflect the state

**Cause**: The state does not match the rendered icon.

**Solution**:
- Tray menu → **Restart bridge**.
- If the icon disappeared: tray menu → **Quit**, then start the app again from the Start menu.
- If the problem persists, delete `electron/tray-*.ico` and run `npm run build:icons` (requires a dev install).

---

## Whitelist / Workdir

### `403 Working directory is outside the bridge whitelist`

**Cause**: CA sent a `workdir` that is not inside `allowed_workdirs`.

**Solution**:
- Tray panel → **Folders and tools** → **Whitelist working directories** → add the path CA sends.
- Paths are case-sensitive on unix-like systems, not on Windows. As for **slashes**: both `C:\projects\app` and `C:/projects/app` work.
- An empty `allowed_workdirs: []` allows every folder (NOT RECOMMENDED).

### Claude says "I don't have permission to read that file"

**Cause**: The path is outside the claude `cwd` (the whitelist does not handle reads outside cwd).

**Solution**:
- Add context to the Claude prompt: "read /full/absolute/path".
- Or move `workdir` in CA higher up in the hierarchy.

---

## Configuration / Persistence

### The configuration disappeared after a reinstall

**Cause**: Either legacy migration or the wrong directory.

**Solution**:
- Look in `%APPDATA%\AIBridge\bridge-config.json` (default).
- If `bridge-config.json.migrated` exists in the project ROOT (legacy), rename it back to `bridge-config.json`.
- If there is nothing, the token is lost: regenerate it and update it in CA.

### Config changes made in the panel are not saved

**Cause**: A permission problem on `%APPDATA%`.

**Solution**:
- Run the app as admin (one-time test).
- If that works: your user has no write access to AppData (rare). Reset the permissions: `icacls %APPDATA%\AIBridge /grant %USERNAME%:F /T`.

### Autostart does not turn on

**Cause**: `setLoginItemSettings` fails silently.

**Solution**:
1. Tray menu → uncheck **Start at sign-in** → check it again.
2. `regedit` → `HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run` → there should be an `AI Bridge` entry.
3. If not, add it manually: `New → String Value` → name `AI Bridge` → data: path to the `.exe`.

---

## Build / Dev

### `npm install` fails on sharp

**Cause**: sharp requires VS Build Tools / Python.

**Solution**:
```bash
npm install --build-from-source=false sharp
```
Or install VS Build Tools 2022 (workload "Desktop development with C++").

### `npm run build:win` fails

**Cause**: missing cert / signing problem or an electron-builder bug.

**Solution**:
- A local build (without signing) should work out of the box.
- If you get `code signing failed`: do you have `CSC_LINK`/`CSC_KEY_PASSWORD` set? Remove them for local development.
- If you get `EBUSY ico`: close the Explorer window that has the `dist/` folder open.

### `electron .` starts but crashes

**Cause**: missing `public/dist/styles.css` (Tailwind was not built).

**Solution**: `npm run build:css`.

---

## Diagnostic commands

### Full health check

```bash
# 1. Node + claude
node --version
claude --version

# 2. Bridge port listening
netstat -ano | findstr :7777
netstat -ano | findstr :7778

# 3. Firewall
netsh advfirewall firewall show rule name="AI Bridge (7777)"

# 4. Bridge ping (local)
curl http://localhost:7777/api/ping -H "Authorization: Bearer cabr_..."

# 5. Bridge state (local GUI)
curl http://localhost:7778/ui/api/state

# 6. Config file
type %APPDATA%\AIBridge\bridge-config.json
```

### Reset to defaults

```bash
# 1. Quit the bridge (tray menu → Quit).
# 2. Delete config + state:
del %APPDATA%\AIBridge\bridge-config.json
del %APPDATA%\AIBridge\bridge-state.json
# 3. Start it again, it creates a fresh config with a new token.
```

### Turn on the debug log

In the tray panel → change `log_level` to `debug` (TODO: if it is not in the UI, edit the config manually and restart).

The log is in `bridge-state.json.log[]` (last 30) plus `console.log` in the terminal if started with `npm start`.

## See also

- [INSTALLATION.md](INSTALLATION.md): first-run flow
- [CONFIGURATION.md](CONFIGURATION.md): config reference
- [SECURITY.md](SECURITY.md): security warnings
