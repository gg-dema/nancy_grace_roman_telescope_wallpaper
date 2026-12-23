#!/usr/bin/env bash
# Runs Hidamari (wallpaper only) and restarts it whenever a monitor is
# plugged in / unplugged, because Hidamari only sets up screens at start-up.
APP=io.github.jeffshee.Hidamari

start() { flatpak run "$APP" --background >/dev/null 2>&1 & }
stop()  { flatpak kill "$APP" 2>/dev/null; sleep 1; }

start
gdbus monitor --session --dest org.gnome.Mutter.DisplayConfig \
    --object-path /org/gnome/Mutter/DisplayConfig |
while read -r line; do
  case "$line" in
    *MonitorsChanged*)
      # wait until the burst of change events settles
      while read -r -t 3 _; do :; done
      echo "monitors changed: restarting Hidamari"
      stop; start ;;
  esac
done
