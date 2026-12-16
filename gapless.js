// Gapless looping for every <video loop> on the page: the fix first made for Die4Dee's starting soon screen
// (2026-12-14), shared by every client page. A plain <video loop> can show a still frame, a flash or a short freeze
// when it wraps. Instead each looping video becomes a stacked pair playing ONE in-memory copy of the file:
//   - the file is downloaded once into memory and both copies play from it (no second fetch / buffer at the wrap);
//   - the waiting copy is warmed up (played and paused on frame 0) so it starts at once;
//   - the copies are stacked and only the playing one is visible; it hands over on its last frame (the new copy is
//     shown in the same moment the old one is hidden, so no flash), then the old one rewinds and waits, invisible.
// Pages that sync two videos read them through gapless.get(id), which always points at the playing copy.
(() => {
  const FRAME = 1 / 60;
  // 2026-12-16 (the user: "still having problems with their overlays/starting screens being froze when they first
  // open it"). Measured: a page that OBS loads while its scene is hidden does not load its <video> at all (Chrome
  // defers media in a hidden page), so the download only began when the scene was shown, every time. Now:
  //   - each file is fetched from GitHub with fetch(), which runs while hidden, so it is in memory before the
  //     scene is shown (nothing is saved to disk by this script: the user, 2026-12-16);
  //   - a copy that is still downloading is never rewound (rewinding makes it wait for the network again).
  const blobs = {};
  const blobUrl = src => blobs[src] || (blobs[src] = fetch(src)
    .then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then(b => URL.createObjectURL(b))
    .catch(() => src));                                      // file:// or a failed fetch: stream it as before
  const mem = el => (el.getAttribute("src") || "").startsWith("blob:");   // playing from memory, not the network
  const ready = el => new Promise(r => el.readyState >= 2 ? r() : el.addEventListener("loadeddata", r, { once: true }));
  // the whole file is in the playing copy's buffer (or 30 s have passed)
  const buffered = el => new Promise(r => {
    const t0 = performance.now();
    const check = () => {
      const b = el.buffered, d = el.duration;
      if ((d && b.length && b.end(b.length - 1) >= d - 0.1) || performance.now() - t0 > 30000) { clearInterval(id); r(); }
    };
    const id = setInterval(check, 250);
  });
  // 2026-12-15 (the user: "when they want to stream their overlay stays paused for a little bit"): the page no
  // longer waits for the whole file before showing anything. The playing copy starts at once, streamed straight
  // from the file; the in-memory copy downloads in the background and each copy moves onto it while it is the one
  // waiting (out of sight), so the gapless hand-over takes over without a stall at start.

  class Pair {
    constructor(a, order) {
      const src = a.getAttribute("src");
      a.removeAttribute("loop"); a.removeAttribute("autoplay"); a.removeAttribute("src");
      a.muted = true; a.preload = "auto";
      const b = a.cloneNode(false);
      b.removeAttribute("id");
      [a, b].forEach(el => { el.muted = true; el.defaultMuted = true; el.playsInline = true; });   // autoplay needs muted
      a.after(b);
      this.v = [a, b]; this.base = 10 * (order + 1); this.cur = 0; this.handing = false; this.rate = 1;
      this.stack();
      this.v.forEach((el, i) => el.addEventListener("ended", () => { if (i === this.cur) this.handOver(); }));
      this.start(src);
    }
    // the waiting copy is invisible, not just underneath (the user, 2026-12-16: "another static water logo behind the
    // spinning one"): an overlay is see-through in places, so a copy parked on frame 0 below it showed through
    // wherever the playing copy is clear (Water's turning logo over the facecam window). Opacity 0 still decodes,
    // so it stays warm; the swap turns one on and the other off in the same task, after the new copy has a frame.
    stack() {
      const on = this.v[this.cur], off = this.v[1 - this.cur];
      on.style.zIndex = this.base + 1; off.style.zIndex = this.base;
      on.style.opacity = "1"; off.style.opacity = "0";
    }
    async start(src) {
      const [a, b] = this.v;
      a.src = src; a.load();                                 // only the playing copy streams: one download, not three
      a.play().catch(() => {});                              // on screen at once, no waiting for the download
      this.watch();
      // shown: the in-memory copy downloads only after the playing copy has the whole file (it then comes from the
      // browser's cache), so the two don't compete. Hidden: the video isn't loading at all, so download right away.
      if (document.visibilityState === "visible") await buffered(a);
      this.url = await blobUrl(src);
      if (this.url === src) { b.src = src; b.load(); this.warm(b); return; }   // no in-memory copy (file://): stream
      if (this.cur === 0 && a.readyState === 0) {            // nothing loaded yet (hidden): play from memory instead
        a.src = this.url; a.load(); a.play().catch(() => {});
        this.watch();
      }
      this.upgrade(this.v[1 - this.cur]);
    }
    async warm(el) {                                         // decode a frame, park on 0
      el.warm = false;
      await ready(el);
      await el.play().catch(() => {});
      if (this.v[this.cur] !== el) { el.pause(); el.currentTime = 0; }
      el.warm = true;
    }
    upgrade(el) {                                            // the waiting copy moves onto the in-memory file
      if (!this.url || el.getAttribute("src") === this.url || this.v[this.cur] === el) return;
      el.warm = false;
      el.src = this.url; el.load();
      this.warm(el);
    }
    handOver() {
      if (this.handing) return;
      this.handing = true;
      const me = this.v[this.cur], nx = this.v[1 - this.cur];
      if (!nx.warm) {                                        // the other copy is not ready yet: loop this one
        me.currentTime = 0; me.play().catch(() => {});
        this.handing = false; this.watch();
        return;
      }
      let done = false;
      const hid = this.hid = (this.hid || 0) + 1;            // a restart cancels this hand-over
      const swap = () => {
        if (done || this.hid !== hid) return;
        done = true;
        this.cur = 1 - this.cur;
        this.stack();
        me.pause(); me.currentTime = 0;
        this.handing = false;
        this.upgrade(me);
        this.watch();
      };
      nx.playbackRate = this.rate;
      // 2026-12-16 (the user: "weird flashing" on Water): show the next copy UNDER the playing one first and swap
      // only once it has drawn a frame. Shown straight on top while still hidden, it could have no picture yet
      // (a hidden video isn't drawn), so for a frame the overlay was see-through. Underneath, its frame 0 matches
      // the playing copy's last frame, so nothing shows through for that moment.
      nx.style.opacity = "1";
      nx.play().catch(() => {});
      nx.requestVideoFrameCallback(() => requestAnimationFrame(swap));
      setTimeout(swap, 150);                                 // never wait longer than this for the hand-over
    }
    watch() {
      const me = this.v[this.cur], mine = this.cur, wid = this.wid = (this.wid || 0) + 1;   // only the latest loop runs
      const tick = (now, meta) => {
        if (this.cur !== mine || this.handing || this.wid !== wid) return;
        if (me.duration && meta.mediaTime >= me.duration - 1.5 * FRAME) { this.handOver(); return; }
        me.requestVideoFrameCallback(tick);
      };
      me.requestVideoFrameCallback(tick);
    }
    restart() {                                              // back to frame 0: instant (the only keyframe)
      const me = this.el, other = this.v[1 - this.cur];
      this.handing = false;
      this.hid = (this.hid || 0) + 1;                        // cancel a hand-over in progress
      this.stack();                                          // and hide the copy it had shown underneath
      // 2026-12-16 (the user: "weird flashing" on Water): rewinding a copy that is still streaming the file makes it
      // wait for the network again. If the waiting copy is warm on the in-memory file, hand over to it instead.
      if (!mem(me)) {
        if (other.warm && mem(other)) { this.handOver(); return; }
        me.play().catch(() => {});                           // still downloading: never rewind it, just keep playing
        this.watch();
        return;
      }
      other.pause(); if (other.getAttribute("src")) other.currentTime = 0;
      me.currentTime = 0; me.play().catch(() => {});
      this.watch();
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
  // The webms have ONE keyframe (frame 0, for perfect loops), so resuming mid-loop decodes from the start: about
  // a second 18 s into an overlay, more on a slow PC or a long banner. That was the freeze when a scene went live
  // (the user, 2026-12-15). So whenever the page is shown again (OBS scene/source visible or active, tab visible)
  // or the playing copy stalls, every loop restarts from frame 0, which is instant; the loops are seamless, so a
  // restart can't be seen. Sync scripts hear "gapless-restart" and start their count again.
  const restartAll = () => {
    Object.values(pairs).forEach(p => p.restart());
    window.dispatchEvent(new Event("gapless-restart"));
  };
  let lastShow = 0;
  const shown = () => {
    const now = performance.now();
    if (now - lastShow < 500) return;                        // OBS sends visible and active together
    lastShow = now;
    restartAll();
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") shown(); });
  window.addEventListener("obsSourceVisibleChanged", e => { if (e.detail && e.detail.visible) shown(); });
  window.addEventListener("obsSourceActiveChanged", e => { if (e.detail && e.detail.active) shown(); });
  // a stall watchdog: the playing copy should hand over a new frame many times a second
  const seen = {};
  Object.entries(pairs).forEach(([id, p]) => p.v.forEach(el => el.requestVideoFrameCallback(function f() {
    seen[id] = performance.now(); el.requestVideoFrameCallback(f);
  })));
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const now = performance.now();
    for (const [id, p] of Object.entries(pairs)) {
      // a playing copy that shows no new frame for a full second is stuck (was 0.4 s: too eager, a short hiccup
      // threw every loop back to frame 0); restart() hands over to the warm in-memory copy when it can
      if (!p.url || !p.url.startsWith("blob:")) continue;
      if (!p.paused && seen[id] && now - seen[id] > 1000 && p.currentTime > 0.5) { seen[id] = now; restartAll(); return; }
    }
  }, 200);
  window.gapless = { get: id => pairs[id], restart: restartAll };
})();
