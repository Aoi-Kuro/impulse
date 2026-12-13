// ── One screen at a time ────────────────────────────────────────────────────
// Stats, the Forum, the Manual, Settings and the rest are sections of one
// page: opening one fades the current screen out (.fading-out, 280 ms), then
// swaps them. Each opener looks only at its own pair, so a second one started
// inside that fade used to bring its screen in as well, and two ended up on
// the page, one under the other (Stats then Manual, tapped quickly).
//
// Here the changes take turns. While one runs, a tap on the logo, a top bar
// link, the forum button, a footer link or a back button waits for it, and
// only the latest tap is kept; a second tap on the same one is a double tap
// and is dropped. Openers called from code ask screenTurn() first.
(function () {
  const SCREENS = ['landingScreen', 'choicePage', 'appPage', 'statsScreen', 'reviewScreen',
    'forumScreen', 'manualScreen', 'settingsScreen', 'licenseScreen', 'solutionScreen'];
  const TAPS = '#siteLogoLink, .rd-nav-link:not(.rd-nav-download), #topAccountBtn, #cabinetLink, ' +
    '#forumFabBtn, .site-footer-link[onclick], .rd-back, .fm-back';
  const MAX_WAIT = 4000;   // never hold a tap longer, whatever went wrong

  let passing = 0;      // going through the main menu on the way elsewhere, until then
  let running = '';     // what the change under way was started by
  let waiting = null;   // { key, run }
  let timer = 0;
  let since = 0;

  function swapping() {
    return Date.now() < passing ||
      SCREENS.some((id) => document.getElementById(id)?.classList.contains('fading-out'));
  }

  function wait(key, run) {
    waiting = { key, run };
    if (timer) return;
    since = Date.now();
    timer = setTimeout(check, 30);
  }
  function check() {
    timer = 0;
    if (!waiting) return;
    if (swapping() && Date.now() - since < MAX_WAIT) { timer = setTimeout(check, 30); return; }
    const { key, run } = waiting;
    waiting = null;
    running = key;
    run();
  }

  // For openers: true when another change is under way; `again` then runs
  // once it is over, unless something newer was asked for meanwhile.
  window.screenTurn = function (key, again) {
    if (!swapping()) { running = key; return false; }
    if (key === running) waiting = null;
    else wait(key, again);
    return true;
  };
  window.screensSwapping = swapping;
  // js/top-bar/top-nav.js and js/account/cabinet-link.js: Stats, and the Forum over the
  // Manual or Settings, open from the main menu, so getting there closes the
  // current screen first. The menu is only passed through, so it stays unseen
  // meanwhile (html.screens-passing, css/base.css).
  window.screensPassing = function (on) {
    passing = on ? Date.now() + 3000 : 0;
    document.documentElement.classList.toggle('screens-passing', !!on);
  };
  // The menu is reached: `open` (the next screen's opener) swaps it at once.
  let arriving = false;
  window.screensArrive = function (open) {
    passing = 0;
    arriving = true;
    try { open(); } finally { arriving = false; window.screensPassing(false); }
  };
  // Fades the main menu out, then runs `done` (which hides it and shows the
  // next screen): right away when the menu isn't on view anyway.
  window.leaveMenu = function (landing, done) {
    if (arriving || landing.classList.contains('hidden')) { done(); return; }
    landing.classList.add('fading-out');
    setTimeout(done, 280);
  };

  function keyOf(el) {
    if (el.id === 'siteLogoLink') return 'home';
    if (el.id === 'topAccountBtn' || el.id === 'cabinetLink') return 'stats';
    if (el.id === 'forumFabBtn') return 'forum';
    if (el.dataset.nav) return el.dataset.nav;
    const footer = /toggle(Settings|Manual)/.exec(el.getAttribute('onclick') || '');
    return footer ? footer[1].toLowerCase() : 'back';
  }
  // On window, capturing: ahead of every other listener for these.
  window.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest(TAPS) : null;
    if (!el) return;
    const key = keyOf(el);
    if (!swapping()) { running = key; return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (key === running) waiting = null;   // back to what is already coming
    else wait(key, () => { if (el.isConnected && el.getClientRects().length) el.click(); });
  }, true);
})();
