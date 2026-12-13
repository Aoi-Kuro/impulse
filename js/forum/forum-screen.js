// The forum screen: opening and closing it, the floating button that opens it
// from anywhere, and what has to run once every forum file is here. So this file
// loads last of them.

// ── Screen open / close (mirrors openStatsScreen/closeStatsScreen) ──────────
function openForumScreen() {
  const landing = document.getElementById('landingScreen');
  const forum   = document.getElementById('forumScreen');
  if (!landing || !forum) return;
  if (screenTurn('forum', openForumScreen)) return;   // js/core/screen-turns.js
  // Not on the main screen (a tapped notification, the round button over the
  // Manual or Settings): over the screen that is showing when the forum can
  // return to it, otherwise through the main menu. Fading out a hidden main
  // screen instead left the one showing in place, under the forum.
  if (landing.classList.contains('hidden') && !forum.classList.contains('visible')) {
    const over = FORUM_FAB_HOSTS.some((h) => { const el = document.getElementById(h.id); return el && h.isVisible(el); });
    if (over) openForumFromFab();
    else if (typeof openForumFromAnywhere === 'function') openForumFromAnywhere();
    return;
  }

  stopForumPolling();
  if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(false);

  leaveMenu(landing, () => {   // js/core/screen-turns.js
    landing.classList.add('hidden');
    landing.classList.remove('fading-out');
    forum.classList.add('visible');
    forumScreenOpen = true;
    forumFitBodyInput(document.getElementById('forumBodyInput'), false);
    // Opened from the main-page button (as opposed to the side FAB, which
    // keeps whatever filter was last active) — always land on "All" in both
    // the SHOW filter and its problem sub-filter, regardless of what was
    // selected on a previous visit.
    forumFilter = 'all';
    forumFilterProblemId = '';
    const filterContainer = document.getElementById('forumFilters');
    if (filterContainer) {
      filterContainer.querySelectorAll('.sf-chip').forEach(chip => {
        chip.classList.toggle('active', chip.dataset.filter === 'all');
      });
    }
    updateForumFilterProblemSelect();
    resetForumComposerScope();
    refreshForumIdentityUI();
    renderForumPinnedBanner();
    checkForumBanStatus();
    loadForumInitial();
    markForumAsRead();
    startForumLivePolling();
  });
}

// ── Floating button: open the forum from any screen ──────────────────────────
// The main-screen "💬 Forum" button (openForumScreen, above) only ever has
// to hide the landing screen — it's never reachable from anywhere else. The
// floating button (forum-fab-wrap in html/page/forum-button.html) is visible on other
// screens too (see syncForumFabVisibility below), so opening the forum from
// there also needs to hide *that* screen, and closing needs to bring back
// the right one rather than always landing on the landing screen.
//
// Each entry mirrors the exact show/hide convention that screen's own code
// (screens.js / stats.js) already uses — reusing the real signal rather
// than inventing a second one that could drift out of sync with it.
const FORUM_FAB_HOSTS = [
  {
    id: 'appPage',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'statsScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'reviewScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'choicePage',
    isVisible: el => !el.classList.contains('hidden'),
    hide:      el => el.classList.add('hidden'),
    show:      el => el.classList.remove('hidden', 'fading-out'),
    scrollY: 0,
  },
  {
    // js/screens/solutions.js — reachable from the Solution screen too. Without
    // this entry it stayed showing, stacked under the screen opened over it.
    id: 'solutionScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
];

// Set for the duration of a FAB-opened forum visit to whichever host above
// was actually showing at that moment — null whenever the forum was opened
// the ordinary way, from the landing screen's own button. closeForumScreen()
// reads this to know whether to restore that screen or fall back to landing.
let forumFabHostId = null;

// Bound to the FAB's own onclick (html/page/forum-button.html) instead of openForumFromFab()
// directly. Now that the FAB stays visible for the whole time the forum is
// open on top of one of FORUM_FAB_HOSTS (see keepFabWhileInForum in
// syncForumFabVisibility), tapping it a second time needs to close the
// forum rather than trying to open it again. openForumForProblem() still
// calls openForumFromFab() directly (not this), since switching a
// per-problem button while the forum is already open should jump that
// thread, not toggle it closed.
function toggleForumFab() {
  const forum = document.getElementById('forumScreen');
  if (forum && forum.classList.contains('visible')) {
    closeForumScreen(false);
    return;
  }
  openForumFromFab();
}

function openForumFromFab() {
  const forum = document.getElementById('forumScreen');
  if (!forum) return;
  if (screenTurn('forum', openForumFromFab)) return;   // js/core/screen-turns.js

  const host = FORUM_FAB_HOSTS.find((h) => {
    const el = document.getElementById(h.id);
    return el && h.isVisible(el);
  });

  // Shouldn't normally happen — the FAB hides itself on the landing screen
  // and on a plain Random 6 quiz, see syncForumFabVisibility — but fall back
  // to the ordinary landing-based open rather than doing nothing.
  if (!host) { openForumScreen(); return; }

  const hostEl = document.getElementById(host.id);
  host.scrollY = typeof captureScreenScroll === 'function' ? captureScreenScroll() : (window.scrollY || 0);

  stopForumPolling();
  if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(false);

  hostEl.classList.add('fading-out');
  setTimeout(() => {
    host.hide(hostEl);
    forumFabHostId = host.id;
    forum.classList.add('visible');
    forumScreenOpen = true;
    forumFitBodyInput(document.getElementById('forumBodyInput'), false);
    if (typeof scrollScreenToTop === 'function') scrollScreenToTop();
    else window.scrollTo(0, 0);
    resetForumComposerScope();
    refreshForumIdentityUI();
    renderForumPinnedBanner();
    checkForumBanStatus();
    loadForumInitial();
    markForumAsRead();
    startForumLivePolling();
  }, 280);
}

// Going home (exitAppOrChoiceToLanding in js/core/screens.js) while the forum
// sits hidden under the Manual or Settings opened from it: dropped too. It
// used to stay marked as open, which kept its live updates running and the
// unread badge still.
function abandonForumScreen() {
  if (!forumScreenOpen) return;
  stopForumLivePolling();
  exitForumSearch({ silent: true });
  forumScreenOpen = false;
  forumFabHostId = null;
  document.getElementById('forumScreen')?.classList.remove('visible', 'fading-out');
  if (forumProblemOnlyMode) setForumProblemOnlyMode(false);
}

// `forceLanding` is true only when goToMainMenu() (screens.js) closes the
// forum via the site logo/main-menu action — that's a distinct, more
// explicit "take me all the way home" than the forum's own ✕ button,
// which instead returns to wherever the forum was actually opened from.
function closeForumScreen(forceLanding) {
  const landing = document.getElementById('landingScreen');
  const forum   = document.getElementById('forumScreen');
  if (!landing || !forum || forum.classList.contains('fading-out')) return;

  stopForumLivePolling();
  exitForumSearch({ silent: true });

  // Polling is paused the whole time the forum screen is open, so anything
  // that showed up while you were on it — including a message you just sent
  // yourself — wouldn't otherwise get swept into "last seen" until this.
  markForumAsRead();

  forum.classList.add('fading-out');
  setTimeout(() => {
    forum.classList.remove('visible', 'fading-out');
    forumScreenOpen = false;
    if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(true);
    // Un-hides the scope-picker/filter bar and hides the collapsed problem-
    // context panel — a real layout change, not just a class toggle. Done
    // here, after the fade-out has finished and the screen is already
    // hidden, rather than up front where it used to run: doing it before
    // forum.classList.add('fading-out') meant this swap happened while the
    // forum was still fully visible, so the filter bar reappearing (and
    // the problem context panel vanishing) was plainly visible mid-fade —
    // looked like the filter had "switched to Global" right in front of
    // the person on their way out.
    if (forumProblemOnlyMode) setForumProblemOnlyMode(false);

    const hostId = forumFabHostId;
    forumFabHostId = null;

    if (forceLanding && typeof exitAppOrChoiceToLanding === 'function') {
      // Also unwinds solve-all state the same way leaving that
      // screen normally does — not just "hide forum, show landing" — see
      // exitAppOrChoiceToLanding() in screens.js.
      exitAppOrChoiceToLanding();
      return;
    }

    if (hostId) {
      const host = FORUM_FAB_HOSTS.find(h => h.id === hostId);
      const hostEl = host && document.getElementById(hostId);
      if (host && hostEl) {
        host.show(hostEl);
        if (typeof restoreScreenScroll === 'function') restoreScreenScroll(host.scrollY);
        else window.scrollTo(0, host.scrollY || 0);
      }
      return;
    }

    // Original behavior: opened from the landing screen's own Forum button.
    revealLandingScreen(landing);
    if (typeof showNewSplash === 'function') showNewSplash();
  }, 280);
}

// ── Floating button visibility ────────────────────────────────────────────
// Visible on any screen except the landing screen (which already has the
// big "💬 Forum" button) and a plain "Random 6" quiz still in progress
// (appPage visible, solve-all mode not active, and not yet
// checked) — per Ansar's call. Once that attempt is checked, it's no
// longer "plain" (there's a result to discuss) and the FAB reappears, same
// as every other screen — see the `checked` check below and its call sites
// in exam.js's checkAll()/newQuiz().
// Driven by MutationObservers on each relevant screen's class attribute,
// same pattern as initForumPollingWatcher above, rather than hooking into
// every screen-transition function elsewhere in the app.
function syncForumFabVisibility() {
  const wrap = document.getElementById('forumFabWrap');
  if (!wrap) return;

  const landing  = document.getElementById('landingScreen');
  const forum    = document.getElementById('forumScreen');
  const appPage  = document.getElementById('appPage');
  const solveAll = document.getElementById('solveAllMode');
  if (!landing || !appPage) return;

  const onLanding = !landing.classList.contains('hidden');
  const inForum   = forum && forum.classList.contains('visible');
  // The License screen (js/screens/license.js) is a landing-screen page, not one of
  // FORUM_FAB_HOSTS, so the FAB stays hidden there like on landing itself.
  const license   = document.getElementById('licenseScreen');
  const inLicense = !!license && license.classList.contains('visible');
  // `checked` (quiz-state.js) flips true once "Check answers" runs on a
  // plain Random 6 attempt — at that point there's a result to discuss, so
  // this no longer counts as "plain" and the FAB (plus each card's own
  // per-problem "Discuss" button, revealed the same moment in checkAll())
  // should show. Still hidden for the entire rest of the attempt, i.e.
  // while actually answering. checkAll()/newQuiz() call this function
  // directly since flipping `checked` alone is not a class mutation and
  // wouldn't otherwise trigger a re-sync.
  const inPlainRandom6 =
    appPage.classList.contains('visible') &&
    !(solveAll && solveAll.classList.contains('active')) &&
    !(typeof checked !== 'undefined' && checked);

  // Once the forum was reached via the FAB (or a per-problem forum button,
  // which reuses the same open path) from solve-all/stats/choice,
  // forumFabHostId is set — keep the FAB showing instead of hiding it, so
  // it's still there to tap closed (see toggleForumFab). Opened the
  // "ordinary" way instead, from the landing screen's own Forum button,
  // forumFabHostId stays null and the FAB is hidden exactly like before.
  const keepFabWhileInForum = inForum && !!forumFabHostId;

  wrap.classList.toggle('forum-fab-visible', keepFabWhileInForum || (!onLanding && !inForum && !inLicense && !inPlainRandom6));
}

function initForumFabWatcher() {
  const watchIds = ['landingScreen', 'forumScreen', 'appPage', 'solveAllMode', 'statsScreen', 'reviewScreen', 'choicePage', 'licenseScreen', 'solutionScreen'];
  watchIds.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    new MutationObserver(syncForumFabVisibility).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  syncForumFabVisibility();
}

populateForumComposerQuizSelect();
renderForumEqQuickGrid();
initForumBodyHoverPreview();
initForumPollingWatcher();
initForumFabWatcher();
renderLandingIdentity(getForumNickname());

// The Stats screen (js/screens/stats.js, tier 1) can be opened before this file
// (tier 2) has finished loading. If that happens, its identity row
// (renderSfpIdentity, inside loadStatsPanel) rendered against
// getForumNickname() not existing yet — read as "not registered" — and
// its live poll (pollStatsPanel) rendered against getForumClient() not
// existing yet — a silent no-op, not an error. Both are one-shot calls,
// so without this they'd stay stuck on the stale/empty state until the
// screen is closed and reopened. Now that this file has actually
// arrived, catch the panel up immediately if it's currently open.
if (typeof _isStatsScreenOpen === 'function' && _isStatsScreenOpen()) {
  if (typeof renderSfpIdentity === 'function') renderSfpIdentity(getForumNickname());
  if (typeof pollStatsPanel === 'function') pollStatsPanel();
  if (typeof startStatsPanelPolling === 'function') startStatsPanelPolling();
}

(function initForumListScrollWatcher() {
  const scroller = document.getElementById('forumScroll');
  if (scroller) scroller.addEventListener('scroll', onForumListScroll, { passive: true });
})();

// ── ‹ back: named after the screen it goes back to ──
(function initForumBackLabel() {
  const screen = document.getElementById('forumScreen');
  const label = document.getElementById('forumBackLabel');
  if (!screen || !label) return;
  const name = () => {
    const host = typeof forumFabHostId !== 'undefined' ? forumFabHostId : null;
    if (host === 'statsScreen') return 'Stats';
    if (host === 'reviewScreen') return 'Review';
    if (host === 'solutionScreen') return 'Solution';
    if (host === 'appPage') {
      if (document.getElementById('resultsNav') && !document.getElementById('resultsNav').hidden) return 'Results';
      return typeof selectedMode !== 'undefined' && selectedMode === 'solveall' ? 'Entire set' : 'Practice exam';
    }
    return host === 'choicePage' ? 'Back' : 'Home';
  };
  new MutationObserver(() => {
    if (screen.classList.contains('visible')) label.textContent = name();
  }).observe(screen, { attributes: true, attributeFilter: ['class'] });
})();
