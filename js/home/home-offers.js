// ── Home offers: what the cards over the empty slots share ──────────────────
// A Home offer is a card that takes the place of the empty Add scenario slots
// for a moment: js/home/theme-offer.js (a new theme) and js/home/app-offer.js (install
// the app). Each keeps its own rules (who sees it, how often); these hold for
// all of them, and for any added later:
// - one card at a time, and at most one per page load;
// - at least 3 h between any two of them, whichever came last;
// - only on Home, never inside Safe Exam Browser;
// - none for a new account: it must be at least 3 days old (its join date,
//   asked once and kept on this device; unknown, offline or paused: none).
// When, one of two moments (each offer picks): just after the page has
// settled, if Home is showing then (ready), or back on Home right after a
// practice exam (afterExam). Each offer checks its own rules; the first one
// due shows.
// An offer asks claim() right before it draws its card and release()s when
// the card goes.
window.HomeOffers = (function () {
  if (typeof STORAGE_PREFIX === 'undefined') return null;
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const GAP = 3 * HOUR;
  const MIN_ACCOUNT_AGE = 3 * DAY;
  const LAST_KEY = STORAGE_PREFIX + '-home-offer-last';
  const JOINED_KEY = STORAGE_PREFIX + '-home-offer-joined';   // { nick, at }
  const FIRST_KEY = STORAGE_PREFIX + '-first-seen';
  // Offers' own records ({ count, last }): the newest of them counts for the
  // gap too, so offers shown before LAST_KEY existed aren't forgotten.
  const RECORD_KEYS = ['-theme-offer', '-app-offer', '-ml-offer', '-scenario-offer'].map((k) => STORAGE_PREFIX + k);

  // First visit: only noted. Devices that had the site before this file
  // came along count from now too.
  let firstSeen = 0;
  try {
    firstSeen = +localStorage.getItem(FIRST_KEY) || 0;
    if (!firstSeen) { firstSeen = Date.now(); localStorage.setItem(FIRST_KEY, String(firstSeen)); }
  } catch (e) { return null; }

  let active = '';           // the offer showing now
  let shownThisLoad = false;

  function readRecord(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function lastShown() {
    let last = 0;
    try { last = +localStorage.getItem(LAST_KEY) || 0; } catch (e) { /* none */ }
    RECORD_KEYS.forEach((k) => { last = Math.max(last, +readRecord(k).last || 0); });
    return last;
  }

  const landing = document.getElementById('landingScreen');
  const onHome = () => !!landing && !landing.classList.contains('hidden') && landing.dataset.view === 'home';
  const signedIn = () => typeof getForumNickname === 'function' && !!getForumNickname();
  const lockdown = () => document.documentElement.classList.contains('lockdown');

  // The account's join date (identities.created_at, as the Stats panel's
  // "Joined" line has it, from get_stats_panel), for the signed-in name:
  // kept on this device once known, asked otherwise. 0 while unknown.
  let joinedAt = 0;
  function cachedJoined() {
    try {
      const c = JSON.parse(localStorage.getItem(JOINED_KEY) || 'null');
      return c && c.nick === getForumNickname() && +c.at > 0 ? +c.at : 0;
    } catch (e) { return 0; }
  }
  async function loadJoined() {
    if (!signedIn()) return 0;
    const known = cachedJoined();
    if (known) return known;
    const client = typeof getForumClient === 'function' ? getForumClient() : null;
    if (!client || typeof getForumDeviceId !== 'function') return 0;
    try {
      const { data, error } = await client.rpc('get_stats_panel', { p_device_id: getForumDeviceId() });
      const at = !error && data && data[0] && Date.parse(data[0].joined_at);
      if (!(at > 0)) return 0;
      localStorage.setItem(JOINED_KEY, JSON.stringify({ nick: getForumNickname(), at }));
      return at;
    } catch (e) { return 0; }
  }

  // The shared part of every offer's "is it time?".
  function open() {
    return !active && !shownThisLoad && !lockdown() && onHome() &&
      joinedAt > 0 && Date.now() - joinedAt >= MIN_ACCOUNT_AGE &&
      Date.now() - lastShown() >= GAP;
  }

  // Taken: true, and the gap starts now. A forced test card (see forced())
  // skips the rules and leaves no trace.
  function claim(name, isForced) {
    if (active) return false;
    if (!isForced) {
      if (!open()) return false;
      try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch (e) { return false; }
    }
    active = name;
    shownThisLoad = true;
    return true;
  }
  function release(name) { if (active === name) active = ''; }

  // Which slots the card takes: the first row that is empty all the way
  // across (four on wide screens, two by two on tablets and phones); with no
  // such row, whatever is left after the saved ones. Always at least two:
  // one slot is too narrow to read, so with a single free slot it takes the
  // last two and the saved scenario beside it steps aside until the offer
  // ends. None free: no offer.
  function slotsToTake(box) {
    const cells = [...box.children].filter((el) => el.classList.contains('home-slot'));
    const saved = cells.filter((el) => el.classList.contains('home-scenario')).length;
    if (saved >= cells.length) return [];
    const cols = getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length || cells.length;
    const row = Math.ceil(saved / cols) * cols;
    if (row + cols <= cells.length) return cells.slice(row, row + cols);
    const rest = cells.slice(saved);
    if (rest.length < 2 && cells.length >= 2 && cols >= 2) return cells.slice(cells.length - 2);
    return rest;
  }

  // Puts the card in place of the slots it takes: empty slots go, a saved
  // scenario in the way only hides (the slots are drawn again from storage
  // when the offer ends). False: no room.
  function place(card) {
    const box = document.getElementById('homeSlots');
    const free = box ? slotsToTake(box) : [];
    if (!free.length) return false;
    card.classList.add('home-slot', 'home-scenario', 'home-offer');
    card.style.gridColumn = `span ${free.length}`;
    card.setAttribute('role', 'group');
    free[0].before(card);
    free.forEach((el) => { if (el.classList.contains('home-scenario')) el.style.display = 'none'; else el.remove(); });
    if (typeof rdFadeIn === 'function') rdFadeIn(card);
    return true;
  }

  // The slots come back, fading in.
  function restoreSlots(card) {
    if (typeof renderScenarioSlots === 'function') {
      renderScenarioSlots();
      const box = document.getElementById('homeSlots');
      if (box && onHome() && typeof rdFadeIn === 'function') rdFadeIn(box);
    } else if (card && card.isConnected) card.remove();
  }

  // Calls fn when leaving Home (another view or screen); returns the stop.
  function onLeaveHome(fn) {
    if (!landing) return () => {};
    const watch = new MutationObserver(() => { if (!onHome()) fn(); });
    watch.observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
    return () => watch.disconnect();
  }

  // Testing: ?<name> (or ?<name>=<choice>) shows that offer on every load,
  // rules and counts aside. Only from this computer or the home network
  // (a phone on the same Wi-Fi), never on the real site. Returns null when
  // not forced, else the choice ('' for none).
  const params = new URLSearchParams(location.search);
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(location.hostname);
  function forced(name) { return local && params.has(name) ? params.get(name) : null; }

  // Resolves once everything is in (Settings among it, and the slots' own
  // redraw on load, which would wipe a card) and Home has settled.
  const ready = Promise.all([
    new Promise((res) => { if (document.readyState === 'complete') res(); else window.addEventListener('load', res, { once: true }); }),
    new Promise((res) => { if (window.tier2Loaded) res(); else window.addEventListener('tier2-loaded', res, { once: true }); }),
  ]).then(() => Promise.all([
    new Promise((res) => setTimeout(res, 700)),
    // A slow answer (over 8 s) counts as none: no offer this time.
    Promise.race([loadJoined(), new Promise((res) => setTimeout(() => res(0), 8000))]).then((at) => { joinedAt = at; }),
  ]));

  // ── After a practice exam: back on Home with a newer attempt than this
  // tab last looked at (kept in sessionStorage, so a reload in between
  // still counts; a tab's first look only notes where things stand). Only
  // an attempt from the last 2 hours counts, so one synced in from long ago
  // doesn't. Offers wait their turn by priority, lowest first; the first
  // one that shows takes the moment. ──
  const SEEN_KEY = STORAGE_PREFIX + '-offer-attempt-seen';
  const latestAttempt = () => {
    try {
      return (typeof loadStats === 'function' ? loadStats() : [])
        .reduce((m, a) => Math.max(m, Date.parse(a.date) || 0), 0);
    } catch (e) { return 0; }
  };
  const examWaiters = [];   // { fn, priority }
  function afterExam(fn, priority) {
    examWaiters.push({ fn, priority: priority || 0 });
    examWaiters.sort((a, b) => a.priority - b.priority);
  }
  let examCheckTimer = 0;
  function checkExam() {
    if (!onHome() || !examWaiters.length) return;
    let raw = null;
    try { raw = sessionStorage.getItem(SEEN_KEY); } catch (e) { return; }
    const latest = latestAttempt();
    try { sessionStorage.setItem(SEEN_KEY, String(latest)); } catch (e) { return; }
    if (raw === null) return;   // this tab's first look
    if (latest <= (+raw || 0) || Date.now() - latest > 2 * HOUR) return;
    clearTimeout(examCheckTimer);
    // Once the Home view has come in.
    examCheckTimer = setTimeout(() => { for (const w of examWaiters) { w.fn(); if (active) break; } }, 700);
  }
  ready.then(() => {
    checkExam();
    if (landing) new MutationObserver(checkExam).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  });

  const icons = {
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
    cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"></path><path d="M18 6L6 18"></path></svg>',
    install: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"></path><path d="m7 10 5 5 5-5"></path><path d="M5 20h14"></path></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>',
    // The ML guidance mark of the practice exam setup (html/screens/setup-exam.html #examMl).
    ml: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4H4v16h3"></path><path d="M17 4h3v16h-3"></path><circle cx="9.5" cy="9.5" r="1.3"></circle><circle cx="14.5" cy="9.5" r="1.3"></circle><circle cx="9.5" cy="14.5" r="1.3"></circle><circle cx="14.5" cy="14.5" r="1.3"></circle></svg>',
    // A slot being filled (the scenario offer).
    slot: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="3"></rect><path d="M9 12h6"></path><path d="M12 9v6"></path></svg>',
  };

  // Shows where to look after an offer took someone somewhere: brought into
  // view, then a few soft pulses of the theme's button colour around it.
  function spotlight(el) {
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('offer-spotlight');
    void el.offsetWidth;   // restart the animation
    el.classList.add('offer-spotlight');
    setTimeout(() => el.classList.remove('offer-spotlight'), 3400);
  }

  // For the card's name line: plain text, safe in innerHTML.
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // The card every offer draws: an icon (markup), a name and a line, the
  // buttons' markup after them. The caller wires the buttons.
  function card(cls, label, iconHtml, name, sub, buttonsHtml) {
    const el = document.createElement('div');
    el.className = cls;
    el.setAttribute('aria-label', label);
    el.innerHTML = `
      <div class="hs-run to-text">
        ${iconHtml}
        <span class="hs-text"><span class="hs-name">${name}</span><span class="hs-sub">${sub}</span></span>
      </div>
      ${buttonsHtml}`;
    return el;
  }

  return {
    DAY, firstSeen, readRecord, open, claim, release, place, restoreSlots,
    onLeaveHome, onHome, signedIn, forced, ready, afterExam, icons, spotlight, esc, card,
  };
})();
