// A practice exam: drawing the problems (newQuiz), showing their cards (render)
// and checking the answers (checkAll). After that the page is in
// js/exam/exam-results.js.

function pickRandom(arr, n) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

// Keys (mathCacheKeyFor-style, q<quiz>_<id>) of the problems the previous
// newQuiz() draw showed. Captured at draw time rather than re-derived from
// `quiz` later, since a single-mode problem's key depends on
// selectedQuizNum, which may have changed since.
let _lastDrawnKeys = new Set();

// pickRandom(), but skipping problems the previous attempt just showed
// whenever the pool has enough others to fill all n slots. When it doesn't,
// every unseen problem goes in and only the shortfall is topped up from the
// just-shown ones. Plain pickRandom() with Settings > Study > "Avoid repeat
// problems" off.
function pickRandomAvoidingLast(arr, n) {
  if (typeof getSetting === 'function' && getSetting('study', 'avoidRepeatProblems') === false) return pickRandom(arr, n);
  const fresh = [], recent = [];
  arr.forEach(p => (_lastDrawnKeys.has(mathCacheKeyFor(p)) ? recent : fresh).push(p));
  const pick = pickRandom(fresh, n);
  return pick.length >= n ? pick : pick.concat(pickRandom(recent, n - pick.length));
}

// Whether the draw on screen came from Adaptive ML (set in newQuiz).
let _lastDrawAdaptive = false;
// After an Adaptive ML attempt is checked: the next draw, already picked by
// the score panel's forecast (_renderAdaptiveForecast), for newQuiz to use.
let _adaptivePlan = null;
// Set by checkAll when the forecast is still to be shown for this attempt.
let _adaptiveForecastDue = false;

function newQuiz() {
  // The filter settings this draw uses: the panel compares against them to
  // show changes that are not applied yet (_syncFilterPending).
  _drawFilterSigs = _filterSignatures();
  // A fresh draw should reflect any attempt just recorded (checkAll()) —
  // e.g. a "Not attempted" Type-filter pool shrinking now that the
  // previous round's problems have a status. Cheap: just clears the cache,
  // the first problemPassesFilter() call below rebuilds it once.
  _invalidateTypeFilterScoresCache();
  if (selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2) {
    let prevPool = [];
    for (let i = 0; i < selectedQuizNum - 1; i++) {
      QUIZZES[i].problems
        .filter(p => problemPassesFilter(p, i))
        .forEach(p => prevPool.push({ ...p, _quizNum: i + 1 }));
    }
    let currPool = ACTIVE_PROBLEMS.filter(p => problemPassesFilter(p, selectedQuizNum - 1));
    if (currPool.length === 0) currPool = [...ACTIVE_PROBLEMS];
    currPool = currPool.map(p => ({ ...p, _quizNum: selectedQuizNum }));

    if (prevPool.length === 0) prevPool = [];
    const prevPick = pickRandomAvoidingLast(prevPool, QUIZ_CUMULATIVE_PREV_COUNT);
    const currPick = pickRandomAvoidingLast(currPool, QUIZ_SIZE - QUIZ_CUMULATIVE_PREV_COUNT);
    quiz = pickRandom([...prevPick, ...currPick], QUIZ_SIZE);
  } else {
    // Adaptive ML (js/exam/adaptive.js) picks the whole draw for the chosen goal;
    // if it ever fails, the plain draw below still runs.
    let picked = null;
    _lastDrawAdaptive = false;
    if (_adaptiveDrawActive()) {
      try {
        // The draw the score panel's forecast was about, if it still fits
        // (same set, goal and size); else a fresh one.
        const plan = _adaptivePlan;
        if (plan && plan.quizNum === selectedQuizNum && plan.goal === getAdaptiveGoal(selectedQuizNum) && plan.size === QUIZ_SIZE) {
          picked = adaptiveUsePlan(plan);
        } else {
          picked = adaptivePick(selectedQuizNum, getAdaptiveGoal(selectedQuizNum), QUIZ_SIZE, _lastDrawnKeys);
        }
      } catch (e) { console.error('Adaptive ML draw failed; drawing at random instead', e); }
    }
    _adaptivePlan = null;
    if (picked && picked.length) {
      quiz = pickRandom(picked, picked.length);
      _lastDrawAdaptive = true;
    } else {
      let pool = ACTIVE_PROBLEMS.filter(p => problemPassesFilter(p, selectedQuizNum - 1));
      if (pool.length === 0) pool = ACTIVE_PROBLEMS;
      // Final shuffle so topped-up repeats aren't always at the end.
      quiz = pickRandom(pickRandomAvoidingLast(pool, Math.min(QUIZ_SIZE, pool.length)), QUIZ_SIZE);
    }
  }
  _lastDrawnKeys = new Set(quiz.map(mathCacheKeyFor));
  _attemptStartedAt = Date.now();

  checked = false;
  _setResultsMode(false);
  document.getElementById("resultPanel").classList.remove("show");
  document.getElementById("recentAttemptsPanel").classList.remove("show");
  document.getElementById("attemptTopicsPanel").classList.remove("show");
  document.getElementById("checkBtn").disabled = false;
  document.getElementById("resultMaxScore").textContent = "Final Score";
  updateFilterActiveNote();
  render();
  // Mirrors the reveal in checkAll() — new attempt, nothing checked yet,
  // so the FAB goes back to hidden per syncForumFabVisibility()'s
  // plain-Random-6 rule.
  if (typeof syncForumFabVisibility === 'function') syncForumFabVisibility();
  // New attempt means the just-hidden per-problem buttons have nothing to
  // poll for right now — stop, mirroring exitSolveAll()'s stop call.
  // Idempotent, and startForumProblemCountsPolling() above will restart it
  // once this attempt gets checked.
  if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
  // ── Stats: start timer for this attempt (Random 6 mode only) ──
  if (typeof startAttemptTimer !== 'undefined') startAttemptTimer();
  // ── Floating live clock (see js/exam/exam-timer.js for details/settings gate) ──
  startLiveQuizTimer();
  // ── Settings > Study > "Automatically stop after 50 minutes" ──
  // Scheduled fresh for every new attempt; stopLiveQuizTimer() (called from
  // checkAll() on submit, and from exitAppOrChoiceToLanding's showLanding()
  // on leaving mid-quiz) always clears this, so it can never fire against
  // an attempt that already ended one way or another.
  if (typeof getSetting === 'function' && getSetting('study', 'autoStopAt50Min') === true) {
    _autoStopTimer = setTimeout(() => { if (!checked) checkAll(); }, 50 * 60 * 1000);
  }
}

function render() {
  const container = document.getElementById("quizContainer");
  // Everything but the info box's slot, which stays so it can animate
  // between this draw's note and the next (_syncFilterInfoBox).
  [...container.children].forEach(el => { if (el.id !== 'filterInfoSlot') el.remove(); });
  // Settings > Study > "Hide problem topic while active" reads this class
  // (see css/settings.css) — reset on every fresh render so a new attempt
  // always starts hidden again (per that setting) rather than staying
  // revealed from the previous attempt's checkAll().
  container.classList.remove('results-shown');
  quiz.forEach((p, i) => {
    const isCumulative = selectedCumulativeMode === 'cumulative' && p._quizNum != null;
    const pLabel       = problemLabel(p._quizNum || selectedQuizNum, p.id);
    // The number is in the circle; Sets #1–N also says which set (the P-label
    // itself is hidden by css/exam.css).
    const numDisplay   = isCumulative ? `Set #${p._quizNum}` : pLabel;
    const card = document.createElement("div");
    card.className = "problem-card";
    card.id = "card-" + i;
    card.innerHTML = `
      <div class="card-header">
        <span class="problem-index" aria-label="${pLabel}">${problemNumber(p._quizNum || selectedQuizNum, p.id)}</span>
        <span class="problem-num${isCumulative ? ' rd-num-set' : ''}">${numDisplay}</span>
        ${typeof adaptiveChipHtml === 'function' ? adaptiveChipHtml(p) : ''}
        ${typeof handoutButtonHtml === 'function' ? handoutButtonHtml(p._quizNum || selectedQuizNum) : ''}
        <span class="problem-topic">${p.topic}</span>
        ${typeof problemFlagHtml === 'function' ? problemFlagHtml(p._quizNum || selectedQuizNum, p.id) : ''}
      </div>
      ${typeof adaptiveWhyHtml === 'function' ? adaptiveWhyHtml(p) : ''}
      <div class="problem-text">${p.text}</div>
      <div class="answer-row">
        ${answerInputHtml(`ans-${i}`)}
      </div>
      <div class="card-result"><div class="feedback" id="fb-${i}"></div></div>
      <div class="card-check-row rq-locked" id="forum-row-${i}" style="display:none;">
        <button class="forum-problem-btn" id="rq-forum-btn-${i}" title="Forum thread for ${pLabel}"
          onclick="openForumForProblem(${p._quizNum || selectedQuizNum}, '${p.id}')">
          💬 <span class="forum-tab-label">Discuss</span> <span id="rq-forum-total-${i}"></span>
          <span class="forum-problem-btn-badge" id="rq-forum-badge-${i}" style="display:none;"></span>
          <span class="forum-problem-btn-at" id="rq-forum-at-${i}" style="display:none;">@</span>
        </button>
        <!-- While the row is .rq-locked (until checkAll() shows scores) the
             forum button is hidden and this one is shown but disabled, so
             in Random quiz a solution is only ever reachable after scores
             are shown. js/screens/solutions.js hides it unless this problem has a
             published solution, and the locked row with it. -->
        <button class="solution-btn" data-quiz="${p._quizNum || selectedQuizNum}" data-problem="${p.id}" style="display:none;"
          disabled title="Available after Check answers"
          onclick="openSolution(${p._quizNum || selectedQuizNum}, '${p.id}')">📘 Solution</button>
        ${typeof mistakeButtonHtml === 'function' ? mistakeButtonHtml(p._quizNum || selectedQuizNum, p.id) : ''}
      </div>
    `;
    if (typeof placeCardParts === 'function') placeCardParts(card);
    container.appendChild(card);

    const ansInput = card.querySelector(`#ans-${i}`);
    attachAnswerPreview(ansInput);
    ansInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        const next = document.getElementById(`ans-${i+1}`);
        if (next) next.focus(); else checkAll();
      }
    });
  });
  renderMathIn(container);
  _syncFilterInfoBox();

  // Show 📘 on the problems that have a published solution (the index may
  // still be loading on first paint; solutions.js calls this again when it
  // arrives).
  if (typeof refreshSolutionButtons === 'function') refreshSolutionButtons();
}

// What the reader is looking at, and where it sits on screen: the Check
// answers button when it is in view (it usually is, it was just tapped),
// else the first card in view. checkAll() puts it back there after the
// cards grow (_restoreViewAnchor). The site turns the browser's own scroll
// anchoring off (css/style.css, html), so nothing else would.
function _captureViewAnchor() {
  const inView = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };
  const btn = document.getElementById('checkBtn');
  const el = btn && inView(btn) ? btn
    : [...document.querySelectorAll('#quizContainer .problem-card')].find(c => c.getBoundingClientRect().bottom > 0);
  return el ? { el, top: el.getBoundingClientRect().top } : null;
}
function _restoreViewAnchor(anchor) {
  if (!anchor || !anchor.el.isConnected) return;
  const dy = anchor.el.getBoundingClientRect().top - anchor.top;
  if (Math.abs(dy) >= 1) window.scrollBy({ top: dy, left: 0, behavior: 'instant' });
}

function checkAll() {
  if (checked) return;
  checked = true;
  // The forecast follows once the attempt is saved (onAttemptRecorded).
  _adaptiveForecastDue = _lastDrawAdaptive;
  const oldForecast = document.getElementById('resultForecast');
  if (oldForecast) oldForecast.remove();
  // Feedback lines and the Discuss / Solution rows make every card taller;
  // keep the view still while they appear (most visible on phones).
  const viewAnchor = _captureViewAnchor();
  document.getElementById("checkBtn").disabled = true;

  let totalPts = 0;
  const breakdown = [];
  const answers = []; // per-problem entered value/unit/points, for the synced attempt (js/account/attempts-sync.js) and its review screen

  quiz.forEach((p, i) => {
    const ansEl  = document.getElementById("ans-"  + i);
    const card   = document.getElementById("card-" + i);
    const fb     = document.getElementById("fb-"   + i);

    const res = gradeAnswer(ansEl.value, p);
    const pts = res.pts;
    totalPts += pts;

    // Lock the field: what stays on screen is what was graded and saved
    // (render() builds fresh fields for the next quiz).
    ansEl.disabled = true;
    markAnswerInput(ansEl, pts);

    if      (pts === 1)   card.classList.add("correct");
    else if (pts === 0.9) card.classList.add("partial");
    else                  card.classList.add("wrong");

    const forumRow = document.getElementById("forum-row-" + i);
    if (forumRow) {
      forumRow.classList.remove("rq-locked");
      forumRow.style.display = "";
      const solBtn = forumRow.querySelector(".solution-btn");
      if (solBtn) {
        solBtn.disabled = false;
        solBtn.title = "Worked solution for " + problemLabel(p._quizNum || selectedQuizNum, p.id);
      }
    }

    fb.classList.add("show", pts === 1 ? "correct-fb" : pts === 0.9 ? "partial-fb" : "wrong-fb");
    fb.innerHTML = answerFeedbackHtml(res, p, true);
    if (typeof showMistakeHit === 'function') showMistakeHit(fb, ansEl.value, p, p._quizNum || selectedQuizNum, true);
    _buildReviewLine(card, res, p, ansEl.value, fb);

    breakdown.push({ id: p.id, pts, quizNum: p._quizNum || selectedQuizNum });
    const stored = splitAnswer(ansEl.value);
    answers.push({
      problem_id: p.id,
      quiz_num: p._quizNum || selectedQuizNum,
      entered_value: stored.value,
      entered_unit: stored.unit,
      points: pts
    });
  });

  const panel = document.getElementById("resultPanel");
  const disp  = Number.isInteger(totalPts) ? totalPts : totalPts.toFixed(1);
  // Read once, here — stopAttemptTimer() zeroes its internal start time on
  // read, so this same value is threaded through to recordAttemptFromQuiz()
  // below rather than having it call stopAttemptTimer() a second time
  // (which would just get 0 back).
  const attemptDurationSec = (typeof stopAttemptTimer === 'function') ? stopAttemptTimer() : 0;
  stopLiveQuizTimer(); // final duration is now frozen on the result panel — the floating clock has nothing left to count
  document.getElementById("resultScore").innerHTML =
    `${disp}<span class="rd-score-den"> / ${quiz.length}</span>`;
  document.getElementById("resultDuration").textContent = _fmtClock(attemptDurationSec || 0);
  document.getElementById("resultCorrect").textContent =
    `${breakdown.filter(b => b.pts === 1).length} of ${quiz.length}`;
  const breakdownShowToggle = new Set(breakdown.map(b => b.quizNum)).size > 1;
  const resultBreakdownEl = document.getElementById("resultBreakdown");
  resultBreakdownEl.classList.remove('show-q'); // fresh attempt always starts pinned to P, not whatever the last attempt was left on
  // Each chip opens that problem in the Review tab.
  const chipsHtml = breakdown.map((b, i) => {
    const cls = b.pts === 1 ? "score-box-correct" : b.pts === 0.9 ? "score-box-partial" : "score-box-wrong";
    return `<button type="button" class="score-box ${cls}" title="${b.pts} pt | open in Review" onclick="showReviewCard(${i})">${pqChipInner(b.id, b.quizNum)}</button>`;
  }).join("") + pqToggleButton(breakdownShowToggle);
  resultBreakdownEl.innerHTML = chipsHtml;
  const summary = document.getElementById("reviewSummary");
  if (summary) {
    summary.innerHTML = `<span class="rd-review-score">${disp}<span class="rd-review-den"> / ${quiz.length}</span></span>`
      + `<span class="rd-review-chips pq-row">${chipsHtml}</span>`;
  }
  const when = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(' at ', ', ');
  const setName = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2 ? `Sets #1–${selectedQuizNum}` : `Set #${selectedQuizNum}`;
  document.getElementById("resultsLine").textContent = `${setName} | Practice exam | ${when}`;
  panel.classList.add("show");
  // The page turns into the results: Results tab first, from the top.
  _setResultsMode(true);
  void viewAnchor;
  scrollScreenToTop();
  // Settings > Study > "Hide problem topic while active" — scores are now
  // shown, so every card's topic label (top-right, see css/settings.css)
  // comes back regardless of that setting; render()/newQuiz() removes this
  // class again for the next fresh attempt.
  document.getElementById("quizContainer").classList.add('results-shown');
  // Full screen is deliberately left as it is here: most people go straight
  // on with "New exam ↺", and newQuiz() doesn't enter full screen again, so
  // leaving it at this point dropped them out of full screen for the rest
  // of the session. The full-screen button next to "New exam ↺"
  // (toggleQuizFullscreen) switches it either way; going back to the main
  // menu still leaves it (exitAppOrChoiceToLanding).
  // ── Forum: FAB and per-problem "Discuss" buttons only make sense once
  // there's something to discuss — see syncForumFabVisibility() in
  // forum-screen.js, which now hides the FAB during a plain Random 6 attempt but
  // not once `checked` is true. No such check while the quiz is still in
  // progress (no class mutation happens just from setting `checked`, so
  // this call is what actually reveals it now).
  if (typeof syncForumFabVisibility === 'function') syncForumFabVisibility();
  // Per-problem forum buttons just came into view for the first time this
  // attempt (forum-row-i display was flipped on above) — start the same
  // 5s counts poll solve-all uses so their totals/unread badges are filled
  // in and kept current, rather than sitting empty until some other screen
  // happens to start it. Idempotent (see startForumProblemCountsPolling),
  // so this is safe to call even if it's already running.
  if (typeof startForumProblemCountsPolling === 'function') startForumProblemCountsPolling();
  // Common mistakes lists, typeset in idle time while the results are read,
  // so even the first tap on one opens at once (js/problems/common-mistakes.js).
  if (typeof prepareMistakePanels === 'function') prepareMistakePanels(document.querySelectorAll('#quizContainer .mistake-btn'));
  // ── Stats: record this attempt ──
  if (typeof recordAttemptFromQuiz !== 'undefined') {
    recordAttemptFromQuiz(
      Number.isInteger(totalPts) ? totalPts : parseFloat(totalPts.toFixed(1)),
      quiz.length,
      selectedCumulativeMode,
      answers,
      attemptDurationSec
    );
  }
}
