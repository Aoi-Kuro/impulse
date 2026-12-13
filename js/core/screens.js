// Moving between screens: fading them in and out, keeping their scroll position,
// going back to Home, and the question before leaving an unfinished exam.

// ─── Screen scroll helpers ───────────────────────────────────────────────────
// Full-screen views are normal in-flow pages, so hiding one while the window
// is scrolled leaves window.scrollY unchanged. When the replacement view is
// shown, that old offset can therefore land the user halfway down the new
// page. Keep the host page's exact position and explicitly start replacement
// views at the top.
function captureScreenScroll() {
  return window.scrollY || window.pageYOffset || 0;
}

function scrollScreenToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
}

function restoreScreenScroll(y) {
  const top = Number.isFinite(y) ? y : 0;
  // At once, in the frame the screen comes back (scrolling makes the browser
  // lay the page out first, so the height is real): waiting showed the screen
  // at the old place for a frame or two and then jumped. Checked again two
  // frames on, for a page that grew in between.
  window.scrollTo({ top, left: 0, behavior: 'auto' });
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (Math.abs((window.scrollY || 0) - top) > 1) window.scrollTo({ top, left: 0, behavior: 'auto' });
    });
  });
}

// The main screen coming back from Stats, Settings, Manual, the Forum or the
// license page: it fades in, as the other screen faded out, instead of
// appearing all at once.
function revealLandingScreen(landing) {
  if (typeof fadeInScreen === 'function') fadeInScreen(landing, 240);
  else landing.classList.remove('hidden');
}

// ─── Screen transition helpers ────────────────────────────────────────────────
function fadeOutScreen(el, duration, callback) {
  if (!el || el.classList.contains('hidden')) { if (callback) callback(); return; }
  el.classList.add('fading-out');
  setTimeout(() => {
    el.classList.remove('fading-out');
    el.classList.add('hidden');
    if (callback) callback();
  }, duration);
}

function fadeInScreen(el, duration) {
  el.classList.remove('hidden', 'fading-out');
  el.style.opacity    = '0';
  el.style.transition = '';
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${duration}ms ease`;
      el.style.opacity    = '1';
      setTimeout(() => { el.style.transition = ''; el.style.opacity = ''; }, duration + 20);
    });
  });
}

// ─── "Leave this attempt?" guard ─────────────────────────────────────────────
// The site logo, the quiz ✕ (both goToMainMenu) and "New quiz ↺" all throw
// away an unchecked Random N/cumulative attempt. Settings > Study > "Warn
// before leaving a quiz" asks first — but only once there's something worth
// keeping: at least one answer typed and 30+ seconds spent.
let _attemptStartedAt = 0;
let _pendingLeaveAction = null;

function _randomAttemptAtRisk() {
  if (typeof getSetting === 'function' && getSetting('study', 'warnBeforeLeavingQuiz') === false) return false;
  if (checked) return false;
  const appPage = document.getElementById('appPage');
  if (!appPage || !appPage.classList.contains('visible') || appPage.classList.contains('fading-out')) return false;
  if (document.getElementById('solveAllMode').classList.contains('active')) return false;
  if (Date.now() - _attemptStartedAt < 30 * 1000) return false;
  return [...document.querySelectorAll('#quizContainer .answer-input')].some(el => el.value.trim() !== '');
}

function confirmLeaveRandomQuiz(proceed) {
  if (!_randomAttemptAtRisk()) { proceed(); return; }
  _pendingLeaveAction = proceed;
  document.getElementById('leaveQuizModal').classList.add('open');
}

function resolveLeaveQuiz(leave) {
  const action = _pendingLeaveAction;
  _pendingLeaveAction = null;
  document.getElementById('leaveQuizModal').classList.remove('open');
  if (leave && action) action();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && _pendingLeaveAction) resolveLeaveQuiz(false);
});

function requestNewQuiz() {
  confirmLeaveRandomQuiz(newQuiz);
}

function goToMainMenu() {
  confirmLeaveRandomQuiz(_goToMainMenuNow);
}

function _goToMainMenuNow() {
  // The Solution screen sits on top of whatever it was opened from (which
  // it hides), so it has to be checked first: none of the checks below can
  // see it, and the landing screen used to appear with the solution still
  // showing underneath.
  if (typeof isSolutionScreenOpen === 'function' && isSolutionScreenOpen()) {
    closeSolutionScreen(true);
    return;
  }

  // Forum and Stats screens used to only ever be opened from the landing
  // screen, so if either was open, closing it *was* going to the main menu —
  // nothing else could be active underneath it. That's no longer quite true
  // for the Forum: the floating Forum button (forum-screen.js) can now open it from
  // mid-quiz (Solve-all) or Stats too, hiding that screen instead of
  // landing. Tapping the main-menu logo while the Forum is open should still
  // always land you back on the landing screen either way — a distinct, more
  // explicit "take me all the way home" than the Forum's own ✕ button,
  // which instead returns to wherever it was actually opened from — so this
  // passes `true` ("force landing") rather than just closing it plainly.
  const forum = document.getElementById('forumScreen');
  if (forum && forum.classList.contains('visible')) {
    closeForumScreen(true);
    return;
  }

  const stats = document.getElementById('statsScreen');
  if (stats.classList.contains('visible')) {
    closeStatsScreen();
    return;
  }

  const manual = document.getElementById('manualScreen');
  if (manual && manual.classList.contains('visible')) {
    closeManualScreen(true);
    return;
  }

  // Checked via isSettingsScreenOpen() rather than the DOM class directly:
  // settings.js only adds/removes 'visible' once its own open/close fade
  // finishes (280ms later), so reading the class here could still see the
  // stale pre-animation state for a beat. isSettingsScreenOpen() reflects
  // the moment open/close was actually decided instead.
  if (typeof isSettingsScreenOpen === 'function' && isSettingsScreenOpen()) {
    closeSettingsScreen(true);
    return;
  }

  // Checked after Manual/Settings: either can be open on top of it, and
  // closing them with forceLanding already goes home.
  if (typeof isLicenseScreenOpen === 'function' && isLicenseScreenOpen()) {
    closeLicenseScreen(true);
    return;
  }

  exitAppOrChoiceToLanding();
}

// Hides whichever of appPage/choicePage is currently showing (exiting
// solve-all mode first if needed) and fades the landing screen back
// in. Pulled out of goToMainMenu() as its own function so forum-screen.js can reuse
// it too: closing the Forum via the main-menu logo (rather than its own ✕
// button) after it was opened mid-quiz by the floating Forum button needs
// this exact same cleanup — not just "hide forum, reveal landing" — or
// solve-all state would be left stale for next time.
function exitAppOrChoiceToLanding() {
  const appPage   = document.getElementById('appPage');
  const choice    = document.getElementById('choicePage');
  const landing   = document.getElementById('landingScreen');
  // A solution left hidden under Settings / Manual / the forum (they close
  // straight to here with the logo) is dropped as well — see js/screens/solutions.js.
  if (typeof abandonSolutionScreen === 'function') abandonSolutionScreen();
  // The same for Settings and the forum left under the Manual, and for the
  // refreshing of Stats, which its own close would have stopped.
  if (typeof abandonSettingsScreen === 'function') abandonSettingsScreen();
  if (typeof abandonForumScreen === 'function') abandonForumScreen();
  if (typeof stopStatsPanelPolling === 'function') stopStatsPanelPolling();

  // Settings > Study > "Full screen for Random N" enters fullscreen the
  // moment an attempt starts (see the requestFullscreen() call in js/home/set-picker.js), and
  // it stays on through Check answers and New exam, so this is where it
  // ends: without this the browser stayed stuck in fullscreen after landing
  // back on the main menu. This is the one shared "go home" path both the direct
  // logo tap and the Forum's forceLanding route funnel through, so it's
  // covered here rather than duplicated at each call site — same reasoning
  // as the Attempt Review cleanup just below. Only acts if fullscreen is
  // actually active right now, same guard as checkAll()'s own exit.
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  // "All the way home" needs to also leave the Attempt Review screen behind,
  // and it's not covered by anything above: openAttemptReview() (stats.js)
  // removes Stats' own `visible` class when it opens, so by the time we get
  // here goToMainMenu()'s stats-check is already false and this function is
  // the only thing that runs — yet #reviewScreen itself was never touched.
  // Its `visible` class is normally only ever removed by its own ✕
  // (closeAttemptReview()), so tapping the site logo while reviewing an
  // attempt left it stuck on, ready to flash back into view the next time
  // something else (e.g. the Forum FAB's host detection in forum-screen.js, which
  // just reads that same class) looks at it. Same story for opening the
  // Forum from a per-problem button while reviewing an attempt, then
  // closing the Forum with the logo: that route lands here too
  // (closeForumScreen's forceLanding branch), without ever going through
  // closeAttemptReview()'s own cleanup either. Clearing it here — the one
  // shared "go home" path both routes funnel through — covers both cases at
  // once instead of duplicating the fix at each call site.
  const review = document.getElementById('reviewScreen');
  if (review && review.classList.contains('visible')) {
    review.classList.remove('visible', 'fading-out');
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
  }

  // Determine which screen is currently visible and fade it out
  const fromApp    = appPage.classList.contains('visible');
  const fromChoice = !choice.classList.contains('hidden');

  function showLanding() {
    // Exit solve-all mode only once appPage is hidden/faded, so the
    // underlying quiz-mode UI never flashes into view mid-fade.
    if (document.getElementById('solveAllMode').classList.contains('active')) {
      exitSolveAll();
    }
    // Covers leaving a *checked* plain Random 6 attempt too — exitSolveAll()
    // above only stops the poll it itself started. Idempotent either way.
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
    // Covers abandoning an unchecked attempt (checkAll() already stops this
    // on a normal submit, so this is a no-op then) — leaving the quiz
    // screen mid-attempt shouldn't leave the floating clock's interval
    // ticking in the background.
    if (typeof stopLiveQuizTimer === 'function') stopLiveQuizTimer();
    // stopLiveQuizTimer() above only re-checks a pending update when
    // _quizTimerActive was true — which it never is for Solve-All
    // (only a Random-6/cumulative attempt sets it), so leaving those modes
    // silently skipped the "update anyway outside quiz mode" check
    // entirely. This is the actual "leaving a quiz" moment for every mode,
    // so check unconditionally here too.
    if (typeof maybeForceUpdateOutsideQuiz === 'function') maybeForceUpdateOutsideQuiz();
    appPage.classList.remove('visible', 'fading-out');
    choice.classList.add('hidden');
    if (typeof setHomeView === 'function') setHomeView(window.__landingViewOnReturn || 'home');
    window.__landingViewOnReturn = null;
    if (typeof showNewSplash === 'function') showNewSplash();
    fadeInScreen(landing, 380);
  }

  if (fromApp) {
    appPage.classList.add('fading-out');
    setTimeout(() => showLanding(), 280);
  } else if (fromChoice) {
    fadeOutScreen(choice, 280, showLanding);
  } else {
    showLanding();
  }
}
