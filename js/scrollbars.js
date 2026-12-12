// ─── Scrollbars ──────────────────────────────────────────────────────────────
// Used by the site (index.html) and the editor (editor/index.html).
// Scrollbars fade in while used (css/style.css, --sb-a): while their element
// scrolls, and while the pointer is over the bar itself. They fade out a
// moment after. The fade is stepped here frame by frame: a CSS transition
// doesn't repaint scrollbars in Chrome, a plain style change does.
//
// The page's own bar is tracked as <html> (document.scrollingElement). In
// Chrome and Safari its fade is PAGE_STEPS rules written once, for <body>'s
// own ::-webkit-scrollbar-thumb (the one that counts for the page bar), and
// <body data-sb> picks one. Never a style on <html> or <body>: that makes the
// browser restyle everything on the page, about 20 ms a time with a whole set
// open, so each first scroll ran at 20 to 30 frames a second while the bar
// faded in (user 2026-12-12). Rewriting one rule took 4 ms, picking one 0.3.
// Firefox has no such parts: <html>'s scrollbar-color.
(function () {
  const HIDE_MS = 900, FADE_MS = 300, PAGE_STEPS = 10;
  const timers = new WeakMap(), fades = new WeakMap();
  let hovered = null;

  const root = document.documentElement;
  const barOwner = (el) => (el === document.body ? root : el);
  const pageBar = !!(document.body && window.CSS && CSS.supports && CSS.supports('selector(::-webkit-scrollbar)'));
  if (pageBar) {
    const style = document.createElement('style');
    for (let i = 1; i <= PAGE_STEPS; i++) {
      style.textContent += `body[data-sb="${i}"]::-webkit-scrollbar-thumb { --sb-a: ${i / PAGE_STEPS}; }\n`;
    }
    document.head.appendChild(style);
  }
  let pageStep = 0;
  const setAlpha = (el, a) => {
    if (el === root && pageBar) {
      const step = Math.round((a || 0) * PAGE_STEPS);
      if (step === pageStep) return;
      pageStep = step;
      if (step) document.body.dataset.sb = step;
      else delete document.body.dataset.sb;
    }
    else if (a === null) el.style.removeProperty('--sb-a');
    else el.style.setProperty('--sb-a', a);
  };

  const fadeTo = (el, target) => {
    let f = fades.get(el);
    if (!f) { f = { a: 0, target: 0, raf: 0, t: 0 }; fades.set(el, f); }
    f.target = target;
    if (f.raf || f.a === target) return;
    f.t = performance.now();
    const step = (now) => {
      const d = (now - f.t) / FADE_MS; f.t = now;
      f.a = f.target > f.a ? Math.min(f.target, f.a + d) : Math.max(f.target, f.a - d);
      setAlpha(el, f.a.toFixed(3));
      f.raf = f.a === f.target ? 0 : requestAnimationFrame(step);
      if (!f.raf && f.a === 0) setAlpha(el, null);
    };
    f.raf = requestAnimationFrame(step);
  };

  const hideLater = (el) => {
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { if (el !== hovered) fadeTo(el, 0); }, HIDE_MS));
  };

  document.addEventListener('scroll', (e) => {
    const el = barOwner(e.target === document ? document.scrollingElement : e.target);
    if (!(el instanceof Element)) return;
    fadeTo(el, 1);
    hideLater(el);
  }, { capture: true, passive: true });

  // A bar belongs to its element, so the pointer is over one when it is
  // inside the element but past its client area (right or bottom edge).
  // The page's own bar sits at the viewport's edge instead: <html>'s box
  // moves up as the page scrolls, but its clientWidth/clientHeight are the
  // viewport's minus the bars.
  const overBar = (el, x, y) => {
    if (!(el instanceof Element)) return false;
    if (el === root) return x >= el.clientWidth || y >= el.clientHeight;
    const r = el.getBoundingClientRect();
    return x >= r.left + el.clientLeft + el.clientWidth || y >= r.top + el.clientTop + el.clientHeight;
  };

  const setHovered = (el) => {
    if (el === hovered) return;
    if (hovered) hideLater(hovered);
    hovered = el;
    if (el) { clearTimeout(timers.get(el)); fadeTo(el, 1); }
  };

  document.addEventListener('pointermove', (e) => {
    const el = barOwner(e.target);
    setHovered(overBar(el, e.clientX, e.clientY) ? el : null);
  }, { passive: true });
  root.addEventListener('pointerleave', () => setHovered(null));
})();
