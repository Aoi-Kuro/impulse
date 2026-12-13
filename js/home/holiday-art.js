// ── Holiday illustrations beside the clock ───────────────────────────────────
// On a holiday, a small animated drawing for it sits in the empty space to the
// right of the clock (the same room Maxwell's Demon uses, js/home/demon-scene.js;
// he has it while he is there). Each drawing is its own file,
// images/holidays/<key>.svg, fetched only on its day; the look and the slow
// loops are in css/holiday-art.css. Both come from the holiday illustration
// script (see the comment at the top of css/holiday-art.css).
//
// When: New Year from 1 December (18 December with that setting off) to the
// end of February; Christmas (25
// December and Orthodox Christmas on 7 January), 8 March, Nauryz, Kurban Ait and Independence Day on the day and the day
// after (so Nauryz runs 21 to 24 March); every other holiday on its day.
// Settings > Display > Misc: "Hide holiday illustrations" (hideHolidayArt)
// shows none; "Hide Christmas and Kurban Ait illustrations" (hideReligiousArt) drops
// Christmas and Kurban Ait, and on those days the New Year drawing stays
// instead; "Show the New Year illustration all December" (newYearAllDecember,
// on by default) starts it on 1 December, so it ends up 18 December only for
// those who turn it off.
//
// Size: from a little above the date's top down to the end of the greeting's first line, and
// as wide as that (square), up to the clock. An invisible float at the start
// of the greeting (.home-holiday-room), one line tall, shortens only that
// first line, so a long splash wraps before the drawing there and the lines
// after it use the full width; the date and the clock are never touched. On a
// phone the drawing is smaller, beside the clock's last digits; below 64 px
// it is left out.
//
// The loops run as CSS animations, drawn by the browser at the screen's own
// frame rate. They ease to a stop when Home rests and back when it wakes
// (js/home/home-rest.js); reduced motion shows the still drawing.
(function () {
  const view = document.querySelector('#landingScreen .home-view');
  const landing = document.getElementById('landingScreen');

  // Kurban Ait follows the lunar calendar; the first day as announced in
  // Kazakhstan (later years are the expected dates: check each spring).
  const KURBAN = { 2026: [5, 27], 2027: [5, 16], 2028: [5, 5], 2029: [4, 24], 2030: [4, 13], 2031: [4, 2] };
  const RELIGIOUS = ['xmas', 'kurban'];

  const md = (d) => [d.getMonth() + 1, d.getDate()];
  const on = (m, day) => (d) => { const [M, D] = md(d); return M === m && D === day; };
  const span = (m, from, to) => (d) => { const [M, D] = md(d); return M === m && D >= from && D <= to; };
  // The first Sunday of a month (Dombra Day in July, Teachers' Day in October).
  const firstSunday = (m) => (d) => { const [M, D] = md(d); return M === m && d.getDay() === 0 && D <= 7; };
  // Days since Kurban Ait's first day this year (0 on the day), or null.
  function kurbanDay(d) {
    const k = KURBAN[d.getFullYear()];
    if (!k) return null;
    const first = new Date(d.getFullYear(), k[0] - 1, k[1]);
    return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - first) / 86400000);
  }
  const kurban = (d) => { const day = kurbanDay(d); return day === 0 || day === 1; };
  const newYearSeason = (d) => {
    const [M, D] = md(d);
    return (M === 12 && D >= (setting('newYearAllDecember', 'settings-new-year-december') ? 1 : 18)) || M === 1 || M === 2;
  };

  // First match wins, so the season comes last.
  const RULES = [
    ['xmas', (d) => span(12, 25, 26)(d) || span(1, 7, 8)(d)],
    ['gratitude', on(3, 1)],
    ['women', span(3, 8, 9)],
    ['constitution', on(3, 15)],
    ['nauryz', span(3, 21, 24)],
    ['unity', on(5, 1)],
    ['defender', on(5, 7)],
    ['victory', on(5, 9)],
    ['kurban', kurban],
    ['nu', on(6, 28)],
    ['dombra', firstSunday(7)],
    ['capital', on(7, 6)],
    ['knowledge', on(9, 1)],
    ['teachers', firstSunday(10)],
    ['republic', on(10, 25)],
    ['independence', span(12, 16, 17)],
    ['newyear', newYearSeason],
  ];

  // A Display setting that is on when true. Read from the saved settings
  // too: js/screens/settings.js, which sets the class, loads later than this.
  // Unsaved, it takes its default (DEFAULT_ON, as in js/screens/settings.js).
  const DEFAULT_ON = ['newYearAllDecember'];
  function setting(key, cls) {
    if (document.documentElement.classList.contains(cls)) return true;
    try {
      const s = JSON.parse(localStorage.getItem('flux_settings') || 'null');
      const v = s && s.display ? s.display[key] : undefined;
      return typeof v === 'boolean' ? v : DEFAULT_ON.includes(key);
    } catch (e) { return DEFAULT_ON.includes(key); }
  }
  const settingsNow = () => [
    setting('hideHolidayArt', 'settings-hide-holiday-art'),
    setting('hideReligiousArt', 'settings-hide-religious-art'),
    setting('newYearAllDecember', 'settings-new-year-december'),
  ].join();

  function todayKey() {
    if (setting('hideHolidayArt', 'settings-hide-holiday-art')) return null;
    const d = new Date();
    const skip = setting('hideReligiousArt', 'settings-hide-religious-art') ? RELIGIOUS : [];
    for (const [key, test] of RULES) if (!skip.includes(key) && test(d)) return key;
    return null;
  }

  // Pages without Home (the editor's key window) only ask which drawing
  // today has: holidayArt.today().
  if (!view || !landing) { window.holidayArt = { today: todayKey, kurbanDay }; return; }
  const box = document.createElement('div');
  box.className = 'home-holiday';
  box.setAttribute('aria-hidden', 'true');
  view.appendChild(box);
  const room = document.createElement('span');
  room.className = 'home-holiday-room';
  room.setAttribute('aria-hidden', 'true');

  const homeOn = () => !landing.classList.contains('hidden') && landing.dataset.view === 'home';

  // Measured on screen, while sizes are set in CSS px: .home-view is zoomed
  // on wider screens (css/home.css), so divide by the zoom. The time
  // and the seconds count at their widest seen: a digit's width differs, and a
  // fold while resting (js/home/home.js) never makes room the seconds need back.
  const MAX = 260, MIN = 64;
  let fits = false;
  let secWidest = 0, timeWidest = 0;
  function fit() {
    if (!homeOn()) return fits;
    const time = view.querySelector('#homeTime');
    const sec = view.querySelector('#homeSec');
    const greet = view.querySelector('.home-greeting');
    if (!time || !greet) return (fits = false);
    const v = view.getBoundingClientRect();
    if (!v.width) return fits;
    const z = view.currentCSSZoom || parseFloat(getComputedStyle(view).zoom) || 1;
    const phone = innerWidth < 600;
    const GAP = phone ? 16 : 32, UP = phone ? 8 : 28;
    const t = time.getBoundingClientRect();
    timeWidest = Math.max(timeWidest, t.width);
    let secW = 0;
    if (sec && !document.documentElement.classList.contains('settings-hide-clock-seconds')) {
      const r = sec.getBoundingClientRect();
      secWidest = Math.max(secWidest, r.width + (parseFloat(getComputedStyle(sec).marginLeft) || 0) * z);
      secW = secWidest;
    }
    const gs = getComputedStyle(greet);
    const lineH = (parseFloat(gs.lineHeight) || parseFloat(gs.fontSize) * 1.2) * z;
    const height = greet.getBoundingClientRect().top + lineH - v.top + UP * z;
    const size = Math.min(MAX * z, v.right - (t.left + timeWidest + secW) - GAP * z, height);
    if (size < MIN * z) return (fits = false);
    box.style.top = -UP + 'px';
    box.style.width = size / z + 'px';
    box.style.height = height / z + 'px';
    room.style.width = size / z + GAP + 'px';
    room.style.height = lineH / z - 2 + 'px';
    return (fits = true);
  }
  // The float goes in with the drawing and out once it has faded.
  let roomOut = 0;
  function roomIn() {
    clearTimeout(roomOut);
    const greet = view.querySelector('.home-greeting');
    if (greet && room.parentNode !== greet) greet.insertBefore(room, greet.firstChild);
  }
  function roomAway() { clearTimeout(roomOut); roomOut = setTimeout(() => { if (!box.classList.contains('on')) room.remove(); }, 850); }

  const motion = window.homeRest ? window.homeRest.easer(() => box.getAnimations({ subtree: true })) : null;
  if (window.homeRest) window.homeRest.on((resting) => motion.go(resting ? 0 : 1));

  let shownKey = null;
  let loading = 0;
  function update() {
    const key = todayKey();
    const show = key && fit();
    if (!show) {
      box.classList.remove('on');
      roomAway();
      // No holiday (or drawings turned off): drop the drawing once it has
      // faded, so no loops keep running unseen.
      if (!key) { shownKey = null; ++loading; setTimeout(() => { if (!shownKey) box.innerHTML = ''; }, 900); }
      return;
    }
    if (key === shownKey) { roomIn(); box.classList.add('on'); return; }
    const ticket = ++loading;
    fetch('images/holidays/' + key + '.svg')
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((svg) => {
        if (ticket !== loading || !svg.trim().startsWith('<svg')) return;
        const swap = () => {
          box.innerHTML = svg;
          shownKey = key;
          if (motion) motion.sync();
          requestAnimationFrame(() => { if (fit()) { roomIn(); box.classList.add('on'); } });
        };
        // A different drawing fades the old one out first.
        if (box.classList.contains('on') && shownKey) { box.classList.remove('on'); setTimeout(swap, 800); } else swap();
      })
      .catch(() => { /* offline and not cached: no drawing today */ });
  }

  // Again at midnight, on coming back to the tab or to Home, on resize, once
  // the clock's font is in (it sets the clock's width), and when the setting
  // changes.
  function atMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
    setTimeout(() => { update(); atMidnight(); }, next - now);
  }
  atMidnight();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
  new MutationObserver(update).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  let settingsWere = settingsNow();
  new MutationObserver(() => {
    const now = settingsNow();
    if (now !== settingsWere) { settingsWere = now; update(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  let resizeFrame = 0;
  const anew = () => { secWidest = timeWidest = 0; update(); };
  window.addEventListener('resize', () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(anew); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(anew);
  // The clock got wider (20:33 to 20:34): the drawing gives way.
  if (window.ResizeObserver) {
    const clock = new ResizeObserver(() => {
      if (!homeOn()) return;
      const time = view.querySelector('#homeTime'), sec = view.querySelector('#homeSec');
      const ml = sec ? (parseFloat(getComputedStyle(sec).marginLeft) || 0) * (view.currentCSSZoom || 1) : 0;
      if (time.getBoundingClientRect().width > timeWidest + .5
        || (sec && sec.getBoundingClientRect().width + ml > secWidest + .5)) update();
    });
    view.querySelectorAll('#homeTime, #homeSec').forEach((el) => clock.observe(el));
  }
  update();

  // For checking a holiday's look on another day: holidayArt.preview('nauryz').
  window.holidayArt = {
    preview(key) { RULES.unshift([key, () => true]); shownKey = null; update(); RULES.shift(); },
    today: todayKey,
    // js/home/splash.js's KURBAN splash uses the same dates.
    kurbanDay,
  };
})();
