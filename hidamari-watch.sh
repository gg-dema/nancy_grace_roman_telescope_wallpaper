#!/usr/bin/env bash
# Runs Hidamari (wallpaper only) and restarts it
#  - whenever a monitor is plugged in / unplugged, because Hidamari only sets
#    up screens at start-up;
#  - after unlocking the PC, if one of the screens stopped drawing. The desktop
#    sometimes does not wake up a wallpaper window, which then stays frozen.
APP=io.github.jeffshee.Hidamari
SERVER=http://localhost:8765

start() { flatpak run "$APP" --background >/dev/null 2>&1 & }
stop()  { flatpak kill "$APP" 2>/dev/null; sleep 1; }

events() {
  gdbus monitor --session --dest org.gnome.Mutter.DisplayConfig \
      --object-path /org/gnome/Mutter/DisplayConfig &
  gdbus monitor --session --dest org.gnome.ScreenSaver \
      --object-path /org/gnome/ScreenSaver &
  wait
}

start
events |
while read -r line; do
  case "$line" in
    *MonitorsChanged*)
      # wait until the burst of change events settles
      while read -r -t 3 _; do :; done
      echo "monitors changed: restarting Hidamari"
      stop; start ;;
    *ActiveChanged*false*)
      sleep "${WAKE_DELAY:-15}"   # time to resume by itself
      if curl -fs -m 5 "$SERVER/api/stalled" | grep -q true; then
        echo "a screen is frozen after unlocking: restarting Hidamari"
        stop; start
      fi ;;
  esac
done
