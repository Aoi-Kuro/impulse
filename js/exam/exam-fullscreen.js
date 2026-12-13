// A practice exam in full screen: the corner button and the short reminder that
// Esc leaves it.

// ─── Full-screen button next to "New exam ↺" ─────────────────────────────────
// Video-player style: four corners pointing out = enter full screen, pointing
// in = leave it. Works whatever Settings > Study > "Full screen for Random N"
// says. Hidden where the page can't go full screen (iPhone Safari) and in
// lockdown, where Safe Exam Browser already fills the screen.
function toggleQuizFullscreen() {
  try {
    const req = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    if (req && typeof req.catch === 'function') req.catch(() => {});
  } catch (e) { /* Fullscreen API unavailable */ }
}

function syncQuizFullscreenBtn() {
  const btn = document.getElementById('quizFullscreenBtn');
  if (!btn) return;
  btn.hidden = !document.fullscreenEnabled;
  const on = !!document.fullscreenElement;
  btn.classList.toggle('is-fullscreen', on);
  const label = on ? 'Exit full screen' : 'Full screen';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

document.addEventListener('fullscreenchange', syncQuizFullscreenBtn);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncQuizFullscreenBtn);
else syncQuizFullscreenBtn();

// ─── Random N full-screen reminder ───────────────────────────────────────────
// Shares BannerManager with update/bug/theme so it never overlaps them. It
// stays visible for 10 seconds of actual on-screen time; if the update banner
// preempts it, both the timeout and the receding outline pause and resume when
// this banner gets its turn again.
const FULLSCREEN_HINT_DURATION = 10 * 1000;
const FULLSCREEN_HINT_FADE_MS = 300;
let _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
let _fullscreenHintTimer = null;
let _fullscreenHintFadeTimer = null;
let _fullscreenHintFadeEndHandler = null;
let _fullscreenHintFading = false;
let _fullscreenHintVisibleAt = 0;
let _fullscreenHintRequested = false;
let _fullscreenHintShownThisFullscreen = false;
let _fullscreenHintWasFullscreen = !!document.fullscreenElement;
// The hint turns itself off after this many showings (Settings > Study >
// "Don't show full-screen reminder" switches on). A showing counts once,
// when it first appears; a pause behind the update banner doesn't count again.
const FULLSCREEN_HINT_MAX_SHOWS = 2;
let _fullscreenHintCounted = false;

function _studySettingNow(key, defaultValue) {
  return (typeof getSetting === 'function')
    ? getSetting('study', key)
    : _readStudySettingRaw(key, defaultValue);
}

function _fullscreenHintEligible() {
  if (!document.fullscreenElement) return false;
  if (typeof isQuizTimerActive !== 'function' || !isQuizTimerActive()) return false;
  if (_studySettingNow('fullscreenRandomN', false) !== true) return false;
  if (_studySettingNow('hideFullscreenHint', false) === true) return false;
  if (typeof getSetting === 'function' && getSetting('notifications', 'goSilent') === true) return false;
  return true;
}

function _drawFullscreenHintRing(durationMs) {
  const banner = document.getElementById('fullscreen-hint-banner');
  const ring = banner && banner.querySelector('.fullscreen-hint-ring');
  const rect = ring && ring.querySelector('rect');
  if (!banner || !ring || !rect) return;

  const w = banner.offsetWidth, h = banner.offsetHeight;
  const strokeW = 1.5;
  const inset = strokeW / 2;
  const radius = parseFloat(getComputedStyle(banner).borderTopLeftRadius) || 0;
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  rect.setAttribute('x', inset);
  rect.setAttribute('y', inset);
  rect.setAttribute('width', Math.max(0, w - inset * 2));
  rect.setAttribute('height', Math.max(0, h - inset * 2));
  rect.setAttribute('rx', Math.max(0, radius - inset));

  const len = rect.getTotalLength();
  const elapsedFraction = Math.max(0, Math.min(1, 1 - durationMs / FULLSCREEN_HINT_DURATION));
  rect.style.transition = 'none';
  rect.style.strokeDasharray = len;
  rect.style.strokeDashoffset = len * elapsedFraction;
  void rect.getBoundingClientRect();
  rect.style.transition = `stroke-dashoffset ${Math.max(0, durationMs)}ms linear`;
  requestAnimationFrame(() => { rect.style.strokeDashoffset = len; });
}

function _pauseFullscreenHint() {
  if (!_fullscreenHintVisibleAt) return;
  const elapsed = performance.now() - _fullscreenHintVisibleAt;
  _fullscreenHintRemaining = Math.max(0, _fullscreenHintRemaining - elapsed);
  _fullscreenHintVisibleAt = 0;
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = null;
}

function _clearFullscreenHintFadeWait() {
  clearTimeout(_fullscreenHintFadeTimer);
  _fullscreenHintFadeTimer = null;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner && _fullscreenHintFadeEndHandler) {
    banner.removeEventListener('animationend', _fullscreenHintFadeEndHandler);
  }
  _fullscreenHintFadeEndHandler = null;
}

function _hideFullscreenHintVisual() {
  _pauseFullscreenHint();
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }
}

function _countFullscreenHintShow() {
  if (_fullscreenHintCounted || typeof setSetting !== 'function') return;
  _fullscreenHintCounted = true;
  const shows = Number(_studySettingNow('fullscreenHintShows', 0)) || 0;
  setSetting('study', 'fullscreenHintShows', shows + 1);
}

// Run when a counted showing ends (faded, tapped, or cut short by leaving
// full screen). Switching the setting on only then, not when the 2nd showing
// starts, keeps that showing from being cancelled as no longer eligible if
// the update banner pauses it.
function _retireFullscreenHintIfDone() {
  if (!_fullscreenHintCounted) return;
  _fullscreenHintCounted = false;
  if (typeof setSetting !== 'function') return;
  const shows = Number(_studySettingNow('fullscreenHintShows', 0)) || 0;
  if (shows >= FULLSCREEN_HINT_MAX_SHOWS && _studySettingNow('hideFullscreenHint', false) !== true) {
    setSetting('study', 'hideFullscreenHint', true);
  }
}

function _completeFullscreenHintFade() {
  if (!_fullscreenHintFading) return;
  _retireFullscreenHintIfDone();
  _clearFullscreenHintFadeWait();
  _fullscreenHintFading = false;
  _fullscreenHintVisibleAt = 0;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  _fullscreenHintRequested = false;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }

  // cancel(), rather than release(), also removes this hint if an update
  // banner happened to preempt it during the short fade-out animation.
  if (window.BannerManager && typeof BannerManager.cancel === 'function') BannerManager.cancel('fullscreen-hint');
  else if (window.BannerManager) BannerManager.release('fullscreen-hint');
}

function _fadeOutFullscreenHint() {
  if (_fullscreenHintFading) return;
  _pauseFullscreenHint();
  _fullscreenHintFading = true;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (!banner || !banner.classList.contains('visible')) {
    _completeFullscreenHintFade();
    return;
  }

  banner.classList.add('hiding');
  _fullscreenHintFadeEndHandler = (event) => {
    if (event.target === banner) _completeFullscreenHintFade();
  };
  banner.addEventListener('animationend', _fullscreenHintFadeEndHandler);
  // Fallback for browsers/reduced-motion combinations that skip animationend.
  _fullscreenHintFadeTimer = setTimeout(_completeFullscreenHintFade, FULLSCREEN_HINT_FADE_MS + 80);
}

function _showFullscreenHintVisual() {
  // If another banner preempted us during our fade, do not let the queue
  // resurrect a hint the user already dismissed (or whose 10s expired).
  if (_fullscreenHintFading) {
    _completeFullscreenHintFade();
    return;
  }
  if (!_fullscreenHintEligible()) {
    _cancelFullscreenHint();
    return;
  }
  const banner = document.getElementById('fullscreen-hint-banner');
  if (!banner) {
    _cancelFullscreenHint();
    return;
  }
  _clearFullscreenHintFadeWait();
  banner.hidden = false;
  banner.classList.remove('hiding');
  banner.classList.add('visible');
  _countFullscreenHintShow();
  _fullscreenHintVisibleAt = performance.now();
  _drawFullscreenHintRing(_fullscreenHintRemaining);
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = setTimeout(_fadeOutFullscreenHint, _fullscreenHintRemaining);
}

function _cancelFullscreenHint() {
  _retireFullscreenHintIfDone();
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = null;
  _clearFullscreenHintFadeWait();
  _fullscreenHintFading = false;
  _fullscreenHintVisibleAt = 0;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  _fullscreenHintRequested = false;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }
  if (window.BannerManager && typeof BannerManager.cancel === 'function') BannerManager.cancel('fullscreen-hint');
  else if (window.BannerManager) BannerManager.release('fullscreen-hint');
}

// The entire hint is clickable/tappable. Start fading immediately, then route
// directly to the Study tab and the full-screen setting instead of making the
// user hunt through Settings.
function openFullscreenHintSettings() {
  _fadeOutFullscreenHint();
  if (typeof openSettingsStudySection === 'function') {
    openSettingsStudySection('fullscreenRandomN');
  } else if (typeof openSettingsScreen === 'function') {
    openSettingsScreen('study', 'fullscreenRandomN');
  }
}

function _maybeShowFullscreenHint() {
  if (_fullscreenHintShownThisFullscreen || _fullscreenHintRequested || !_fullscreenHintEligible()) return;
  _fullscreenHintShownThisFullscreen = true;
  _fullscreenHintRequested = true;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  BannerManager.request('fullscreen-hint');
}

// Called by the two Settings > Study switches so changing either preference
// takes effect immediately without requiring a new quiz or fullscreen cycle.
function syncFullscreenHintPreference() {
  if (_fullscreenHintEligible()) _maybeShowFullscreenHint();
  else _cancelFullscreenHint();
}

BannerManager.register('fullscreen-hint', _showFullscreenHintVisual, _hideFullscreenHintVisual);

document.addEventListener('fullscreenchange', () => {
  const nowFullscreen = !!document.fullscreenElement;
  if (nowFullscreen && !_fullscreenHintWasFullscreen) {
    _fullscreenHintShownThisFullscreen = false;
    _maybeShowFullscreenHint();
  } else if (!nowFullscreen) {
    _cancelFullscreenHint();
    _fullscreenHintShownThisFullscreen = false;
  }
  _fullscreenHintWasFullscreen = nowFullscreen;
});

window.addEventListener('quiztimer:activechange', (event) => {
  if (event && event.detail && event.detail.active) _maybeShowFullscreenHint();
  else _cancelFullscreenHint();
});
