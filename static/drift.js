/* Cosmic Drift: a cinematic autopilot camera.
 * Each leg glides from one view to a destination, zooming in, zooming out or
 * panning (with a slight pull-back mid-leg). Panning and zooming together move the picture at
 * an even on-screen speed, which never exceeds `maxSpeed`.
 *
 * A leg is plain data and poseAt() is a pure function of (leg, wall-clock
 * time), so several screens given the same leg always agree on the camera. */
(function (global) {
  'use strict';

  // Progress with soft start and stop and a steady cruise in between. The top
  // speed is only 1 / (1 - RAMP) = 1.33x the average.
  const RAMP = 0.25, PEAK = 1 / (1 - RAMP);
  function cruise(t) {
    if (t > 0.5) return 1 - cruise(1 - t);
    return PEAK * (t < RAMP ? t / 2 - RAMP / (2 * Math.PI) * Math.sin(Math.PI * t / RAMP) : t - RAMP / 2);
  }
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;

  const ZOOM_LEGS = 0.75;   // share of legs that zoom in or out; the others mostly pan

  /**
   * Plan a leg starting at `from` {x, y, z}: usually a zoom in when the view is
   * wide and a zoom out when it is close, sometimes a pan at a similar zoom.
   * @param o  {zoomMin, zoomMax, legMin, legMax, breath, maxHop, maxSpeed, aspect,
   *            pickPoint(): {x,y}, fits(x,y,z): bool, minFitZoom(x,y)}
   *           maxSpeed is in view-widths per minute, measured at the fastest point of the view
   * @returns  {dur, x0, y0, x1, y1, lz0, lz1, breath, path}
   */
  function planLeg(from, o) {
    const lo = Math.log(o.zoomMin), hi = Math.log(o.zoomMax), lz0 = Math.log(from.z);
    const level = (lz0 - lo) / (hi - lo);      // 0 = widest, 1 = closest
    const at = f => Math.min(hi, lo + f * (hi - lo));
    const zooming = Math.random() < ZOOM_LEGS;
    let L = null;
    for (let i = 0; i < 80 && !L; i++) {
      let lz1 = !zooming ? Math.max(lo, Math.min(hi, lz0 + rand(-0.3, 0.3)))
        : at(level < 0.5 ? rand(0.7, 1) : rand(0, 0.3));
      // a point near the middle of the wider view for a zoom, further away for a pan
      const reach = zooming ? Math.min(0.35, o.maxHop) : o.maxHop;
      const a = rand(0, 2 * Math.PI), r = rand(zooming ? 0 : Math.min(0.4, reach), reach);
      let wide = Math.exp(Math.min(lz0, lz1));
      const p = { x: from.x + r * Math.cos(a) / wide, y: from.y + r * Math.sin(a) * (zooming ? o.aspect : 1) / wide };
      // zoom out only as far as the image fills the view there
      const fit = o.minFitZoom(p.x, p.y) * 1.02;
      if (fit > o.zoomMax) continue;
      lz1 = Math.max(lz1, Math.log(fit));
      if (zooming && Math.abs(lz1 - lz0) < 0.4) continue;
      wide = Math.exp(Math.min(lz0, lz1));
      const breath = zooming ? 0 : Math.min(Math.log(wide) - lo,
        o.breath * Math.log(1 + Math.hypot(p.x - from.x, p.y - from.y) * wide));
      // the pull-back is reduced or dropped where it would show the image border
      for (const b of breath > 0 ? [breath, breath / 2, 0] : [0]) {
        const c = { x0: from.x, y0: from.y, x1: p.x, y1: p.y, lz0, lz1, breath: b };
        if (inside(c, o)) { L = c; break; }
      }
    }
    if (!L) {   // nowhere to go: zoom in place
      const fit = Math.log(Math.min(o.zoomMax, Math.max(o.zoomMin, o.minFitZoom(from.x, from.y) * 1.02)));
      const lz1 = lz0 - fit > hi - lz0 ? fit : hi;
      L = { x0: from.x, y0: from.y, x1: from.x, y1: from.y, lz0, lz1, breath: 0 };
    }
    // path[i]: share of the on-screen motion done at step i (pan + zoom at the corner)
    const N = 64, corner = 0.5 * Math.hypot(1, o.aspect), sum = [0];
    for (let i = 1, a = along(L, 0); i <= N; i++) {
      const b = along(L, i / N);
      sum.push(sum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y) * (a.z + b.z) / 2
        + corner * Math.abs(Math.log(b.z / a.z)));
      a = b;
    }
    const total = sum[N];
    L.path = sum.map((v, i) => total > 1e-6 ? v / total : i / N);
    // long journeys take longer instead of going faster
    L.dur = Math.max(rand(o.legMin, o.legMax), 60 * total * PEAK / o.maxSpeed) * 1000;
    return L;
  }

  /** Does the image fill the view all along the leg? */
  function inside(L, o) {
    for (let k = 1; k <= 24; k++) {
      const c = along(L, k / 24);
      if (!o.fits(c.x, c.y, c.z)) return false;
    }
    return true;
  }

  /** Camera at fraction u of the leg's path. */
  function along(L, u) {
    // Moving in step with 1/zoom keeps one point of the picture still on screen,
    // so a zoom goes straight towards (or away from) it.
    const d = L.lz1 - L.lz0, e = Math.abs(d) < 1e-3 ? u : (1 - Math.exp(-d * u)) / (1 - Math.exp(-d));
    return { x: lerp(L.x0, L.x1, e), y: lerp(L.y0, L.y1, e),
      z: Math.exp(L.lz0 + d * u - L.breath * Math.sin(Math.PI * u)) };
  }

  /** Camera {x, y, z} at wall-clock time `now` (ms) for a leg that starts at L.t0. */
  function poseAt(L, now) {
    const t = Math.max(0, Math.min(1, (now - L.t0) / L.dur));
    const s = cruise(t), P = L.path, N = P.length - 1;
    let i = 1;
    while (i < N && P[i] < s) i++;
    const step = P[i] - P[i - 1];
    return along(L, Math.min(1, (i - 1 + (step > 0 ? (s - P[i - 1]) / step : 0)) / N));
  }

  global.CosmicDrift = { planLeg, poseAt };
})(window);
