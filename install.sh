#!/usr/bin/env bash
# Install the Roman wallpaper server as a systemd --user service.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
OSD="$DIR/static/vendor/openseadragon.min.js"

command -v python3 >/dev/null || { echo "python3 is required (sudo apt install python3)"; exit 1; }

if [ ! -s "$OSD" ]; then
  echo "Downloading OpenSeadragon 5.0.1…"
  mkdir -p "$(dirname "$OSD")"
  curl -fsSL -o "$OSD" https://cdn.jsdelivr.net/npm/openseadragon@5.0.1/build/openseadragon/openseadragon.min.js
fi

mkdir -p "$UNIT_DIR"
sed "s|@PROJECT_DIR@|$DIR|g" "$DIR/roman-wallpaper.service" > "$UNIT_DIR/roman-wallpaper.service"
systemctl --user daemon-reload
systemctl --user enable --now roman-wallpaper.service
sleep 1
# start Hidamari wallpaper-only at login
mkdir -p "$HOME/.config/autostart"
sed "s|@PROJECT_DIR@|$DIR|g" "$DIR/hidamari-background.desktop" > "$HOME/.config/autostart/hidamari-background.desktop"

if curl -fs http://localhost:8765/healthz >/dev/null; then
  echo "✔ Running: http://localhost:8765/?target=all"
else
  echo "Service did not answer yet; check: journalctl --user -u roman-wallpaper -e"
fi
