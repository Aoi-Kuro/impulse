// ── Theme offer on Home ──────────────────────────────────────────────────────
// Now and then someone still on Impulse (the default theme) opens Home to
// find it in another theme: a random one, previewed, with a card in place of
// the empty Add scenario slots naming it, a tick to keep it and a cross to
// go back. Nothing is saved unless they keep it: leaving Home or reloading
// ends the preview, and the page is Impulse again.
//
// When: once per page load at most, on Home, with at least one empty slot
// showing, at least 24 h after this device first opened the site, at most
// once a week and twice in all. Never inside Safe Exam Browser.
(function () {
  if (typeof STORAGE_PREFIX === 'undefined') return;
  const FIRST_KEY = STORAGE_PREFIX + '-first-seen';
  const OFFER_KEY = STORAGE_PREFIX + '-theme-offer';
  const DAY = 24 * 3600 * 1000;
  const MAX_SHOWS = 2;

  // First visit: only noted. Devices that had the site before this file
  // came along count from now too.
  let firstSeen = 0;
  try {
    firstSeen = +localStorage.getItem(FIRST_KEY) || 0;
    if (!firstSeen) { firstSeen = Date.now(); localStorage.setItem(FIRST_KEY, String(firstSeen)); }
  } catch (e) { return; }

  function record() {
    try { return JSON.parse(localStorage.getItem(OFFER_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  // Testing: ?themeoffer (or ?themeoffer=paper) shows it on every load,
  // rules and counts aside. Only from this computer or the home network
  // (a phone on the same Wi-Fi), never on the real site.
  const params = new URLSearchParams(location.search);
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(location.hostname);
  const forced = local && params.has('themeoffer');
  const forcedId = forced ? params.get('themeoffer') : '';

  const landing = document.getElementById('landingScreen');
  const onHome = () => landing && !landing.classList.contains('hidden') && landing.dataset.view === 'home';

  function due() {
    const r = record();
    const now = Date.now();
    return !document.documentElement.classList.contains('lockdown') &&
      typeof getColorTheme === 'function' && getColorTheme() === 'default' &&
      Array.isArray(window.RD_THEMES) && typeof window.applyRdTheme === 'function' &&
      now - firstSeen >= DAY &&
      (r.count || 0) < MAX_SHOWS &&
      now - (r.last || 0) >= 7 * DAY &&
      onHome();
  }

  // Which slots the card takes: the first row that is empty all the way
  // across (four on wide screens, two by two on tablets and phones); with no
  // such row, whatever is left after the saved ones. Two by two, a single
  // free slot is too narrow for it, so it takes that whole last row and the
  // saved scenario beside it steps aside until the offer ends.
  function slotsToTake(box) {
    const cells = [...box.children].filter((el) => el.classList.contains('home-slot'));
    const saved = cells.filter((el) => el.classList.contains('home-scenario')).length;
    if (saved >= cells.length) return [];
    const cols = getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length || cells.length;
    const row = Math.ceil(saved / cols) * cols;
    if (row + cols <= cells.length) return cells.slice(row, row + cols);
    const rest = cells.slice(saved);
    if (cols === 2 && rest.length === 1 && cells.length >= 2) return cells.slice(cells.length - 2);
    return rest;
  }

  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';
  const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"></path><path d="M18 6L6 18"></path></svg>';

  let offer = null;   // { id, card, uiFont, stop }

  function setTheme(id, uiFont) {
    const change = () => {
      window.applyRdTheme(id);
      // A font picked in Settings would hide the theme's own; the preview
      // shows the theme's, and going back puts the picked one back.
      if (uiFont !== undefined && typeof applyUiFont === 'function') applyUiFont(uiFont);
      if (window.__updateOnColorVars) window.__updateOnColorVars();
    };
    if (typeof runThemeChange === 'function') runThemeChange(change); else change();
  }

  function show() {
    const box = document.getElementById('homeSlots');
    if (!box || !(forced ? onHome() : due())) return;
    const free = slotsToTake(box);
    if (!free.length) return;
    const pool = window.RD_THEMES.filter((t) => t.id !== 'default');
    const theme = pool.find((t) => t.id === forcedId) || pool[Math.floor(Math.random() * pool.length)];
    if (!forced) {
      const r = record();
      try { localStorage.setItem(OFFER_KEY, JSON.stringify({ count: (r.count || 0) + 1, last: Date.now() })); } catch (e) { return; }
    }

    const uiFont = typeof getSetting === 'function' ? getSetting('display', 'uiFont') : undefined;
    const before = typeof getColorTheme === 'function' ? getColorTheme() : 'default';
    const card = document.createElement('div');
    card.className = 'home-slot home-scenario theme-offer';
    card.style.gridColumn = `span ${free.length}`;
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', `New theme: ${theme.name}`);
    const app = typeof APP_NAME === 'string' ? APP_NAME : 'Impulse';   // the default theme's name
    card.innerHTML = `
      <div class="hs-run to-text">
        <span class="hs-dot" aria-hidden="true"></span>
        <span class="hs-text"><span class="hs-name">${theme.name}</span><span class="hs-sub">A new look for ${app} | keep it?</span></span>
      </div>
      <button type="button" class="to-btn to-yes" aria-label="Keep ${theme.name}" title="Keep it">${CHECK}</button>
      <button type="button" class="to-btn to-no" aria-label="Back to ${app}" title="No, thanks">${CROSS}</button>`;
    free[0].before(card);
    // Empty slots go; a saved scenario in the way only hides (the slots are
    // drawn again from storage when the offer ends).
    free.forEach((el) => { if (el.classList.contains('home-scenario')) el.style.display = 'none'; else el.remove(); });
    if (typeof rdFadeIn === 'function') rdFadeIn(card);
    setTheme(theme.id, 'theme');

    // Leaving Home (another view or screen) ends it.
    const watch = new MutationObserver(() => { if (!onHome()) end(false); });
    watch.observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
    offer = { id: theme.id, card, uiFont, before, stop: () => watch.disconnect() };

    card.querySelector('.to-yes').addEventListener('click', () => end(true));
    card.querySelector('.to-no').addEventListener('click', () => end(false));
  }

  function end(keep) {
    if (!offer) return;
    const o = offer;
    offer = null;
    o.stop();
    if (keep && typeof pickDesignTheme === 'function') pickDesignTheme(o.id);   // saves it, font included
    else setTheme(o.before, o.uiFont);
    // The slots come back (fading in) whether it was kept or not.
    if (typeof renderScenarioSlots === 'function') {
      renderScenarioSlots();
      const box = document.getElementById('homeSlots');
      if (box && onHome() && typeof rdFadeIn === 'function') rdFadeIn(box);
    }
  }
  window.endThemeOffer = end;

  // Once everything is in (Settings among it, and the slots' own redraw on
  // load, which would wipe the card) and Home has settled.
  const loaded = new Promise((res) => {
    if (document.readyState === 'complete') res(); else window.addEventListener('load', res, { once: true });
  });
  const tier2 = new Promise((res) => {
    if (window.tier2Loaded) res(); else window.addEventListener('tier2-loaded', res, { once: true });
  });
  Promise.all([loaded, tier2]).then(() => setTimeout(show, 700));
})();
