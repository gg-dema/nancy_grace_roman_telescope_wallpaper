/* Wall: lets the pages shown on several monitors act as windows onto one big
 * picture. Each page announces its rectangle on the desktop; the server
 * answers with all of them, and hands every page the same camera legs. */
(function (global) {
  'use strict';
  const HEARTBEAT = 2000;

  async function post(url, body) {
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  }

  class Wall {
    /** @param span 'auto' (join when filling a monitor), 1 (always) or 0 (never) */
    constructor(span, onChange) {
      this.id = Math.random().toString(36).slice(2);
      this.span = span;
      this.onChange = onChange;
      this.pending = '';
      this.drawn = performance.now();   // set by the drawing loop
      this.apply([this.own()]);
    }

    own() {
      return [window.screenX, window.screenY, window.innerWidth, window.innerHeight].map(Math.round);
    }

    // An ordinary browser window (e.g. a preview) must not join the wallpaper.
    joins() {
      if (this.span !== 'auto') return !!+this.span;
      return window.innerWidth === screen.width && window.innerHeight === screen.height;
    }

    apply(screens) {
      const me = this.own();
      const x0 = Math.min(...screens.map(s => s[0])), y0 = Math.min(...screens.map(s => s[1]));
      this.w = Math.max(...screens.map(s => s[0] + s[2])) - x0;
      this.h = Math.max(...screens.map(s => s[1] + s[3])) - y0;
      this.widest = Math.max(...screens.map(s => s[2]));
      // every screen relative to the wall's centre, in wall widths
      this.rects = screens.map(s => ({ x: (s[0] - x0) / this.w - 0.5, y: (s[1] - y0 - this.h / 2) / this.w,
        w: s[2] / this.w, h: s[3] / this.w }));
      this.me = { w: me[2], h: me[3],
        dx: me[0] + me[2] / 2 - (x0 + this.w / 2),     // my centre, relative to
        dy: me[1] + me[3] / 2 - (y0 + this.h / 2) };   // the wall's centre, in px
      this.key = JSON.stringify(screens) + (this.joins() ? '' : this.id);
    }

    async poll() {
      const me = this.own();
      if (!this.joins()) return [me];
      const { screens } = await post('/api/screens', {
        id: this.id, rect: me, idle: (performance.now() - this.drawn) / 1000,
      });
      return screens.some(s => String(s) === String(me)) ? screens : [me];
    }

    async start() {
      // announce, give the other monitors' pages a moment to do the same, then read
      for (let i = 0; i < 2; i++) {
        try { this.apply(await this.poll()); } catch (e) { console.warn(e); }
        if (!i) await new Promise(r => setTimeout(r, 1500));
      }
      setInterval(async () => {
        let screens;
        try { screens = await this.poll(); } catch (e) { return; }  // server restarting: keep the layout
        // a change must be seen twice, so one late heartbeat does not disturb the show
        const sig = JSON.stringify(screens), old = this.key;
        if (sig !== this.pending) { this.pending = sig; return; }
        this.apply(screens);
        if (this.key !== old) this.onChange();
      }, HEARTBEAT);
    }

    /** This page's own view {x, y, z} for a camera pose of the whole wall. */
    view(p) {
      const perPx = 1 / (p.z * this.w);   // image widths per screen pixel
      return { x: p.x + this.me.dx * perPx, y: p.y + this.me.dy * perPx, z: 1 / (perPx * this.me.w) };
    }

    /** Offer `leg` as the successor of leg `after`; returns the leg everyone uses. */
    async agree(channel, after, leg) {
      return (await post('/api/leg', { channel, after, leg })).leg;
    }
  }

  global.Wall = Wall;
})(window);
