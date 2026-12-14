// Gapless looping for every <video loop> on the page: the fix first made for Die4Dee's starting soon screen
// (2026-12-14), shared by every client page. A plain <video loop> can show a still frame, a flash or a short freeze
// when it wraps. Instead each looping video becomes a stacked pair playing ONE in-memory copy of the file:
//   - the file is downloaded once into memory and both copies play from it (no second fetch / buffer at the wrap);
//   - the waiting copy is warmed up (played and paused on frame 0) so it starts at once;
//   - both copies stay visible and stacked (no flash); the one on top hands over on its last frame, then the old one
//     drops underneath, rewinds and waits.
// Pages that sync two videos read them through gapless.get(id), which always points at the playing copy.
(() => {
  const FRAME = 1 / 60;
  const blobs = {};
  const blobUrl = src => blobs[src] || (blobs[src] = fetch(src)
    .then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then(b => URL.createObjectURL(b))
    .catch(() => src));                                      // file:// or a failed fetch: stream it as before
  const ready = el => new Promise(r => el.readyState >= 4 ? r() : el.addEventListener("canplaythrough", r, { once: true }));

  class Pair {
    constructor(a, order) {
      const src = a.getAttribute("src");
      a.removeAttribute("loop"); a.removeAttribute("autoplay"); a.removeAttribute("src");
      a.muted = true; a.preload = "auto";
      const b = a.cloneNode(false);
      b.removeAttribute("id");
      a.after(b);
      this.v = [a, b]; this.base = 10 * (order + 1); this.cur = 0; this.handing = false; this.rate = 1;
      this.stack();
      this.v.forEach((el, i) => el.addEventListener("ended", () => { if (i === this.cur) this.handOver(); }));
      this.start(src);
    }
    stack() { this.v[this.cur].style.zIndex = this.base + 1; this.v[1 - this.cur].style.zIndex = this.base; }
    async start(src) {
      const url = await blobUrl(src);
      this.v.forEach(el => { el.src = url; el.load(); });
      await Promise.all(this.v.map(ready));
      const w = this.v[1];                                   // warm the waiting copy: decode a frame, park on 0
      await w.play().catch(() => {}); w.pause(); w.currentTime = 0;
      await this.v[0].play().catch(() => {});
      this.watch();
    }
    handOver() {
      if (this.handing) return;
      this.handing = true;
      const me = this.v[this.cur], nx = this.v[1 - this.cur];
      let done = false;
      const swap = () => {
        if (done) return;
        done = true;
        this.cur = 1 - this.cur;
        this.stack();
        me.pause(); me.currentTime = 0;
        this.handing = false;
        this.watch();
      };
      nx.playbackRate = this.rate;
      nx.play().catch(() => {});
      nx.requestVideoFrameCallback(swap);
      setTimeout(swap, 120);                                 // never wait longer than this for the hand-over
    }
    watch() {
      const me = this.v[this.cur], mine = this.cur;
      const tick = (now, meta) => {
        if (this.cur !== mine || this.handing) return;
        if (me.duration && meta.mediaTime >= me.duration - 1.5 * FRAME) { this.handOver(); return; }
        me.requestVideoFrameCallback(tick);
      };
      me.requestVideoFrameCallback(tick);
    }
    // the playing copy, for sync scripts
    get el() { return this.v[this.cur]; }
    get currentTime() { return this.el.currentTime; }
    set currentTime(t) { this.el.currentTime = t; }
    get duration() { return this.el.duration; }
    get paused() { return this.el.paused; }
    get playbackRate() { return this.rate; }
    set playbackRate(r) { this.rate = r; this.v.forEach(el => { el.playbackRate = r; }); }
  }

  const pairs = {};
  document.querySelectorAll("video[loop]").forEach((el, i) => {
    const id = el.id || "video" + i;
    pairs[id] = new Pair(el, i);
  });
  window.gapless = { get: id => pairs[id] };
})();
