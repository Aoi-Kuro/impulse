// ── Theme offer on Home ──────────────────────────────────────────────────────
// Now and then someone still on Impulse (the default theme) opens Home to
// find it in another theme: a random one, previewed, with a card in place of
// the empty Add scenario slots naming it, a tick to keep it and a cross to
// go back. Nothing is saved unless they keep it: leaving Home or reloading
// ends the preview, and the page is Impulse again.
//
// When: at least 24 h after this device first opened the site, at most once
// a week and twice in all. Only for signed-in users, and only once the
// account's own theme is known (Settings sync has just checked in): a theme
// picked on another device, not yet here, rules it out. The rules every Home
// offer shares (one per load, 3 h apart, Home only, never in Safe Exam
// Browser) are in js/home/home-offers.js.
(function () {
  const H = window.HomeOffers;
  if (!H) return;
  const NAME = 'theme';
  const OFFER_KEY = STORAGE_PREFIX + '-theme-offer';
  const THEME_STORE = STORAGE_PREFIX + '-color-theme';   // js/core/themes.js THEME_KEY
  const SYNC_WAIT = 12000;   // the sync's own request gives up after 10 s
  const MAX_SHOWS = 2;

  // Testing: ?themeoffer (or ?themeoffer=paper), see HomeOffers.forced.
  const forcedId = H.forced('themeoffer');
  const forced = forcedId !== null;

  const savedTheme = () => (typeof getColorTheme === 'function' ? getColorTheme() : 'default');

  function due() {
    const r = H.readRecord(OFFER_KEY);
    const now = Date.now();
    return H.signedIn() &&
      typeof getColorTheme === 'function' && getColorTheme() === 'default' &&
      Array.isArray(window.RD_THEMES) && typeof window.applyRdTheme === 'function' &&
      now - H.firstSeen >= H.DAY &&
      (r.count || 0) < MAX_SHOWS &&
      now - (r.last || 0) >= 7 * H.DAY &&
      H.open();
  }

  // Resolves true once this browser's theme is the account's: sync off by
  // choice (this browser's theme is then the one), a check-in within the
  // last 30 s, or the next one succeeding. Paused, offline, failed or slow:
  // false, and no offer this time (nothing is counted).
  function accountThemeKnown() {
    if (typeof settingsSyncEnabled !== 'function' || typeof _ssCanSync !== 'function') return Promise.resolve(false);
    if (!settingsSyncEnabled()) return Promise.resolve(true);
    if (!_ssCanSync()) return Promise.resolve(false);
    const fresh = () => {
      const m = typeof _ssReadMeta === 'function' ? _ssReadMeta() : null;
      return !!(m && m.idn && m.idn.nick === getForumNickname() && Date.now() - m.at < 30 * 1000);
    };
    if (fresh() && !_ssInFlight) return Promise.resolve(true);
    return new Promise((res) => {
      const done = (e) => { clearTimeout(t); document.removeEventListener('settings-sync-done', done); res(!!(e && e.detail && e.detail.ok)); };
      const t = setTimeout(done, SYNC_WAIT);
      document.addEventListener('settings-sync-done', done);
      if (!_ssInFlight) syncSettingsNow();   // none on its way: ask now
    });
  }

  let offer = null;   // { id, card, saved, stop }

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

  async function show() {
    if (!forced) {
      if (!due()) return;
      if (!(await accountThemeKnown())) return;
      if (!due()) return;   // again: sync may have brought a theme
    } else if (!H.onHome() || !Array.isArray(window.RD_THEMES)) return;
    const box = document.getElementById('homeSlots');
    if (!box || offer) return;
    const pool = window.RD_THEMES.filter((t) => t.id !== 'default');
    const theme = pool.find((t) => t.id === forcedId) || pool[Math.floor(Math.random() * pool.length)];
    const app = typeof APP_NAME === 'string' ? APP_NAME : 'Impulse';   // the default theme's name
    const card = document.createElement('div');
    card.className = 'theme-offer';
    card.setAttribute('aria-label', `New theme: ${theme.name}`);
    card.innerHTML = `
      <div class="hs-run to-text">
        <span class="hs-dot" aria-hidden="true"></span>
        <span class="hs-text"><span class="hs-name">${theme.name}</span><span class="hs-sub">A new look for ${app} | keep it?</span></span>
      </div>
      <button type="button" class="to-btn to-yes" aria-label="Keep ${theme.name}" title="Keep it">${H.icons.check}</button>
      <button type="button" class="to-btn to-no" aria-label="Back to ${app}" title="No, thanks">${H.icons.cross}</button>`;
    if (!H.claim(NAME, forced)) return;
    if (!H.place(card)) { H.release(NAME); return; }
    if (!forced) {
      const r = H.readRecord(OFFER_KEY);
      try { localStorage.setItem(OFFER_KEY, JSON.stringify({ count: (r.count || 0) + 1, last: Date.now() })); } catch (e) { /* shown anyway */ }
    }
    const saved = savedTheme();
    setTheme(theme.id, 'theme');

    // Leaving Home ends it. So does a theme saved meanwhile (Settings sync
    // from another device, another tab) or the card being drawn over (the
    // slots redrawn after a sync): the saved theme shows.
    const stopWatch = H.onLeaveHome(() => end(false));
    const check = () => { if (offer && (savedTheme() !== offer.saved || !offer.card.isConnected)) end(false); };
    const onStorage = (e) => { if (e.key === THEME_STORE) check(); };
    document.addEventListener('settings-sync-done', check);
    window.addEventListener('storage', onStorage);
    offer = {
      id: theme.id, card, saved,
      stop: () => {
        stopWatch();
        document.removeEventListener('settings-sync-done', check);
        window.removeEventListener('storage', onStorage);
      },
    };

    card.querySelector('.to-yes').addEventListener('click', () => end(true));
    card.querySelector('.to-no').addEventListener('click', () => end(false));
  }

  function end(keep) {
    if (!offer) return;
    const o = offer;
    offer = null;
    o.stop();
    H.release(NAME);
    if (keep && typeof pickDesignTheme === 'function') pickDesignTheme(o.id);   // saves it, font included
    // Not kept: whatever is saved now (it may have changed meanwhile), font too.
    else setTheme(savedTheme(), typeof getSetting === 'function' ? getSetting('display', 'uiFont') : undefined);
    H.restoreSlots(o.card);   // kept or not
  }
  window.endThemeOffer = end;

  H.ready.then(show);
})();
