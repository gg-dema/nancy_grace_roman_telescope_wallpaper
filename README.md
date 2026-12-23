# Roman First Images — Cosmic Drift live wallpaper

This is a streaming live wallpaper for Ubuntu and Windows that shows the NASA Nancy Grace Roman Space Telescope **First Images**, released 7 December 2026. The camera glides slowly and continuously across the mosaics, panning and gently zooming in and out.

The full mosaics are never downloaded. The wallpaper fetches only the 256-px tiles the current view needs. A small local proxy keeps a bounded cache of them (200 MB by default) in the system temp folder (`/tmp/roman-tile-cache` on Linux, `%TEMP%\roman-tile-cache` on Windows).

## Data source
The tiles come from the WorldWide Telescope tile pyramids behind the CosmicDS / NASA **"Roman's First Images"** data story (`projects.cosmicds.cfa.harvard.edu/roman-first-images/`):

```
https://data1.wwtassets.org/cosmicds-data/<set>/{level}/{y}/{y}_{x}.png   (Tan projection, sparse)
```

| `?target=` | Image | Tile set | Levels |
|---|---|---|---|
| `galactic` | Milky Way Galactic Center (10 gigapixels) | `galacticcenter` | 9 |
| `carina` | Carina Nebula — Gum 31 | `gum31` | 8 |
| `orion` | Orion Nebula | `orionnebula` | 8 |
| `fornax` | Fornax A / NGC 1316 | `fornaxa` | 7 |
| `abell` | Galaxy cluster Abell 3128 | `abell3128` | 7 |
| `lmc` | Large Magellanic Cloud bar | `lmcbar` | 8 |

The STScI gallery offers only static TIFF/JPEG downloads of several GB each, so this project doesn't use it. Image credit: NASA, STScI, the Roman team, and the CosmicDS / WorldWide Telescope teams.

## Install (Linux)
Requirements: `python3` (standard library only, no pip packages) and `curl`.

```bash
cd RomanSpaceTelescope   # the folder you cloned
./install.sh            # installs + enables the systemd --user service
```

The install script does three things:
1. It downloads OpenSeadragon into `static/vendor/` if it isn't already there.
2. It writes `~/.config/systemd/user/roman-wallpaper.service` with the project path filled in.
3. It runs `systemctl --user enable --now roman-wallpaper.service`. The server then starts at every login.

Useful commands:
```bash
systemctl --user status roman-wallpaper
journalctl --user -u roman-wallpaper -f
systemctl --user restart roman-wallpaper
./uninstall.sh
```

To run the server by hand instead: `python3 server.py [--port 8765] [--cache-mb 200] [--cache-dir /tmp/roman-tile-cache] [--log-file FILE] [-v]`

## Hidamari setup
1. Install Hidamari:
   `flatpak install flathub io.github.jeffshee.Hidamari`
2. Open Hidamari and choose the **Web Page** mode (the globe icon).
3. Enter the URL `http://localhost:8765/?target=all`, or a single target such as `http://localhost:8765/?target=carina`.
4. Recommended settings (in the ☰ menu):
   - **Pause when an application is maximized or fullscreen**: ON. Rendering then drops to ~0 % while you work. The page also stops its animation loop through the Page Visibility API whenever it is hidden.
   - **Autostart**: ON. Hidamari starts at login, and the systemd service is already running by then.
   - **Mute audio**: ON. The page plays no audio anyway.
   - Turn on **Static wallpaper / Blur** only if you want Hidamari to show a blurred snapshot under windows.
5. The Flatpak sandbox can reach `localhost` by default. If the page stays black, check that `curl http://localhost:8765/healthz` prints `ok`.

## Keeping it running without the Hidamari window
Closing the Hidamari window stops the wallpaper. Instead, run only the wallpaper part:
```bash
flatpak run io.github.jeffshee.Hidamari --background &
```
`install.sh` also adds `~/.config/autostart/hidamari-background.desktop`, which does this at every login. Hidamari reuses the last mode and URL you picked in its window.

## Windows
On Windows the wallpaper host is [Lively Wallpaper](https://github.com/rocksdanister/lively) (free and open source; it shows web pages through WebView2). `server.py` and `static/` are the same as on Linux.

Requirements: Python 3.8 or newer and the **installer** version of Lively (the Microsoft Store version keeps its data elsewhere and is not supported by the scripts):
```powershell
winget install -e --id Python.Python.3.12
winget install -e --id rocksdanister.LivelyWallpaper
```

Then double-click `windows\install.cmd`, or run it from a terminal. It does three things:
1. It registers the scheduled task **Roman wallpaper server**. At every logon, the task starts `server.py` without a window (`pythonw`), and it restarts the server if it fails. The log is in `%LOCALAPPDATA%\roman-wallpaper\server.log`.
2. It copies `windows\lively\` into the Lively library as **Roman First Images - Cosmic Drift** and sets it on every monitor. Lively 2.2.1's `setwp` command line is broken, so the script stops Lively, writes Lively's `WallpaperLayout.json` and starts Lively again. Your previous layout is kept for the uninstaller.
3. It registers the scheduled task **Roman wallpaper unlock check** (see below).

Options: `windows\install.cmd -Query "target=carina&speed=medium" -Port 8765 -CacheMB 200`. `-NoLively` installs only the server. The page URL is `http://127.0.0.1:8765/?target=all`. On Windows, use `127.0.0.1` rather than `localhost`: Windows tries IPv6 `::1` first and loses about 2 s on every new connection.

Remove everything with `windows\uninstall.cmd`. It also puts your previous Lively wallpaper back.

Recommended Lively settings:
- **Settings > General > Start with Windows**: ON (the default). Lively restores the wallpaper at login.
- **Settings > Performance**: by default Lively pauses the wallpaper while a fullscreen app runs. The page then stops completely and rejoins the shared camera afterwards.
- If Lively is set to **Span** or **Duplicate** placement, the installer does not set the wallpaper. Pick it in the Lively library yourself, or switch to **Per Display**, which keeps the multi-monitor behaviour described below.

### Freezing after unlock
This was tested on Windows 11 23H2 with Lively 2.2.1 and one monitor. The wallpaper never froze after an unlock. It keeps drawing even on the lock screen: the frame age that each page reports stayed at 0 s throughout. As a safety net, the **Roman wallpaper unlock check** task works like `hidamari-watch.sh`. It runs at every unlock, waits 15 s, asks `/api/stalled`, and restarts Lively only if a screen is frozen. Every run adds one line to `%LOCALAPPDATA%\roman-wallpaper\unlock.log`. Lively handles plugged and unplugged monitors itself, so nothing restarts it for those. This has not been tested here with a second monitor.

## Several monitors
All monitors show one picture: each screen is a window onto its own part of the same view, and the image continues across the edges. They share the target, the camera movement and the target switches.

- The position of each screen comes from **Settings → Displays** (on Windows: **Settings → System → Display**). If the picture is shifted at the edge, drag the monitors there so they match how they stand on your desk.
- The image is aligned in desktop pixels, like the mouse pointer. On monitors with a different pixel density it therefore has a different physical size.
- Only pages that fill a whole monitor take part, so a preview in a normal browser window does not disturb the wallpaper. `span=0` gives every monitor its own independent show again, `span=1` forces a page to take part.

## Options
The defaults live in `static/config.json`. URL parameters override them.

| Parameter | Default | Meaning |
|---|---|---|
| `target` | `all` | One key, a comma list (`carina,orion`), or `all` to cycle through them |
| `cycle` | `10` | Minutes per target when cycling. The switch happens at the end of the running leg. |
| `speed` | `slow` | `slow` (legs of 60–90 s), `medium` (35–55 s) or `fast` (20–30 s) |
| `maxHop` | `1.5` | Most screen-widths (of the widest monitor) the camera travels in one leg. Lower is calmer. |
| `fps` | `24` | Frames drawn per second. Lower is lighter on the computer. |
| `maxSpeed` | `0.9` | Top speed of the picture on screen, in screen-widths per minute, panning and zooming together. Long moves take more time instead of exceeding it. The default belongs to `speed`: 0.9, 1.5 or 2.7. |
| `legMin`, `legMax` | — | Leg duration range in seconds. Overrides `speed`. `maxSpeed` can make a leg longer. |
| `zoomMin` | `1.5` | Widest view. 1 means the full image width fits the screen, or all screens together. The view stays closer where the image would not fill the screens. |
| `zoomLimit` | `0.8` | Closest view, as a share of the image's full resolution (one image pixel per screen pixel). |
| `zoomMax` | — | Optional extra cap on the closest view, on the scale of `zoomMin` for the widest monitor. |
| `breath` | `0.3` | How far the camera pulls back in the middle of a pan |
| `poiChance` | `0.2` | Probability that a target opens at a curated point (`targets.json` → `pois`) instead of a random region |
| `hud` | `0` | `1` shows the title and credit caption, which fades after 8 s. Press `h` to toggle it. |
| `span` | `auto` | One picture across all monitors: `auto`, `1` or `0` (see above) |
| `drawer` | WebGL | `canvas` forces the 2-D canvas renderer |

Example: `http://localhost:8765/?target=galactic&speed=medium&zoomMin=2&zoomLimit=0.5&hud=1`

## How it works
- **`server.py`** uses only the standard library (`ThreadingHTTPServer`). It serves `static/` and proxies `/tiles/<set>/<l>/<y>/<y>_<x>.png` upstream. Only known sets and valid coordinates are accepted.
  - Tiles are stored in a disk cache in `/tmp/roman-tile-cache`, with LRU eviction by mtime once the cache passes `--cache-mb`.
  - Concurrent requests for the same tile share one upstream fetch.
  - Missing (sparse) tiles are remembered and answered with a 1×1 transparent PNG.
  - Responses carry `Cache-Control: max-age=86400` so the browser cache also helps.
- **`/api/coverage/<set>`** records which 8×8 level-3 tiles contain image data. The server computes this once in the background and caches it. Every leg is checked along its path against this map, for all screens, so no black border is shown.
- **`static/drift.js`** is the autopilot. It plans legs, and computes the camera position from a leg and the system clock.
  - Each leg starts and stops softly and cruises at an even on-screen speed in between.
  - About three legs in four zoom, in and out by turns; the others pan. A zoom heads straight for one point of the picture.
- **`static/wall.js`** joins the monitors. Each page reports its desktop rectangle to `/api/screens` every 2 s and gets back all live ones. Shortly before a leg ends, every page proposes the next one to `/api/leg`. The server keeps the first proposal and returns it to all, so all pages compute the same camera position.
  - After an unlock the desktop sometimes leaves a wallpaper window frozen. Pages report when they last drew, and `hidamari-watch.sh` asks `/api/stalled` 15 s after each unlock and restarts Hidamari if a screen is frozen. On Windows, `windows/unlock_check.pyw` does the same for Lively.
  - Drawing stops while a page is hidden. It then rejoins the shared camera at its current position.
- **`static/app.js`** sets up OpenSeadragon 5 (WebGL drawer, `blendTime` 1.5 s cross-fades, preload). Before each leg it warms the tiles at the destination, and it fades through black when switching targets.

## Files
```
server.py                 tile proxy + LRU cache + static server
targets.json              targets, tile sets, curated points
static/index.html, style.css, app.js, drift.js, wall.js, config.json
static/vendor/openseadragon.min.js
roman-wallpaper.service   systemd --user unit (template)
install.sh / uninstall.sh
hidamari-watch.sh, hidamari-background.desktop, hidamari.html   Hidamari helpers (Linux)
windows/install.cmd, uninstall.cmd   Windows entry points (run the .ps1 files)
windows/install.ps1, uninstall.ps1, common.ps1
windows/unlock_check.pyw  restarts Lively if a screen is frozen after unlocking
windows/lively/           the Lively wallpaper (LivelyInfo.json + launcher page)
```
