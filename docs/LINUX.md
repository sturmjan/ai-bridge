# Linux

You need Node.js 20+, git and at least one [provider CLI](PROVIDERS.md), signed in as the same user the bridge will run as.

## Desktop

```bash
git clone https://github.com/sturmjan/ai-bridge.git && cd ai-bridge
./linux/install.sh
```

This creates an entry in the application menu. You can turn on autostart at sign-in in the tray menu (file `~/.config/autostart/ai-bridge.desktop`).

> [!NOTE]
> GNOME does not show tray icons without the AppIndicator extension. You can also open the panel by launching the application again.

> [!WARNING]
> Ubuntu 24.04+ restricts the Electron sandbox through AppArmor. If the app crashes with a message about `chrome-sandbox`, set its owner and permissions: `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`.

## Server without a screen

```bash
./linux/install.sh --headless
loginctl enable-linger "$USER"   # keeps running after you sign out
```

This starts the `ai-bridge` systemd user service. The panel listens on loopback only, so from your computer you reach it through a tunnel:

```bash
ssh -L 7778:127.0.0.1:7778 user@server
# then http://127.0.0.1:7778/ui
```

```bash
journalctl --user -u ai-bridge -f     # logs
systemctl --user restart ai-bridge    # after an update
```

The token is shown in the panel and stored in `~/.config/AIBridge/bridge-config.json`.

## Packages

```bash
npm run build:linux   # AppImage and .deb into dist/
```

Build them on Linux. GitHub Actions attaches them as the `ai-bridge-linux` artifact after every push to `main`.
