// ── Top bar links and account button (the redesign) ─────────────────────────
// Forum | Stats | Manual | Settings on the right of the top bar (a row under
// it on phones), then Log in, or your avatar once you have an account. Each
// link works from every screen:
//   Forum    — over the current screen when the forum can return to it (the
//              floating button's hosts, FORUM_FAB_HOSTS in js/forum/forum-screen.js),
//              otherwise from the main menu.
//   Stats    — the personal cabinet (js/account/cabinet-link.js): signs you in
//              first if needed, goes through the main menu.
//   Manual   — over the current screen (openManualScreen, js/screens/manual.js);
//              its own close returns there.
//   Settings — opens Settings, or brings it back from under the Manual.
//   Download — downloads/index.html, how to install the app; browser tabs only.
// Leaving a started practice exam asks first, like the logo
// (confirmLeaveRandomQuiz in js/core/screens.js).
//
// The link of the screen you are on is marked aria-current="page".

(function () {
  function isOpen(id) {
    const el = document.getElementById(id);
    return !!el && el.classList.contains('visible');
  }
  function settingsOpen() {
    return typeof isSettingsScreenOpen === 'function' && isSettingsScreenOpen();
  }
  function landingUp() {
    const landing = document.getElementById('landingScreen');
    return !!landing && !landing.classList.contains('hidden') && !landing.classList.contains('fading-out');
  }
  function homeClear() {
    return landingUp() && !isOpen('statsScreen') && !isOpen('forumScreen') && !isOpen('manualScreen') &&
      !settingsOpen() &&
      !(typeof isLicenseScreenOpen === 'function' && isLicenseScreenOpen()) &&
      !(typeof isSolutionScreenOpen === 'function' && isSolutionScreenOpen());
  }

  // Back to the main menu (the logo's full cleanup), then fn.
  function goHomeThen(fn) {
    const go = () => {
      if (homeClear()) { fn(); return; }
      window.__logoTumbleSuppressedUntil = Date.now() + 3000; // passing through: no welcome tumble
      if (typeof _goToMainMenuNow === 'function') _goToMainMenuNow();
      const startedAt = Date.now();
      screensPassing(true);
      (function waitForMenu() {
        if (homeClear()) { screensArrive(fn); return; }
        if (Date.now() - startedAt < 3000) setTimeout(waitForMenu, 15);
        else screensPassing(false);
      })();
    };
    if (typeof confirmLeaveRandomQuiz === 'function') confirmLeaveRandomQuiz(go);
    else go();
  }

  function forumHostShowing() {
    if (typeof FORUM_FAB_HOSTS === 'undefined') return false;
    // The FAB stays off a plain practice exam (syncForumFabVisibility), so
    // the forum doesn't open over one either.
    if (isOpen('appPage') && !document.getElementById('solveAllMode')?.classList.contains('active')) return false;
    if (isOpen('manualScreen') || settingsOpen()) return false;
    return FORUM_FAB_HOSTS.some((h) => {
      const el = document.getElementById(h.id);
      return el && h.isVisible(el);
    });
  }

  function openForum() {
    if (typeof openForumScreen !== 'function') return; // js/forum/forum-screen.js still loading
    if (isOpen('forumScreen')) return;
    if (homeClear()) { openForumScreen(); return; }
    if (forumHostShowing() && typeof openForumFromFab === 'function') { openForumFromFab(); return; }
    goHomeThen(openForumScreen);
  }
  window.openForumFromAnywhere = openForum;   // js/forum/forum-screen.js, when Home isn't showing

  function openSettings() {
    if (typeof openSettingsScreen !== 'function') return;
    if (settingsOpen()) {
      // Covered by the Manual opened from it: toggleSettingsScreen closes
      // the Manual, back to Settings. Otherwise already there.
      if (typeof manualHostId !== 'undefined' && manualHostId === 'settingsScreen') toggleSettingsScreen();
      return;
    }
    openSettingsScreen();
  }

  // The Manual, over whatever screen is showing (js/screens/manual.js).
  function openManual() {
    if (typeof openManualScreen !== 'function' || isOpen('manualScreen')) return;
    openManualScreen();
  }

  function signedIn() {
    return (typeof getForumNickname === 'function' && !!getForumNickname()) ||
      (typeof getPendingAccount === 'function' && !!getPendingAccount());
  }

  function logIn() {
    if (signedIn()) { openStats(); return; }
    if (typeof offlineAccountGate === 'function') offlineAccountGate(() => {}, { quiz: false });
    else if (typeof openGettingStartedModal === 'function') openGettingStartedModal();
  }

  function openStats() {
    if (typeof openPersonalCabinet === 'function') openPersonalCabinet();
  }

  // The screen on top, as the bar marks it (aria-current).
  function currentScreen() {
    return isOpen('manualScreen') ? 'manual'
      : isOpen('forumScreen') ? 'forum'
      : settingsOpen() || isOpen('settingsScreen') ? 'settings'
      : isOpen('statsScreen') ? 'stats' : '';
  }

  // A second tap on the screen you are on closes it, as its own back
  // button does: the Forum goes back to where it was opened from, the
  // Manual to what it covers, Stats and Settings to where they came from.
  function closeCurrent(screen) {
    if (screen === 'forum' && typeof closeForumScreen === 'function') closeForumScreen();
    else if (screen === 'stats' && typeof closeStatsScreen === 'function') closeStatsScreen();
    else if (screen === 'manual' && typeof closeManualScreen === 'function') closeManualScreen();
    else if (screen === 'settings' && typeof toggleSettingsScreen === 'function') toggleSettingsScreen();
    else return false;
    return true;
  }

  window.topNavGo = function (where) {
    const target = where === 'account' ? 'stats' : where;
    if (target === currentScreen() && closeCurrent(target)) return;
    if (where === 'forum') openForum();
    else if (where === 'stats' || where === 'account') openStats();
    else if (where === 'settings') openSettings();
    else if (where === 'manual') openManual();
    else if (where === 'login') logIn();
    else if (where === 'download') {
      if (window.__impulseApp) return; // already the app
      // Its own page (downloads/index.html); a started practice exam asks first.
      const go = () => { location.href = '/downloads'; };
      if (typeof confirmLeaveRandomQuiz === 'function') confirmLeaveRandomQuiz(go);
      else go();
    }
  };

  // ── Log in, or your avatar ──
  // Called by renderLandingIdentity (js/forum/forum-account.js) on every identity change,
  // with the nickname or '' when signed out. Before js/forum/forum-account.js has loaded,
  // the saved nickname decides, so a signed-in visit doesn't flash Log in.
  const loginBtn   = document.getElementById('topLoginBtn');
  const accountBtn = document.getElementById('topAccountBtn');
  const avatarEl   = document.getElementById('topAccountAvatar');
  let shownName = null;

  window.renderTopBarAccount = function (nickname) {
    if (!loginBtn || !accountBtn) return;
    nickname = nickname || '';
    loginBtn.hidden = !!nickname;
    accountBtn.hidden = !nickname;
    accountBtn.title = nickname ? `${nickname} | Your stats` : '';
    accountBtn.setAttribute('aria-label', nickname ? `Your account: ${nickname}` : 'Your account');
    if (nickname && nickname !== shownName && typeof loadSfpAvatar === 'function') {
      loadSfpAvatar(nickname, avatarEl);
    }
    shownName = nickname || null;
    if (typeof layoutLogoLinks === 'function') layoutLogoLinks();
  };

  (function earlyAccountState() {
    let name = '';
    try {
      name = localStorage.getItem(STORAGE_PREFIX + '_forum_nickname') || '';
      if (!name) {
        const pending = JSON.parse(localStorage.getItem(STORAGE_PREFIX + '_pending_account') || 'null');
        name = (pending && pending.nickname) || '';
      }
    } catch (e) { /* storage unavailable */ }
    if (!loginBtn || !accountBtn) return;
    loginBtn.hidden = !!name;
    accountBtn.hidden = !name;
  })();
  // The avatar itself needs js/screens/stats.js and js/forum/forum-account.js (later in the page).
  // That file may load after this runs: until it does, the saved name
  // decides, or Log in would flash for a signed-in visit.
  document.addEventListener('DOMContentLoaded', () => {
    if (typeof getForumNickname !== 'function') return; // forum-account.js calls renderTopBarAccount itself
    const name = getForumNickname();
    const pending = typeof pendingAccountName === 'function' ? pendingAccountName() : '';
    window.renderTopBarAccount(name || pending);
  });

  // ── The current screen's link ──
  const links = [...document.querySelectorAll('.rd-nav-link')];
  function syncCurrent() {
    const current = currentScreen();
    links.forEach((a) => {
      if (a.dataset.nav === current) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }
  const watch = new MutationObserver(syncCurrent);
  ['forumScreen', 'statsScreen', 'settingsScreen', 'manualScreen'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) watch.observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  syncCurrent();

  // ── Unread forum messages on the phones' row: a dot, mirroring the
  // count badge on the wide row (setForumUnreadBadge, js/forum/forum-live.js). ──
  const badge = document.getElementById('forumUnreadBadge');
  const phoneForum = document.querySelector('.rd-nav-phone [data-nav="forum"]');
  if (badge && phoneForum) {
    const syncDot = () => phoneForum.classList.toggle('has-unread', badge.style.display !== 'none' && !!badge.textContent);
    new MutationObserver(syncDot).observe(badge, { attributes: true, attributeFilter: ['style'], childList: true });
    syncDot();
  }

  // ── The course code beside the name fades while a practice exam runs,
  // when the name flies into the cube (js/top-bar/logo-wordmark.js). ──
  const logo = document.getElementById('siteLogoLink');
  window.addEventListener('quiztimer:activechange', (e) => {
    if (logo) logo.classList.toggle('rd-in-attempt', !!(e.detail && e.detail.active));
  });

  // /#forum, /#stats, /#manual, /#settings, /#login, /#account (the top bar
  // of 404.html and offline.html links here) are opened by js/core/address.js,
  // which also keeps the address in step with the screen.
})();
