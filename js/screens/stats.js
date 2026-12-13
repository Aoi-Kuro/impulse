// ─── Stats Module ─────────────────────────────────────────────────────────────
// Tracks Random 6 mode attempts only. Synced to a claimed forum identity via
// js/account/attempts-sync.js (superbase/edge-functions/sync-quiz-attempts.ts) —
// localStorage here is a local cache/queue of that synced state, not the
// source of truth once a name is claimed.

// v2: attempts are keyed by a content hash (not a random id) and carry a
// mode + per-problem answers array, for cross-device sync + the review
// screen. v1's key is deliberately different (not migrated) — old
// localStorage-only attempts from before this existed have no hash, no
// mode, no answers, and nothing to sync them to; they're left behind as-is
// rather than ported into the new shape.
const STATS_KEY = STORAGE_PREFIX + '_stats_v2';
// Quiz series colors are read live from --q1..--q4 (css/stats.css) via
// quizSeriesColor(n) (see js/core/theme-colors.js) — called fresh each time
// rather than cached, so charts follow the active color theme even if
// it's toggled without a page reload.
// The sets' colours (the redesign's Stats board), by theme. i is 0-based.
const STATS_SET_COLORS = { dark: ['#2997ff', '#bf5af2', '#64d2ff', '#ff9f0a'], light: ['#0071e3', '#8944ab', '#0a84a8', '#c45500'] };
// A design theme (css/themes.css) gives its own four as --rd-set1..4.
function quizColor(i) {
  const list = STATS_SET_COLORS[document.body.classList.contains('light') ? 'light' : 'dark'];
  const k = ((i % list.length) + list.length) % list.length;
  if (document.documentElement.hasAttribute('data-rd-theme')) {
    const v = getComputedStyle(document.body).getPropertyValue('--rd-set' + (k + 1)).trim();
    if (v) return v;
  }
  return list[k];
}

// ── Storage ──────────────────────────────────────────────────────────────────
// Validates the shape of one stored attempt, dropping anything that doesn't
// look right instead of letting a corrupted/partial record crash rendering
// or sync. This is also literally the recovery path for "a local attempt got
// corrupted" — a dropped record just won't be in the array syncAttempts()
// pushes from, so it either never existed for other devices (nothing to
// recover) or it already made it to the server before going bad locally, in
// which case the very next sync pulls it straight back in under the same
// hash.
function _isValidStoredAttempt(a) {
  return a && typeof a === 'object'
    && typeof a.hash === 'string' && a.hash.length > 0
    && [1,2,3,4].includes(a.quizNum)
    && (a.mode === 'single' || a.mode === 'cumulative')
    && typeof a.date === 'string' && !Number.isNaN(Date.parse(a.date))
    && typeof a.score === 'number'
    && typeof a.maxScore === 'number'
    && Array.isArray(a.answers);
}

// The small lock beside the mode of an attempt taken in lockdown mode.
function lockdownMark(attempt) {
  return attempt.locked
    ? '<span class="mode-lock" role="img" title="Taken in lockdown mode" aria-label="Taken in lockdown mode">🔒</span>'
    : '';
}

function loadStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATS_KEY));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(_isValidStoredAttempt);
  }
  catch(e) { return []; }
}
function saveStats(arr) {
  localStorage.setItem(STATS_KEY, JSON.stringify(arr));
}

// Wipes the local Random-6 attempt cache. Called when a nickname is
// exited on this device (js/forum/forum-account.js submitForumExitDevice) — those
// cached attempts are the outgoing identity's synced data, not something
// this device owns on its own, so leaving them behind would let a
// "signed out" device keep showing someone's full attempt log. Re-renders
// the Stats screen immediately if it's the one currently open (e.g. Exit
// was triggered from the Forum screen mid-session with Stats still live
// underneath it).
function clearLocalAttemptsCache() {
  localStorage.removeItem(STATS_KEY);
  if (typeof _isStatsScreenOpen === 'function' && _isStatsScreenOpen()) renderStats();
  if (typeof onAttemptRecorded === 'function') onAttemptRecorded();
}

// ── Timer ─────────────────────────────────────────────────────────────────────
let _attemptStart = null;
function startAttemptTimer() { _attemptStart = Date.now(); }
function stopAttemptTimer() {
  if (!_attemptStart) return 0;
  const dur = Math.round((Date.now() - _attemptStart) / 1000);
  _attemptStart = null;
  return dur;
}

// ── Hash (dedup key, also doubles as local storage key) ───────────────────────
// SHA-256 over a fixed-order field string, hex-encoded. Must exactly match
// what the person's *other* devices would compute for the same attempt for
// dedup to work at all — the point isn't cryptographic secrecy (scores are
// stored unencrypted server-side, on purpose, per project decision), just a
// stable fingerprint. attemptedAt already carries millisecond precision
// (toISOString()), which alone makes two genuinely different attempts
// astronomically unlikely to collide; identity is folded in too as a cheap
// extra guard, since the server's attempt_hash uniqueness is global across
// every identity, not scoped per-person.
async function computeAttemptHash(identityName, quizNum, mode, attemptedAt, score, maxScore, answers) {
  const sortedAnswers = [...answers]
    .sort((a, b) => (a.problem_id < b.problem_id ? -1 : a.problem_id > b.problem_id ? 1 : 0))
    .map(a => `${a.problem_id}:${a.quiz_num}:${a.entered_value}:${a.entered_unit}:${a.points}`)
    .join(',');
  const input = [identityName, quizNum, mode, attemptedAt, score, maxScore, sortedAnswers].join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Record ────────────────────────────────────────────────────────────────────
// Fire-and-forget from checkAll() (not awaited — the hash computation and
// any resulting sync attempt happen in the background while the person is
// already looking at their results panel, same as this file's other
// best-effort network calls). `dur` is passed in (via stopAttemptTimer(),
// called once in checkAll() itself) rather than this function calling
// stopAttemptTimer() directly — checkAll() also needs that same number
// synchronously, to render on the result panel, and stopAttemptTimer()
// zeroes out _attemptStart on read, so a second call here would just get 0.
async function recordAttemptFromQuiz(score, maxScore, mode, answers, dur) {
  const attemptedAt = new Date().toISOString();
  const identityName = (typeof getForumNickname === 'function' ? getForumNickname() : '') || '';

  const hash = await computeAttemptHash(identityName, selectedQuizNum, mode, attemptedAt, score, maxScore, answers);

  const stats = loadStats();
  const attempt = {
    hash,
    quizNum: selectedQuizNum,
    mode,
    date: attemptedAt,
    duration: dur,
    score,
    maxScore,
    answers,
    synced: false
  };
  stats.push(attempt);
  saveStats(stats);
  renderStats();
  // Safe Exam Browser has no identity to sync with (see js/exam/lockdown.js).
  if (isLockdownSession()) dropOffLockdownAttempt(attempt);
  // Best-effort immediate sync — if there's no connection this just leaves
  // the attempt's synced:false as it already was, with the "not synced"
  // badge/Sync button covering the rest (see renderTable/syncAttempts).
  if (typeof syncAttempts === 'function') syncAttempts();
  // Lets the live quiz screen refresh its "last 5 attempts" mini-panel
  // (js/exam/exam.js) right when this attempt actually lands in
  // storage, rather than immediately after checkAll() returns — the hash
  // computation above is async, so the save above happens strictly later
  // than checkAll() finishes.
  if (typeof onAttemptRecorded === 'function') onAttemptRecorded();
}

async function deleteAttempt(hash) {
  const target = loadStats().find(a => a.hash === hash);
  if (!target) return;
  if (!confirm('Delete this attempt? This removes it everywhere it\'s synced and cannot be undone.')) return;

  saveStats(loadStats().filter(a => a.hash !== hash));
  renderStats();
  if (typeof onAttemptRecorded === 'function') onAttemptRecorded();

  // Also delete server-side (delete-quiz-attempt Edge Function) so it
  // doesn't just reappear on the next sync/other device. Best-effort: if
  // this fails (offline, etc.) the local copy is still gone; the next sync
  // will just pull it back since the server never got the delete.
  if (typeof deleteAttemptOnServer === 'function') {
    const ok = await deleteAttemptOnServer(hash);
    if (!ok) console.warn('Server-side delete failed — attempt may reappear on next sync.');
  }
}

// ── Review screen ────────────────────────────────────────────────────────────
// Read-only replay of one stored attempt. Looks the original problem back up
// in QUIZZES by (quiz_num, problem_id) from the attempt's own answers array.
// The points shown are the ones awarded at the time (grading rules can
// change); gradeAnswer/answerFeedbackHtml (js/problems/answer-check.js) — what
// checkAll() itself uses — only pick the hint wording. The stored value and
// unit are shown together, as they were typed into the one answer field.
function findReviewProblem(quizNum, problemId) {
  // Active OR retired — retired problems stay openable from review (they
  // just show as "DEL"); only a problem removed outright resolves to null.
  return getQuizProblem(quizNum, problemId);
}

// Set by renderAttemptReview, read by paintForumProblemButtons via the
// 'rv-forum-' prefix (js/forum/forum-problem-buttons.js) — see that call site for why.
let _reviewProblemsForCounts = null;

let _reviewReturnScrollY = 0;

// Stats and the review swap like the other screens: the one leaving fades
// out (fadeOutPage, 0.28 s), then the other fades in (fadeInPage on
// .visible). Each swap checks after the wait that it is still wanted: the
// logo ("go home", js/core/screens.js) or the Forum may have taken over, and
// they clear .fading-out.
const REVIEW_SWAP_MS = 280;
let _reviewSwapTimer = 0;
function _reviewNoMotion() {
  return document.documentElement.classList.contains('settings-reduce-motion') ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function openAttemptReview(hash) {
  const attempt = loadStats().find(a => a.hash === hash);
  const stats = document.getElementById('statsScreen');
  const review = document.getElementById('reviewScreen');
  if (!attempt || !review || (stats && stats.classList.contains('fading-out'))) return;
  _reviewReturnScrollY = typeof captureScreenScroll === 'function' ? captureScreenScroll() : (window.scrollY || 0);
  renderAttemptReview(attempt);
  const show = () => {
    if (stats) stats.classList.remove('visible', 'fading-out');
    review.classList.remove('fading-out');
    review.classList.add('visible');
    if (typeof scrollScreenToTop === 'function') scrollScreenToTop();
    else window.scrollTo(0, 0);
    // Per-problem forum buttons just came into view — same 5s counts poll
    // live quiz cards use (idempotent, safe even if already running from
    // elsewhere).
    if (typeof startForumProblemCountsPolling === 'function') startForumProblemCountsPolling();
  };
  clearTimeout(_reviewSwapTimer);
  if (!stats || !stats.classList.contains('visible') || _reviewNoMotion()) { show(); return; }
  stats.classList.add('fading-out');
  _reviewSwapTimer = setTimeout(() => { if (stats.classList.contains('fading-out')) show(); }, REVIEW_SWAP_MS);
}

function closeAttemptReview() {
  const review = document.getElementById('reviewScreen');
  if (!review || review.classList.contains('fading-out')) return;
  // If the user got here by clicking a review score-box, its smooth
  // scrollIntoView() may still be animating. That animation belongs to the
  // review page, but the moment we hide the review it can keep running against
  // the newly-restored Stats DOM. The result is a brief squashed/widened Stats
  // layout and, more importantly, it can fight the saved scroll restoration.
  // Cancel any in-flight document scroll before swapping the screens.
  const currentY = window.scrollY || window.pageYOffset || 0;
  window.scrollTo({ top: currentY, left: 0, behavior: 'auto' });

  const back = () => {
    review.classList.remove('visible', 'fading-out');
    document.getElementById('statsScreen')?.classList.add('visible');
    if (typeof restoreScreenScroll === 'function') restoreScreenScroll(_reviewReturnScrollY);
    else window.scrollTo(0, _reviewReturnScrollY);
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
    _reviewProblemsForCounts = null;
  };
  clearTimeout(_reviewSwapTimer);
  if (!review.classList.contains('visible') || _reviewNoMotion()) { back(); return; }
  review.classList.add('fading-out');
  _reviewSwapTimer = setTimeout(() => { if (review.classList.contains('fading-out')) back(); }, REVIEW_SWAP_MS);
}

function _escAttr(s) { return (s || '').replace(/"/g, '&quot;'); }

// Clicked from a pill in #reviewScoreBoxes — jumps down to that problem's
// full card in #reviewProblems (see the matching reviewCard-N id set in
// renderAttemptReview()).
function scrollToReviewCard(idx) {
  document.getElementById(`reviewCard-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// The same cards as the Review tab after an attempt (js/exam/exam-results.js):
// built from the live card's template, then put through the steps checkAll()
// takes on each card (result class, coloured field, feedback, common-mistake
// note, the "Your answer" line), with the score actually awarded at the time
// rather than a regrade, in case grading rules changed since.
function renderAttemptReview(attempt) {
  const titleEl = document.getElementById('reviewTitle');
  const metaEl = document.getElementById('reviewMeta');
  const listEl = document.getElementById('reviewProblems');
  const boxesEl = document.getElementById('reviewScoreBoxes');
  if (!metaEl || !listEl) return;

  const cumulative = attempt.mode === 'cumulative' && attempt.quizNum >= 2;
  const d = new Date(attempt.date);
  const when = d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(' at ', ', ');
  if (titleEl) titleEl.textContent = cumulative ? `Sets #1–${attempt.quizNum}` : `Set #${attempt.quizNum}`;
  metaEl.innerHTML = `Practice exam${lockdownMark(attempt)} | ${when} | ${typeof _fmtClock === 'function' ? _fmtClock(attempt.duration || 0) : fmtDuration(attempt.duration)}`;

  // Fed to paintForumProblemButtons (js/forum/forum-problem-buttons.js) via the 'rv-forum-' prefix
  // so the Discuss buttons get live counts like the live cards do (the poll
  // is started and stopped by openAttemptReview/closeAttemptReview).
  _reviewProblemsForCounts = attempt.answers.map(a => ({ id: a.problem_id, _quizNum: a.quiz_num }));

  // The score and a chip per problem, as in the Review tab; a chip scrolls
  // to its card.
  if (boxesEl) {
    const pts = attempt.answers.reduce((t, a) => t + (Number(a.points) || 0), 0);
    const disp = Number.isInteger(pts) ? pts : pts.toFixed(1);
    const multi = new Set(attempt.answers.map(a => a.quiz_num)).size > 1;
    const chips = attempt.answers.map((a, idx) => {
      const cls = a.points === 1 ? 'score-box-correct' : a.points === 0.9 ? 'score-box-partial' : 'score-box-wrong';
      const inner = typeof pqChipInner === 'function' ? pqChipInner(a.problem_id, a.quiz_num) : problemLabel(a.quiz_num, a.problem_id);
      return `<button type="button" class="score-box ${cls}" title="${a.points} pt | show the problem" onclick="scrollToReviewCard(${idx})">${inner}</button>`;
    }).join('') + (typeof pqToggleButton === 'function' ? pqToggleButton(multi) : '');
    boxesEl.innerHTML = `<span class="rd-review-score">${disp}<span class="rd-review-den"> / ${attempt.answers.length}</span></span>`
      + `<span class="rd-review-chips pq-row">${chips}</span>`;
  }

  listEl.innerHTML = '';
  attempt.answers.forEach((a, idx) => {
    const q = a.quiz_num;
    const p = findReviewProblem(q, a.problem_id);
    const pLabel = problemLabel(q, a.problem_id);
    const idArg = _escAttr(a.problem_id).replace(/'/g, "\'");
    const inSet = cumulative && q !== undefined;
    let num = pLabel;
    try { if (typeof problemNumber === 'function') num = problemNumber(q, a.problem_id); } catch (e) { /* removed problem: the label */ }
    const typed = joinAnswer(a.entered_value, a.entered_unit);
    const pts = a.points;

    const card = document.createElement('div');
    card.id = `reviewCard-${idx}`;
    card.className = 'problem-card review-problem-card';
    card.innerHTML = `
      <div class="card-header">
        <span class="problem-index" aria-label="${pLabel}">${num}</span>
        <span class="problem-num${inSet ? ' rd-num-set' : ''}">${inSet ? `Set #${q}` : pLabel}</span>
        ${p && typeof handoutButtonHtml === 'function' ? handoutButtonHtml(q) : ''}
        <span class="problem-topic">${p ? p.topic : ''}</span>
        ${typeof problemFlagHtml === 'function' ? problemFlagHtml(q, a.problem_id) : ''}
      </div>
      <div class="problem-text">${p ? p.text : '<span style="color:var(--muted)">This problem’s text is no longer available.</span>'}</div>
      <div class="answer-row">${answerInputHtml(`rv-ans-${idx}`)}</div>
      <div class="card-result"><div class="feedback" id="rv-fb-${idx}"></div></div>
      <div class="card-check-row" id="rv-forum-row-${idx}">
        <button class="forum-problem-btn" id="rv-forum-btn-${idx}" title="Forum thread for ${pLabel}"
          onclick="openForumForProblem(${q}, '${idArg}')">
          💬 <span class="forum-tab-label">Discuss</span> <span id="rv-forum-total-${idx}"></span>
          <span class="forum-problem-btn-badge" id="rv-forum-badge-${idx}" style="display:none;"></span>
          <span class="forum-problem-btn-at" id="rv-forum-at-${idx}" style="display:none;">@</span>
        </button>
        <button class="solution-btn" data-quiz="${q}" data-problem="${_escAttr(a.problem_id)}" style="display:none;"
          title="Worked solution for ${pLabel}" onclick="openSolution(${q}, '${idArg}')">📘 Solution</button>
        ${p && typeof mistakeButtonHtml === 'function' ? mistakeButtonHtml(q, a.problem_id) : ''}
      </div>`;
    if (typeof placeCardParts === 'function') placeCardParts(card);
    listEl.appendChild(card);

    const input = card.querySelector('.answer-input');
    input.value = typed;
    input.disabled = true;
    if (typeof markAnswerInput === 'function') markAnswerInput(input, pts);
    card.classList.add(pts === 1 ? 'correct' : pts === 0.9 ? 'partial' : 'wrong');
    const fb = card.querySelector('.feedback');
    if (!p) {
      fb.classList.add('show', 'wrong-fb');
      fb.textContent = `Recorded score: ${pts} pt`;
      return;
    }
    const res = { ...gradeAnswer(typed, p), pts };
    fb.classList.add('show', pts === 1 ? 'correct-fb' : pts === 0.9 ? 'partial-fb' : 'wrong-fb');
    fb.innerHTML = answerFeedbackHtml(res, p, true);
    if (typeof showMistakeHit === 'function') showMistakeHit(fb, typed, p, q, false);
    if (typeof _buildReviewLine === 'function') _buildReviewLine(card, res, p, typed, fb);
  });
  renderMathIn(listEl);
  if (typeof refreshSolutionButtons === 'function') refreshSolutionButtons();
}

// ── Filter state ──────────────────────────────────────────────────────────────
let sfQuizzes = new Set([1, 2, 3, 4]);
let sfMode = 'all'; // 'all' | 'single' | 'cumulative'

function getFiltered() {
  return loadStats().filter(a => {
    if (!sfQuizzes.has(a.quizNum)) return false;
    if (sfMode !== 'all' && a.mode !== sfMode) return false;
    return true;
  });
}

// ── Screen open / close ───────────────────────────────────────────────────────
let _statsLandingScrollY = 0;
function openStatsScreen() {
  if (screenTurn('stats', openStatsScreen)) return;   // js/core/screen-turns.js
  const landing = document.getElementById('landingScreen');
  const stats   = document.getElementById('statsScreen');
  // Reset filters to default every time the screen is opened, rather than
  // carrying over whatever was left selected from the last visit.
  sfQuizzes = new Set([1, 2, 3, 4]);
  sfMode = 'all';
  _attemptLogExpanded = false;
  // Hide field lines so they don't bleed through
  if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(false);
  // Stats opens at its top; Home gets its own place back on close.
  _statsLandingScrollY = typeof captureScreenScroll === 'function' ? captureScreenScroll() : 0;
  leaveMenu(landing, () => {   // js/core/screen-turns.js
    landing.classList.add('hidden');
    landing.classList.remove('fading-out');
    stats.classList.add('visible');
    if (typeof scrollScreenToTop === 'function') scrollScreenToTop();
    renderStats();
    loadStatsPanel();
    startStatsPanelPolling();
    if (typeof syncAttempts === 'function') syncAttempts();
    // Fresh open always starts active, never idle — and (re)arms the
    // 5-minute no-interaction timer.
    _statsIdle = false;
    stats.classList.remove('stats-idle');
    _armStatsIdleTimer();
  });
}

function closeStatsScreen() {
  const landing = document.getElementById('landingScreen');
  const stats   = document.getElementById('statsScreen');
  stats.classList.add('fading-out');
  stopStatsPanelPolling();
  clearTimeout(_statsIdleTimer);
  _statsIdle = false;
  stats.classList.remove('stats-idle');
  setTimeout(() => {
    stats.classList.remove('visible', 'fading-out');
    revealLandingScreen(landing);
    if (typeof restoreScreenScroll === 'function') restoreScreenScroll(_statsLandingScrollY);
    if (typeof showNewSplash === 'function') showNewSplash();
    // Restore field lines
    if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(true);
  }, 280);
}

// ── Idle pause (Attempt log + Forum & Site panels only) ────────────────────
// After 5 minutes with zero interaction while the stats screen is open, both
// panels stop actively refreshing (isStatsIdle() is checked by both
// js/account/attempts-sync.js's background poll and pollStatsPanel's own interval
// below) and their buttons dim (see #statsScreen.stats-idle in
// css/stats.css) to signal the view has gone stale. Any interaction —
// pointer movement, click, key, scroll, touch — wakes it back up instantly
// and triggers an immediate refresh rather than waiting out the rest of
// whatever interval was already running. Forum chat polling itself
// (js/forum/forum-live.js's startForumPolling) is entirely separate from this and
// keeps running no matter what.
const STATS_IDLE_MS = 5 * 60 * 1000;
let _statsIdle = false;
let _statsIdleTimer = null;

function isStatsIdle() { return _statsIdle; }

function _isStatsScreenOpen() {
  const stats = document.getElementById('statsScreen');
  return !!stats && stats.classList.contains('visible');
}

function _armStatsIdleTimer() {
  clearTimeout(_statsIdleTimer);
  _statsIdleTimer = setTimeout(() => {
    if (!_isStatsScreenOpen()) return; // closed in the meantime — nothing to dim
    _statsIdle = true;
    document.getElementById('statsScreen')?.classList.add('stats-idle');
  }, STATS_IDLE_MS);
}

function _statsActivityPing() {
  if (!_isStatsScreenOpen()) return;
  if (_statsIdle) {
    _statsIdle = false;
    document.getElementById('statsScreen')?.classList.remove('stats-idle');
    // Coming back from idle — refresh right away rather than waiting out
    // whatever's left of the next interval tick.
    if (typeof syncAttempts === 'function') syncAttempts();
    if (typeof pollStatsPanel === 'function') pollStatsPanel();
  }
  _armStatsIdleTimer();
}

['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(evt => {
  document.addEventListener(evt, _statsActivityPing, { passive: true });
});

// ── Render all ────────────────────────────────────────────────────────────────
function renderStats() {
  renderLegend();
  renderFilters();
  drawChart();
  renderTable();
  renderTopicPerformance();
  renderProblemsOverview();
  renderAdaptiveMap();
  if (typeof updateExportButtonState === 'function') updateExportButtonState();
}

// ── Legend ────────────────────────────────────────────────────────────────────
// The set chips (renderFilters) are the chart's legend.
function renderLegend() {}

// ── Filters ───────────────────────────────────────────────────────────────────
// Mode: All | Single | Multi-set in the card's header; under it a chip per
// set, in its colour, that shows or hides its line (at least one stays).
function renderFilters() {
  const seg = document.getElementById('statsModeSeg');
  if (seg) {
    rdSetHTML(seg, [['all', 'All'], ['single', 'Single'], ['cumulative', 'Multi-set']].map(([val, label]) =>
      `<button type="button" role="radio" class="stats-seg-btn" aria-checked="${sfMode === val}" onclick="setStatsMode('${val}')">${label}</button>`).join(''));
  }
  const chips = document.getElementById('statsSetChips');
  if (chips) {
    rdSetHTML(chips, QUIZZES.map((q, i) => {
      const n = i + 1;
      const on = sfQuizzes.has(n);
      return `<button type="button" class="stats-set-chip" aria-pressed="${on}" style="--chip-color:${quizColor(i)}" title="${_escAttr(q.name || '')}" onclick="toggleStatsSet(${n})"><span class="stats-set-dot"></span>Set #${n}</button>`;
    }).join(''));
  }
}
function setStatsMode(mode) { if (mode === sfMode) return; _refilterStats(() => { sfMode = mode; }); }
function toggleStatsSet(n) {
  if (sfQuizzes.has(n) && sfQuizzes.size < 2) return;
  _refilterStats(() => { if (!sfQuizzes.delete(n)) sfQuizzes.add(n); });
}
// A new filter: the chart fades over, and every card glides to its new height
// (a chart or the empty message, more or fewer attempts).
function _refilterStats(pick) {
  const canvas = document.getElementById('statsChart');
  const was = !!canvas && canvas.offsetWidth > 0;
  _chartCrossfade();
  rdResize(() => [document.querySelector('.stats-chart-card'),
    ...['statsTableWrap', 'statsAdaptiveMapWrap', 'statsProblemsOverviewWrap', 'statsTopicsWrap']
      .map((id) => document.getElementById(id)?.firstElementChild)],
  () => { pick(); renderStats(); });
  const is = !!canvas && canvas.offsetWidth > 0;
  if (was !== is) rdFadeIn(is ? canvas : document.getElementById('statsChartEmpty'));
}
// A filter change redraws the chart canvas at once; a snapshot of the old
// drawing laid over it fades out, so the lines change smoothly. Opacity only.
function _chartCrossfade() {
  const c = document.getElementById('statsChart');
  if (!c || !c.width || !c.offsetWidth || !c.animate) return;
  const de = document.documentElement;
  if (de.classList.contains('settings-reduce-motion') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  c.parentElement.querySelectorAll(':scope > .stats-chart-ghost').forEach((g) => g.remove());
  const g = document.createElement('canvas');
  g.className = 'stats-chart-ghost';
  g.setAttribute('aria-hidden', 'true');
  g.width = c.width; g.height = c.height;
  g.getContext('2d').drawImage(c, 0, 0);
  if (getComputedStyle(c.parentElement).position === 'static') c.parentElement.style.position = 'relative';
  Object.assign(g.style, { position: 'absolute', left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: c.offsetWidth + 'px', height: c.offsetHeight + 'px', pointerEvents: 'none' });
  c.after(g);
  const t = { duration: 280, easing: 'ease' };
  g.animate([{ opacity: 1 }, { opacity: 0 }], t).finished.then(() => g.remove(), () => g.remove());
  c.animate([{ opacity: 0 }, { opacity: 1 }], t);
}

// ── Chart ─────────────────────────────────────────────────────────────────────
// Scores over time: each set's practice exams as a line, in its colour,
// placed by date (each line starts at that set's first attempt), the score
// out of 7 up the side. Lines and open dots, no fill.
let _chartData = []; // cached for tooltip hit-testing

function drawChart() {
  const canvas = document.getElementById('statsChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  // Shown before it is measured: a hidden canvas has no width, and the chart
  // came back from the empty message stretched.
  const wrapEl = canvas.closest('.stats-chart-wrap');
  if (wrapEl) wrapEl.classList.remove('is-empty');
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth || canvas.offsetWidth || 700;
  const H = canvas.clientHeight || 250;
  canvas.width  = W * dpr;
  canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  const PAD = { top: 8, right: 8, bottom: 28, left: 22 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const css = getComputedStyle(document.body);
  const gridC  = css.getPropertyValue('--rd-line').trim() || 'rgba(255,255,255,0.08)';
  const mutedC = cssVar('--muted');
  const surfaceC = cssVar('--surface');
  const font = `12px ${css.getPropertyValue('--sans').trim() || 'Inter, sans-serif'}`;

  ctx.clearRect(0, 0, W, H);

  // Each set's attempts, oldest first, under the mode filter.
  const all = loadStats();
  const byQuiz = { 1: [], 2: [], 3: [], 4: [] };
  all.forEach(a => { if (byQuiz[a.quizNum]) byQuiz[a.quizNum].push(a); });
  if (sfMode !== 'all') for (let i = 1; i <= 4; i++) byQuiz[i] = byQuiz[i].filter(a => a.mode === sfMode);
  for (let i = 1; i <= 4; i++) byQuiz[i].sort((a, b) => new Date(a.date) - new Date(b.date));

  _chartData = [];
  const shown = [1, 2, 3, 4].filter(qi => sfQuizzes.has(qi) && byQuiz[qi].length);
  const emptyEl = document.getElementById('statsChartEmpty');
  if (wrapEl && emptyEl) {
    wrapEl.classList.toggle('is-empty', !shown.length);
    emptyEl.hidden = !!shown.length;
    if (!shown.length) return;
  }

  const MAX_SCORE = 7;
  // Grid lines and labels at 7, 5, 3 and 1.
  ctx.font = font;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  [7, 5, 3, 1].forEach((v) => {
    const y = Math.round(PAD.top + plotH * (1 - v / MAX_SCORE)) + 0.5;
    ctx.strokeStyle = gridC;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + plotW, y); ctx.stroke();
    ctx.fillStyle = mutedC;
    ctx.fillText(String(v), PAD.left - 8, y);
  });

  // Time along the bottom: first, middle and last day.
  const times = shown.flatMap(qi => byQuiz[qi].map(a => new Date(a.date).getTime()));
  let t0 = Math.min(...times), t1 = Math.max(...times);
  if (t1 - t0 < 60 * 1000) { t0 -= 12 * 3600 * 1000; t1 += 12 * 3600 * 1000; }
  const xOf = (t) => PAD.left + (t - t0) / (t1 - t0) * plotW;
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  ctx.textBaseline = 'top';
  ctx.fillStyle = mutedC;
  [[t0, 'left'], [(t0 + t1) / 2, 'center'], [t1, 'right']].forEach(([t, align]) => {
    ctx.textAlign = align;
    ctx.fillText(day(t), xOf(t), PAD.top + plotH + 10);
  });

  shown.forEach((qi) => {
    const color = quizColor(qi - 1);
    const points = byQuiz[qi].map((a, i) => ({
      x: xOf(new Date(a.date).getTime()),
      // Each score out of its own maximum (a tight filter can make it less
      // than 7), on the 0–7 scale, as the Attempt log reads it.
      y: PAD.top + plotH * (1 - a.score / (a.maxScore || MAX_SCORE)),
      attempt: a, qi, idx: i,
    }));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    points.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = surfaceC;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();
      _chartData.push(p);
    });
  });
}

// Chart tooltip on hover
function initChartTooltip() {
  const canvas = document.getElementById('statsChart');
  const tooltip = document.getElementById('chartTooltip');
  if (!canvas || !tooltip) return;

  canvas.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let closest = null, minDist = Infinity;
    _chartData.forEach(p => {
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < minDist) { minDist = d; closest = p; }
    });
    if (closest && minDist < 22) {
      const a = closest.attempt;
      const dateStr = new Date(a.date).toLocaleDateString('en-GB', {day:'numeric',month:'short',year:'numeric'});
      const durStr  = fmtDuration(a.duration);
      tooltip.innerHTML =
        `<span style="color:${quizColor(closest.qi-1)}">Set #${closest.qi}</span> | attempt ${closest.idx+1}<br>` +
        `Score: <b>${a.score}/${a.maxScore}</b> | ${a.mode === 'cumulative' ? 'Multi-set' : 'Single'} | ${durStr}<br>` +
        `${dateStr}`;
      const tw = tooltip.offsetWidth;
      // The tooltip is placed in .stats-chart-wrap, where the legend sits
      // above the canvas: offsetLeft/Top move it from canvas to box terms.
      const left = canvas.offsetLeft + Math.max(4, Math.min(mx + 12, rect.width - tw - 8));
      const top  = canvas.offsetTop + Math.max(my - 48, 4);
      tooltip.style.left = left + 'px';
      tooltip.style.top  = top  + 'px';
      tooltip.classList.add('visible');
    } else {
      tooltip.classList.remove('visible');
    }
  });
  canvas.addEventListener('mouseleave', () => tooltip.classList.remove('visible'));
}

// ── Table ─────────────────────────────────────────────────────────────────────
// Only the first ATTEMPT_LOG_PREVIEW_COUNT rows show at full strength by
// default — the rest render normally underneath but sit under a bottom
// fade + a "Show all" overlay button (attempt-log-fade/-showall-btn, css/
// stats.css) until expanded. _attemptLogExpanded persists across re-renders
// triggered while the panel stays open (polling, filter changes, returning
// from a per-problem forum visit) and is only reset back to collapsed on a
// fresh openStatsScreen() — same "reset to default on fresh open" rule the
// filters already follow.
const ATTEMPT_LOG_PREVIEW_COUNT = 5;
let _attemptLogExpanded = false;

function expandAttemptLog() {
  // renderTable() rebuilds #attemptLogScroll from scratch (new element, not
  // a patched one), so the usual "measure the same element before/after"
  // height animation doesn't apply here — instead: measure the old capped
  // height first, let the rebuild happen (now uncapped, all rows already in
  // the DOM), then re-cap the *new* element back down to that same starting
  // height and animate it open. Rows are already there under the cap, so
  // growing the max-height is what reveals them instead of a jump straight
  // to full height.
  const oldScroll = document.getElementById('attemptLogScroll');
  const startH = oldScroll ? oldScroll.getBoundingClientRect().height : 0;

  _attemptLogExpanded = true;
  renderTable();

  const newScroll = document.getElementById('attemptLogScroll');
  if (!newScroll || !startH) return;
  const endH = newScroll.scrollHeight;
  if (endH <= startH) return; // nothing to animate
  // .attempt-log-scroll (css/stats.css) already carries overflow:hidden and
  // a max-height transition for the collapsed state — reuse that same
  // transition here instead of declaring a second one, so growing to full
  // height feels like the same animation, not a different one bolted on.
  newScroll.style.maxHeight = startH + 'px';
  void newScroll.offsetHeight; // force reflow so the next assignment transitions
  requestAnimationFrame(() => { newScroll.style.maxHeight = endH + 'px'; });
  const cleanup = () => {
    newScroll.style.maxHeight = '';
    newScroll.removeEventListener('transitionend', cleanup);
  };
  newScroll.addEventListener('transitionend', cleanup);
  setTimeout(cleanup, 420);
}

// "31:05" for a duration in seconds.
function _fmtLogDuration(sec) {
  if (!sec || sec < 1) return '—';
  const m = Math.floor(sec / 60), sc = Math.floor(sec % 60);
  return `${m}:${String(sc).padStart(2, '0')}`;
}

function renderTable() {
  const wrap = document.getElementById('statsTableWrap');
  const attempts = getFiltered().slice().reverse(); // newest first

  const header = `
    <div class="stats-card-head">
      <h2 class="stats-card-title">Attempt log<span class="sfp-live-dot" id="attemptsSyncDot" title="Synced" style="display:none;"></span></h2>
      <button type="button" class="stats-chip-btn" id="statsExportBtn" onclick="openExportFormatModal()" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"></path><path d="m7 10 5 5 5-5"></path><path d="M5 20h14"></path></svg>Export</button>
    </div>`;

  if (attempts.length === 0) {
    wrap.innerHTML = `<section class="stats-table-section" aria-label="Attempt log">${header}<div class="stats-empty">No attempts match the current filter.</div></section>`;
    if (typeof _setSyncButtonState === 'function') _setSyncButtonState(_attemptsSyncing ? 'syncing' : 'idle');
    if (typeof updateExportButtonState === 'function') updateExportButtonState();
    return;
  }

  const rows = attempts.map(a => {
    const max = a.maxScore || 7;
    const ratio = a.score / max;
    const scoreCls = ratio >= 5 / 7 ? 'is-good' : ratio >= 0.5 ? '' : 'is-low';
    const set = a.mode === 'cumulative' ? `Sets #1–${a.quizNum}` : `Set #${a.quizNum}`;
    const d = new Date(a.date);
    const when = `${a.mode === 'cumulative' ? 'Multi-set' : 'Single'} | ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    // The hash is hex (computeAttemptHash); escaped anyway for the inline handler.
    const hashAttr = a.hash.replace(/'/g, "\\'");
    return `
      <div class="al-row">
        <span class="al-score ${scoreCls}">${a.score}<span class="al-max"> / ${max}</span></span>
        <span class="al-what">
          <span class="al-set"><span class="al-dot" style="background:${quizColor(a.quizNum - 1)}"></span>${set}${lockdownMark(a)}</span>
          <span class="al-when">${when}${a.synced ? '' : ' | <span class="attempt-not-synced">not synced</span>'}</span>
        </span>
        <span class="al-dur">${_fmtLogDuration(a.duration)}</span>
        <span class="al-actions">
          <button type="button" class="stats-chip-btn al-review" onclick="openAttemptReview('${hashAttr}')">Review</button>
          <button type="button" class="al-del" title="Delete attempt" aria-label="Delete attempt" onclick="deleteAttempt('${hashAttr}')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M6 7l1 13h10l1-13"></path><path d="M9 7V4h6v3"></path></svg></button>
        </span>
      </div>`;
  }).join('');

  const needsCollapse = !_attemptLogExpanded && attempts.length > ATTEMPT_LOG_PREVIEW_COUNT;

  wrap.innerHTML = `
    <section class="stats-table-section" aria-label="Attempt log">
      ${header}
      <div class="attempt-log-scroll" id="attemptLogScroll">
        <div class="al-rows">${rows}</div>
        ${needsCollapse ? `
          <div class="attempt-log-fade"></div>
          <button type="button" class="attempt-log-showall-btn" onclick="expandAttemptLog()">Show all ${attempts.length} attempts</button>` : ''}
      </div>
    </section>`;

  // The first rows' real height, plus a peek at the next one under the fade.
  if (needsCollapse) {
    const scrollEl = document.getElementById('attemptLogScroll');
    const rowEls = scrollEl ? scrollEl.querySelectorAll('.al-row') : [];
    let h = 0;
    for (let i = 0; i < Math.min(ATTEMPT_LOG_PREVIEW_COUNT, rowEls.length); i++) h += rowEls[i].getBoundingClientRect().height;
    if (scrollEl && h) scrollEl.style.maxHeight = (h + 40) + 'px';
  }

  if (typeof _setSyncButtonState === 'function') _setSyncButtonState(_attemptsSyncing ? 'syncing' : 'idle');
  if (typeof updateExportButtonState === 'function') updateExportButtonState();
}

// ── All-problems overview ────────────────────────────────────────────────────
// One giant grid per enabled quiz, one pill per problem in that quiz's pool,
// colored by either that problem's LATEST or BEST-EVER recorded score across
// every attempt in history (not just the currently-filtered attempts) — a
// switch above the grid(s) picks which, defaulting to "Last" —
// wrong/partial/correct/never-attempted at a glance.

const PO_MODE_KEY = STORAGE_PREFIX + '_po_mode'; // 'last' | 'best'
let _poMode = localStorage.getItem(PO_MODE_KEY) === 'best' ? 'best' : 'last';

// key: `${quizNum}_${problemId}` → { points, date } of the most recent
// attempt that included that problem. Walks every attempt's own answers
// array (not just quizNum/maxScore) since a cumulative attempt's answers
// can span several quizzes at once.
function _buildLatestProblemScores() {
  const map = new Map();
  loadStats().forEach(a => {
    (a.answers || []).forEach(ans => {
      const key = `${ans.quiz_num}_${ans.problem_id}`;
      const prev = map.get(key);
      if (!prev || new Date(a.date) > new Date(prev.date)) {
        map.set(key, { points: ans.points, date: a.date });
      }
    });
  });
  return map;
}

// Same key shape as _buildLatestProblemScores, but keeps whichever attempt
// scored HIGHEST for that problem, ties broken toward the more recent one
// (so its title still reads as a real attempt rather than an arbitrary pick).
function _buildBestProblemScores() {
  const map = new Map();
  loadStats().forEach(a => {
    (a.answers || []).forEach(ans => {
      const key = `${ans.quiz_num}_${ans.problem_id}`;
      const prev = map.get(key);
      if (!prev || ans.points > prev.points || (ans.points === prev.points && new Date(a.date) > new Date(prev.date))) {
        map.set(key, { points: ans.points, date: a.date });
      }
    });
  });
  return map;
}

// Picks a "round" column count (multiples of 5) instead of whatever exactly
// tiles the container width, per request — so a row reads as 5/10/15/20/25/30
// boxes rather than an arbitrary number that happens to fit.
function _computeProblemsOverviewCols(containerWidthPx) {
  const targetBoxPx = 27; // desired approx width per box, gap included (30 across a laptop, 10 on a phone)
  const step = 5;
  const cols = Math.floor(containerWidthPx / targetBoxPx / step) * step;
  return Math.max(step, cols);
}

function _applyProblemsOverviewCols() {
  document.querySelectorAll('.problems-overview-grid').forEach(grid => {
    grid.style.setProperty('--po-cols', _computeProblemsOverviewCols(grid.clientWidth));
  });
}

// Renders one Last/Best switch instance. Repeated once per quiz card
// (rather than once above all of them) so the control lives inside the
// section it affects — but it's still a single shared setting: flipping
// any instance recolors every card via _recolorProblemsOverview() below,
// which also syncs every other instance's own active/knob state to match.
function _poModeSwitchRowHtml() {
  return `
    <div class="stats-seg po-mode-seg" role="radiogroup" aria-label="Which score">
      <button type="button" role="radio" class="stats-seg-btn" data-po="last" aria-checked="${_poMode === 'last'}" onclick="setPoMode('last')">Last attempt</button>
      <button type="button" role="radio" class="stats-seg-btn" data-po="best" aria-checked="${_poMode === 'best'}" onclick="setPoMode('best')">Best ever</button>
    </div>`;
}
function setPoMode(mode) {
  if (mode === _poMode) return;
  togglePoMode();
}

// Flips the Last/Best switch, persists the choice, and recolors every box
// (plus every switch instance) in place — see _recolorProblemsOverview,
// which patches existing elements' classes rather than rebuilding them, so
// the .score-box background-color transition (css/exam.css) actually has
// something to animate between.
function togglePoMode() {
  _poMode = _poMode === 'best' ? 'last' : 'best';
  localStorage.setItem(PO_MODE_KEY, _poMode);
  _recolorProblemsOverview();
}

// In-place update used by togglePoMode() — never rebuilds the grid, so
// each box's own transition animates from its old color to its new one
// instead of popping straight to it. Also re-syncs every switch instance's
// active label + knob position, since there's one per quiz card now.
function _recolorProblemsOverview() {
  const scores = _poMode === 'best' ? _buildBestProblemScores() : _buildLatestProblemScores();
  document.querySelectorAll('.problems-overview-grid .score-box').forEach(box => {
    const key = `${box.dataset.quiz}_${box.dataset.pid}`;
    const rec = scores.get(key);
    const cls = !rec ? 'score-box-unattempted'
      : rec.points === 1 ? 'score-box-correct'
      : rec.points === 0.9 ? 'score-box-partial'
      : 'score-box-wrong';
    box.classList.remove('score-box-unattempted', 'score-box-correct', 'score-box-partial', 'score-box-wrong');
    box.classList.add(cls);
    box.title = rec
      ? `${box.getAttribute('aria-label') || box.textContent} | ${_poMode === 'best' ? 'best' : 'latest'} attempt: ${rec.points} pt`
      : `${box.getAttribute('aria-label') || box.textContent} | not attempted yet`;
  });
  document.querySelectorAll('.po-mode-seg .stats-seg-btn').forEach(b => {
    b.setAttribute('aria-checked', String(b.dataset.po === _poMode));
  });
}

function renderProblemsOverview() {
  const wrap = document.getElementById('statsProblemsOverviewWrap');
  if (!wrap) return;

  const anyEnabled = QUIZZES.some(q => q.enabled && Array.isArray(q.problems) && q.problems.length > 0);
  if (!anyEnabled) {
    wrap.innerHTML = '';
    return;
  }

  const scores = _poMode === 'best' ? _buildBestProblemScores() : _buildLatestProblemScores();

  // One card for every available set, with the Topics card's sliding
  // "Set 1 | 2 | 3 | 4" switch in its header (setProblemsQuiz): one grid at a
  // time, the others kept hidden, so switching never rebuilds anything.
  const sets = QUIZZES.map((q, i) => ({ q, quizNum: i + 1 }))
    .filter(({ q }) => q.enabled && Array.isArray(q.problems) && q.problems.length > 0);
  const available = sets.map(({ quizNum }) => quizNum);
  const selected = _poSavedQuiz(available);

  // No set badge: the switch in the header already says which set this is.
  const groups = sets.map(({ q, quizNum }) => {
    const boxes = q.problems.map((p) => {
      const pLabel = problemLabel(quizNum, p.id);
      const rec = scores.get(`${quizNum}_${p.id}`);
      const cls = !rec ? 'score-box-unattempted'
        : rec.points === 1 ? 'score-box-correct'
        : rec.points === 0.9 ? 'score-box-partial'
        : 'score-box-wrong';
      const title = rec
        ? `${pLabel} | ${_poMode === 'best' ? 'best' : 'latest'} attempt: ${rec.points} pt`
        : `${pLabel} | not attempted yet`;
      // Opens the problem itself, its solution folded under it
      // (openProblemPage, js/screens/solutions.js). data-quiz/
      // data-pid let _recolorProblemsOverview() find this exact box again
      // without a full rebuild.
      const num = typeof problemNumber === 'function' ? problemNumber(quizNum, p.id) : pLabel;
      return `<span class="score-box ${cls}" title="${title}" role="button" aria-label="${pLabel}" data-quiz="${quizNum}" data-pid="${p.id}" onclick="openProblemPage(${quizNum}, '${p.id}')">${num}</span>`;
    }).join('');

    return `
          <div class="po-group tp-group" data-quiz="${quizNum}"${quizNum === selected ? '' : ' hidden'}>
            <div class="problems-overview-grid">${boxes}</div>
          </div>`;
  }).join('');

  const selIdx = available.indexOf(selected);
  // Every set's count in one cell, only the chosen one visible, so the cell
  // is always as wide as the widest and nothing beside it moves on a switch.
  const counts = sets.map(({ q, quizNum }) => {
    const n = q.problems.reduce((k, p) => k + (scores.has(`${quizNum}_${p.id}`) ? 1 : 0), 0);
    return `<span data-quiz="${quizNum}"${quizNum === selected ? ' class="on"' : ''}>${n}/${q.problems.length}<span class="po-count-word"> attempted</span></span>`;
  }).join('');
  const switchHtml = `
          <div class="tp-switch" id="poSwitch" role="tablist" aria-label="Set"
               style="--tp-n:${available.length};--tp-i:${selIdx};--tp-color:${quizColor(selected - 1)}">
            <span class="tp-switch-pill" aria-hidden="true"></span>
            ${available.map((n) => `<button type="button" role="tab" data-quiz="${n}" aria-selected="${n === selected}" onclick="setProblemsQuiz(${n})">#${n}</button>`).join('')}
          </div>`;

  wrap.innerHTML = `
      <section class="stats-table-section problems-overview-section" aria-label="All problems">
        <div class="stats-card-head">
          <h2 class="stats-card-title">All problems</h2>
          <div class="stats-card-tools">
            ${_poModeSwitchRowHtml()}
            ${switchHtml}
          </div>
          <span class="po-count" id="poCount" hidden>${counts}</span>
        </div>
        <div class="problems-overview-body">
          <div class="problems-overview-legend">
            <span class="po-legend-item"><span class="po-legend-swatch score-box-correct"></span>Correct</span>
            <span class="po-legend-item"><span class="po-legend-swatch score-box-partial"></span>Almost correct</span>
            <span class="po-legend-item"><span class="po-legend-swatch score-box-wrong"></span>Wrong</span>
            <span class="po-legend-item"><span class="po-legend-swatch score-box-unattempted"></span>Not tried</span>
          </div>
          <div class="po-groups" id="poGroups">${groups}</div>
        </div>
      </section>`;
  _applyProblemsOverviewCols();
}

// Which set the Problems card shows, remembered in this browser apart from
// the Topics card's choice.
const PO_QUIZ_KEY = STORAGE_PREFIX + '_po_quiz';
function _poSavedQuiz(available) {
  let n = NaN;
  try { n = parseInt(localStorage.getItem(PO_QUIZ_KEY), 10); } catch (e) { /* ignore */ }
  return available.includes(n) ? n : available[0];
}

// Switches the Problems card in place, like setTopicQuiz: the pill slides,
// the chosen set's grid fades in and the card eases to its height. A hidden
// grid has no width, so its column count is worked out once it shows.
function setProblemsQuiz(quizNum) {
  try { localStorage.setItem(PO_QUIZ_KEY, String(quizNum)); } catch (e) { /* ignore */ }
  const sw = document.getElementById('poSwitch');
  if (!sw) return;
  const btns = Array.from(sw.querySelectorAll('button[data-quiz]'));
  const idx = btns.findIndex((b) => +b.dataset.quiz === quizNum);
  if (idx < 0 || btns[idx].getAttribute('aria-selected') === 'true') return;
  btns.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
  sw.style.setProperty('--tp-i', idx);
  sw.style.setProperty('--tp-color', quizColor(quizNum - 1));
  document.querySelectorAll('#poCount > span').forEach((c) => c.classList.toggle('on', +c.dataset.quiz === quizNum));
  const groupsEl = document.getElementById('poGroups');
  const swap = () => {
    document.querySelectorAll('#poGroups .po-group').forEach((g) => {
      const show = +g.dataset.quiz === quizNum;
      g.hidden = !show;
      if (show) {
        g.classList.remove('tp-enter');
        void g.offsetWidth;                     // restart the fade
        g.classList.add('tp-enter');
      }
    });
    _applyProblemsOverviewCols();
  };
  if (typeof _animateHeightChange === 'function') _animateHeightChange(groupsEl, swap);
  else swap();
}

// ── Adaptive ML card ──────────────────────────────────────────────────────────
// Its own card under Problems: the chance map of one set at a time
// (adaptiveProblemMapHtml, js/exam/adaptive.js), with the same sliding Set switch,
// remembered apart from the other cards. Nothing for a course without a
// model, or sets it has none for.
const AM_QUIZ_KEY = STORAGE_PREFIX + '_am_quiz';

function renderAdaptiveMap() {
  const wrap = document.getElementById('statsAdaptiveMapWrap');
  if (!wrap) return;
  const sets = typeof adaptiveAvailable === 'function'
    ? QUIZZES.map((q, i) => ({ q, quizNum: i + 1 }))
        .filter(({ q, quizNum }) => q.enabled && Array.isArray(q.problems) && q.problems.length && adaptiveAvailable(quizNum))
    : [];
  if (!sets.length) { wrap.innerHTML = ''; return; }
  const available = sets.map(({ quizNum }) => quizNum);
  let selected = NaN;
  try { selected = parseInt(localStorage.getItem(AM_QUIZ_KEY), 10); } catch (e) { /* ignore */ }
  if (!available.includes(selected)) selected = available[0];

  let groups = '';
  try {
    groups = sets.map(({ q, quizNum }) => {
      return `
          <div class="am-group tp-group" data-quiz="${quizNum}"${quizNum === selected ? '' : ' hidden'}>
            ${adaptiveProblemMapHtml(quizNum)}
          </div>`;
    }).join('');
  } catch (e) {
    console.error('Adaptive ML card failed', e);
    wrap.innerHTML = '';
    return;
  }
  const selIdx = available.indexOf(selected);
  wrap.innerHTML = `
      <section class="stats-table-section am-section" aria-label="ML guidance">
        <div class="stats-card-head">
          <h2 class="stats-card-title"><span class="am-title-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4H4v16h3"></path><path d="M17 4h3v16h-3"></path><circle cx="9.5" cy="9.5" r="1.3"></circle><circle cx="14.5" cy="9.5" r="1.3"></circle><circle cx="9.5" cy="14.5" r="1.3"></circle><circle cx="14.5" cy="14.5" r="1.3"></circle></svg></span>ML guidance</h2>
          <div class="tp-switch" id="amSwitch" role="tablist" aria-label="Set"
               style="--tp-n:${available.length};--tp-i:${selIdx};--tp-color:${quizColor(selected - 1)}">
            <span class="tp-switch-pill" aria-hidden="true"></span>
            ${available.map((n) => `<button type="button" role="tab" data-quiz="${n}" aria-selected="${n === selected}" onclick="setAdaptiveMapQuiz(${n})">Set ${n}</button>`).join('')}
          </div>
        </div>
        <div class="am-body"><div id="amGroups">${groups}</div></div>
      </section>`;
}

function setAdaptiveMapQuiz(quizNum) {
  try { localStorage.setItem(AM_QUIZ_KEY, String(quizNum)); } catch (e) { /* ignore */ }
  const sw = document.getElementById('amSwitch');
  if (!sw) return;
  const btns = Array.from(sw.querySelectorAll('button[data-quiz]'));
  const idx = btns.findIndex((b) => +b.dataset.quiz === quizNum);
  if (idx < 0 || btns[idx].getAttribute('aria-selected') === 'true') return;
  btns.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
  sw.style.setProperty('--tp-i', idx);
  sw.style.setProperty('--tp-color', quizColor(quizNum - 1));
  const swap = () => {
    document.querySelectorAll('#amGroups .am-group').forEach((g) => {
      const show = +g.dataset.quiz === quizNum;
      g.hidden = !show;
      if (show) {
        g.classList.remove('tp-enter');
        void g.offsetWidth;
        g.classList.add('tp-enter');
      }
    });
  };
  if (typeof _animateHeightChange === 'function') _animateHeightChange(document.getElementById('amGroups'), swap);
  else swap();
}

// ── Topic performance ─────────────────────────────────────────────────────────
// One card between the Attempt log and the per-quiz problem grids: every
// topic of every available quiz (one group per quiz, with a gap between
// them), each with two thin bars on the same 0–100% scale:
//   top    — AVERAGE: the mean points of every answer given to a problem of
//            that topic, across all attempt history;
//   bottom — BEST: for each problem of the topic answered at least once,
//            its best score; then the mean of those.
// Points are the quiz's own: 1 correct, 0.9 value only, 0 wrong. Like the
// grids below it, it reads all history (loadStats), not the Attempt log's
// filter, so it only covers Random N attempts (Solve Them All isn't
// recorded as attempts). A problem's topic comes from its definition, so a
// retired problem still counts toward its topic.

// `${quizNum}|${topic}` -> { sum, n, best: Map(problemId -> best points) }
function _buildTopicPerformance() {
  const byTopic = new Map();
  loadStats().forEach((a) => {
    (a.answers || []).forEach((ans) => {
      const p = typeof getQuizProblem === 'function' ? getQuizProblem(ans.quiz_num, ans.problem_id) : null;
      if (!p || !p.topic) return;
      const key = `${ans.quiz_num}|${p.topic}`;
      let t = byTopic.get(key);
      if (!t) { t = { sum: 0, n: 0, best: new Map() }; byTopic.set(key, t); }
      const pts = Number(ans.points) || 0;
      t.sum += pts;
      t.n++;
      const prev = t.best.get(ans.problem_id);
      if (prev === undefined || pts > prev) t.best.set(ans.problem_id, pts);
    });
  });
  return byTopic;
}

// Which quiz's topics the card shows: a sliding "Quiz 1 | 2 | 3 | 4" switch
// in its header (available quizzes only), remembered in this browser.
const TP_QUIZ_KEY = STORAGE_PREFIX + '_tp_quiz';
function _tpSavedQuiz(available) {
  let n = NaN;
  try { n = parseInt(localStorage.getItem(TP_QUIZ_KEY), 10); } catch (e) { /* ignore */ }
  return available.includes(n) ? n : available[0];
}

// Switches in place (no rebuild): moves the pill, shows that quiz's group
// with a short fade, and animates the card's height to the new group's
// instead of letting it jump — the same _animateHeightChange the filter
// window uses between its Topic / Number / Type panels (js/exam/exam-filter.js).
function setTopicQuiz(quizNum) {
  try { localStorage.setItem(TP_QUIZ_KEY, String(quizNum)); } catch (e) { /* ignore */ }
  const sw = document.getElementById('tpSwitch');
  if (!sw) return;
  const btns = Array.from(sw.querySelectorAll('button[data-quiz]'));
  const idx = btns.findIndex((b) => +b.dataset.quiz === quizNum);
  if (idx < 0 || btns[idx].getAttribute('aria-selected') === 'true') return;
  btns.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
  sw.style.setProperty('--tp-i', idx);
  sw.style.setProperty('--tp-color', quizColor(quizNum - 1));
  const groupsEl = document.getElementById('tpGroups');
  const swap = () => {
    document.querySelectorAll('#tpGroups .tp-group').forEach((g) => {
      const show = +g.dataset.quiz === quizNum;
      g.hidden = !show;
      if (show) {
        g.classList.remove('tp-enter');
        void g.offsetWidth;                     // restart the fade
        g.classList.add('tp-enter');
      }
    });
  };
  if (typeof _animateHeightChange === 'function') _animateHeightChange(groupsEl, swap);
  else swap();
}

// 95% interval for a topic's average (Wilson score interval, z = 1.96).
// Scores are almost all 0 or 1 (0.9 for value-only), so the average behaves
// like a success rate; unlike "mean ± 1.96·SE", Wilson stays inside 0–100%
// and keeps a sensible width with few answers or an average near 100%.
// Returns [lo, hi] as fractions, or null with no answers.
function _tpWilson(p, n) {
  if (!n) return null;
  const z = 1.96, z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt(Math.max(0, p * (1 - p)) / n + z2 / (4 * n * n));
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function _tpEsc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ── Topic rows (shared by the Stats Topics card and the Random N result
// screen's "Topics in this attempt", js/exam/exam-results.js) ──
const _tpPct = (x) => Math.round(x * 100);

// [lo, hi] drawn as an error bar |———| across the track (average only). A
// tiny SVG stretched over the track: x runs 0–100 (percent), strokes don't
// scale (vector-effect) and snap to whole pixels (crispEdges), so every cap
// is the same width wherever it lands, and one opaque colour means no
// brighter spot where a cap meets the line.
function _tpCiSvg(ci) {
  const lo = (ci[0] * 100).toFixed(2), hi = (ci[1] * 100).toFixed(2);
  return `<svg class="tp-ci" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">` +
    `<path class="tp-ci-line" d="M${lo} 5H${hi}" vector-effect="non-scaling-stroke" shape-rendering="crispEdges"/>` +
    `<path class="tp-ci-cap" d="M${lo} 0V10M${hi} 0V10" vector-effect="non-scaling-stroke" shape-rendering="crispEdges"/>` +
    `</svg>`;
}

// One bar. The average also gets its interval and a small ▼ above the bar
// pointing at the mean, so the mean stays easy to find under the line.
function _tpBar(cls, v, ci) {
  return `<span class="tp-track"><span class="tp-fill ${cls}" style="width:${v === null ? 0 : _tpPct(v)}%"></span>` +
    (ci ? _tpCiSvg(ci) + `<span class="tp-mean" style="left:${(v * 100).toFixed(2)}%" aria-hidden="true"></span>` : '') +
    `</span>`;
}

// One topic row: name | average (+ interval) and best bars | the two N
// (shown on hover) | percentages. t is the topic's _buildTopicPerformance
// entry, or undefined when it has no answers yet. No title tooltips: the
// browser's delayed tooltip covered the bars while reading them, and the
// hover state already shows the percentages, the interval and both N.
function _tpRowHtml(topic, t) {
  const avg = t && t.n ? t.sum / t.n : null;
  const bestVals = t ? [...t.best.values()] : [];
  const best = bestVals.length ? bestVals.reduce((sum, v) => sum + v, 0) / bestVals.length : null;
  const ci = avg !== null ? _tpWilson(avg, t.n) : null;
  return `
          <div class="tp-row">
            <span class="tp-name"><span class="tp-name-text">${_tpEsc(topic)}</span></span>
            <span class="tp-bars">${_tpBar('tp-avg', avg, ci)}${_tpBar('tp-best', best, null)}</span>
            <span class="tp-ns">${avg !== null
              ? `<span><i>N</i> = ${t.n}</span><span><i>N</i> = ${bestVals.length}</span>`
              : '<span></span><span></span>'}</span>
            <span class="tp-vals"><span>${avg === null ? '—' : _tpPct(avg) + '%'}</span><span>${best === null ? '—' : _tpPct(best) + '%'}</span></span>
          </div>`;
}

// Rows for the topics that appeared in one attempt (in the order they first
// appear in it, each once), with the same all-history bars as the Stats
// card — the attempt itself included. '' when none can be resolved.
function topicRowsForAttemptHtml(attempt) {
  if (!attempt) return '';
  const perf = _buildTopicPerformance();
  const seen = new Set();
  const rows = [];
  (attempt.answers || []).forEach((ans) => {
    const quizNum = ans.quiz_num || attempt.quizNum;
    const p = typeof getQuizProblem === 'function' ? getQuizProblem(quizNum, ans.problem_id) : null;
    if (!p || !p.topic) return;
    const key = `${quizNum}|${p.topic}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(_tpRowHtml(p.topic, perf.get(key)));
  });
  return rows.join('');
}

// The same topics as data, for the results of a practice exam
// (renderAttemptTopicsMini, js/exam/exam-results.js): each topic of the attempt
// once, its average and best over all attempts (0..1, null with none), and
// how this attempt went in it: 'correct' (all right), 'wrong' (none right)
// or 'partial'.
function attemptTopicRows(attempt) {
  if (!attempt) return [];
  const perf = _buildTopicPerformance();
  const rows = new Map();
  (attempt.answers || []).forEach((ans) => {
    const quizNum = ans.quiz_num || attempt.quizNum;
    const p = typeof getQuizProblem === 'function' ? getQuizProblem(quizNum, ans.problem_id) : null;
    if (!p || !p.topic) return;
    const key = `${quizNum}|${p.topic}`;
    let r = rows.get(key);
    if (!r) {
      const t = perf.get(key);
      const bestVals = t ? [...t.best.values()] : [];
      r = {
        topic: p.topic,
        avg: t && t.n ? t.sum / t.n : null,
        best: bestVals.length ? bestVals.reduce((a, v) => a + v, 0) / bestVals.length : null,
        pts: [],
      };
      rows.set(key, r);
    }
    r.pts.push(Number(ans.points) || 0);
  });
  return [...rows.values()].map((r) => ({
    topic: r.topic, avg: r.avg, best: r.best,
    mark: r.pts.every(v => v === 1) ? 'correct' : r.pts.every(v => v < 0.9) ? 'wrong' : 'partial',
  }));
}

// The same legend as the Stats card's header.
const TP_LEGEND_HTML = '<span class="tp-legend"><span class="tp-key tp-avg"></span>average<span class="tp-key tp-key-ci"></span>95% interval<span class="tp-key tp-best"></span>best</span>';

// The Stats card's row (the redesign): the average as a bar, the best as a
// tick on it, both as percentages at the end.
const TP_LEGEND_RD_HTML = '<span class="tp-legend-rd"><span><i class="tp-key-bar"></i>Average</span><span><i class="tp-key-tick"></i>Best</span></span>';
function _tpRowRdHtml(topic, t) {
  const avg = t && t.n ? t.sum / t.n : null;
  const bestVals = t ? [...t.best.values()] : [];
  const best = bestVals.length ? bestVals.reduce((sum, v) => sum + v, 0) / bestVals.length : null;
  return `
          <div class="tp-row-rd">
            <span class="tp-rd-name">${_tpEsc(topic)}</span>
            <span class="tp-rd-track">${avg === null ? '' : `<span class="tp-rd-fill" style="width:${_tpPct(avg)}%"></span>`}${best === null ? '' : `<span class="tp-rd-best" style="left:${_tpPct(best)}%"></span>`}</span>
            <span class="tp-rd-vals"><span>${avg === null ? '—' : _tpPct(avg) + '%'}</span> | ${best === null ? '—' : _tpPct(best) + '%'}</span>
          </div>`;
}

function renderTopicPerformance() {
  const wrap = document.getElementById('statsTopicsWrap');
  if (!wrap) return;
  const quizzes = QUIZZES
    .map((q, i) => ({ q, quizNum: i + 1 }))
    .filter(({ q }) => q.enabled && Array.isArray(q.problems) && q.problems.length > 0);
  if (!quizzes.length) { wrap.innerHTML = ''; return; }

  const perf = _buildTopicPerformance();
  const available = quizzes.map(({ quizNum }) => quizNum);
  const selected = _tpSavedQuiz(available);

  const groups = quizzes.map(({ q, quizNum }) => {
    // Topics in the order they first appear among the quiz's active problems.
    const topics = [];
    q.problems.forEach((pr) => { if (pr.topic && !topics.includes(pr.topic)) topics.push(pr.topic); });
    const rows = topics.map((topic) => _tpRowRdHtml(topic, perf.get(`${quizNum}|${topic}`))).join('');

    // No set badge: the switch in the header already says which set this is.
    return `
        <div class="tp-group" data-quiz="${quizNum}"${quizNum === selected ? '' : ' hidden'}>
          ${rows}
        </div>`;
  }).join('');

  const selIdx = available.indexOf(selected);
  const switchHtml = `
          <div class="tp-switch" id="tpSwitch" role="tablist" aria-label="Quiz"
               style="--tp-n:${available.length};--tp-i:${selIdx};--tp-color:${quizColor(selected - 1)}">
            <span class="tp-switch-pill" aria-hidden="true"></span>
            ${available.map((n) => `<button type="button" role="tab" data-quiz="${n}" aria-selected="${n === selected}" onclick="setTopicQuiz(${n})">Set ${n}</button>`).join('')}
          </div>`;

  wrap.innerHTML = `
      <section class="stats-table-section tp-section" aria-label="Topics">
        <div class="stats-card-head">
          <h2 class="stats-card-title">Topics</h2>
          <div class="stats-card-tools">
            ${TP_LEGEND_RD_HTML}
            ${switchHtml}
          </div>
        </div>
        <div class="tp-body">
          <div class="tp-groups" id="tpGroups">${groups}</div>
        </div>
      </section>`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtDuration(sec) {
  if (!sec || sec < 1) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2,'0')}s` : `${s}s`;
}

// ── Forum & site stats panel ─────────────────────────────────────────────────
// Three rows: (1) identity — my avatar/nickname/join date, with a gear
// dropdown to claim/rename, view my PIN, or exit this device; (2) "my ___"
// numbers — my forum messages, my
// quizzes taken; (3) "everybody" numbers, each as its own tally-counter
// dial — total forum participants, total visits, total quizzes taken by
// everyone. Every number here refreshes together (pollStatsPanel below,
// three RPCs in one Promise.allSettled batch) whenever js/forum/forum-live.js's or
// js/account/attempts-sync.js's Realtime channel pings ('forum-data-changed'/
// 'attempts-data-changed', see startStatsPanelPolling below) — plus a slow
// 45s fallback tick as a safety net (these RPCs aren't table reads, so
// there's no single table this screen can subscribe to Realtime on
// directly the way js/forum/forum-live.js does; it piggybacks on those two other
// already-open channels instead of opening one of its own) —
// get_stats_panel covers the first two dials' values plus the "my
// messages"/join-date text, get_total_quiz_attempts covers the third dial,
// and get_my_total_quiz_attempts covers "my quizzes taken". The latter two
// both need superbase/migrations/008_quiz_attempts_persistent_counters.sql
// run once in the Supabase SQL editor — they read persistent, increment-
// only counters (bumped by a DB trigger on genuine attempt INSERT, never
// decremented), not live counts, specifically so deleting an attempt from
// the log doesn't silently reduce either number.
// Runs only while this screen is actually open (started/stopped in
// openStatsScreen/closeStatsScreen above), paused while the tab is
// backgrounded (visibilitychange below) or the screen has been idle 5+
// minutes (isStatsIdle()). The panel's own avatar is loaded once per
// screen-open instead (loadSfpAvatar below), via get_author_stats — it
// doesn't need a 5s refresh since it essentially never changes mid-session
// (only a rename re-seeds it, which already calls renderSfpIdentity again).
// The fallback interval is site-version.json's "poll.stats" (js/core/site-config.js), 45 s by default.
let _statsPanelPollTimer = null;
let _statsPanelLastPollAt = 0;           // when pollStatsPanel() last ran, whatever triggered it

async function loadStatsPanel() {
  const nickname = (typeof getForumNickname === 'function') ? getForumNickname() : '';
  renderSfpIdentity(nickname);
  // Draw all three dials as placeholders immediately, rather than leaving
  // them as blank/uninitialized <svg> tags (the HTML gives them no
  // fallback markup) until the first pollStatsPanel() below actually
  // resolves — which can visibly lag behind the rest of the panel opening,
  // especially before js/forum/forum-account.js (tier 2) has even finished loading.
  ['sfpMyMessages', 'sfpMyQuizzes', 'sfpDialParticipants', 'sfpDialVisits', 'sfpDialQuizzes'].forEach(id => renderTallyDial(id, null));
  await pollStatsPanel();
}

// ── Easter egg: a game character for visitors who aren't registered ──
// Instead of a plain "?", the Stats avatar of a visitor without a nickname is
// one of four characters drawn as vector pixel art (9×9 cells, inline SVG).
// Each browser gets one at random the first time and keeps it (localStorage),
// so it stays theirs until they register and their real identicon takes its
// place. Hovering it shows a line about it.
const GUEST_FAN_AVATAR_KEY = STORAGE_PREFIX + '-guest-fan-avatar';
// Not the project's own work and not under the AGPL: fan drawings of Sans and
// Papyrus (Undertale, © Toby Fox) and the Knight (Hollow Knight, © Team
// Cherry). Credited on the Copyright screen (html/screens/license.html, "Fan Avatars") and
// in the README's licensing section; to be removed if the rights holders ask.
// px: one string per row, '.' empty, every other letter a colour from c.
const GUEST_FAN_AVATARS = [
  { name: 'Sans', hover: '* you feel like you\'re gonna have a bad time.',
    c: { w: '#FFFFFF', k: '#16181F', c: '#2FD4F0', l: '#C8F7FF', b: '#1E78D0', s: '#9ED8FF' },
    px: ['..wwwww..', '.wwwwwww.', 'wkkwwwclw', 'wkkwwwccw', 'wwwwkwwww', 'kwwwwwwwk', 'wkwkwkwkw', '.kkkkkkk.', 'bsswwwssb'] },
  { name: 'Papyrus', hover: 'NYEH HEH HEH! THE GREAT PAPYRUS GUARDS YOUR STATS!',
    c: { w: '#FFFFFF', k: '#16181F', r: '#D7262E' },
    px: ['..wwwww..', '.wwwwwww.', '.wkwwwkw.', '.wkwwwkw.', '.wwwkwww.', '.wwwwwww.', '.wkwkwkw.', 'rrrrrrrrr', 'rr.www.rr'] },
  { name: 'The Knight', hover: 'The Knight is quietly exploring your stats',
    c: { w: '#F4F4F2', k: '#16181F', c: '#3B4A7A', d: '#27324F' },
    px: ['.w.....w.', '.w.....w.', '.ww...ww.', '..wwwww..', '.wkkwkkw.', '.wkkwkkw.', '.wwkwkww.', 'ccwwwwwcc', 'dcccccccd'] },
  { name: 'The Knight (red cloak)', hover: 'The Knight found a red cloak somewhere in Hallownest',
    c: { w: '#F4F4F2', k: '#16181F', c: '#B3262E', d: '#7A1420' },
    px: ['.w.....w.', '.w.....w.', '.ww...ww.', '..wwwww..', '.wkkwkkw.', '.wkkwkkw.', '.wwkwkww.', 'ccwwwwwcc', 'dcccccccd'] },
];

// This browser's character: the one it was given, or a random one now.
function guestFanAvatar() {
  let name = null;
  try { name = localStorage.getItem(GUEST_FAN_AVATAR_KEY); } catch (e) { /* storage off: a new one each time */ }
  let p = GUEST_FAN_AVATARS.find((x) => x.name === name);
  if (!p) {
    p = GUEST_FAN_AVATARS[Math.floor(Math.random() * GUEST_FAN_AVATARS.length)];
    try { localStorage.setItem(GUEST_FAN_AVATAR_KEY, p.name); } catch (e) { /* kept for this page only */ }
  }
  return p;
}

// Same box as a forum identicon (forumUserAvatarEl, js/forum/forum-avatars.js). Each row's
// runs of one colour become a single rect, so the SVG stays small.
function guestFanAvatarEl() {
  const p = guestFanAvatar();
  const n = p.px.length;
  let rects = '';
  p.px.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const ch = row[x];
      let w = 1;
      while (row[x + w] === ch) w++;
      if (ch !== '.') rects += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${p.c[ch]}"/>`;
      x += w;
    }
  });
  const wrap = document.createElement('div');
  wrap.className = 'forum-message-avatar forum-message-avatar-user guest-fan-avatar';
  wrap.title = p.hover;
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', p.name);
  wrap.innerHTML = `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
  return wrap;
}

// My claimed nickname + identicon avatar, next to "My date of join" — same
// avatar/name pairing the forum's own mention-profile popup shows
// (forumUserAvatarEl/forumInitialsAvatarEl, js/forum/forum-avatars.js), just reused here
// so this panel visually confirms "this is you" at a glance.
function renderSfpIdentity(nickname) {
  const nameEl     = document.getElementById('sfpNickname');
  const avatarEl   = document.getElementById('sfpAvatar');
  const gsItem     = document.getElementById('sfpSettingsGettingStartedItem');
  const changeItem = document.getElementById('sfpSettingsChangeItem');
  const pinItem    = document.getElementById('sfpSettingsPinItem');
  const exitItem   = document.getElementById('sfpSettingsExitItem');
  const deleteItem = document.getElementById('sfpSettingsDeleteItem');
  if (!nameEl || !avatarEl) return;

  // Made offline, not registered yet (js/account/offline-account.js): its name and
  // PIN, and Change nickname (renames it before it syncs), but no Exit,
  // which is a server-side unlink.
  const pending = !nickname && typeof getPendingAccount === 'function' ? getPendingAccount() : null;
  if (pending) {
    if (gsItem)     gsItem.style.display     = 'none';
    if (changeItem) changeItem.style.display = '';
    if (pinItem)    pinItem.style.display    = '';
    if (exitItem)   exitItem.style.display   = 'none';
    if (deleteItem) deleteItem.style.display = 'none';
    avatarEl.innerHTML = '';
    nameEl.textContent = pending.nickname;
    const joinedEl = document.getElementById('sfpJoinedAt');
    if (joinedEl) joinedEl.textContent = pending.conflict ? 'Needs a new name' : 'Registers when the database is back';
    loadSfpAvatar(pending.nickname, avatarEl);
    return;
  }

  // Nothing claimed yet: the gear menu collapses down to just "Getting
  // started" (openSfpGettingStarted below) instead of offering
  // Change/PIN/Exit, which don't mean anything without an identity yet.
  // Once claimed, it flips back to the normal three-item menu.
  if (gsItem)     gsItem.style.display     = nickname ? 'none' : '';
  if (changeItem) changeItem.style.display = nickname ? '' : 'none';
  if (pinItem)    pinItem.style.display    = nickname ? '' : 'none';
  if (exitItem)   exitItem.style.display   = nickname ? '' : 'none';
  if (deleteItem) deleteItem.style.display = nickname ? '' : 'none';

  avatarEl.innerHTML = '';
  if (!nickname) {
    nameEl.textContent = 'Not registered yet';
    avatarEl.appendChild(guestFanAvatarEl());
    return;
  }
  nameEl.textContent = nickname;
  loadSfpAvatar(nickname, avatarEl);
}

// "Getting started" item in the settings gear dropdown — shown only while
// unregistered (see renderSfpIdentity above). Reuses the same Getting Started
// screen the main Start button shows a brand-new device
// (openGettingStartedModal, js/forum/forum-account.js), except on success it refreshes this
// panel instead of launching a quiz.
function openSfpGettingStarted() {
  if (typeof openGettingStartedModal !== 'function') return;
  const done = () => {
    renderSfpIdentity((typeof getForumNickname === 'function') ? getForumNickname() : '');
    if (typeof pollStatsPanel === 'function') pollStatsPanel();
  };
  // With the database offline, offlineAccountGate (js/account/offline-account.js)
  // opens the offline version of the same screen.
  if (typeof offlineAccountGate === 'function') offlineAccountGate(done, { quiz: false });
  else openGettingStartedModal(done);
}

// ── Settings gear dropdown (Change nickname / Your PIN / Exit) ──────────────
// Closes on a click outside it.
function toggleSfpSettingsMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('sfpSettingsMenu');
  if (!menu) return;
  menu.classList.toggle('open');
}
function closeSfpSettingsMenu() {
  document.getElementById('sfpSettingsMenu')?.classList.remove('open');
}
document.addEventListener('click', (e) => {
  const menu = document.getElementById('sfpSettingsMenu');
  if (menu && menu.classList.contains('open') && !menu.contains(e.target) && e.target.id !== 'sfpSettingsBtn') closeSfpSettingsMenu();
});

// One identity refresh (refreshForumIdentityUI, js/forum/forum-account.js) paints this
// same avatar into the composer bar, this panel and the landing badge at
// once, and each used to send its own get_author_stats request. They now
// share one lookup per nickname for a minute. Promise.resolve matters: the
// supabase-js query is a lazy thenable that re-sends on every await, so
// the builder itself can't be shared. A failed lookup is dropped at once,
// so the next paint retries instead of reusing the failure.
const SFP_AVATAR_LOOKUP_TTL_MS = 60 * 1000;
const _sfpAvatarLookups = new Map();   // nickname -> { at, promise }

function _sfpAvatarLookup(client, nickname) {
  const hit = _sfpAvatarLookups.get(nickname);
  if (hit && Date.now() - hit.at < SFP_AVATAR_LOOKUP_TTL_MS) return hit.promise;
  const promise = Promise.resolve(client.rpc('get_author_stats', { p_author_name: nickname }));
  _sfpAvatarLookups.set(nickname, { at: Date.now(), promise });
  promise.then(
    (res) => { if (!res || res.error) _sfpAvatarLookups.delete(nickname); },
    () => _sfpAvatarLookups.delete(nickname),
  );
  return promise;
}

async function loadSfpAvatar(nickname, avatarEl) {
  // Local-first: paint whatever we already have (cache, or the plain
  // letter) immediately and synchronously — no network round-trip stands
  // between opening this panel and *something* showing up, which matters
  // most exactly when offline (previously this awaited the DB call first,
  // so an unreachable network meant 5-6s of blank avatar before the
  // fallback chain even started). The DB is then checked in the
  // background purely to keep the cache fresh: if it agrees with what's
  // already on screen, nothing changes; if it disagrees (or we had
  // nothing cached), the real one quietly substitutes in.
  const cached = (typeof getCachedAvatarSvg === 'function') ? getCachedAvatarSvg(nickname) : null;

  avatarEl.innerHTML = '';
  if (cached && typeof forumUserAvatarEl === 'function') {
    avatarEl.appendChild(forumUserAvatarEl(cached, nickname));
  } else if (typeof forumInitialsAvatarEl === 'function') {
    avatarEl.appendChild(forumInitialsAvatarEl(nickname));
  }

  // Live DiceBear fetch + plain-letter fallback, used both when there's no
  // DB client and when the DB lookup itself comes back empty/erroring.
  // Only actually touches the DOM if it produces something different from
  // what's already shown (i.e. we started from nothing/initials) — if we
  // already painted a cached identicon above, this is skipped entirely.
  const fallbackIfNeeded = async () => {
    if (cached) return; // already showing the real thing, nothing to improve on
    if (typeof forumResolveAvatarEl === 'function') {
      avatarEl.innerHTML = '';
      avatarEl.appendChild(await forumResolveAvatarEl(nickname));
    }
  };

  const client = (typeof getForumClient === 'function') ? getForumClient() : null;
  if (!client) { await fallbackIfNeeded(); return; }

  try {
    const { data, error } = await _sfpAvatarLookup(client, nickname);
    if (error) throw error;
    const row = data && data[0];
    if (row && row.avatar_svg) {
      if (row.avatar_svg !== cached) {
        // DB has something different (or we had nothing cached) — substitute.
        avatarEl.innerHTML = '';
        if (typeof forumUserAvatarEl === 'function') avatarEl.appendChild(forumUserAvatarEl(row.avatar_svg, nickname));
        if (typeof setCachedAvatarSvg === 'function') setCachedAvatarSvg(nickname, row.avatar_svg);
      }
      // else: identical to what's already on screen — leave it alone.
    } else {
      // DB genuinely has no avatar_svg for this name — could be a real
      // unclaimed/pre-avatar identity, or a stale/incorrect row. Only
      // reach for the live DiceBear/initials fallback if we didn't already
      // have a cached identicon painted.
      await fallbackIfNeeded();
    }
  } catch (e) {
    console.error('Forum & Site avatar load error:', e);
    // DB unreachable — the cached/initials avatar painted at the top is
    // already on screen, so just try to improve on it if it was initials.
    await fallbackIfNeeded();
  }
}

// "Change nickname" item in the settings gear dropdown (html/screens/stats.html,
// #sfpSettingsMenu). Picks the right claim-modal mode depending on whether
// this device already has a claimed identity — 'rename' if so (server
// still requires the PIN even though this device is already linked, see
// the 'rename' mode's own comment in js/forum/forum-account.js), 'create' if nothing's
// claimed yet at all, same as any other first-claim entry point in the app.
function openSfpNicknameEditor() {
  if (typeof openForumClaimModal !== 'function') return;
  const current = (typeof getForumNickname === 'function') ? getForumNickname() : '';
  // Not registered yet: rename the pending account (js/account/offline-account.js).
  if (!current && typeof getPendingAccount === 'function' && getPendingAccount()) {
    openOfflineRenameModal({ onDone: () => renderSfpIdentity('') });
    return;
  }
  const onSuccess = () => {
    renderSfpIdentity((typeof getForumNickname === 'function') ? getForumNickname() : '');
    // A claim/rename/switch changes which identity this device resolves
    // to server-side, which every number in this panel (joined_at,
    // my_total_messages, my_total_quizzes) is keyed on — without this,
    // they stay frozen at whatever the last periodic poll fetched (under
    // the OLD identity, if this was a switch) until that poll's own
    // interval happens to fire next.
    if (typeof pollStatsPanel === 'function') pollStatsPanel();
  };
  if (current) {
    openForumClaimModal('rename', current, onSuccess);
  } else {
    openForumClaimModal('create', '', onSuccess);
  }
}

// "My total quizzes taken" — a persistent, increment-only counter
// (identities.total_quiz_attempts_ever, superbase/migrations/
// 008_quiz_attempts_persistent_counters.sql), NOT loadStats().length. It
// used to be the local count, which meant deleting an attempt silently
// decremented this number — the counter is bumped server-side by a trigger
// on genuine INSERT only, with no matching decrement on DELETE, so it stays
// "how many times a quiz was ever completed" regardless of what's since
// been deleted from the log. Fetched inline in pollStatsPanel's
// Promise.allSettled batch below, alongside the other two RPCs, rather than
// as its own separate function/call — one fewer thing to keep in sync with
// this poll's shared "ok" success flag and the live dot's state.

async function pollStatsPanel() {
  const client = (typeof getForumClient === 'function') ? getForumClient() : null;
  const dot = document.getElementById('sfpLiveDot');
  if (!client) return;
  _statsPanelLastPollAt = Date.now();

  if (dot) dot.style.display = '';
  if (typeof _settleLiveDot === 'function') _settleLiveDot(dot, 'syncing', 'Refreshing…');

  const [panelResult, totalQuizzesResult, myQuizzesResult] = await Promise.allSettled([
    client.rpc('get_stats_panel', { p_device_id: getForumDeviceId() }),
    client.rpc('get_total_quiz_attempts'),
    client.rpc('get_my_total_quiz_attempts', { p_device_id: getForumDeviceId() }),
  ]);

  let ok = true;

  if (panelResult.status === 'fulfilled' && !panelResult.value.error && panelResult.value.data && panelResult.value.data[0]) {
    const row = panelResult.value.data[0];

    const joinedEl = document.getElementById('sfpJoinedAt');
    if (joinedEl) {
      joinedEl.textContent = row.joined_at ? `Joined ${formatForumTime(row.joined_at)}` : 'Not registered yet';
    }
    const myMsgs = row.my_total_messages;
    if (myMsgs === null || myMsgs === undefined) { _statsNumRemember('sfpMyMessages', null); renderTallyDial('sfpMyMessages', null); }
    else renderTallyDial('sfpMyMessages', Number(myMsgs));

    renderTallyDial('sfpDialParticipants', Number(row.total_participants || 0));
    renderTallyDial('sfpDialVisits', Number(row.total_visits || 0));
  } else {
    console.error('Stats panel poll error:', panelResult.status === 'rejected' ? panelResult.reason : panelResult.value.error);
    ok = false;
  }

  if (totalQuizzesResult.status === 'fulfilled' && !totalQuizzesResult.value.error) {
    renderTallyDial('sfpDialQuizzes', Number(totalQuizzesResult.value.data || 0));
  } else {
    // Most likely cause: superbase/migrations/008_quiz_attempts_persistent_counters.sql
    // hasn't been run yet on this Supabase project — logged once per poll
    // rather than surfaced as its own separate UI state, since the shared
    // live dot below already communicates "something didn't refresh".
    console.error('Total quiz attempts poll error:', totalQuizzesResult.status === 'rejected' ? totalQuizzesResult.reason : totalQuizzesResult.value.error);
    ok = false;
  }

  const myQuizzesEl = document.getElementById('sfpMyQuizzes');
  const hasIdentity = (typeof getForumNickname === 'function') && !!getForumNickname();
  if (!hasIdentity) {
    // No identity yet — "my quizzes taken" doesn't mean anything without
    // one (the RPC below is keyed by device_id, so it'd otherwise show a
    // plain 0 instead of matching "my total messages"'s "—" above).
    if (myQuizzesEl) { _statsNumRemember('sfpMyQuizzes', null); renderTallyDial('sfpMyQuizzes', null); }
  } else if (myQuizzesResult.status === 'fulfilled' && !myQuizzesResult.value.error) {
    renderTallyDial('sfpMyQuizzes', Number(myQuizzesResult.value.data || 0));
  } else {
    console.error('My total quiz attempts poll error:', myQuizzesResult.status === 'rejected' ? myQuizzesResult.reason : myQuizzesResult.value.error);
    ok = false;
  }

  if (typeof _settleLiveDot === 'function') {
    if (ok) _settleLiveDot(dot, 'ok', 'Synced');
    else _settleLiveDot(dot, 'error', await dbFailureText("Connection lost: waiting for network"));
  }
}

function startStatsPanelPolling() {
  stopStatsPanelPolling();
  document.addEventListener('forum-data-changed', _statsPanelReactiveHandler);
  document.addEventListener('attempts-data-changed', _statsPanelReactiveHandler);
  _ensureSiteVisitsRealtime();
  // Realtime (the listeners above) handles the normal case now — this
  // interval is just a safety net for a missed ping, so it can be far
  // slower than the old blind 5s poll.
  _statsPanelPollTimer = startSitePoll('stats', () => {
    if (document.hidden) return;
    if (typeof isStatsIdle === 'function' && isStatsIdle()) return;
    if (!sitePollDue('stats', _statsPanelLastPollAt)) return; // refreshed since by a ping or tab return
    pollStatsPanel();
  });
}

// ── total_visits' Realtime channel ──────────────────────────────────────
// site_visits isn't tied to any one identity/device (see migration
// 006_site_visits_realtime_broadcast.sql), so unlike attempts/solve-all
// this is one shared, unscoped channel — no per-identity key, and no self-
// echo risk to guard against, since pollStatsPanel() only reads, it never
// writes in response to this ping. Only open while this screen is (see
// stop below), same as the panel's own poll timer.
let _siteVisitsRealtimeChannel = null;

function _ensureSiteVisitsRealtime() {
  if (_siteVisitsRealtimeChannel || siteOff('realtime')) return;
  const client = (typeof getForumClient === 'function') ? getForumClient() : null;
  if (!client) return;
  _siteVisitsRealtimeChannel = client
    .channel('site-visits')
    .on('broadcast', { event: 'changed' }, _statsPanelReactiveHandler)
    .subscribe();
}

function _teardownSiteVisitsRealtime() {
  if (_siteVisitsRealtimeChannel) {
    const client = (typeof getForumClient === 'function') ? getForumClient() : null;
    if (client) client.removeChannel(_siteVisitsRealtimeChannel);
  }
  _siteVisitsRealtimeChannel = null;
}

function _statsPanelReactiveHandler() {
  if (document.hidden) return;
  if (typeof isStatsIdle === 'function' && isStatsIdle()) return;
  pollStatsPanel();
}

function stopStatsPanelPolling() {
  _statsPanelPollTimer = stopSitePoll(_statsPanelPollTimer);
  document.removeEventListener('forum-data-changed', _statsPanelReactiveHandler);
  document.removeEventListener('attempts-data-changed', _statsPanelReactiveHandler);
  _teardownSiteVisitsRealtime();
}

// Coming back to the tab refreshes only if the panel was last refreshed
// longer ago than the fallback interval; Realtime keeps delivering while
// the tab is hidden, and refreshing on every switch cost three RPCs each.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && _statsPanelPollTimer
      && Date.now() - _statsPanelLastPollAt >= sitePollMs('stats')) pollStatsPanel();
});

// Realtime switched off or back on in site-version.json (js/core/site-config.js),
// while the panel is open.
document.addEventListener('site-config-changed', (e) => {
  if (e.detail.after.off.includes('realtime')) _teardownSiteVisitsRealtime();
  else if (_statsPanelPollTimer) _ensureSiteVisitsRealtime();
});

// One of the site-wide counts in its tile ("52,310"), or — while there is
// no data yet.
// ── The five number tiles ──
// Opening Stats used to reset them to '—' and then snap to the numbers a
// moment later. Now the last numbers this device saw show at once (the two
// "My …" ones only for the same nickname); a fresh number that differs
// counts over from the old one with the accent pulse, one that is the same
// changes nothing, and the very first number ever (nothing remembered)
// fades in over the '—'.
const STATS_NUMS_KEY = STORAGE_PREFIX + '-stats-nums';
const STATS_MY_TILES = new Set(['sfpMyMessages', 'sfpMyQuizzes']);
let _statsNumsSaved = null;
function _statsNums() {
  if (!_statsNumsSaved) {
    try { _statsNumsSaved = JSON.parse(localStorage.getItem(STATS_NUMS_KEY) || '{}') || {}; } catch (e) { _statsNumsSaved = {}; }
  }
  return _statsNumsSaved;
}
function _statsNumOwner(id) {
  return STATS_MY_TILES.has(id) ? ((typeof getForumNickname === 'function' && getForumNickname()) || '') : '*';
}
function _statsNumRemembered(id) {
  const e = _statsNums()[id];
  return e && e.owner === _statsNumOwner(id) && Number.isFinite(e.v) ? e.v : null;
}
function _statsNumRemember(id, v) {
  const all = _statsNums();
  if (v === null) delete all[id]; else all[id] = { v, owner: _statsNumOwner(id) };
  try { localStorage.setItem(STATS_NUMS_KEY, JSON.stringify(all)); } catch (e) { /* not remembered */ }
}
function _statsNumText(v) { return v === null ? '—' : v.toLocaleString('en-US'); }
function _statsNoMotion() {
  return document.documentElement.classList.contains('settings-reduce-motion') ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function _replayClass(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// value: a number, or null for "not known yet" (opening the screen), which
// shows the remembered number if there is one.
function renderTallyDial(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  if (value === null || value === undefined) {
    cancelAnimationFrame(el._countFrame);
    const kept = _statsNumRemembered(id);
    el.textContent = _statsNumText(kept);
    if (kept === null) delete el.dataset.n; else el.dataset.n = String(kept);
    return;
  }
  const to = Math.max(0, Math.floor(Number(value) || 0));
  const from = el.dataset.n !== undefined ? Number(el.dataset.n) : null;
  el.dataset.n = String(to);
  _statsNumRemember(id, to);
  if (from === to) { el.textContent = _statsNumText(to); return; }
  cancelAnimationFrame(el._countFrame);
  if (_statsNoMotion()) { el.textContent = _statsNumText(to); return; }
  if (from === null) {
    // First number ever: '—' fades into it.
    el.textContent = _statsNumText(to);
    _replayClass(el, 'rd-num-in');
    return;
  }
  // Counts over from the old number (ease-out, longer for bigger jumps but
  // never past 0.9 s), with the accent pulse.
  _replayClass(el, 'rd-num-pulse');
  const dur = Math.min(900, 350 + 120 * Math.log10(1 + Math.abs(to - from)));
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.max(0, Math.min(1, (now - t0) / dur)); // a frame's time can predate t0
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = _statsNumText(Math.round(from + (to - from) * e));
    if (k < 1) el._countFrame = requestAnimationFrame(step);
  };
  el._countFrame = requestAnimationFrame(step);
}

// ── Redraw chart / re-flow problems overview on resize ──────────────────────
window.addEventListener('resize', () => {
  if (document.getElementById('statsScreen').classList.contains('visible')) {
    drawChart();
    _applyProblemsOverviewCols();
  }
});

window.addEventListener('DOMContentLoaded', () => {
  initChartTooltip();
  // Only for a theme switch: other classes on <body> come and go often.
  // (light/dark, or a design theme on <html>).
  const look = () => document.body.classList.contains('light') + '|' + document.documentElement.getAttribute('data-rd-theme');
  let was = look();
  const onLook = () => {
    const now = look();
    if (now === was) return;
    was = now;
    const st = document.getElementById('statsScreen');
    if (st && st.classList.contains('visible')) renderStats();
  };
  new MutationObserver(onLook).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(onLook).observe(document.documentElement, { attributes: true, attributeFilter: ['data-rd-theme'] });
});
