// The clocks of a practice exam: the one in its header, with the title beside it
// and the way back to the setup page, and the floating one shown once the header
// is scrolled away. Also the automatic stop at 50 minutes.

// ─── Live quiz timer (floating "00:00" clock, bottom-right — same visual
// slot/pattern as #stickyScore's own floating badge in Solve-All mode;
// never shown at the same time as that one since they belong to different
// screens) ───────────────────────────────────────────────────────────────
// Ticks once a second from newQuiz() until checkAll() submits or the
// person leaves the quiz screen (see exitAppOrChoiceToLanding's
// showLanding()). Deliberately keeps its own start timestamp rather than
// reading stats.js's private _attemptStart — the two are set within the
// same line of newQuiz() so they never visibly drift, and this way
// this file doesn't need to reach into another file's internal state
// just to display something. Purely visual: turning it off, or it being
// off from the start (see the Study setting in settings.js), never
// touches the actual recorded duration.
// ── Practice exam header (the redesign) ──
// "Set #N" (or "Sets #1–N"), the line under it, and the clock. The clock
// counts down from 50:00 when the attempt stops itself at 50 minutes
// (Settings > Study > Automatically stop after 50 minutes, also set on the
// setup page), and up from 00:00 when it keeps going. The bar under it
// fills towards 50:00 either way. It runs from the start of the attempt to
// Check answers, whatever "Show live timer" says (that setting is the
// floating clock, shown only once this one is scrolled away).
const ATTEMPT_LIMIT_SEC = 50 * 60;
let _attemptCountdown = false;
let _attemptClockStart = 0;
let _attemptClockTimer = null;

function _attemptStopsAt50() {
  // A scenario (js/home/scenarios.js) decides for its own exam only.
  if (typeof window.__scenarioStop === 'boolean') return window.__scenarioStop;
  return typeof getSetting === 'function'
    ? getSetting('study', 'autoStopAt50Min') === true
    : _readStudySettingRaw('autoStopAt50Min', false) === true;
}

function renderAttemptHeader() {
  const title = document.getElementById('attemptTitle');
  const meta = document.getElementById('attemptMeta');
  if (!title || !meta) return;
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  title.textContent = cumulative ? `Sets #1–${selectedQuizNum}` : `Set #${selectedQuizNum}`;
  // In lockdown: "Practice exam | Lockdown | stops at 50:00".
  const locked = typeof isLockdownSession === 'function' && isLockdownSession();
  const parts = locked ? ['Practice exam'] : ['Practice exam', `${QUIZ_SIZE} problems`];
  if (_adaptiveDrawActive()) {
    const g = typeof ADAPTIVE_GOALS !== 'undefined' && ADAPTIVE_GOALS.find(x => x.key === getAdaptiveGoal(selectedQuizNum));
    if (g) parts.push(`ML: ${g.label}`);
  }
  parts.push(locked ? 'Lockdown' : 'Ordinary');
  parts.push(_attemptCountdown ? 'stops at 50:00' : 'no time limit');
  meta.textContent = parts.join(' | ');
}

function _fmtClock(totalSec) {
  const m = Math.floor(totalSec / 60), sec = totalSec % 60;
  return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
}

// Seconds shown on the clocks: left (countdown) or gone (count-up).
function _attemptClockSeconds() {
  const used = _attemptClockStart ? Math.floor((Date.now() - _attemptClockStart) / 1000) : 0;
  return _attemptCountdown ? Math.max(0, ATTEMPT_LIMIT_SEC - used) : used;
}

function _paintAttemptClock() {
  const used = _attemptClockStart ? Math.floor((Date.now() - _attemptClockStart) / 1000) : 0;
  const val = document.getElementById('attemptTimerVal');
  const bar = document.getElementById('attemptTimerBar');
  if (val) val.textContent = _fmtClock(_attemptClockSeconds());
  if (bar) bar.style.width = Math.min(100, used / ATTEMPT_LIMIT_SEC * 100).toFixed(2) + '%';
}

function _startAttemptClock() {
  _stopAttemptClock();
  _attemptCountdown = _attemptStopsAt50();
  _attemptClockStart = Date.now();
  const timer = document.getElementById('attemptTimer');
  const label = document.getElementById('attemptTimerLabel');
  const text = _attemptCountdown ? 'Time left' : 'Time';
  if (label) label.textContent = text;
  if (timer) { timer.setAttribute('aria-label', text); timer.classList.toggle('counting-up', !_attemptCountdown); }
  renderAttemptHeader();
  _paintAttemptClock();
  _attemptClockTimer = setInterval(_paintAttemptClock, 1000);
}

// Stops the clock where it is (Check answers, or leaving the attempt).
function _stopAttemptClock() {
  if (_attemptClockTimer) { clearInterval(_attemptClockTimer); _attemptClockTimer = null; }
}

// The header's back button: the setup page, after the same "Leave this
// attempt?" question as the logo.
// "Setup" on an opened Entire set: back to its setup page, progress saved.
function backToEntireSetup() {
  window.__landingViewOnReturn = 'entire';
  _goToMainMenuNow();
}

function backToExamSetup() {
  confirmLeaveRandomQuiz(() => {
    window.__landingViewOnReturn = 'exam';
    if (typeof renderExamSetup === 'function') renderExamSetup();
    _goToMainMenuNow();
  });
}

// The floating clock (#liveQuizTimer) only shows once the header's clock
// has really scrolled up under the top bar (css/exam.css,
// .rd-clock-away). Not merely "not in view": while the exam page is still
// hidden the clock has no box, and that read as scrolled away, so the
// floating clock blinked in the corner on every start until the first report.
(function () {
  const el = document.getElementById('attemptTimer');
  if (!el || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(([entry]) => {
    const r = entry.boundingClientRect;
    const top = entry.rootBounds ? entry.rootBounds.top : 56;
    const away = !entry.isIntersecting && r.height > 0 && r.bottom <= top + 1;
    document.body.classList.toggle('rd-clock-away', away);
  }, { rootMargin: '-56px 0px 0px 0px' }).observe(el);
})();

let _liveQuizTimerInterval = null;
// True whenever a Random-N/cumulative timed attempt is actually in
// progress, regardless of whether the floating clock itself is shown (the
// 'showLiveTimer' Study setting can be off while a quiz is still very much
// under way) — this is what the Notifications tab's "update outside quiz
// mode" detection AND the Study tab's 50-minute auto-stop (both below) read,
// since neither can rely on a display preference to know whether an
// attempt is actually still running.
let _quizTimerActive = false;
function isQuizTimerActive() { return _quizTimerActive; }
// How long the current timed attempt has been running (0 when none is) —
// lets an overdue update interrupt an attempt left open for hours (see
// maybeForceUpdateOutsideQuiz).
let _quizTimerStartedAt = 0;
function quizTimerRunningMs() { return _quizTimerActive ? Date.now() - _quizTimerStartedAt : 0; }

// Settings > Study > "Automatically stop after 50 minutes" — scheduled
// fresh in newQuiz() (see its own comment there) each time a new Random-N
// attempt actually starts, and cleared here whenever that attempt ends for
// real, same lifecycle as _quizTimerActive itself.
let _autoStopTimer = null;

// Just the floating clock's own interval + DOM visibility — no
// attempt-tracking side effects at all. Split out from
// startLiveQuizTimer/stopLiveQuizTimer below so the "Show live timer"
// setting's own onchange (settings.js) can show/hide *only* the clock
// without that ever being mistaken for the attempt itself starting or
// ending — before this split, switching that display setting off mid-quiz
// called the same stopLiveQuizTimer() that also means "the attempt is
// over", which would have wrongly cleared _quizTimerActive/_autoStopTimer
// (and could have fired an unwanted forced update-reload) just from hiding
// a clock.
function _clearLiveQuizTimerDisplay() {
  if (_liveQuizTimerInterval) { clearInterval(_liveQuizTimerInterval); _liveQuizTimerInterval = null; }
  const el = document.getElementById('liveQuizTimer');
  if (el) el.classList.remove('visible');
}
function _beginLiveQuizTimerDisplay() {
  const appPage = document.getElementById('appPage');
  if (!appPage || !appPage.classList.contains('visible') || checked) return;
  const el = document.getElementById('liveQuizTimer');
  if (!el) return;
  function tick() {
    const totalSec = _attemptClockSeconds();
    document.getElementById('liveQuizTimerMin').textContent = String(Math.floor(totalSec / 60)).padStart(2, '0');
    document.getElementById('liveQuizTimerSec').textContent = String(totalSec % 60).padStart(2, '0');
  }
  tick();
  el.classList.add('visible');
  _liveQuizTimerInterval = setInterval(tick, 1000);
}
// Called directly by the "Show live timer" setting's onchange (settings.js)
// instead of startLiveQuizTimer/stopLiveQuizTimer — only ever touches the
// clock's own visibility, never _quizTimerActive.
function setLiveQuizTimerDisplayEnabled(enabled) {
  _clearLiveQuizTimerDisplay();
  if (enabled && _quizTimerActive) _beginLiveQuizTimerDisplay();
}

function startLiveQuizTimer() {
  stopLiveQuizTimer(); // defensive: never leave a second interval/timer running if this somehow gets called twice in a row
  _quizTimerActive = true;
  _quizTimerStartedAt = Date.now();
  _startAttemptClock();
  // Semantic attempt lifecycle for lightweight UI that must exist only in
  // Random N mode (e.g. top-bar clock/battery). This is deliberately not
  // tied to whether the optional floating timer is visually enabled.
  window.dispatchEvent(new CustomEvent('quiztimer:activechange', { detail: { active: true } }));
  if (typeof getSetting === 'function' && getSetting('study', 'showLiveTimer') === false) return;
  // Also callable directly from the Study-tab toggle's onchange (settings.js)
  // when it's flipped back on mid-session — _beginLiveQuizTimerDisplay()'s
  // own guard is what stops that from popping the clock up while sitting on
  // the landing screen or anywhere else that isn't an active, unchecked
  // attempt.
  _beginLiveQuizTimerDisplay();
}
function stopLiveQuizTimer() {
  const wasActive = _quizTimerActive;
  _quizTimerActive = false;
  _stopAttemptClock();
  if (wasActive) {
    window.dispatchEvent(new CustomEvent('quiztimer:activechange', { detail: { active: false } }));
  }
  _clearLiveQuizTimerDisplay();
  if (_autoStopTimer) { clearTimeout(_autoStopTimer); _autoStopTimer = null; }
  // Only fire this when the call represents an attempt that was genuinely
  // running actually ending — startLiveQuizTimer() itself calls this
  // defensively before every new attempt starts, and that call must never
  // be mistaken for "the quiz just ended": at that exact instant
  // _quizTimerActive is transiently false right before being set true
  // again for the new attempt, and without this guard a pending update
  // would force a reload at the exact moment a fresh quiz begins.
  if (wasActive && typeof maybeForceUpdateOutsideQuiz === 'function') maybeForceUpdateOutsideQuiz();
}
