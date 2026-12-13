// ── The main page rests when nobody is around ───────────────────────────────
// After a minute with no mouse, touch, key, wheel or scroll, Home rests, so a
// menu left open costs next to nothing: the holiday illustration
// (js/home/holiday-art.js) and Maxwell's Demon (js/home/demon-scene.js) slow down to a
// stop wherever they are, the splash and the footer name stop changing
// (js/home/home.js), and the clock's seconds fold away while the hours and minutes
// keep going. Any activity wakes it, and everything eases back the same way,
// so nothing jumps. Same rule the old menu's bouncing splash had.
//
// homeRest.resting: true while resting. homeRest.on(fn): fn(resting) on each
// change. homeRest.easer(getAnimations): eases those Web Animations (CSS
// animations included) to a stop with .go(0) and back with .go(1).
(function () {
  const IDLE_MS = 60 * 1000;
  const EASE_MS = 1500;
  let resting = false;
  let timer = 0;
  const listeners = [];

  function set(r) {
    if (r === resting) return;
    resting = r;
    document.documentElement.classList.toggle('home-resting', r);
    listeners.forEach((fn) => { try { fn(r); } catch (e) { /* one listener can't stop the rest */ } });
  }

  function activity() {
    clearTimeout(timer);
    timer = setTimeout(() => set(true), IDLE_MS);
    set(false);
  }

  ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach((type) => {
    window.addEventListener(type, activity, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) activity(); });
  activity();

  // Speed eases along t(2 - t): quick to start slowing, gentle at the end.
  function easer(getAnimations, ms = EASE_MS) {
    let rate = 1, frame = 0;
    function apply(r) {
      getAnimations().forEach((a) => {
        if (r > 0 && a.playState === 'paused') a.play();
        a.playbackRate = r;
      });
    }
    return {
      go(to) {
        cancelAnimationFrame(frame);
        const from = rate;
        if (from === to) { apply(to); if (to === 0) getAnimations().forEach((a) => a.pause()); return; }
        const start = performance.now();
        const step = (now) => {
          const t = Math.min((now - start) / ms, 1);
          rate = from + (to - from) * t * (2 - t);
          apply(rate);
          if (t < 1) frame = requestAnimationFrame(step);
          else if (to === 0) getAnimations().forEach((a) => a.pause());
        };
        frame = requestAnimationFrame(step);
      },
      // New animations (a new illustration) start at the current speed.
      sync() { apply(rate); if (rate === 0) getAnimations().forEach((a) => a.pause()); },
    };
  }

  window.homeRest = {
    get resting() { return resting; },
    on(fn) { listeners.push(fn); },
    easer,
  };
})();
