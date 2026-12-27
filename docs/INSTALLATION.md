# Installation - AI Bridge

End-user walkthrough for installing with the `.exe` installer on Windows.

> For developers / dev mode (`npm start`) see [DEVELOPMENT.md](DEVELOPMENT.md).

## Prerequisites

- **Windows 10 / 11** (x64).
- An internet connection (the installer downloads Node.js if it is missing).
- An account allowed to install applications (the installer is per-user and does NOT require admin rights to install into `%LOCALAPPDATA%\Programs\`; if you choose `Program Files`, admin rights are needed).

## Step 1 - Download

From `dist/` (after `npm run build:win`, see [RELEASE.md](RELEASE.md)) you get:

- `AI-Bridge-Setup-1.0.0.exe` (about 85-120 MB)

## Step 2 - Run the installer

Double-click it. If Windows shows **"Windows protected your PC"** (SmartScreen), click:
1. **More info**
2. **Run anyway**

Reason: the installer is not code-signed (there is no EV certificate).

## Step 3 - Pre-install checks

The installer checks, one after another:

### 3.1 Node.js ≥ 20

- **If missing**: it asks whether to download and install **Node.js 22 LTS** (about 30 MB from `nodejs.org`).
  - **Yes** → downloads `node-v22.13.0-x64.msi` and installs it silently (`msiexec /qn /norestart`).
  - **No** → the installation is aborted (the bridge does not run without Node.js).
- **If the version is < 20** (TOO_OLD): it offers an upgrade. You can decline and continue at your own risk.
- **If the version is ≥ 20**: the check passes silently.

### 3.2 Claude CLI (`@anthropic-ai/claude-code`)

- **If missing**: the installer offers `npm install -g @anthropic-ai/claude-code`.
  - **Yes** → runs npm.
  - **No** → you can install it yourself later. Without the claude CLI the bridge cannot send anything to Claude.

### 3.3 Free port 7777 (and 7778 for the local GUI)

- The installer uses `netstat` to check whether something is listening on port 7777.
- **If BUSY**: it offers **port 7780**. If that one is taken too, **port 7790**.
- The selected port is saved to `%APPDATA%\AIBridge\preferred-port.txt` and the bridge reads it on first start.

### 3.4 Firewall

A rule is added automatically:

```
netsh advfirewall firewall add rule name="AI Bridge ($port)"
  dir=in action=allow protocol=TCP localport=$port
```

If you use another firewall (Norton, Kaspersky, Bitdefender), add the rule manually.

## Step 4 - Choose the installation folder

You can change the default (`%LOCALAPPDATA%\Programs\AI Bridge\`) with **Browse...**. For `Program Files` the installer asks for admin rights.

## Step 5 - Done

The installer automatically:

- ✅ Creates a **Start menu shortcut**.
- ✅ Creates a **desktop shortcut**.
- ✅ Registers **autostart at sign-in** (`HKCU\...\Run\AI Bridge`).
- ✅ Starts the application (runAfterFinish).

You will find it in the **system tray** next to the clock (possibly under the "Show hidden icons" arrow). The default icon is **gray** (idle state).

## Step 6 - First run

### 6.1 `claude login`

The bridge can only call an authorized `claude` CLI. Open a terminal (`cmd` / PowerShell):

```bash
claude login
```

The browser opens anthropic.com → you sign in → the authorization is saved to `%USERPROFILE%\.config\claude\`.

> If `claude login` fails with "command not found", close the terminal and open it again (PATH is only updated in a new process after Node.js is installed).

### 6.2 Open the panel

- **Double-click** the tray icon → the bridge GUI window opens.
- Or **right-click** → **Open panel**.

In the panel you will see:
- **Bearer token** (**Overview** tab): `cabr_...` (auto-generated, click **Copy**).
- **Whitelist working directories** (**Folders and tools** tab): empty by default (= NO restriction, add your paths before use).
- **Pending requests** (**Request waiting for approval**): empty.
- **Log** (**Access log** tab): the last 30 events.

### 6.3 Whitelist

Add the paths Claude Code is allowed to use. Recommended minimum:

- `C:\projects\myapp` (your working directory)
- Do NOT add the whole `C:\`, Claude would be able to go anywhere.

Click **Save**.

## Step 7 - Connect to CA

Open CA (the client application) → **Settings → AI assistant**.

| Field | Value |
| --- | --- |
| Provider | **Claude Code (local PC)** |
| Bridge URL | `http://<your-public-ip>:7777` (or `http://localhost:7777` for local tests) |
| Bearer token | From the panel (**Copy**) |
| Default working directory | `C:/projects/myapp` (must be on the whitelist) |
| Approval validity | 8 h (default) / 30 min / etc. |
| (optional) **Bridge tools API token** | `cabt_...` from `?page=ai_settings` in CA |

Click **Test** → expected result `Bridge works (vX.X.X)`. Save.

> **Port forward**: If CA runs on hosting outside your network, forward port 7777 on your router to your PC. Security: the bridge is protected by a Bearer token, but has no TLS by default (see [SECURITY.md](SECURITY.md)).

## Step 8 - First question

In CA open the **AI chat** and send a message.

1. The bridge tray icon turns red and starts **pulsing**.
2. A **Windows toast notification** appears: "An app is asking to connect". Clicking it opens the panel.
3. In the panel click **Approve (for 8 hours)**.
4. The tray icon turns green.
5. CA receives the answer.

For the TTL period (8 h) every further request goes through without asking.

## Updating to a new version

> Auto-update is not supported yet (manual only).

1. Download the new `AI-Bridge-Setup-1.0.0.exe`.
2. Run it. The old version is overwritten, **`%APPDATA%\AIBridge\` stays untouched** (token, whitelist and approvals are preserved).

## Uninstalling

`Settings → Apps → AI Bridge → Uninstall`. The configuration in `%APPDATA%\AIBridge\` stays (you can delete it manually).

## What next

- [TROUBLESHOOTING.md](TROUBLESHOOTING.md): if something does not work.
- [CONFIGURATION.md](CONFIGURATION.md): advanced configuration (TLS, custom port, log level).
- [SECURITY.md](SECURITY.md): what to rotate and how to protect the token.
