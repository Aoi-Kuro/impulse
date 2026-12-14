// Entire set ("solve-all" in the code): opening, leaving and resetting a set,
// and its progress, saved here and merged with the account's other devices
// (js/account/solve-all-sync.js). The cards are in js/entire-set/entire-set-cards.js.

// ─── Solve-all mode ──────────────────────────────────────────────────────────
let solveAllProblems = [];
let solveAllChecked = new Map(); // index -> 'correct' | 'partial' | 'wrong' | 'revealed'
let solveAllLocked  = new Set();
// Revealed cards whose answer is hidden. Only how the card looks on this page:
// not saved or synced. A set opens with every one hidden, so an answer seen
// before isn't given away; "See correct answer" shows it again.
let solveAllAnswerHidden = new Set();
let solveAllAnswers = {};        // problemId -> { ans, unit } — persisted typed answers

// Problem ids (P1, P2, ...) are only unique *within* a quiz, not across
// quizzes — every quiz reuses P1, P2, etc. The math cache is a single
// shared store, so a bare p.id would let quiz 3's "P1" overwrite quiz 2's
// "P1" entry. Scope the key by quiz number (falling back to p._quizNum for
// cumulative-mode problems, which carry their origin quiz) so each quiz's
// entries live independently.
function mathCacheKeyFor(p) {
  return `q${p._quizNum || selectedQuizNum}_${p.id}`;
}

function saStorageKey() {
  // Unique key per quiz + cumulative setting
  const cum = selectedCumulativeMode === 'cumulative' ? 'c' : 's';
  return `${STORAGE_PREFIX}_sa_q${selectedQuizNum}_${cum}`;
}

function saveSolveAllProgress() {
  const snap = buildSolveAllSnapshot();
  if (!snap) return; // no session on screen: nothing to save, and an empty copy would erase the real one
  localStorage.setItem(saStorageKey(), JSON.stringify(snap));
}

// Wipes every locally-stored Solve-All progress snapshot (every quiz +
// cumulative/single combination — see saStorageKey()). Called when a
// nickname is exited on this device (js/forum/forum-account.js submitForumExitDevice),
// same reasoning as clearLocalAttemptsCache() in js/screens/stats.js: this
// progress is synced to the outgoing identity, not owned by the device
// itself, so it shouldn't still be sitting there for whoever uses this
// device next.
function clearLocalSolveAllProgress() {
  Object.keys(localStorage).forEach(k => {
    if (k.startsWith(STORAGE_PREFIX + '_sa_q')) localStorage.removeItem(k);
  });
}

// Same shape as what used to be built inline in saveSolveAllProgress —
// pulled out so js/account/solve-all-sync.js can grab the current live state to
// push, without duplicating this logic.
//
// null when no session is loaded (solveAllProblems is empty before a session
// opens and after it closes). An empty snapshot taken then isn't "nothing
// solved", it's "nothing to look at", and saving or pushing it erases the
// real progress: on 2026-11-22 a sync that finished after Entire Set was
// closed wrote exactly that to both localStorage and the server.
function buildSolveAllSnapshot() {
  if (!solveAllProblems.length) return null;
  const checkedById = {};
  const answersById = {};
  solveAllChecked.forEach((status, idx) => {
    const p = solveAllProblems[idx];
    if (!p) return;
    checkedById[p.id] = status;
    // Save the typed answer text so it persists across reloads, in the
    // {ans, unit} shape progress always had (split from the one field)
    const ansEl = document.getElementById('sa-ans-' + idx);
    if (ansEl) {
      const { value, unit } = splitAnswer(ansEl.value);
      answersById[p.id] = { ans: value, unit };
    } else if (solveAllAnswers[p.id]) {
      // Card not rendered yet (cards stream in in batches): send the saved
      // answer, so the server copy doesn't lose it and the merge
      // (mergeSolveAllSnapshots, js/account/solve-all-sync.js) sees every answer.
      answersById[p.id] = solveAllAnswers[p.id];
    }
  });
  const lockedIds = [...solveAllLocked].map(idx => solveAllProblems[idx]?.id).filter(Boolean);
  return {
    checkedById,
    lockedIds,
    answersById
  };
}

// Applies a server snapshot (already union-merged against the current live
// state via mergeSolveAllSnapshots, js/account/solve-all-sync.js) onto the live
// maps, re-rendering only the cards whose status actually changed — i.e.
// problems solved on another device that this one hadn't seen yet.
function applySolveAllMerge(serverSnapshot) {
  if (typeof mergeSolveAllSnapshots !== 'function') return;
  if (!solveAllProblems.length) return; // session already closed: nothing to merge into
  const merged = mergeSolveAllSnapshots(buildSolveAllSnapshot(), serverSnapshot);

  solveAllAnswers = { ...solveAllAnswers, ...merged.answersById };
  // An answer the merge dropped (the other side's status won and it had no
  // answer) must not survive here either, or the card would show it again.
  Object.keys(merged.checkedById).forEach(id => {
    if (!(id in merged.answersById)) delete solveAllAnswers[id];
  });
  solveAllProblems.forEach((p, idx) => {
    const newStatus = merged.checkedById[p.id];
    if (!newStatus || newStatus === solveAllChecked.get(idx)) return;

    solveAllChecked.set(idx, newStatus);
    if (newStatus === 'revealed') solveAllAnswerHidden.add(idx);   // seen elsewhere, not on this page
    // Only a solved card is locked. lockedIds can still list problems an
    // older build locked when their answer was revealed; those stay open.
    if (newStatus === 'correct') solveAllLocked.add(idx);
    else solveAllLocked.delete(idx);

    // Only touch the DOM if this card has actually been rendered — if not,
    // renderSolveAll's own batch loop will read solveAllChecked at draw
    // time and pick this up correctly on its own.
    const card = document.getElementById('sa-card-' + idx);
    if (!card) return;
    resetCardVisuals(idx);
    restoreSolveAllCard(idx, p, newStatus, solveAllAnswers[p.id]);
    if (newStatus === 'correct') {
      card.querySelectorAll('.btn-retry, .btn-see-answer').forEach(el => el.remove());
    }
  });

  // The other device may still carry an old-checker "correct" (see
  // regradeSolveAllState below); it is re-checked before anything is saved
  // or pushed, so the merge can't bring it back.
  regradeSolveAllState();

  updateStickyScore();
  saveSolveAllProgress();
}

// ─── Re-check of old-checker results ──────────────────────────────────────
// Until 2026-10-17 an answer counted as correct within |expected| × 1% +
// 1e-10. That absolute 1e-10 floor let almost any small number through on
// the problems below, whose answers are all under 1e-8 (e.g. 1.934e-19
// passed for 6.5178e-13). On these problems only, a saved 'correct' or
// 'partial' is checked again with the current checker and becomes 'wrong'
// (unlocked, so it can be retried) when its value is out of tolerance.
// Only a definite miss is downgraded: an answer that wasn't saved, doesn't
// parse, or has a unit the checker can't read is left as it is. Every
// device runs this on open and after each merge, so they all reach the same
// result and the union merge (js/account/solve-all-sync.js) can't restore it.
const SA_REGRADE_PROBLEMS = { 2: ['P19', 'P20'], 3: ['P5i', 'P6i'], 4: ['P45', 'P50', 'P64', 'P68'] };

function _saFailsRegrade(p, answer) {
  if (!answer || !String(answer.ans || '').trim()) return false;
  const res = gradeAnswer(joinAnswer(answer.ans, answer.unit), p);
  if (res.unitStatus === 'invalid') return false;
  if (!PTAnswer.validateAnswer(res.value, ANSWER_TYPE).ok) return false;
  return !res.valueOk;
}

/** Downgrades failed old-checker results in the open session (state and
    any rendered cards). Returns true if anything changed; the caller saves. */
function regradeSolveAllState() {
  const ids = SA_REGRADE_PROBLEMS[selectedQuizNum];
  if (!ids) return false;
  let changed = false;
  solveAllProblems.forEach((p, idx) => {
    if (!ids.includes(p.id)) return;
    const status = solveAllChecked.get(idx);
    if (status !== 'correct' && status !== 'partial') return;
    // A rendered card's field is what gets saved, so judge that; otherwise
    // the saved answer.
    const ansEl = document.getElementById('sa-ans-' + idx);
    let answer = solveAllAnswers[p.id];
    if (ansEl) {
      const { value, unit } = splitAnswer(ansEl.value);
      answer = { ans: value, unit };
    }
    if (!_saFailsRegrade(p, answer)) return;

    solveAllChecked.set(idx, 'wrong');
    solveAllLocked.delete(idx);
    solveAllAnswers[p.id] = answer;
    changed = true;

    const card = document.getElementById('sa-card-' + idx);
    if (!card) return;   // drawn later from solveAllChecked, as 'wrong'
    resetCardVisuals(idx);
    restoreSolveAllCard(idx, p, 'wrong', answer);
    const btn = document.getElementById('sa-check-btn-' + idx);
    if (btn) btn.classList.remove('checked');
  });
  return changed;
}

// Zeroes the live in-memory progress (and any already-rendered cards) back
// to "nothing solved" — called as the first step of
// handleRemoteSolveAllReset() below whenever a sync discovers this exact
// session was reset on another device. Doesn't touch the screen itself
// (leaving/exiting is the caller's job) — this function only clears state,
// same as it always has, since it's also reused there rather than
// duplicated.
function applySolveAllReset() {
  solveAllProblems.forEach((p, idx) => {
    if (!solveAllChecked.has(idx)) return;
    const card = document.getElementById('sa-card-' + idx);
    if (!card) return;
    resetCardVisuals(idx);
    card.querySelectorAll('.btn-retry, .btn-see-answer').forEach(el => el.remove());
    const btn = document.getElementById('sa-check-btn-' + idx);
    if (btn) { btn.textContent = 'Check'; btn.classList.remove('checked'); btn.disabled = false; }
  });
  solveAllChecked = new Map();
  solveAllLocked  = new Set();
  solveAllAnswerHidden = new Set();
  solveAllAnswers = {};
  updateStickyScore();
  saveSolveAllProgress();
}

function loadSolveAllProgress() {
  try {
    const raw = localStorage.getItem(saStorageKey());
    if (!raw) return null;
    return JSON.parse(raw);
  } catch(e) { return null; }
}

function clearSolveAllProgress() {
  localStorage.removeItem(saStorageKey());
}

// "Random order" button's sample line: three distinct problem numbers,
// reshuffled ~2.5 times a second while the Choose-the-order page is up.
let _randomOrderSampleTimer = null;
function _startRandomOrderSample() {
  const el = document.getElementById('randomOrderSample');
  if (!el) return;
  const all = ACTIVE_PROBLEMS.map(p => problemNumber(selectedQuizNum, p.id));
  const slot = `width:${String(Math.max(...all)).length}ch`;
  function tick() {
    if (document.getElementById('choicePage').classList.contains('hidden')) {
      clearInterval(_randomOrderSampleTimer);
      _randomOrderSampleTimer = null;
      return;
    }
    const nums = pickRandom(all, 3);
    el.innerHTML = '(' + nums.map(v => `<span class="order-choice-num" style="${slot}">${v}</span>`).join(', ') + '...)';
  }
  clearInterval(_randomOrderSampleTimer);
  tick();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  _randomOrderSampleTimer = setInterval(tick, 400);
}

function openSolveAllModal() {
  // The redesign: the Entire set setup page, where the order is picked.
  const landing = document.getElementById('landingScreen');
  if (document.getElementById('entireSetup') && !document.documentElement.classList.contains('lockdown')) {
    if (typeof setHomeView === 'function') setHomeView('entire');
    fadeInScreen(landing, 380);
    return;
  }
  // The Adaptive ML order exists only for a set with a trained model.
  const adaptiveBtn = document.getElementById('adaptiveOrderBtn');
  if (adaptiveBtn) adaptiveBtn.style.display = typeof adaptiveAvailable === 'function' && adaptiveAvailable(selectedQuizNum) ? '' : 'none';
  setChoiceView('order');
  fadeInScreen(document.getElementById('choicePage'), 380);
  _startRandomOrderSample(); // after fadeInScreen un-hides the page, or tick() stops at once
}

function closeSolveAllModal() {
  const choice  = document.getElementById('choicePage');
  const landing = document.getElementById('landingScreen');
  fadeOutScreen(choice, 280, () => fadeInScreen(landing, 380));
}

function startSolveAll(order) {
  // Transition: fade out choice page, fade in app page
  const choicePage = document.getElementById('choicePage');
  fadeOutScreen(choicePage, 280, () => {
    const appPage = document.getElementById('appPage');
    appPage.classList.add('visible');
    _startSolveAllCore(order);
  });
}

function _startSolveAllCore(order) {
  const pool  = [...ACTIVE_PROBLEMS];
  const saved = loadSolveAllProgress();

  // The card order is never stored or synced — it is decided locally every
  // time Solve-All opens: 'ordered' = the quiz's own order (1→N), 'unordered'
  // = a fresh shuffle each time. Progress is keyed by problem id, so it is
  // applied below regardless of the order chosen.
  solveAllProblems = [...pool];
  // 'adaptive' = Adaptive ML's order for this student (js/exam/adaptive.js), each
  // card with its one-line reason; the set's own order if it fails.
  if (order === 'adaptive' && typeof adaptiveSolveAllOrder === 'function' && adaptiveAvailable(selectedQuizNum)) {
    try { solveAllProblems = adaptiveSolveAllOrder(selectedQuizNum, pool); }
    catch (e) { console.error('Adaptive ML order failed; using the set order', e); }
  }
  if (order === 'unordered') {
    for (let i = solveAllProblems.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [solveAllProblems[i], solveAllProblems[j]] = [solveAllProblems[j], solveAllProblems[i]];
    }
  }

  // Apply saved progress by problem ID (order-independent)
  solveAllChecked = new Map();
  solveAllLocked  = new Set();
  solveAllAnswerHidden = new Set();
  solveAllAnswers = saved && saved.answersById ? { ...saved.answersById } : {};
  if (saved) {
    // Build ID-based maps from whatever format was saved
    const checkedById = saved.checkedById ? { ...saved.checkedById } : {};
    const lockedIdSet = new Set(saved.lockedIds || []);

    // Backward compat: old format stored checked as [[index, status], ...] with order array
    if (!saved.checkedById && saved.checked && saved.order) {
      saved.checked.forEach(([idx, status]) => {
        const id = saved.order[idx];
        if (id) checkedById[id] = status;
      });
      (saved.locked || []).forEach(idx => {
        const id = saved.order[idx];
        if (id) lockedIdSet.add(id);
      });
    }

    solveAllProblems.forEach((p, idx) => {
      if (checkedById[p.id]) solveAllChecked.set(idx, checkedById[p.id]);
      // Revealed problems used to be locked too; now only solved ones are.
      if (lockedIdSet.has(p.id) && checkedById[p.id] === 'correct') solveAllLocked.add(idx);
    });
    // Before any card is drawn; saved (and pushed by the sync below) with
    // the rest of the progress.
    regradeSolveAllState();
    solveAllChecked.forEach((status, idx) => { if (status === 'revealed') solveAllAnswerHidden.add(idx); });
  }

  // A checked exam left its results view on #appPage: its Results | Review
  // tabs and Next attempt would show above the set.
  _setResultsMode(false);

  // Hide normal quiz UI
  document.querySelector('main').style.display = 'none';
  document.querySelector('.actions').style.display = 'none';
  document.querySelector('.topic-selector-wrap').style.display = 'none';
  document.getElementById('resultPanel').style.display = 'none';
  document.getElementById('recentAttemptsPanel').style.display = 'none';
  document.getElementById('attemptTopicsPanel').style.display = 'none';
  document.querySelector('header').style.display = 'none';

  // Show solve-all mode
  const modeEl = document.getElementById('solveAllMode');
  modeEl.classList.add('active');
  const orderName = order === 'adaptive' ? 'ML guidance'
    : order === 'unordered' ? 'Random order' : 'In order';
  const titleEl = document.getElementById('entireTitle');
  if (titleEl) titleEl.textContent = `Set #${selectedQuizNum}`;
  const metaEl = document.getElementById('entireMeta');
  if (metaEl) metaEl.textContent = `Entire set | ${orderName} | ${solveAllProblems.length} problems`;

  renderSolveAll();

  if (typeof startForumProblemCountsPolling === 'function') startForumProblemCountsPolling();

  // Show sticky score
  const sticky = document.getElementById('stickyScore');
  sticky.classList.add('visible');
  updateStickyScore();
  saveSolveAllProgress();

  if (typeof syncSolveAllOnOpen === 'function') {
    syncSolveAllOnOpen(selectedQuizNum, selectedCumulativeMode === 'cumulative');
  }
}

// Just the screen teardown + in-memory state clear — no network call. Split
// out of exitSolveAll() so handleRemoteSolveAllReset() below can reuse it
// without also triggering exitSolveAll's own final push (see that
// function's comment for why pushing right after a reset would be
// counterproductive here).
function _exitSolveAllScreenDom() {
  document.querySelector('main').style.display = '';
  document.querySelector('.actions').style.display = '';
  document.querySelector('.topic-selector-wrap').style.display = '';
  document.getElementById('resultPanel').style.display = '';
  document.getElementById('recentAttemptsPanel').style.display = '';
  document.getElementById('attemptTopicsPanel').style.display = '';
  document.querySelector('header').style.display = '';

  closeSolveAllGrid();
  document.getElementById('solveAllMode').classList.remove('active');
  document.getElementById('stickyScore').classList.remove('visible');

  solveAllChecked = new Map();
  solveAllLocked  = new Set();
  solveAllAnswerHidden = new Set();
  solveAllProblems = [];
  solveAllAnswers = {};
  updateStickyScore();
  _freeSolveAllCards();
}

// A closed set's cards (about 11,000 elements for 150 problems) leave the
// page; opening a set builds them anew anyway. Not while they are still being
// built: math typeset outside the page is measured wrong, and would be kept
// in the cache that way. renderSolveAll calls this again once it is done.
let _saBuilds = 0;   // renderSolveAll runs under way
function _freeSolveAllCards() {
  if (_saBuilds || document.getElementById('solveAllMode').classList.contains('active')) return;
  const container = document.getElementById('solveAllContainer');
  if (!container) return;
  if (typeof releaseCardMotion === 'function') releaseCardMotion(container);
  container.replaceChildren();
}

function exitSolveAll() {
  if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();

  // Best-effort final push, catching whatever the last 15s tick missed —
  // must happen before solveAllProblems etc. get cleared below.
  if (typeof stopSolveAllSync === 'function') stopSolveAllSync();
  const finalSnap = buildSolveAllSnapshot();
  if (typeof pushSolveAllProgressOnExit === 'function' && finalSnap) {
    // After any round trip still running, not alongside it (js/account/solve-all-sync.js).
    pushSolveAllProgressOnExit(selectedQuizNum, selectedCumulativeMode === 'cumulative', finalSnap);
  }

  _exitSolveAllScreenDom();
}

// Called by js/account/solve-all-sync.js's _saSyncRoundTrip when a sync (on open, on
// the 15s tick, or right after the tab regains focus) discovers this exact
// session was reset on another device. Mirrors resetSolveAll()'s own UX
// exactly — fade out, land back on the choice/order picker — rather than
// applySolveAllReset()'s plain "zero everything in place, stay on this
// screen" behavior, which reads as the screen having quietly turned back
// into a brand-new session instead of communicating "this got reset."
// Deliberately does NOT push afterward the way exitSolveAll() does: the
// server row was JUST set to a tombstone (data:null) specifically so a
// stale device can tell "reset" apart from "never synced" — pushing our
// own (now-emptied) snapshot right back would immediately overwrite that
// tombstone with a real, if empty, row, which isn't needed here since
// nothing new happened locally worth saving.
function handleRemoteSolveAllReset() {
  applySolveAllReset();
  if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
  if (typeof stopSolveAllSync === 'function') stopSolveAllSync();

  const appPage = document.getElementById('appPage');
  appPage.classList.add('fading-out');
  setTimeout(() => {
    _exitSolveAllScreenDom();
    appPage.classList.remove('visible', 'fading-out');
    openSolveAllModal();
  }, 280);
}

function resetSolveAll() {
  if (!confirm('Reset all progress? This cannot be undone.')) return;
  clearSolveAllProgress();
  // Fires immediately (not queued for the next periodic push) and as a
  // tombstone rather than a delete, so another device's stale local copy
  // gets told "this was reset" instead of silently resurrecting itself the
  // next time it syncs — see js/account/solve-all-sync.js.
  if (typeof resetSolveAllProgressOnServer === 'function') {
    resetSolveAllProgressOnServer(selectedQuizNum, selectedCumulativeMode === 'cumulative');
  }
  if (typeof broadcastSolveAllReset === 'function') {
    broadcastSolveAllReset(selectedQuizNum, selectedCumulativeMode === 'cumulative');
  }
  // Same fade-out-then-swap pattern as goToMainMenu: appPage (the quiz
  // screen underneath solve-all) must actually be hidden before the order
  // selector shows, or its filter panel/buttons are left visible behind it.
  const appPage = document.getElementById('appPage');
  appPage.classList.add('fading-out');
  setTimeout(() => {
    exitSolveAll();
    appPage.classList.remove('visible', 'fading-out');
    openSolveAllModal();
  }, 280);
}

// solveAllChecked: index -> 'correct' | 'partial' | 'wrong' | 'revealed'
// solveAllLocked:  Set of indices locked for good (solved correctly)

function renderSolveAll() {
  const container = document.getElementById('solveAllContainer');
  const screen = document.getElementById('solveAllLoadingScreen');
  const subEl  = document.getElementById('solveAllLoadingSub');
  // The progress card waits for the cards: shown alone while they build, it
  // flashed for a moment before the page (css/entire-set.css, .rd-held).
  const sticky = document.getElementById('stickyScore');
  if (sticky) { sticky.classList.remove('rd-reveal'); sticky.classList.add('rd-held'); }
  const reveal = () => {
    if (!sticky || !sticky.classList.contains('rd-held')) return;
    sticky.classList.remove('rd-held');
    sticky.classList.add('rd-reveal');
  };

  // Make sure the persistent render cache (see math-cache.js) has finished
  // loading from IndexedDB before we check it per-card below — on a normal
  // page load this resolves almost immediately since it's kicked off as
  // soon as math-cache.js runs, so this is usually a no-op wait.
  // Its sets' maths built at deploy (js/maths/math-cache.js) too.
  const sets = solveAllProblems.map(p => p._quizNum || selectedQuizNum);
  // The loading screen goes up now, not after the cache and the prebuilt
  // maths load: until then the page showed empty (user 2026-12-05).
  if (container) container.style.opacity = '0';
  if (screen) { screen.classList.remove('colliding', 'leaving'); screen.classList.add('active'); }
  // From the top: the All problems card makes the page tall at once, so it
  // kept the setup page's scroll, and the title showed above the loading screen.
  scrollScreenToTop();
  _saBuilds++;
  const built = () => { _saBuilds--; _freeSolveAllCards(); };   // left meanwhile: the cards go now
  initMathCache()
    .then(() => (typeof loadPrebuiltMath === 'function' ? loadPrebuiltMath(sets) : null))
    .then(() => {
    // Only show the "first time takes longer" hint when it's actually true
    // for this batch — a fully-cached repeat visit shouldn't imply a wait
    // that isn't coming.
    if (subEl) {
      const hasUncached = solveAllProblems.some(p => getCachedMathHTML(mathCacheKeyFor(p), p.text) === null);
      subEl.classList.toggle('show', hasUncached);
    }
    return runWithLoadingScreen(screen, container, () => buildSolveAllCards(container), cacheTypesetBatch)
      .then((v) => { reveal(); return v; }, (e) => { reveal(); throw e; })
      .then(finalizeFreshMathCache)
      .then(() => { if (typeof prepareCardMotion === 'function') prepareCardMotion(container); });
  }, reveal).then(built, (e) => { built(); throw e; });
}
