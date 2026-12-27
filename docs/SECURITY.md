# Security - AI Bridge

> ⚠️ **The bridge daemon gives full shell and filesystem access to your PC.** Anyone who has the Bearer token and network access to the port can run any command in the whitelisted folders.

## Threat model

### Assets

| Asset | Value | Impact of compromise |
| --- | --- | --- |
| **Bearer token** (`cabr_*`) | Full access to the bridge | The attacker runs any `claude` prompt (= shell + filesystem) |
| **CA tools token** (`cabt_*`) | Access to the CA (the client application) endpoints | The attacker creates or edits WP posts, briefs, etc. |
| **Whitelisted folders** | Source code, secrets in `.env` | Exfiltration, modification, deletion |
| **`claude login` credentials** | Anthropic API access | The attacker is billed to your Anthropic account |

### Actors

- **External attacker** over the internet (port 7777 forwarded on the router).
- **Local malware** on your PC.
- **Insider** with physical access to the device.

### Trust boundaries

```mermaid
flowchart LR
  subgraph Internet
    CA[CA hosting]
    Attacker[Attacker]
  end
  subgraph PC [Your PC]
    Bridge[Bridge daemon :7777]
    BridgeGUI[GUI :7778 local]
    Claude[claude CLI]
    FS[Filesystem]
  end

  CA -->|HTTPS+Bearer| Bridge
  Attacker -.->|HTTP+Bearer| Bridge
  Bridge --> Claude --> FS
  Bridge -.->|127.0.0.1 only| BridgeGUI

  style Attacker fill:#fee
  style Bridge fill:#fef9c3
```

Trust boundaries:
- **Internet → Bridge**: protected by the Bearer token + (optional) TLS.
- **Bridge → Claude**: none. The bridge calls claude as a subprocess with the user's full rights.
- **GUI → Bridge**: localhost only, no auth. It assumes that whoever has physical access to your PC also has your password.

## Security mechanisms

### 1. Bearer token (`cabr_*`)

- 24 random bytes (192 bit) → hex (`cabr_<48 chars>`).
- Generated with `crypto.randomBytes()` (CSPRNG).
- **Brute-force resistance**: 2^192 ≈ ∞.
- Stored in plaintext in `bridge-config.json` (`%APPDATA%\AIBridge\`). Default Windows permissions = current user only.

**How an attacker can get the token:**
- Phishing / social engineering: the user pastes it into a compromised website or Slack.
- Local malware reads `%APPDATA%`.
- Network sniffing if TLS is off and traffic goes over an unsecured network.

**Mitigation:**
- NEVER paste the token anywhere other than the CA admin section (ideally via Settings → AI assistant).
- Keep TLS on for production (see below).
- If in doubt, **regenerate** it in the tray panel.

### 2. Whitelist of working directories

The bridge checks `workdir` against the whitelist before it starts the CLI (`inWhitelist()` in `src/server.js`). Symlinks are resolved first and an empty list means no restriction.

- A request cannot choose a starting folder outside the whitelist.
- It does NOT confine what the CLI does afterwards: depending on the provider permissions it can read, write and run commands elsewhere.

> **Consequence**: the whitelist is NOT a complete sandbox. If an attacker gets Claude running, they can escape through Bash. Mitigation: keep `claude --permission-mode` or (better) keep the token out of reach of anyone unauthorized.

### 3. Approval TTL

8 h by default. After it expires the next request → 202 + a new pending notification.

**Recommended configuration**:
- **Working day**: 8 h (default).
- **Sensitive operations**: 30 min.
- **Before starting work**: tray menu → "Pre-approve for 30 min".
- **After work**: tray menu → "Revoke active approval".

### 4. Localhost-only GUI

`/ui/*` listens on `127.0.0.1` (not `0.0.0.0`). An attacker from the internet **cannot reach** the approval interface, even with the token. Only these can:
- Local processes.
- An attacker with physical access.
- (Risk) Local malware forging an HTTP request to `127.0.0.1:7778`.

### 5. Single-instance lock

`app.requestSingleInstanceLock()`: starting a second instance does not show up. This prevents duplicate listeners on the same ports.

### 6. Autostart with "openAsHidden"

At Windows sign-in the bridge starts **without a window** (tray only). The window opens only on a user action (tray double-click, toast click). This reduces the attack surface: you cannot accidentally leave the panel open on an unlocked workstation.

## Hardening - what to do

### Mandatory

- [x] Token ≥ 192 bit (✅ default).
- [x] Whitelist set to the minimum (✅ default = empty, the user adds paths).
- [x] Firewall rule for the bridge port only (✅ added by the installer).
- [ ] **TLS for production** (❌ off by default, see below).

### TLS setup for production

Self-signed cert (simpler, less secure):

```bash
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=bridge.your-host.com"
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

In CA: Bridge URL `https://...:7777`. **CA must accept the self-signed cert** (PHP `CURLOPT_SSL_VERIFYPEER=true` + the cert in the trust store, NOT `CURLOPT_SSL_VERIFYPEER=false` in production).

#### Better: Let's Encrypt + reverse proxy

For a public IP with a domain:

```
Internet ──HTTPS──> nginx (cert from LE) ──HTTP──> 127.0.0.1:7777 (bridge)
```

nginx config:
```nginx
server {
  listen 443 ssl;
  server_name bridge.yourdomain.com;
  ssl_certificate     /etc/letsencrypt/live/bridge.yourdomain.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/bridge.yourdomain.com/privkey.pem;
  location / {
    proxy_pass http://127.0.0.1:7777;
    proxy_buffering off;
    proxy_read_timeout 300s;
  }
}
```

> Note: nginx → bridge goes over HTTP. That is fine if nginx runs on the **same** PC. If not, the bridge needs TLS itself.

### Recommended

- [ ] **Network isolation**: if possible, do NOT forward port 7777 on the router. Use a VPN instead (Tailscale, WireGuard) → the bridge listens on the VPN interface only.
- [ ] **TTL ≤ 1 h** for sensitive projects.
- [ ] **Regenerate the token** every 3 months.
- [ ] **Audit log review**: every week go through `/ui/api/state.log` (last 30 entries). Any unusual requests?
- [ ] **Keep the whitelist as small as possible**: only 1-2 paths, NEVER `C:\`, `%USERPROFILE%`, etc.
- [ ] **Keep `.env` outside whitelisted folders**: if Claude has read access to a whitelisted folder that contains `.env`, it **will reveal the secrets**.

### Optional (paranoia level)

- [ ] **Code-sign** the installer (~$200/year EV cert). Removes the SmartScreen warning.
- [ ] **Container isolation**: run the bridge in a Docker/Hyper-V VM with a read-only filesystem mount.
- [ ] **Monitoring**: fail2ban-like check for 401/403 spikes (manual, log review).

## What to rotate after a compromise

| What happened | What to rotate |
| --- | --- |
| The token leaked | The `cabr_*` token (regenerate in the tray panel) + the token in CA |
| `cabt_*` (CA tools token) leaked | In CA: `?page=ai_settings` → regenerate the Bridge tools API token |
| Anthropic credentials leaked | `claude logout` + `claude login` again, revoke the API key in the Anthropic console |
| The whole PC is compromised | Reinstall Windows, install the bridge anew with a new token |

## Known limitations

- **Bash tool escape**: Claude has a full shell. The whitelist only protects `cwd`, not `cd`. Mitigation = do not give the token to anyone unauthorized.
- **No audit chain**: the log is an in-memory ring buffer (30 entries) + `bridge-state.json`. Older logs are lost after a restart. For long-term audit add forwarding to an external sink (Loki, Datadog).
- **TLS off by default**: convenience over security for local development. Turn it on in production.
- **Localhost GUI without auth**: local malware can abuse it. Mitigation = OS-level malware protection.
- **`%APPDATA%\AIBridge\bridge-config.json` in plaintext**: the token is readable by every process running under your account. Windows ACLs protect against other users, not against malware.
- **No rate limit**: brute-forcing the token means 2^192, irrelevant. Brute force against the `claude` API is Anthropic's problem.

## Reporting bugs

Security bug → use private vulnerability reporting on GitHub (Security tab, "Report a vulnerability"). NOT public issues.

## See also

- [CONFIGURATION.md](CONFIGURATION.md): TLS setup details
- [API.md](API.md): auth flow
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md): debugging 401/403
