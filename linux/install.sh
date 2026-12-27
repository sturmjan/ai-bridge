#!/usr/bin/env bash
# Installs AI Bridge on Linux from source.
#   ./linux/install.sh             desktop: application menu entry (tray + panel)
#   ./linux/install.sh --headless  server without a screen: systemd user service
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-desktop}"

command -v node >/dev/null || { echo "Node.js 20+ is required (https://nodejs.org)." >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || { echo "Node.js is older than 20." >&2; exit 1; }

cd "$ROOT"
npm ci
npm run build:css

if [ "$MODE" = "--headless" ]; then
  unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  mkdir -p "$unit_dir"
  cat > "$unit_dir/ai-bridge.service" <<UNIT
[Unit]
Description=AI Bridge
After=network-online.target

[Service]
ExecStart="$(command -v node)" "$ROOT/src/server.js"
WorkingDirectory=$ROOT
Environment="PATH=$PATH"
Restart=on-failure

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now ai-bridge.service
  cat <<INFO
The service is running. To keep it running after sign-out:  loginctl enable-linger $USER
The panel listens on loopback only. From another machine use a tunnel:
  ssh -L 7778:127.0.0.1:7778 $USER@$(hostname)   then open http://127.0.0.1:7778/ui
Logs:  journalctl --user -u ai-bridge -f
INFO
elif [ "$MODE" = "desktop" ]; then
  apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$apps"
  cat > "$apps/ai-bridge.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=AI Bridge
Comment=Bridge between your apps and AI tools
Comment[cs]=Most mezi aplikacemi a AI nástroji
Exec="$ROOT/node_modules/electron/dist/electron" "$ROOT" --ccb-show
Icon=$ROOT/electron/icon.png
Terminal=false
Categories=Development;
ENTRY
  echo "Done. Find 'AI Bridge' in the application menu, or run: npm start"
else
  echo "Unknown option: $MODE" >&2
  exit 1
fi
