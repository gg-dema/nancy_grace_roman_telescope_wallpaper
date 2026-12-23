/* Cosmic Drift: a cinematic autopilot camera.
 * Each leg glides from one view to a destination point with a log-space zoom
 * that "breathes" out mid-leg. Panning and zooming together move the picture at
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

  /**
   * Plan a leg starting at `from` {x, y, z}.
   * @param o  {zoomMin, zoomMax, legMin, legMax, breath, maxHop, maxSpeed, aspect, pickPoint(): {x,y}, minFitZoom(x,y)}
   *           maxSpeed is in view-widths per minute, measured at the fastest point of the view
   * @returns  {dur, x0, y0, x1, y1, lz0, lz1, breath, floor, zMax, path}
   */
  function planLeg(from, o) {
    const c = from, z0 = from.z, fitZ = o.minFitZoom;
    const limit = Math.min(o.zoomMax, z0 * 1.001);
    let best = null;
    for (let i = 0; i < 60 && !best; i++) {
      let z1 = Math.exp(rand(Math.log(o.zoomMin * 1.3), Math.log(o.zoomMax)));
      let p;
      if (i % 2) p = o.pickPoint();
      else {  // a nearby point, 0.4..maxHop view-widths away
        const a = rand(0, 2 * Math.PI), r = rand(Math.min(0.4, o.maxHop), o.maxHop) / Math.min(z0, z1);
        p = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
      }
      // gentle hops only: travel at most `maxHop` view-widths per leg
      const hop = Math.hypot(p.x - c.x, p.y - c.y) * Math.min(z0, z1);
      if (hop > o.maxHop) continue;
      // zoom floor that keeps the whole view inside the image along the path
      let floor = o.zoomMin;
      for (let k = 0; k <= 24 && floor <= limit; k++) {
        const e = k / 24;
        floor = Math.max(floor, fitZ(lerp(c.x, p.x, e), lerp(c.y, p.y, e)));
      }
      if (floor > limit) continue;
      z1 = Math.min(o.zoomMax, Math.max(z1, floor * 1.05));
      best = { p, z1, floor };
    }
    // nowhere safe to go: breathe in place
    if (!best) {
      const zf = Math.min(z0, Math.max(o.zoomMin, fitZ(c.x, c.y)));
      const z1 = Math.exp(rand(Math.log(Math.min(zf * 1.05, o.zoomMax)), Math.log(o.zoomMax)));
      best = { p: { x: c.x, y: c.y }, z1, floor: Math.min(z0, z1, zf) };
    }
    const { p, z1, floor } = best;
    const dist = Math.hypot(p.x - c.x, p.y - c.y) * Math.max(z0, z1);
    const breath = Math.max(0, Math.min(Math.log(Math.min(z0, z1) / floor),
      o.breath * Math.log(1 + dist)));
    const L = { x0: c.x, y0: c.y, x1: p.x, y1: p.y,
      lz0: Math.log(z0), lz1: Math.log(z1), breath, floor, zMax: Math.max(z0, o.zoomMax) };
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

  /** Camera at fraction u of the leg's path. */
  function along(L, u) {
    const lz = lerp(L.lz0, L.lz1, u) - L.breath * Math.sin(Math.PI * u);
    return { x: lerp(L.x0, L.x1, u), y: lerp(L.y0, L.y1, u),
      z: Math.max(L.floor, Math.min(L.zMax, Math.exp(lz))) };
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
