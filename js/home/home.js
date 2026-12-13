// ── Home (the redesign) ──────────────────────────────────────────────────────
// The main menu: today's date, a clock with seconds, a greeting with a
// rotating line after it, and three cards (Practice exam, Entire set, Your
// stats). The rotating line is the splash (js/home/splash.js): a new one every
// 12 seconds, or on a tap, except while it shows the deploy message or a
// demon event.
//
// Practice exam opens its setup page (data-view="exam", js/exam/exam-setup.js),
// Entire set its own (data-view="entire", js/entire-set/entire-setup.js). Inside Safe
// Exam Browser the older set picker (data-view="setup") is all there is.

(function () {
  const landing = document.getElementById('landingScreen');
  if (!landing) return;

  // ── Views ──
  function lockdown() {
    return document.documentElement.classList.contains('lockdown');
  }
  // A change of view lets the new page come in like the other screens
  // (css/base.css 'Animations pass'). Only on a real change: the first
  // view at load sits under the calm-start cover, and starting an animation
  // on a page already showing would blink it.
  let viewInTimer = 0;
  function setHomeView(view) {
    const next = lockdown() ? 'setup' : (['setup', 'exam', 'entire', 'changelog', 'scenario'].includes(view) ? view : 'home');
    const changed = landing.dataset.view !== undefined && landing.dataset.view !== next;
    landing.dataset.view = next;
    if (!changed) return;
    landing.classList.add('rd-view-in');
    clearTimeout(viewInTimer);
    viewInTimer = setTimeout(() => landing.classList.remove('rd-view-in'), 500);
  }
  window.setHomeView = setHomeView;
  setHomeView('home');

  window.openHomeSetup = function (mode) {
    const solveAll = mode === 'solveall';
    if (typeof selectedMode !== 'undefined' && (selectedMode === 'solveall') !== solveAll && typeof toggleMode === 'function') {
      toggleMode();
    }
    landing.classList.toggle('setup-entire', solveAll);
    // Each has its own page; inside Safe Exam Browser, the older set picker.
    const view = lockdown() ? 'setup' : solveAll ? 'entire' : 'exam';
    const title = document.getElementById(view === 'exam' ? 'examSetupTitle' : view === 'entire' ? 'entireSetupTitle' : 'homeSetupTitle');
    if (view === 'setup' && title) title.textContent = solveAll ? 'Entire set' : 'Practice exam';
    if (view === 'exam' && typeof renderExamSetup === 'function') renderExamSetup();
    if (view === 'entire' && typeof setHomeCumulative === 'function') setHomeCumulative(false);
    setHomeView(view);
    if (view === 'entire' && typeof renderEntireSetup === 'function') renderEntireSetup();
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
  };
  window.closeHomeSetup = function () {
    setHomeView('home');
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  };

  window.setHomeCumulative = function (on) {
    if (typeof selectedCumulativeMode === 'undefined' || typeof toggleCumulativeMode !== 'function') return;
    if ((selectedCumulativeMode === 'cumulative') !== on) toggleCumulativeMode();
  };
  // The two Draw from buttons are radios; set-picker.js marks the chosen
  // one with .active, which this mirrors into aria-checked.
  const segBtns = ['cumLabelSingle', 'cumLabelCumulative'].map((id) => document.getElementById(id)).filter(Boolean);
  const syncSeg = () => segBtns.forEach((b) => b.setAttribute('aria-checked', String(b.classList.contains('active'))));
  segBtns.forEach((b) => new MutationObserver(syncSeg).observe(b, { attributes: true, attributeFilter: ['class'] }));
  syncSeg();

  // ── Practice exam card: the number of problems ──
  const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
  const n = typeof QUIZ_SIZE === 'number' && QUIZ_SIZE > 0 ? QUIZ_SIZE : 7;
  const desc = document.getElementById('homeExamDesc');
  if (desc) desc.textContent = `${WORDS[n] || n} random problems, timed like the real exam.`;
  // The middle of the ring: the number of problems for someone new, the last
  // practice exam's score once there is one ("5.9/7", "last"). Drawn again
  // whenever attempts are saved (a finished exam, a sync: saveStats).
  const ringN = document.getElementById('homeRingN');
  const ringSub = ringN && ringN.parentElement.querySelector('.home-ring-sub');
  function renderHomeRing() {
    if (!ringN) return;
    let last = null;
    try {
      const list = typeof loadStats === 'function' ? loadStats() : [];
      for (const a of list) if (!last || Date.parse(a.date) > Date.parse(last.date)) last = a;
    } catch (e) { last = null; }
    let html = String(n), sub = 'problems', label = `${n} random problems`;
    if (last && last.maxScore > 0) {
      const score = Math.round(last.score * 10) / 10;
      html = `${score}<small>/${last.maxScore}</small>`;
      sub = 'last';
      label = `Last practice exam: ${score} out of ${last.maxScore}`;
    }
    if (ringN.innerHTML !== html) ringN.innerHTML = html;
    if (ringSub && ringSub.textContent !== sub) ringSub.textContent = sub;
    ringN.parentElement.setAttribute('aria-label', label);
    drawRingSectors(last && last.maxScore > 0 ? last.score / last.maxScore * n : n);
  }

  // One sector per problem, 6 units apart, the first gap centred at the
  // top. The faint track shows every sector; the accent fills as many as
  // the last exam scored, clockwise (5.9 of 7: five full, the sixth 90 %).
  // With no exam yet, all of them: the ring is then the 7 problems.
  function drawRingSectors(filled) {
    const fg = document.getElementById('homeRingFg');
    const bg = fg && fg.parentNode.querySelector('.home-ring-bg');
    if (!fg) return;
    const C = 2 * Math.PI * 64, GAP = 6, seg = C / n, arc = seg - GAP;
    const turn = `rotate(${(-90 + (GAP / 2) / C * 360).toFixed(2)} 80 80)`;
    const dashes = [];
    for (let i = 0; i < n; i++) {
      const f = Math.max(0, Math.min(1, filled - i)) * arc;
      dashes.push(f.toFixed(2), (seg - f).toFixed(2));
    }
    fg.setAttribute('stroke-dasharray', dashes.join(' '));
    fg.setAttribute('transform', turn);
    if (bg) {
      bg.setAttribute('stroke-dasharray', `${arc.toFixed(2)} ${GAP}`);
      bg.setAttribute('transform', turn);
    }
  }
  window.renderHomeRing = renderHomeRing;
  renderHomeRing();
  if (typeof saveStats === 'function' && !saveStats.__homeRing) {
    const save = saveStats;
    window.saveStats = function () { const r = save.apply(this, arguments); renderHomeRing(); return r; };
    window.saveStats.__homeRing = true;
  }

  // ── Date, clock and greeting ──
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dateEl = document.getElementById('homeDate');
  const timeEl = document.getElementById('homeTime');
  const secEl = document.getElementById('homeSec');
  const greetEl = document.getElementById('homeGreeting');
  const pad = (v) => String(v).padStart(2, '0');
  const last = {};
  function put(el, key, text) {
    if (el && last[key] !== text) { el.textContent = text; last[key] = text; }
  }
  // The clock's font (Abril Fatface) has proportional digits. Each character
  // is a cell as wide as its own glyph. A changed digit swaps at once; only
  // its cell eases to the new width, so the digits after it glide sideways
  // instead of jumping (user 2026-12-05).
  const clockEl = timeEl && timeEl.parentElement;
  const measureCtx = document.createElement('canvas').getContext('2d');
  const widthCache = {};
  function glyphEm(ch) {
    if (!clockEl) return 0.6;
    const font = getComputedStyle(clockEl).fontFamily;
    const k = font + '|' + ch;
    if (widthCache[k] == null) {
      measureCtx.font = `100px ${font}`;
      widthCache[k] = measureCtx.measureText(ch).width / 100;
    }
    return widthCache[k];
  }
  // The seconds change every second, so their cells stay as wide as the
  // widest digit: they never move, and never move what's beside them.
  const widestDigit = () => Math.max(...'0123456789'.split('').map(glyphEm));
  const cellW = (el, ch) => (el === secEl && /\d/.test(ch) ? widestDigit() : glyphEm(ch)).toFixed(3) + 'em';
  const cellHtml = (el, ch) => `<span class="cd" style="width:${cellW(el, ch)}"><span class="cd-in">${ch}</span></span>`;
  function putDigits(el, key, text) {
    if (!el || last[key] === text) return;
    const prev = last[key];
    last[key] = text;
    if (!prev || prev.length !== text.length || el.children.length !== text.length) {
      el.innerHTML = [...text].map((ch) => cellHtml(el, ch)).join('');
      return;
    }
    [...text].forEach((ch, i) => {
      if (prev[i] === ch) return;
      const cell = el.children[i];
      cell.style.width = cellW(el, ch);
      cell.firstElementChild.textContent = ch;
    });
  }
  // Once the font is in, the widths are measured again (no motion for it).
  function remeasure() {
    Object.keys(widthCache).forEach((k) => delete widthCache[k]);
    ['time', 'sec'].forEach((k) => { const t = last[k]; last[k] = null; putDigits(k === 'time' ? timeEl : secEl, k, t); });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (last.time) remeasure(); });
  function greeting(h) {
    return h >= 22 || h < 5 ? 'Still up?' : h < 12 ? 'Good morning.' : h < 18 ? 'Good afternoon.' : 'Good evening.';
  }
  function homeShowing() {
    return !landing.classList.contains('hidden') && landing.dataset.view === 'home' && !document.hidden;
  }
  // While Home rests (js/home/home-rest.js) the seconds fold away and the clock
  // only ticks on the minute; the hours and minutes keep changing as usual.
  // Settings > Display > Misc > "Hide seconds on the clock" hides them for
  // good (html.settings-hide-clock-seconds, css/home.css): minute ticks.
  const resting = () => !!(window.homeRest && window.homeRest.resting);
  const secondsOff = () => document.documentElement.classList.contains('settings-hide-clock-seconds');
  const minuteTicks = () => resting() || secondsOff();
  let tickTimer = 0;
  function tick() {
    clearTimeout(tickTimer);
    // Not on screen: nothing to write (a write restyles the open set's page
    // too). Home showing again calls this at once, see the observers below.
    if (!homeShowing() && last.time) { tickTimer = setTimeout(tick, 5000); return; }
    const now = new Date();
    put(dateEl, 'date', `${DAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`);
    putDigits(timeEl, 'time', `${pad(now.getHours())}:${pad(now.getMinutes())}`);
    if (!minuteTicks()) putDigits(secEl, 'sec', pad(now.getSeconds()));
    put(greetEl, 'greet', greeting(now.getHours()));
    // On the next whole second (resting: the next whole minute); while Home
    // is hidden, a slower check.
    const ms = Date.now();
    tickTimer = setTimeout(tick, !homeShowing() ? 5000 : minuteTicks() ? 60000 - (ms % 60000) + 5 : 1000 - (ms % 1000) + 5);
  }
  tick();
  let secondsWereOff = secondsOff();
  new MutationObserver(() => {
    if (secondsOff() !== secondsWereOff) { secondsWereOff = !secondsWereOff; tick(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  new MutationObserver(tick).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });

  // The seconds fold away: their width, the gap before them and their
  // opacity ease to nothing, so the minutes don't jump. Waking, they are set
  // to the current second first and unfold the same way. From wherever a
  // fold or unfold has got to, so a quick wake never jumps either.
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
    || document.documentElement.classList.contains('settings-reduce-motion');
  function foldSeconds(fold) {
    if (!secEl || !secEl.animate || secondsOff()) return;
    const cs = getComputedStyle(secEl);
    const from = { width: secEl.getBoundingClientRect().width + 'px', marginLeft: cs.marginLeft, opacity: cs.opacity };
    secEl.getAnimations().forEach((a) => a.cancel());
    const clear = () => { secEl.style.width = secEl.style.marginLeft = secEl.style.opacity = secEl.style.overflow = secEl.style.whiteSpace = ''; };
    let to;
    if (fold) {
      to = { width: '0px', marginLeft: '0px', opacity: 0 };
    } else {
      clear();
      to = { width: secEl.getBoundingClientRect().width + 'px', marginLeft: getComputedStyle(secEl).marginLeft, opacity: 1 };
    }
    secEl.style.overflow = 'hidden';
    secEl.style.whiteSpace = 'nowrap';
    if (fold) { secEl.style.width = '0px'; secEl.style.marginLeft = '0px'; secEl.style.opacity = '0'; }
    if (reduced()) { if (!fold) clear(); return; }
    const anim = secEl.animate([from, to], { duration: fold ? 900 : 700, easing: 'cubic-bezier(.4,0,.2,1)' });
    if (!fold) anim.finished.then(clear, () => {});
  }
  if (window.homeRest) {
    window.homeRest.on((isResting) => {
      if (!isResting) tick();          // the current second, before it unfolds
      foldSeconds(isResting);
      tick();
    });
  }

  // ── The line after the greeting: a new splash every 12 seconds ──
  // Longer lines stay longer, so they can be read to the end: 4 s plus
  // 90 ms a character, never under 12 s (two lines get about 14 s, the
  // longest demon lines about 30 s).
  const dwell = () => Math.max(12000, 4000 + (prompt ? prompt.textContent.length : 0) * 90);
  let shownAt = Date.now();
  const prompt = document.getElementById('splashText');
  if (prompt) {
    new MutationObserver(() => { shownAt = Date.now(); }).observe(prompt, { childList: true, characterData: true, subtree: true });
  }
  // Not while Home rests (js/home/home-rest.js); waking, an overdue line changes
  // within a second.
  setInterval(() => {
    if (!homeShowing() || resting() || typeof showNewSplash !== 'function') return;
    if (typeof isSplashHeld === 'function' && isSplashHeld()) return;
    if (Date.now() - shownAt < dwell() - 200) return;
    showNewSplash();
  }, 1000);
})();

// ── Footer credit ────────────────────────────────────────────────────────────
// "Made by Ansar Seitkali", and every 5 to 7 seconds the name fades out and
// comes back as @Aoi_Kuro (and back again). Both are the same Telegram link.
// The link's width eases between the two names, so the text after it slides
// rather than jumps. Only while Home is showing; reduced motion swaps
// without fading.
(function () {
  const link = document.querySelector('.home-footer-author');
  const label = link && link.querySelector('.hf-name');
  if (!label) return;
  const NAMES = ['Ansar Seitkali', '@Aoi_Kuro'];
  const FADE = 380;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let i = 0;
  const landing = document.getElementById('landingScreen');
  const showing = () => !document.hidden && landing && !landing.classList.contains('hidden')
    && link.getClientRects().length > 0;

  function widthOf(text) {
    const old = label.textContent;
    label.textContent = text;
    const w = link.getBoundingClientRect().width;
    label.textContent = old;
    return w;
  }

  // The resting state: the current name, fully shown, natural width. Run
  // after every swap and whenever the tab is hidden, so a swap that a
  // sleeping or throttled tab stopped halfway (name faded out, link stuck at
  // the old width) can never stay on screen.
  function settle() {
    label.getAnimations().forEach((a) => a.cancel());
    link.getAnimations().forEach((a) => a.cancel());
    label.style.opacity = '';
    link.style.width = link.style.display = link.style.whiteSpace = link.style.verticalAlign = link.style.overflow = '';
    label.textContent = NAMES[i];
  }
  // An animation's end, or at most `ms` later, whichever comes first.
  const step = (anim, ms) => Promise.race([anim.finished, new Promise((r) => setTimeout(r, ms))]);

  async function swap() {
    const next = NAMES[(i + 1) % NAMES.length];
    if (still.matches || !link.animate) { i = (i + 1) % NAMES.length; label.textContent = next; return; }
    try {
      const from = link.getBoundingClientRect().width;
      const to = widthOf(next);
      link.style.display = 'inline-block';
      link.style.whiteSpace = 'nowrap';
      link.style.verticalAlign = 'top';
      link.style.overflow = 'hidden';
      link.style.width = from + 'px';
      await step(label.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, easing: 'ease-in' }), FADE + 300);
      label.style.opacity = '0';
      i = (i + 1) % NAMES.length;
      label.textContent = next;
      await step(link.animate([{ width: from + 'px' }, { width: to + 'px' }], { duration: 260, easing: 'ease-in-out' }), 560);
      link.style.width = '';
      link.style.display = link.style.whiteSpace = link.style.verticalAlign = link.style.overflow = '';
      await step(label.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: 'ease-out' }), FADE + 300);
    } finally {
      settle();
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) settle(); });

  function schedule() {
    setTimeout(async () => {
      // Not while Home rests (js/home/home-rest.js).
      const resting = window.homeRest && window.homeRest.resting;
      if (showing() && !resting) { try { await swap(); } catch (e) { /* cancelled */ } }
      schedule();
    }, 5000 + Math.random() * 2000);
  }
  schedule();
})();
