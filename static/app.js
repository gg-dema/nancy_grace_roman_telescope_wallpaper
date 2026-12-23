/* Roman First Images live wallpaper: viewer setup, shared camera, target cycling, HUD. */
(async function () {
  'use strict';
  const TILE = 256;
  const qs = new URLSearchParams(location.search);
  const cfg = await (await fetch('/config.json')).json();
  const catalog = await (await fetch('/targets.json')).json();

  // URL params override config.json
  for (const k of ['drawer', 'target', 'speed', 'zoomMin', 'zoomMax', 'zoomLimit', 'breath', 'cycle', 'hud', 'legMin', 'legMax', 'poiChance', 'maxHop', 'maxSpeed', 'fps', 'span']) {
    if (qs.has(k)) cfg[k] = isNaN(+qs.get(k)) ? qs.get(k) : +qs.get(k);
  }
  const [dMin, dMax, dSpeed] = cfg.speeds[cfg.speed] || cfg.speeds.slow;
  cfg.legMin = cfg.legMin || dMin;
  cfg.legMax = Math.max(cfg.legMax || dMax, cfg.legMin);
  cfg.maxSpeed = cfg.maxSpeed > 0 ? cfg.maxSpeed : dSpeed || 0.9;
  cfg.fps = cfg.fps > 0 ? cfg.fps : 24;
  cfg.zoomLimit = cfg.zoomLimit > 0 ? cfg.zoomLimit : 0.8;

  const keys = Object.keys(catalog.targets);
  let playlist = cfg.target === 'all' ? keys
    : String(cfg.target).split(',').filter(k => catalog.targets[k]);
  if (!playlist.length) playlist = keys;

  // Each WWT "Tan" tile pyramid is a square of 256 * 2^levels px; WWT level L
  // corresponds to OpenSeadragon level L + 8 (OSD level 8 == a single 256px tile).
  function tileSource(t) {
    const size = TILE * Math.pow(2, t.levels);
    return {
      width: size, height: size, tileSize: TILE, tileOverlap: 0,
      minLevel: 8, maxLevel: 8 + t.levels,
      getTileUrl: (level, x, y) => { const l = level - 8; return `/tiles/${t.set}/${l}/${y}/${y}_${x}.png`; },
    };
  }

  const viewer = OpenSeadragon({
    element: document.getElementById('viewer'),
    drawer: cfg.drawer === 'canvas' ? 'canvas' : ['webgl', 'canvas'],
    showNavigationControl: false, showNavigator: false,
    mouseNavEnabled: false, keyboardNavEnabled: false,
    gestureSettingsMouse: { clickToZoom: false, scrollToZoom: false, dragToPan: false },
    blendTime: cfg.blendTime, alwaysBlend: false,
    immediateRender: false, preload: true,
    imageLoaderLimit: 8, maxImageCacheCount: 400,
    visibilityRatio: 0, constrainDuringPan: false,
    minZoomImageRatio: 0.1, maxZoomPixelRatio: 4,
    animationTime: 0, springStiffness: 50,
    placeholderFillStyle: '#000', opacity: 1,
    // snap tiles to whole pixels so no hairline seams show between them
    subPixelRoundingForTransparency: OpenSeadragon.SUBPIXEL_ROUNDING_OCCURRENCES.ALWAYS,
  });

  window.romanViewer = viewer;
  console.log('drawer:', viewer.drawer.getType());  // handy for debugging from devtools
  let current = null;   // {key, t, cov:[[x,y]...], grid}
  const el = document.getElementById('viewer');
  const hud = document.getElementById('hud');
  if (+cfg.hud) hud.classList.add('on');

  function pickPoint() {
    const t = current.t;
    if (t.pois && t.pois.length && Math.random() < cfg.poiChance) {
      const [x, y] = t.pois[Math.floor(Math.random() * t.pois.length)];
      return { x, y };
    }
    const tiles = current.interior.length ? current.interior : current.cov;
    if (!tiles.length) return { x: 0.5, y: 0.5 };
    const [tx, ty] = tiles[Math.floor(Math.random() * tiles.length)];
    return { x: (tx + Math.random()) / current.grid, y: (ty + Math.random()) / current.grid };
  }

  // ---- Safe area: the union of coverage tiles whose 4 neighbours also hold data.
  // The view rectangle must stay entirely inside it, so no black border shows.
  function inSafe(x, y) {
    const g = current.grid, tx = Math.floor(x * g), ty = Math.floor(y * g);
    return current.safe.has(tx + ',' + ty);
  }
  // The view is the composition of all screens, each with its own size and
  // position, so every one of them is checked (not the box around them).
  function fits(x, y, z) {
    const N = 6;
    for (const r of wall.rects)
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++)
        if (!inSafe(x + (r.x + r.w * i / N) / z, y + (r.y + r.h * j / N) / z)) return false;
    return true;
  }
  // Closest zoom of the whole wall: a share (zoomLimit) of the image's full
  // resolution, where one image pixel covers one screen pixel.
  function maxZoom() {
    const full = TILE * Math.pow(2, current.t.levels) / (wall.w * (window.devicePixelRatio || 1));
    const cap = cfg.zoomMax > 0 ? cfg.zoomMax * wall.widest / wall.w : Infinity;
    return Math.max(cfg.zoomMin * 1.2, Math.min(cap, full * cfg.zoomLimit));
  }
  // Smallest zoom at which the view centred on (x,y) is fully inside the image.
  function minFitZoom(x, y) {
    if (!inSafe(x, y)) return Infinity;
    let lo = cfg.zoomMin, hi = Math.max(maxZoom(), 96);
    if (fits(x, y, lo)) return lo;
    if (!fits(x, y, hi)) return Infinity;
    for (let k = 0; k < 14; k++) { const m = Math.sqrt(lo * hi); fits(x, y, m) ? hi = m : lo = m; }
    return hi;
  }

  // Warm the browser/proxy cache with tiles the destination view will need.
  function prefetch(x, y, zoom) {
    const t = current.t, vpW = viewer.viewport.getContainerSize().x * (window.devicePixelRatio || 1);
    const need = vpW * zoom / TILE;  // tiles across the full image at the ideal level
    const l = Math.max(0, Math.min(t.levels, Math.ceil(Math.log2(need))));
    const n = Math.pow(2, l), half = 0.5 / zoom;
    const aspect = viewer.viewport.getContainerSize().y / viewer.viewport.getContainerSize().x;
    const x0 = Math.max(0, Math.floor((x - half) * n)), x1 = Math.min(n - 1, Math.floor((x + half) * n));
    const y0 = Math.max(0, Math.floor((y - half * aspect) * n)), y1 = Math.min(n - 1, Math.floor((y + half * aspect) * n));
    let count = 0;
    for (let ty = y0; ty <= y1 && count < 48; ty++)
      for (let tx = x0; tx <= x1 && count < 48; tx++, count++) {
        const img = new Image();
        img.src = `/tiles/${t.set}/${l}/${ty}/${ty}_${tx}.png`;
      }
  }

  function showHud(text) {
    if (!+cfg.hud) return;
    document.getElementById('hud-title').textContent = text;
    hud.classList.add('show');
    clearTimeout(showHud.timer);
    showHud.timer = setTimeout(() => hud.classList.remove('show'), 8000);
  }


  // ---- The show: a chain of legs, agreed with the other monitors via the server.
  const LEAD = 5000;        // agree on the next leg this long before it starts
  const FADE = 2600;        // fade to black (see style.css)
  const SETTLE = 7000;      // new target: fade out + load, before the camera moves
  const { planLeg, poseAt } = CosmicDrift;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const newId = () => Math.random().toString(36).slice(2);

  // Options in wall units: same sharpness and same pixel speed as on one monitor.
  function planOptions() {
    const k = wall.widest / wall.w;
    return {
      zoomMin: cfg.zoomMin, zoomMax: maxZoom(),
      legMin: cfg.legMin, legMax: cfg.legMax, breath: cfg.breath,
      maxHop: (cfg.maxHop || 1.5) * k, maxSpeed: cfg.maxSpeed * k, aspect: wall.h / wall.w,
      pickPoint, fits, minFitZoom,
    };
  }

  const loaded = {};
  async function loadTarget(key) {
    if (loaded[key]) return loaded[key];
    const t = catalog.targets[key];
    let cov = null;
    try { cov = await (await fetch(`/api/coverage/${t.set}`)).json(); } catch (e) { /* fall back to centre */ }
    const tiles = cov ? cov.tiles : [[0, 0]], grid = cov ? cov.grid : 1;
    const set = new Set(tiles.map(([x, y]) => `${x},${y}`));
    const interior = tiles.filter(([x, y]) =>
      [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
        .every(([dx, dy]) => set.has(`${x + dx},${y + dy}`)));
    const safe = new Set((interior.length ? interior : tiles).map(([x, y]) => `${x},${y}`));
    const info = { key, t, grid, cov: tiles, interior, safe };
    if (cov) loaded[key] = info;
    return info;
  }

  function startPose(o) {
    let best = null;
    for (let i = 0; i < 200; i++) {
      const p = pickPoint(), zf = minFitZoom(p.x, p.y);
      if (!best || zf < best.zf) best = { p, zf };
      if (zf <= o.zoomMax) { best = { p, zf }; break; }
    }
    // a target too narrow for the wall: zoom in past zoomMax rather than show borders
    const z = Math.max(Math.min(o.zoomMax, Math.max(o.zoomMin * 1.5, best.zf * 1.05)),
      isFinite(best.zf) ? best.zf : 0);
    return { x: best.p.x, y: best.p.y, z };
  }

  let leg = null, next = null;    // running and upcoming leg
  let shown = null;               // key of the target on screen
  let asking = false, retryAt = 0, epoch = 0;

  const channel = () => JSON.stringify([wall.key, playlist, cfg.speed, cfg.legMin, cfg.legMax,
    cfg.zoomMin, cfg.zoomMax, cfg.zoomLimit, cfg.maxHop, cfg.maxSpeed, cfg.breath, cfg.cycle, cfg.poiChance]);

  async function propose() {
    const end = leg ? leg.t0 + leg.dur : 0, from = leg;
    const due = !from || (playlist.length > 1 && cfg.cycle > 0 && end - from.since >= cfg.cycle * 60000);
    const i = from ? playlist.indexOf(from.key) + 1 : Math.floor(Math.random() * playlist.length);
    const key = due ? playlist[i % playlist.length] : from.key;
    const info = await loadTarget(key);
    // planning looks at `current`; no await until it is put back
    const before = current, start = Math.max(end, Date.now());
    current = info;
    const o = planOptions();
    const l = due
      ? Object.assign(planLeg(startPose(o), o), { key, since: start, t0: start + SETTLE })
      : Object.assign(planLeg(poseAt(from, end), o), { key, since: from.since, t0: start });
    current = before;
    l.id = newId();
    return l;
  }

  async function ask() {
    asking = true;
    const e = epoch;
    try {
      const l = await wall.agree(channel(), leg && leg.id, await propose());
      if (e === epoch && !(leg && l.id === leg.id) && catalog.targets[l.key]) {
        next = l;
        if (leg && l.key === leg.key) {
          const v = wall.view({ x: l.x1, y: l.y1, z: Math.exp(l.lz1) });
          prefetch(v.x, v.y, v.z);
        }
      }
    } catch (err) {               // server restarting: the camera rests, then we retry
      console.warn(err);
      retryAt = Date.now() + 1000;
    }
    asking = false;
  }

  function draw() {
    const v = wall.view(poseAt(leg, Date.now())), vp = viewer.viewport;
    const pt = new OpenSeadragon.Point(v.x, v.y);
    vp.zoomTo(v.z, pt, true);
    vp.panTo(pt, true);
  }

  // Fade to black, swap the image, and fade in where the shared camera is.
  let scene = 0;
  async function enter(key) {
    const s = ++scene;
    shown = null;
    const wasVisible = el.classList.contains('visible');
    el.classList.remove('visible');
    const info = await loadTarget(key);
    if (wasVisible) await sleep(FADE);
    if (s !== scene) return;
    current = info;
    await new Promise(res => {
      viewer.addOnceHandler('open', res);
      viewer.addOnceHandler('open-failed', res);
      viewer.open(tileSource(info.t));
    });
    if (s !== scene) return;
    shown = key;
    draw();
    // give the first tiles a moment to arrive before fading in
    await new Promise(res => {
      const item = viewer.world.getItemAt(0);
      if (!item) return res();
      item.addOnceHandler('fully-loaded-change', () => res());
      setTimeout(res, 4000);
    });
    if (s !== scene) return;
    // all monitors light up together, when the camera starts moving
    await sleep(Math.max(0, Math.min(SETTLE, leg.t0 - Date.now())));
    if (s !== scene) return;
    el.classList.add('visible');
    showHud(info.t.name);
  }

  // Browsers stop calling this while the page is hidden, so a hidden wallpaper
  // stays idle and picks the shared camera up again when it is shown.
  // Each drawn frame is a full-screen copy for the desktop, so draw a steady
  // `fps` instead of as many as possible. Slots follow the shared clock, which
  // makes all monitors draw at the same moments.
  let slot = 0;
  function tick() {
    requestAnimationFrame(tick);
    wall.drawn = performance.now();
    const now = Date.now(), s = Math.floor(now * cfg.fps / 1000);
    if (s === slot) return;
    slot = s;
    if (next && (!leg || now >= leg.t0 + leg.dur || next.t0 <= now)) {
      const change = !leg || next.key !== leg.key;
      leg = next; next = null;
      if (change) enter(leg.key);
    }
    if (!next && !asking && now >= retryAt && (!leg || now > leg.t0 + leg.dur - LEAD)) ask();
    if (leg && shown === leg.key) draw();
  }

  // The set of monitors changed: join the show of the new layout.
  function relayout() { epoch++; scene++; leg = next = null; }

  const wall = new Wall(cfg.span === undefined ? 'auto' : cfg.span, relayout);
  window.romanWall = { wall, pose: () => leg && poseAt(leg, Date.now()), leg: () => leg };  // for debugging
  await wall.start();
  window.addEventListener('keydown', e => { if (e.key === 'h') hud.classList.toggle('on'); });
  tick();
})();
