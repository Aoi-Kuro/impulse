// ── New Year garland along the top bar ──────────────────────────────────────
// From 31 December to 14 January a garland hangs from the bottom edge of the top bar,
// on the main screen (Home) and Stats only; going anywhere else it fades out,
// and back in on return: a
// black wire in shallow swags with small bulbs in different colours, each
// slowly brightening and dimming on its own beat. On dark themes each bulb
// also lights the space under the bar in its own colour, a wide soft glow that
// brightens and dims with it; the glows overlap, so the light runs from one
// colour to the next and drifts as the bulbs take turns. The glows sit on
// their own layer (.top-garland-glow) behind the top bar and reach up under
// it, so the bar's frosted glass shows them blurred; the wire and bulbs hang
// in front. On phones the garland is under the row of links, away from the
// bar, so the glow only lights downwards. On phones it hangs from the
// row of links under the bar instead (so it never covers them) and scrolls
// away with it. Drawn to the page's width again on resize; never takes a
// click. Look in css/garland.css.
//
// The bulbs ease to a stop when the page rests and back when it wakes
// (js/home-rest.js); reduced motion keeps them lit and still. Settings >
// Display > Misc > "Hide holiday illustrations" hides it too; never in Safe
// Exam Browser.
(function () {
  const COLORS = ['#ff3b3b', '#ffb020', '#2fd36b', '#3d8bff', '#ff5fc8', '#39d5e6'];
  const BEATS = [5.2, 6.4, 7.6];       // seconds per blink, slow
  const NS = 'http://www.w3.org/2000/svg';

  const el = document.createElement('div');
  el.className = 'top-garland';
  el.setAttribute('aria-hidden', 'true');
  const glowEl = document.createElement('div');
  glowEl.className = 'top-garland-glow';
  glowEl.setAttribute('aria-hidden', 'true');
  const layers = [glowEl, el];

  // 31 December to 14 January.
  const inSeason = () => {
    const d = new Date();
    return (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() <= 14);
  };
  // Home (not the practice exam setup inside the same screen) or Stats.
  const landing = document.getElementById('landingScreen');
  const stats = document.getElementById('statsScreen');
  const onItsScreen = () =>
    (landing && !landing.classList.contains('hidden') && landing.dataset.view === 'home')
    || (stats && stats.classList.contains('visible'));
  const hiddenBySetting = () => {
    if (document.documentElement.classList.contains('settings-hide-holiday-art')) return true;
    try {
      const s = JSON.parse(localStorage.getItem('flux_settings') || 'null');
      return !!(s && s.display && s.display.hideHolidayArt === true);
    } catch (e) { return false; }
  };

  // One swag is a quadratic curve from hook to hook; the bulbs hang from
  // points along it, straight down.
  let drawnWidth = 0;
  function draw() {
    const w = Math.ceil(document.documentElement.clientWidth);
    if (w === drawnWidth) return;
    drawnWidth = w;
    const phone = w < 600;
    const P = phone ? 96 : 132;          // swag length
    const SAG = phone ? 7 : 9;
    const H = 26;
    const GLOW = P * 0.42;               // glow half-width: reaches the next bulbs
    const UP = w < 800 ? 0 : 30;           // how far the glow reaches up under the bar
    const GH = UP + H;                   // glow layer height (css/garland.css)
    const swags = Math.ceil(w / P) + 1;
    const x0 = -((swags * P - w) / 2);   // centred, both ends off the page
    const pt = (sx, t) => {
      const a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      return [a * sx + b * (sx + P / 2) + c * (sx + P), a * 1 + b * (1 + 2 * SAG) + c * 1];
    };
    let wire = '';
    let bulbs = '';
    let glows = '';
    let n = 0;
    for (let i = 0; i < swags; i++) {
      const sx = x0 + i * P;
      wire += `M${sx.toFixed(1)} 1Q${(sx + P / 2).toFixed(1)} ${1 + 2 * SAG} ${(sx + P).toFixed(1)} 1`;
      for (const t of [1 / 6, 1 / 2, 5 / 6]) {
        const [x, y] = pt(sx, t);
        if (x < -6 || x > w + 6) { n++; continue; }
        const color = COLORS[(n * 4 + (i % 2)) % COLORS.length];
        const beat = BEATS[n % BEATS.length];
        const delay = -((n * 2.37) % beat).toFixed(2);
        const cy = y + 5.4;
        bulbs +=
          `<g transform="translate(${x.toFixed(1)} 0)">` +
          `<rect class="cap" x="-1.4" y="${(y - 0.6).toFixed(1)}" width="2.8" height="2.8" rx=".5"></rect>` +
          `<ellipse class="glass" cx="0" cy="${cy.toFixed(1)}" rx="2.3" ry="3.3" fill="${color}"></ellipse>` +
          `<g class="lit" style="animation-duration:${beat}s;animation-delay:${delay}s">` +
          `<circle cx="0" cy="${cy.toFixed(1)}" r="6.5" fill="${color}" opacity=".28"></circle>` +
          `<ellipse cx="0" cy="${cy.toFixed(1)}" rx="2.3" ry="3.3" fill="${color}"></ellipse>` +
          `<ellipse cx="-.7" cy="${(cy - 1.2).toFixed(1)}" rx=".6" ry="1" fill="#fff" opacity=".7"></ellipse>` +
          '</g></g>';
        // Same beat and start as the bulb, so the two stay in step.
        glows +=
          `<g class="lit" style="animation-duration:${beat}s;animation-delay:${delay}s">` +
          `<ellipse cx="${x.toFixed(1)}" cy="${UP}" rx="${GLOW.toFixed(1)}" ry="${H}" fill="url(#garland-glow-${COLORS.indexOf(color)})"></ellipse>` +
          // Under the bar, stronger: its glass lets only a little through.
          (UP ? `<ellipse clip-path="url(#garland-under-bar)" cx="${x.toFixed(1)}" cy="${UP}" rx="${GLOW.toFixed(1)}" ry="${UP}" fill="url(#garland-glow-strong-${COLORS.indexOf(color)})"></ellipse>` : '') +
          '</g>';
        n++;
      }
    }
    const defs = COLORS.map((c, i) => `<radialGradient id="garland-glow-${i}">` +
      `<stop offset="0" stop-color="${c}" stop-opacity=".34"></stop>` +
      `<stop offset=".55" stop-color="${c}" stop-opacity=".12"></stop>` +
      `<stop offset="1" stop-color="${c}" stop-opacity="0"></stop></radialGradient>` +
      `<radialGradient id="garland-glow-strong-${i}">` +
      `<stop offset="0" stop-color="${c}" stop-opacity=".95"></stop>` +
      `<stop offset=".5" stop-color="${c}" stop-opacity=".4"></stop>` +
      `<stop offset="1" stop-color="${c}" stop-opacity="0"></stop></radialGradient>`).join('') +
      `<clipPath id="garland-under-bar"><rect x="0" y="0" width="${w}" height="${UP}"></rect></clipPath>`;
    glowEl.innerHTML = `<svg xmlns="${NS}" width="${w}" height="${GH}" viewBox="0 0 ${w} ${GH}"><defs>${defs}</defs>${glows}</svg>`;
    el.innerHTML = `<svg xmlns="${NS}" width="${w}" height="${H}" viewBox="0 0 ${w} ${H}">` +
      `<path class="wire" d="${wire}"></path>${bulbs}</svg>`;
    if (motion) motion.sync();
  }

  const motion = window.homeRest
    ? window.homeRest.easer(() => layers.flatMap((l) => l.getAnimations({ subtree: true })))
    : null;
  if (window.homeRest) window.homeRest.on((resting) => motion.go(resting ? 0 : 1));

  // The coloured glow is for dark themes; on a light page it would only tint
  // the white. Judged from the page's own background.
  function markTheme() {
    const m = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
    const light = m ? (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) > 140 : false;
    layers.forEach((l) => l.classList.toggle('on-light', light));
  }

  function update() {
    markTheme();
    const show = inSeason() && !hiddenBySetting() && onItsScreen();
    if (show) {
      layers.forEach((l) => { if (!l.parentNode) document.body.appendChild(l); });
      draw();
      requestAnimationFrame(() => layers.forEach((l) => l.classList.add('on')));
    } else if (el.parentNode) {
      layers.forEach((l) => l.classList.remove('on'));
      setTimeout(() => {
        if (el.classList.contains('on')) return;
        layers.forEach((l) => { l.remove(); l.innerHTML = ''; });
        drawnWidth = 0;
      }, 900);
    }
  }

  // Again at midnight, on coming back to the tab, on resize and when the
  // setting changes.
  function atMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
    setTimeout(() => { update(); atMidnight(); }, next - now);
  }
  atMidnight();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { if (el.parentNode) draw(); });
  });
  let screenFrame = 0;
  const screenObserver = new MutationObserver(() => {
    cancelAnimationFrame(screenFrame);
    screenFrame = requestAnimationFrame(update);
  });
  if (landing) screenObserver.observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  if (stats) screenObserver.observe(stats, { attributes: true, attributeFilter: ['class'] });
  let hiddenWas = hiddenBySetting();
  new MutationObserver(() => {
    const now = hiddenBySetting();
    if (now !== hiddenWas) { hiddenWas = now; update(); }
    // A theme change: after its colours have moved over.
    setTimeout(markTheme, 450);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-rd-theme', 'data-theme', 'style'] });
  // Light and dark are switched on <body> (class "light", data-theme).
  new MutationObserver(() => setTimeout(markTheme, 450))
    .observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  update();
})();
