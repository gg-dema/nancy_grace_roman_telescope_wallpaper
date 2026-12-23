#!/usr/bin/env python3
"""Roman First Images live-wallpaper server.

Serves the static frontend and proxies Roman tile requests to the WorldWide
Telescope / CosmicDS tile host with a bounded on-disk LRU cache.
Standard library only.
"""
import argparse
import hashlib
import json
import logging
import logging.handlers
import os
import re
import tempfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
TARGETS = json.loads((ROOT / "targets.json").read_text(encoding="utf-8"))
UPSTREAM = TARGETS["upstream"]
SETS = {t["set"]: t for t in TARGETS["targets"].values()}

TILE_RE = re.compile(r"^/tiles/([a-z0-9]+)/(\d{1,2})/(\d{1,4})/(\d{1,4})_(\d{1,4})\.png$")
COVERAGE_RE = re.compile(r"^/api/coverage/([a-z0-9]+)$")
# 1x1 transparent PNG used for sparse (missing) tiles
EMPTY_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082"
)
UA = "roman-wallpaper/1.0 (+local tile proxy)"
log = logging.getLogger("roman")


class TileCache:
    """Disk cache bounded by total bytes; least-recently-used files are evicted."""

    def __init__(self, directory: Path, max_bytes: int):
        self.dir = directory
        self.max = max_bytes
        self.dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.missing = set()  # negative cache for upstream 404s (in memory)
        self.inflight = {}
        self.size = sum(p.stat().st_size for p in self.dir.glob("*.png"))

    def _path(self, key: str) -> Path:
        return self.dir / (hashlib.sha1(key.encode()).hexdigest() + ".png")

    def get(self, key: str):
        p = self._path(key)
        try:
            data = p.read_bytes()
            os.utime(p)  # mark as recently used
            return data
        except OSError:  # missing, or (Windows) being replaced or evicted right now
            return None

    def put(self, key: str, data: bytes):
        p = self._path(key)
        tmp = p.with_suffix(".tmp")
        tmp.write_bytes(data)
        try:
            tmp.replace(p)
        except PermissionError:  # Windows: the target is open in another thread
            tmp.unlink(missing_ok=True)
            return
        with self.lock:
            self.size += len(data)
            if self.size > self.max:
                self._evict()

    def _evict(self):
        stats = []
        for f in self.dir.glob("*.png"):
            try:
                stats.append((f, f.stat()))
            except OSError:
                pass
        stats.sort(key=lambda fs: fs[1].st_mtime)
        total = sum(st.st_size for _, st in stats)
        target = int(self.max * 0.9)
        for f, st in stats:
            if total <= target:
                break
            try:
                f.unlink()
                total -= st.st_size
            except FileNotFoundError:
                total -= st.st_size
            except OSError:  # Windows: open in another thread, try next time
                pass
        self.size = total

    def fetch(self, tset, level, x, y):
        """Return (bytes|None, status) where status is HIT, MISS or EMPTY."""
        key = f"{tset}/{level}/{y}/{y}_{x}"
        if key in self.missing:
            return None, "EMPTY"
        data = self.get(key)
        if data is not None:
            return data, "HIT"
        # coalesce concurrent requests for the same tile
        with self.lock:
            ev = self.inflight.get(key)
            owner = ev is None
            if owner:
                ev = self.inflight[key] = threading.Event()
        if not owner:
            ev.wait(30)
            data = self.get(key)
            return (data, "HIT") if data else (None, "EMPTY")
        try:
            url = f"{UPSTREAM}/{tset}/{level}/{y}/{y}_{x}.png"
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    data = r.read()
            except urllib.error.HTTPError as e:
                if e.code in (403, 404):
                    self.missing.add(key)
                    return None, "EMPTY"
                raise
            self.put(key, data)
            return data, "MISS"
        finally:
            with self.lock:
                self.inflight.pop(key, None)
            ev.set()


class Coverage:
    """Which tiles at a coarse level contain data, so the autopilot avoids empty borders."""

    def __init__(self, cache: TileCache, directory: Path):
        self.cache = cache
        self.dir = directory
        self.mem = {}
        self.lock = threading.Lock()

    def get(self, tset):
        with self.lock:
            if tset in self.mem:
                return self.mem[tset]
            f = self.dir / f"coverage4-{tset}.json"
            if f.exists():
                self.mem[tset] = json.loads(f.read_text())
                return self.mem[tset]
            level = min(4, SETS[tset]["levels"])
            n = 2 ** level
            with ThreadPoolExecutor(12) as ex:
                res = list(ex.map(lambda xy: (xy, self.cache.fetch(tset, level, *xy)[0]),
                                  [(x, y) for y in range(n) for x in range(n)]))
            # keep tiles that exist and are not essentially blank (tiny PNGs)
            tiles = [[x, y] for (x, y), d in res if d and len(d) > 2500]
            out = {"level": level, "grid": n, "tiles": tiles}
            f.write_text(json.dumps(out))
            self.mem[tset] = out
            return out


class Wall:
    """Coordinates the pages on several monitors so they show one picture.

    Pages report their desktop rectangle and get back all live ones. For the
    camera, any page may propose the next leg; the first proposal wins and
    everybody receives that one.
    """

    STALL = 10       # seconds without a frame that count as frozen
    TTL = 8          # seconds without a heartbeat before a screen is dropped
    MAX_ITEMS = 16   # bound on remembered screens / channels

    def __init__(self):
        self.lock = threading.Lock()
        self.screens = {}  # page id -> (last seen, rect, seconds since last frame)
        self.legs = {}     # channel -> latest agreed leg

    def hello(self, page, rect, idle=0):
        rect = [int(v) for v in rect]
        if len(rect) != 4 or min(rect[2:]) < 1:
            raise ValueError("bad rect")
        now = time.monotonic()
        with self.lock:
            self.screens[str(page)] = (now, rect, float(idle))
            live = {k: v for k, v in self.screens.items() if now - v[0] < self.TTL}
            self.screens = dict(sorted(live.items(), key=lambda kv: -kv[1][0])[:self.MAX_ITEMS])
            # a reloaded page has a new id but the same rectangle
            return sorted({tuple(r) for _, r, _ in self.screens.values()})

    def stalled(self):
        """True if a page is alive but the desktop no longer lets it draw."""
        now = time.monotonic()
        with self.lock:
            return any(now - seen < self.TTL and idle > self.STALL
                       for seen, _, idle in self.screens.values())

    def agree(self, channel, after, leg):
        end = float(leg["t0"]) + float(leg["dur"])
        if not leg["id"] or end != end:
            raise ValueError("bad leg")
        with self.lock:
            last = self.legs.get(channel)
            if (last is None or last["id"] == after
                    or last["t0"] + last["dur"] < time.time() * 1000):
                self.legs.pop(channel, None)
                self.legs[channel] = last = leg
                while len(self.legs) > self.MAX_ITEMS:
                    self.legs.pop(next(iter(self.legs)))
            return last


class Handler(SimpleHTTPRequestHandler):
    cache: TileCache = None
    coverage: Coverage = None
    wall = Wall()

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def log_message(self, fmt, *args):
        log.debug("%s " + fmt, self.address_string(), *args)

    def end_headers(self):
        if not self.path.startswith("/tiles/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _send(self, code, body, ctype, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        m = TILE_RE.match(path)
        if m:
            return self._tile(m)
        m = COVERAGE_RE.match(path)
        if m:
            if m.group(1) not in SETS:
                return self.send_error(404)
            body = json.dumps(self.coverage.get(m.group(1))).encode()
            return self._send(200, body, "application/json")
        if path == "/targets.json":
            return self._send(200, json.dumps(TARGETS).encode(), "application/json")
        if path == "/api/stalled":
            return self._send(200, json.dumps(self.wall.stalled()).encode(), "application/json")
        if path == "/healthz":
            return self._send(200, b"ok", "text/plain")
        return super().do_GET()

    do_HEAD = do_GET

    def do_POST(self):
        # requiring JSON keeps other web sites from posting here (CORS preflight)
        size = int(self.headers.get("Content-Length") or 0)
        if self.headers.get("Content-Type") != "application/json" or not 0 < size <= 16384:
            return self.send_error(400)
        try:
            q = json.loads(self.rfile.read(size))
            if self.path == "/api/screens":
                out = {"screens": self.wall.hello(q["id"], q["rect"], q.get("idle", 0))}
            elif self.path == "/api/leg":
                out = {"leg": self.wall.agree(str(q["channel"]), q["after"], q["leg"])}
            else:
                return self.send_error(404)
        except (ValueError, KeyError, TypeError):
            return self.send_error(400)
        self._send(200, json.dumps(out).encode(), "application/json")

    def _tile(self, m):
        tset, level, y, y2, x = m.group(1), *map(int, m.groups()[1:])
        info = SETS.get(tset)
        n = 2 ** level
        if not info or y != y2 or level > info["levels"] or x >= n or y >= n:
            return self.send_error(404)
        try:
            data, status = self.cache.fetch(tset, level, x, y)
        except Exception as e:  # network trouble: let the viewer retry later
            log.warning("upstream error %s/%s/%s/%s: %s", tset, level, x, y, e)
            return self.send_error(502)
        hdr = {"Cache-Control": "public, max-age=86400", "X-Cache": status,
               "Access-Control-Allow-Origin": "*"}
        self._send(200, data or EMPTY_PNG, "image/png", hdr)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--cache-dir", default=str(Path(tempfile.gettempdir()) / "roman-tile-cache"))
    ap.add_argument("--cache-mb", type=int, default=200)
    ap.add_argument("--log-file", help="log here instead of stderr (rotated at 1 MB)")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    handlers = None
    if a.log_file:  # e.g. under pythonw on Windows, which has no stderr
        Path(a.log_file).parent.mkdir(parents=True, exist_ok=True)
        handlers = [logging.handlers.RotatingFileHandler(
            a.log_file, maxBytes=1_000_000, backupCount=1, encoding="utf-8")]
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s", handlers=handlers)
    cache = TileCache(Path(a.cache_dir), a.cache_mb * 1024 * 1024)
    Handler.cache = cache
    cov_dir = Path.home() / ".cache" / "roman-wallpaper"  # survives reboots
    cov_dir.mkdir(parents=True, exist_ok=True)
    Handler.coverage = Coverage(cache, cov_dir)
    # warm coverage maps in the background so target switches are instant
    threading.Thread(target=lambda: [Handler.coverage.get(s) for s in SETS],
                     daemon=True).start()
    ThreadingHTTPServer.daemon_threads = True
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    log.info("Roman wallpaper on http://%s:%d  (cache %s, %d MB, %.1f MB used)",
             a.host, a.port, a.cache_dir, a.cache_mb, cache.size / 1e6)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
