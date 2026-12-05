// ── Home (the redesign) ──────────────────────────────────────────────────────
// The main menu: today's date, a clock with seconds, a greeting with a
// rotating line after it, and three cards (Practice exam, Entire set, Your
// stats). The rotating line is the splash (js/splash.js): a new one every
// 12 seconds, or on a tap, except while it shows the deploy message or a
// demon event.
//
// Practice exam opens its setup page (data-view="exam", js/exam-setup.js),
// Entire set its own (data-view="entire", js/entire-setup.js). Inside Safe
// Exam Browser the older set picker (data-view="setup") is all there is.

(function () {
  const landing = document.getElementById('landingScreen');
  if (!landing) return;

  // ── Views ──
  function lockdown() {
    return document.documentElement.classList.contains('lockdown');
  }
  // A change of view lets the new page come in like the other screens
  // (css/redesign.css 'Animations pass'). Only on a real change: the first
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
  // The two Draw from buttons are radios; quiz-engine.js marks the chosen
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
  let tickTimer = 0;
  function tick() {
    clearTimeout(tickTimer);
    const now = new Date();
    put(dateEl, 'date', `${DAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`);
    putDigits(timeEl, 'time', `${pad(now.getHours())}:${pad(now.getMinutes())}`);
    putDigits(secEl, 'sec', pad(now.getSeconds()));
    put(greetEl, 'greet', greeting(now.getHours()));
    // On the next whole second; while Home is hidden, a slower check.
    tickTimer = setTimeout(tick, homeShowing() ? 1000 - (Date.now() % 1000) + 5 : 5000);
  }
  tick();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  new MutationObserver(tick).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });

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
  setInterval(() => {
    if (!homeShowing() || typeof showNewSplash !== 'function') return;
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

  async function swap() {
    const next = NAMES[(i + 1) % NAMES.length];
    if (still.matches || !link.animate) { i = (i + 1) % NAMES.length; label.textContent = next; return; }
    const from = link.getBoundingClientRect().width;
    const to = widthOf(next);
    link.style.display = 'inline-block';
    link.style.whiteSpace = 'nowrap';
    link.style.verticalAlign = 'top';
    link.style.overflow = 'hidden';
    link.style.width = from + 'px';
    await label.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, easing: 'ease-in', fill: 'forwards' }).finished;
    i = (i + 1) % NAMES.length;
    label.textContent = next;
    await link.animate([{ width: from + 'px' }, { width: to + 'px' }], { duration: 260, easing: 'ease-in-out' }).finished;
    link.style.width = '';
    link.style.display = link.style.whiteSpace = link.style.verticalAlign = link.style.overflow = '';
    await label.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: 'ease-out' }).finished;
    label.getAnimations().forEach((a) => a.cancel());
  }

  function schedule() {
    setTimeout(async () => {
      if (showing()) { try { await swap(); } catch (e) { /* cancelled */ } }
      schedule();
    }, 5000 + Math.random() * 2000);
  }
  schedule();
})();
