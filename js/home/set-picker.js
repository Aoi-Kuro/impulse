// Choosing a set and starting it: the set buttons, Start for a practice exam or
// an Entire set, and the first choice when the page opens ("Boot", at the end,
// which is why this file loads after the ones it uses).

// ─── Landing screen ───────────────────────────────────────────────────────────
function renderQuizButtons() {
  const grid = document.getElementById('quizSelectGrid');
  grid.innerHTML = '';
  QUIZZES.forEach((q, idx) => {
    const n = idx + 1;
    const btn = document.createElement('div');
    btn.id = 'quizBtn' + n;
    btn.className = 'quiz-select-btn' +
      (n === selectedQuizNum ? ' selected' : '') +
      (!q.enabled ? ' disabled' : '');
    btn.onclick = () => selectQuiz(n);
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(n === selectedQuizNum));
    if (q.enabled) {
      btn.tabIndex = 0;
      btn.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectQuiz(n); }
      };
    } else {
      btn.setAttribute('aria-disabled', 'true');
    }
    btn.innerHTML = `Set #${n}<span class="quiz-select-name">${
      q.enabled ? q.name : 'Coming soon'
    }</span>`;
    grid.appendChild(btn);
  });
}

function toggleCumulativeMode() {
  selectedCumulativeMode = (selectedCumulativeMode === 'single') ? 'cumulative' : 'single';
  document.getElementById('cumulativeToggle').classList.toggle('on', selectedCumulativeMode === 'cumulative');
  document.getElementById('cumLabelSingle').classList.toggle('active', selectedCumulativeMode === 'single');
  document.getElementById('cumLabelCumulative').classList.toggle('active', selectedCumulativeMode === 'cumulative');

  // Cumulative is incompatible with solve-all — switch back to Random 6
  if (selectedCumulativeMode === 'cumulative' && selectedMode === 'solveall') {
    selectedMode = 'quiz';
    document.getElementById('modeToggle').classList.remove('on');
    document.getElementById('modeLabelQuiz').classList.add('active');
    document.getElementById('modeLabelSolveAll').classList.remove('active');
  }
}

function selectQuiz(n) {
  const q = QUIZZES[n - 1];
  if (!q.enabled) return; // disabled / not yet available

  const prevQuizNum = selectedQuizNum;
  selectedQuizNum = n;
  ACTIVE_PROBLEMS = q.problems;

  // Update button styling
  for (let i = 1; i <= QUIZZES.length; i++) {
    const btn = document.getElementById('quizBtn' + i);
    if (btn) {
      btn.classList.toggle('selected', i === n);
      btn.setAttribute('aria-checked', String(i === n));
    }
  }

  // Show/hide cumulative switch (only for quiz 2+)
  const cWrap = document.getElementById('cumulativeSwitchWrap');
  if (cWrap) cWrap.classList.toggle('visible', n >= 2);
  // Cumulative draws from sets 1..n (initTopics), so its label names them
  document.getElementById('cumLabelSingle').textContent = `Set #${n} only`;
  document.getElementById('cumLabelCumulative').textContent = `Sets #1–${n}`;

  // Reset cumulative mode to single when switching to quiz 1
  if (n === 1 && selectedCumulativeMode === 'cumulative') {
    selectedCumulativeMode = 'single';
    document.getElementById('cumulativeToggle').classList.remove('on');
    document.getElementById('cumLabelSingle').classList.add('active');
    document.getElementById('cumLabelCumulative').classList.remove('active');
  }

  // Settings > Study > "Default to cumulative for quiz 2+" — quiz #1 is
  // always forced to 'single' above, so that setting's effect never got a
  // chance to apply once the page had already loaded on quiz #1 (e.g.
  // "Select last used quiz by default" off). Mirror the same default here the
  // moment you leave quiz #1 for quiz #2+, same as what boot itself
  // computes when the page loads directly on a 2+ quiz. Only fires on that
  // 1 -> 2+ transition, so a manual per-quiz choice made afterwards (e.g.
  // switching quiz 3 back to single, then over to quiz 4) is left alone.
  if (prevQuizNum === 1 && n >= 2 && _cumulativeDefaultOn && selectedMode !== 'solveall'
      && selectedCumulativeMode !== 'cumulative') {
    selectedCumulativeMode = 'cumulative';
    document.getElementById('cumulativeToggle').classList.add('on');
    document.getElementById('cumLabelSingle').classList.remove('active');
    document.getElementById('cumLabelCumulative').classList.add('active');
  }

  // Update titles to reflect the chosen quiz's exam name — all three
  // title locations (landing page, Practice-mode header, Solve-All
  // header) are separate DOM elements and each needs setting explicitly.
  // The old `document.querySelector('header h1')` only ever reached the
  // Practice-mode one (first <header> in document order); the Solve-All
  // header was silently never updated at all, regardless of which quiz
  // was selected.
  const titleHtml = `${q.name} <span>Set</span>`;
  document.getElementById('landingTitle').innerHTML = titleHtml;
  if (typeof renderAttemptHeader === 'function') renderAttemptHeader();
  // (The opened Entire set names the set itself: _startSolveAllCore.)
}

function toggleMode() {
  selectedMode = (selectedMode === 'quiz') ? 'solveall' : 'quiz';
  document.getElementById('modeToggle').classList.toggle('on', selectedMode === 'solveall');
  document.getElementById('modeLabelQuiz').classList.toggle('active', selectedMode === 'quiz');
  document.getElementById('modeLabelSolveAll').classList.toggle('active', selectedMode === 'solveall');

  // Solve-all is incompatible with cumulative — turn it off
  if (selectedMode === 'solveall' && selectedCumulativeMode === 'cumulative') {
    selectedCumulativeMode = 'single';
    document.getElementById('cumulativeToggle').classList.remove('on');
    document.getElementById('cumLabelSingle').classList.add('active');
    document.getElementById('cumLabelCumulative').classList.remove('active');
  }
}

// Quiz attempts now sync to a claimed forum identity (js/account/attempts-sync.js),
// so starting a quiz needs one to exist first — same identity system the
// forum already uses (js/forum/forum-account.js), not a separate account system. A
// device that's never claimed a name sees the "Getting Started!" screen
// first (js/forum/forum-account.js openGettingStartedModal — new or returning, plus why
// it's needed, an FAQ), and only after tapping through that gets the
// claim modal itself, in its 'create' mode. startSelected() only actually
// proceeds once a name is resolved (or immediately, if one's already
// claimed on this device). With the database off (js/core/db-status.js) the name
// is made on this device instead and registered later, and an account made
// that way can be held here until it is renamed or the database is back:
// offlineAccountGate, js/account/offline-account.js.
function startSelected(pastGate) {
  // getForumNickname/openGettingStartedModal/openForumClaimModal all live
  // in js/forum/forum-account.js, which (see index.html's tier-2 loader) can still be
  // downloading when this is first tapped. The old `typeof === 'function'`
  // guard treated "not loaded yet" as "nothing to check", so a fast enough
  // tap skipped the registration gate entirely. Fail safe instead: if the
  // identity system isn't here yet, wait for it and retry rather than
  // letting the quiz start unregistered.
  if (typeof getForumNickname !== 'function' || typeof offlineAccountGate !== 'function') {
    setTimeout(startSelected, 50);
    return;
  }
  // Safe Exam Browser has no identity to claim against, and its attempts
  // reach the normal browser another way (see js/exam/lockdown.js), so that
  // session skips the gate.
  if (!pastGate && !getForumNickname() && !isLockdownSession()) {
    offlineAccountGate(() => startSelected(true));
    return;
  }
  // Reached only by a tab already inside SEB: the Start button is hidden
  // (css/lockdown-session.css), this is for anything that gets past it.
  if (isLockdownSession() && dbOffline()) return;
  try { localStorage.setItem(LAST_QUIZ_KEY, String(selectedQuizNum)); } catch (e) { /* private mode / quota */ }
  const landing = document.getElementById('landingScreen');
  fadeOutScreen(landing, 300, () => {
    if (selectedMode === 'solveall') {
      // appPage may still be visible from a previous mode (Random 6)
      // or a previous solve-all session — same reasoning as
      // resetSolveAll()/handleRemoteSolveAllReset() in js/entire-set/entire-set.js. #choicePage is
      // position:fixed now (see its CSS), so this is defense in depth
      // rather than the only thing preventing the picker from landing
      // off-screen, but there's no reason to leave a mismatched .visible
      // page sitting underneath it either.
      const appPage = document.getElementById('appPage');
      appPage.classList.remove('visible', 'fading-out');
      // Settings > Study > "Lock order" (+ its ordered/shuffled sub) —
      // when on, skip the order-picker modal entirely and jump straight into
      // the locked order (saved progress, if any, is applied by id either
      // way). openSolveAllModal() itself still runs normally whenever this
      // is off.
      // The Entire set setup page (js/entire-set/entire-setup.js) hands over its pick.
      const picked = window.__saOrderPick;
      window.__saOrderPick = null;
      if (picked) {
        appPage.classList.add('visible');
        _startSolveAllCore(picked);
      } else if (typeof getSetting === 'function' && getSetting('study', 'lockSolveAllOrder') === true) {
        const saved = getSetting('study', 'solveAllLockedOrder');
        const lockedOrder = saved === 'unordered' || saved === 'adaptive' ? saved : 'ordered';
        appPage.classList.add('visible');
        _startSolveAllCore(lockedOrder);
      } else {
        openSolveAllModal();
      }
    } else {
      openQuizStart();
    }
  });
}

// A Random N attempt, once the way of taking it is settled (js/exam/lockdown.js).
function startRandomQuiz() {
  const appPage = document.getElementById('appPage');
  appPage.classList.add('visible');
  _filterInfoEntering = true;
  requestAnimationFrame(() => { _filterInfoEntering = false; });
  initTopics();
  newQuiz();
  // Settings > Study > "Full screen for Random N" — entered the moment
  // Random N mode actually opens; it stays on through Check answers and
  // New exam, and going back to the main menu leaves it. Wrapped in a try/catch and a
  // .catch() on the promise since some browsers refuse this outside a
  // sufficiently direct user gesture, or if the person already denied
  // it once — either way, failing silently just means staying in the
  // normal window instead, never a broken quiz.
  const fullscreenRandomNOn = (typeof getSetting === 'function')
    ? getSetting('study', 'fullscreenRandomN') === true
    : _readStudySettingRaw('fullscreenRandomN', false);
  if (fullscreenRandomNOn) {
    try {
      const req = document.documentElement.requestFullscreen();
      if (req && typeof req.catch === 'function') req.catch(() => {});
    } catch (e) { /* Fullscreen API unavailable — just stay windowed */ }
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
// Deliberately NOT gated on DOMContentLoaded. That event only fires once the
// parser reaches the end of the document — which, with every <script> tag
// down here being a plain blocking one (no defer/async), means waiting on
// EVERY script listed after this one too: the forum files, manual.js,
// push-notifications.js, and the external jsdelivr-hosted supabase-js CDN
// script in particular. On a slow connection that CDN fetch alone can take
// a while, and none of those scripts have anything to do with the quiz
// button grid. Meanwhile this file's own <script> tag sits near
// the end of <body>, after the landing screen's markup (#quizSelectGrid,
// #modeLabelQuiz, etc.) and after the course/quizzes/*.js data files that
// feed QUIZZES/QUIZ_SIZE — so by the time THIS script is executing, the DOM
// nodes below already exist and the data they need is already loaded. No
// need to wait for anything past this point: run it right here, inline.
{
  // Render quiz selection buttons from the QUIZZES registry
  renderQuizButtons();
  // Sync the landing title / header <h1> to the actually-selected quiz's
  // real name (selectQuiz's side effects are otherwise only ever run on
  // click) — without this, the page loads showing whatever name was
  // hardcoded into index.html's static markup regardless of which
  // course/quiz that actually is, until the user clicks a quiz button.
  selectQuiz(selectedQuizNum);
  // selectQuiz() only ever flips the cumulative toggle's own visual state
  // when actively switching TO quiz #1 (forcing single) — every prior
  // initial state was 'single' anyway (matching the static HTML's own
  // default markup), so nothing needed reconciling at boot before now.
  // Now that the default itself can be 'cumulative' (see
  // _cumulativeDefaultOn in js/exam/quiz-state.js), sync the toggle/labels to match here the
  // same way toggleCumulativeMode() does after a real click — otherwise
  // the switch would sit there visually showing "Single quiz" while
  // selectedCumulativeMode is actually 'cumulative' underneath it.
  if (selectedCumulativeMode === 'cumulative') {
    document.getElementById('cumulativeToggle').classList.add('on');
    document.getElementById('cumLabelSingle').classList.remove('active');
    document.getElementById('cumLabelCumulative').classList.add('active');
  }
  // "Random 6" label reflects this course's actual quiz size
  // (QUIZ_SIZE from course-config.js) instead of a hardcoded "6" —
  // courses with a different exam size get the label right for free.
  const modeLabelQuiz = document.getElementById('modeLabelQuiz');
  if (modeLabelQuiz) modeLabelQuiz.textContent = `Random ${QUIZ_SIZE}`;
  // Landing screen is shown by default; quiz is initialized when user hits Start
}
