# Roman First Images — Cosmic Drift live wallpaper

A live desktop wallpaper for **Linux (GNOME)** and **Windows** that slowly pans and zooms across the NASA Nancy Grace Roman Space Telescope **First Images** (released 7 December 2026).

<p align="center">
  <img src="docs/galactic-center.jpg" width="600" alt="The Roman First Images mosaic of the Milky Way's Galactic Center, with a box around a dust cloud">
</p>
<p align="center">
  <img src="docs/galactic-center-zooms.jpg" width="100%" alt="Three successive zooms into the boxed dust cloud, down to the stars and pink nebulae">
</p>
<p align="center"><em>The Milky Way's Galactic Center, and three zooms into the boxed region. Image: NASA, STScI, Roman team.</em></p>

The mosaics are many gigapixels, so they are never downloaded whole. A small local server (`server.py`, Python standard library only) streams the 256-px tiles the current view needs and keeps a cache of up to 200 MB in the system temp folder. A desktop host shows the page `static/` as the wallpaper:

| | Linux | Windows |
|---|---|---|
| Wallpaper host | [Hidamari](https://github.com/jeffshee/hidamari) | [Lively Wallpaper](https://github.com/rocksdanister/lively) (installer version) |
| Server runs as | systemd user service | scheduled task at logon |
| Install / remove | `./install.sh` / `./uninstall.sh` | `windows\install.cmd` / `windows\uninstall.cmd` |
| Git branch | `main` | `windows-support` |

## Tested on
| System | Hardware | Wallpaper host | Notes |
|---|---|---|---|
| Ubuntu 26.04, GNOME 50, Wayland | Dell XPS 15 9530: Intel Iris Xe + NVIDIA RTX 4050 Laptop (on-demand) | Hidamari 3.7 (Flatpak) | Renders on the Intel GPU; the NVIDIA GPU is not needed |
| Ubuntu 24.04.3 LTS | AMD Radeon GPU | Hidamari | |
| Windows 11 | Dell XPS 15 9530 (same laptop as above) | Lively Wallpaper | No frozen screens after unlock |

## Install on Linux
Requirements: `python3` and `curl`.
```bash
sudo apt install flatpak
flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install flathub io.github.jeffshee.Hidamari
./install.sh
```
If Flatpak was just installed, log out and back in so Hidamari shows up in the app menu (or start it with `flatpak run io.github.jeffshee.Hidamari`).

Then, once: open Hidamari, choose **Web Page** mode, enter `http://localhost:8765/?target=all`, and in the ☰ menu turn on **Pause when an application is maximized or fullscreen** (this works on X11 only; on Wayland it has no effect). From then on the wallpaper starts by itself at login, without the Hidamari window.

The server logs with `journalctl --user -u roman-wallpaper -f`.

## Install on Windows
Requirements: Python 3.8+ and Lively Wallpaper. The Windows scripts are on the `windows-support` branch.
```powershell
git switch windows-support
winget install -e --id Python.Python.3.12
winget install -e --id rocksdanister.LivelyWallpaper
windows\install.cmd
```
The installer adds the wallpaper to Lively and sets it on every monitor. It starts at login if Lively has **Start with Windows** on (the default). Options: `windows\install.cmd -Query "target=carina&speed=medium"`. The server writes its log to `%LOCALAPPDATA%\roman-wallpaper\`.

## Options
URL parameters, for example `http://localhost:8765/?target=orion&speed=medium&hud=1`. The defaults are in `static/config.json`.

| Parameter | Default | Meaning |
|---|---|---|
| `target` | `all` | `galactic`, `carina`, `orion`, `fornax`, `abell`, `lmc`, a comma list, or `all` to cycle through them |
| `cycle` | `10` | Minutes per target when cycling |
| `speed` | `slow` | `slow`, `medium` or `fast` |
| `fps` | `24` | Frames per second. Lower is lighter on the computer. |
| `zoomMin` / `zoomLimit` | `1.5` / `0.8` | Widest view (1 = whole image) / closest view (share of full resolution) |
| `hud` | `0` | `1` shows the title and credit (press `h` to toggle) |
| `span` | `auto` | One picture across all monitors (`auto`/`1`) or one show per monitor (`0`) |

Fine-tuning parameters:
- `maxHop` (1.5): most screen-widths travelled per move.
- `maxSpeed`: top on-screen speed, in screen-widths per minute.
- `legMin` / `legMax`: move duration in seconds; they override `speed`.
- `zoomMax`: an extra cap on the closest view.
- `breath` (0.3): how far the camera pulls back during a pan.
- `poiChance` (0.2): the chance of opening at a curated point.
- `drawer=canvas`: forces the 2-D renderer.

## Good to know
- **Several monitors** show one continuous picture, aligned with your display arrangement in the system settings.
- **Frozen after unlocking:** on Linux the desktop sometimes leaves a wallpaper window frozen after an unlock. Pages report when they last drew. After each unlock, `hidamari-watch.sh` (Linux) or `windows/unlock_check.pyw` (Windows) asks the server, and restarts the host only if a screen stopped drawing. On Windows 11 with Lively no freeze was seen in testing; the check is a safety net.
- **Black screen?** Check that `http://localhost:8765/healthz` answers `ok`.
- **Run the server by hand:** `python3 server.py [--port 8765] [--cache-mb 200] [--cache-dir DIR] [-v]`.

## Files
```
server.py, targets.json     tile proxy + cache, the targets and their tile sets
static/                     the wallpaper page (OpenSeadragon, autopilot, multi-monitor sync)
install.sh, uninstall.sh, roman-wallpaper.service,
hidamari-watch.sh, hidamari-background.desktop, hidamari.html          Linux
windows/                    on the windows-support branch: install/uninstall scripts, unlock check, Lively wallpaper
```

## Credits
Images: NASA, STScI and the Roman team. Tiles from the WorldWide Telescope pyramids behind the CosmicDS **"Roman's First Images"** data story (`data1.wwtassets.org/cosmicds-data/`).
