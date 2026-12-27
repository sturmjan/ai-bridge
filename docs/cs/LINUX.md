# Linux

Potřebuješ Node.js 20+, git a aspoň jedno [CLI poskytovatele](PROVIDERS.md), přihlášené pod stejným uživatelem, pod kterým poběží bridge.

## Desktop

```bash
git clone https://github.com/sturmjan/ai-bridge.git && cd ai-bridge
./linux/install.sh
```

Vytvoří zástupce v nabidce aplikací. Autostart po přihlášení zapneš v tray menu (soubor `~/.config/autostart/ai-bridge.desktop`).

> [!NOTE]
> GNOME neukazuje tray ikony bez rozšíření AppIndicator. Panel otevřeš i opětovným spuštěním aplikace.

> [!WARNING]
> Ubuntu 24.04+ omezuje sandbox Electronu přes AppArmor. Když appka spadne s hláškou o `chrome-sandbox`, nastav mu vlastníka a práva: `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`.

## Server bez obrazovky

```bash
./linux/install.sh --headless
loginctl enable-linger "$USER"   # běží i po odhlášení
```

Spustí systemd user službu `ai-bridge`. Panel poslouchá jen na loopbacku, z počítače se k němu dostaneš tunelem:

```bash
ssh -L 7778:127.0.0.1:7778 uzivatel@server
# potom http://127.0.0.1:7778/ui
```

```bash
journalctl --user -u ai-bridge -f     # logy
systemctl --user restart ai-bridge    # po aktualizaci
```

Token je v panelu nebo v `~/.config/AIBridge/bridge-config.json`.

## Balíčky

```bash
npm run build:linux   # AppImage a .deb do dist/
```

Sestavuje se na Linuxu. GitHub Actions je po každém pushi do `main` přikládá jako artefakt `ai-bridge-linux`.
