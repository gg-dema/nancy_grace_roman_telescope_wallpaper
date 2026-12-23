#!/usr/bin/env bash
set -euo pipefail
UNIT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/roman-wallpaper.service"
systemctl --user disable --now roman-wallpaper.service 2>/dev/null || true
rm -f "$UNIT" "$HOME/.config/autostart/hidamari-background.desktop"
systemctl --user daemon-reload
rm -rf /tmp/roman-tile-cache
echo "Removed roman-wallpaper service and tile cache."
