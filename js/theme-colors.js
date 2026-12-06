/* ═══════════════════════════════════════════════════════════════════
   theme-colors.js  ·  Theme color bridge (CSS variables → JS)
   ───────────────────────────────────────────────────────────────────
   All colors on this site live as CSS custom properties in
   css/style.css (:root and body.light). Canvas drawing and other
   JS-generated styles can't reference var(--x) directly, so this
   file reads the *live, computed* value of each CSS variable instead
   of hard-coding hex duplicates in JS.

   This is what makes future color-theme selection (beyond just
   light/dark) automatically propagate into charts, confetti, and the
   π-day easter egg: change the CSS variables, and every JS-drawn
   color updates with them — nothing to touch here.
   ─────────────────────────────────────────────────────────────────── */

/** Get the live computed value of a CSS custom property (e.g. '--accent'). */
function cssVar(name, el) {
  return getComputedStyle(el || document.body).getPropertyValue(name).trim();
}

/** Parse a '#rgb' / '#rrggbb' string into an [r,g,b] array. */
function hexToRgb(hex) {
  hex = (hex || '').trim().replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const num = parseInt(hex, 16) || 0;
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/** [r,g,b] for a CSS variable that holds a hex color. */
function cssVarRgb(name, el) {
  return hexToRgb(cssVar(name, el));
}

/** 'rgba(r,g,b,alpha)' string calculated from a CSS variable + opacity. */
function cssVarRgba(name, alpha, el) {
  const [r, g, b] = cssVarRgb(name, el);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Live color for quiz series N (1-4), from --q1.. --q4 in css/stats.css. */
function quizSeriesColor(n) {
  return cssVar(`--q${n}`);
}

/* ── Browser bars follow the theme ────────────────────────────────────
   <meta name="theme-color"> (index.html) colours the phone's status bar,
   and on most Android phones the navigation bar, around the installed app
   and Chrome's address bar: kept to the page's own background, so the bars
   blend into every theme, light or dark. Without it Android used the
   manifest's colour (favicon/site.webmanifest). Again after any theme or
   light/dark change, once its colour transition has finished. */
(function () {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const toHex = (rgb) => {
    const m = (rgb || '').match(/[\d.]+/g);
    if (!m || m.length < 3 || (m.length > 3 && +m[3] === 0)) return null;
    return '#' + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('');
  };
  function sync() {
    if (!document.body) return;
    const hex = toHex(getComputedStyle(document.body).backgroundColor) || cssVar('--bg');
    if (hex && meta.content !== hex) meta.content = hex;
  }
  let t1 = 0, t2 = 0;
  function soon() {
    clearTimeout(t1); clearTimeout(t2);
    t1 = setTimeout(sync, 30);
    t2 = setTimeout(sync, 450);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync);
  else sync();
  window.addEventListener('load', sync);
  const watch = { attributes: true, attributeFilter: ['class', 'data-theme', 'data-rd-theme', 'style'] };
  const mo = new MutationObserver(soon);
  mo.observe(document.documentElement, watch);
  if (document.body) mo.observe(document.body, watch);
  else document.addEventListener('DOMContentLoaded', () => mo.observe(document.body, watch));
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', soon);
  }
})();
