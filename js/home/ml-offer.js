// ── ML offer on Home ─────────────────────────────────────────────────────────
// Now and then someone who takes practice exams but has never let ML pick
// the problems finds a card in place of the empty Add scenario slots: ML
// practice, aimed at their weak spots, with Try and a cross. Try opens the
// practice exam setup for their set with ML guidance on and the Weak spots
// goal, brings the ML section into view and pulses it, so they see what
// changed; Start is then theirs to press.
//
// Who: signed in, ML never switched on for any set nor saved in a scenario,
// and a set with a model.
// The moment: someone who has never taken a practice exam gets it when the
// page loads (a reason to start: "Learns your weak spots as you go");
// everyone else back on Home right after finishing one (after the scenario
// offer, which goes first then).
// How often: at least 24 h after this device first opened the site, at most once
// a week and twice in all, never again once tried. The rules every Home
// offer shares (one per load, 3 h apart, Home only, never in Safe Exam
// Browser) are in js/home/home-offers.js.
(function () {
  const H = window.HomeOffers;
  if (!H) return;
  const NAME = 'ml';
  const OFFER_KEY = STORAGE_PREFIX + '-ml-offer';
  const MAX_SHOWS = 2;
  const GOAL = 'weak';

  // Testing: ?mloffer, see HomeOffers.forced.
  const forced = H.forced('mloffer') !== null;

  const record = () => H.readRecord(OFFER_KEY);
  function save(patch) {
    try { localStorage.setItem(OFFER_KEY, JSON.stringify(Object.assign(record(), patch))); } catch (e) { /* nothing kept */ }
  }

  const sets = () => (typeof QUIZZES !== 'undefined' ? QUIZZES.map((q, i) => (q.enabled ? i + 1 : 0)).filter(Boolean) : []);
  const mlSets = () => (typeof adaptiveAvailable === 'function' ? sets().filter((n) => adaptiveAvailable(n)) : []);
  const attempts = () => { try { return typeof loadStats === 'function' ? loadStats() : []; } catch (e) { return []; } };

  // ML switched on for any set now, or kept in a saved scenario.
  function mlUsed() {
    for (let n = 1; n <= 12; n++) {
      try { if (localStorage.getItem(STORAGE_PREFIX + '_filtermode_q' + n) === 'adaptive') return true; } catch (e) { return true; }
    }
    const list = typeof getSetting === 'function' ? getSetting('study', 'scenarios') : null;
    return Array.isArray(list) && list.some((s) => s && s.ml);
  }

  // The set to try it on: the one of their latest practice exam if it has a
  // model, else the newest set that has one.
  function pickSet() {
    const ok = mlSets();
    if (!ok.length) return 0;
    const last = attempts().slice().sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
    return last && ok.includes(last.quizNum) ? last.quizNum : ok[ok.length - 1];
  }

  function due() {
    const r = record();
    const now = Date.now();
    return !r.done && H.signedIn() &&
      now - H.firstSeen >= H.DAY &&
      (r.count || 0) < MAX_SHOWS &&
      now - (r.last || 0) >= 7 * H.DAY &&
      !mlUsed() && pickSet() > 0 &&
      H.open();
  }

  let offer = null;   // { card, stop }

  // moment: 'load' (only for those with no practice exam yet) or 'exam'.
  function show(moment) {
    if (offer) return;
    const fresh = attempts().length === 0;
    if (!forced && (moment === 'load') !== fresh) return;
    if (forced ? !(H.onHome() && pickSet()) : !due()) return;
    const card = H.card('ml-offer', 'ML practice',
      `<span class="ho-glyph" aria-hidden="true">${H.icons.ml}</span>`,
      'ML practice', fresh ? 'Learns your weak spots as you go | try it?' : 'Aims at your weak spots | try it?',
      `<button type="button" class="to-btn to-yes ao-get" aria-label="Try ML practice" title="Open the practice exam with ML on">${H.icons.arrow}<span>Try</span></button>
       <button type="button" class="to-btn to-no" aria-label="No, thanks" title="No, thanks">${H.icons.cross}</button>`);
    if (!H.claim(NAME, forced)) return;
    if (!H.place(card)) { H.release(NAME); return; }
    if (!forced) { const r = record(); save({ count: (r.count || 0) + 1, last: Date.now() }); }
    const stop = H.onLeaveHome(() => end());
    offer = { card, stop };
    const yes = card.querySelector('.to-yes');
    yes.addEventListener('click', take);
    card.querySelector('.to-text').addEventListener('click', () => yes.click());
    card.querySelector('.to-no').addEventListener('click', () => end());
  }

  function take() {
    const n = pickSet();
    if (!forced) save({ done: true });
    end();
    if (!n) return;
    // The practice exam setup as if they had switched ML on themselves
    // (js/exam/exam-setup.js toggleExamMl): this set, this set only, ML guidance
    // on, aimed at weak spots.
    try {
      localStorage.setItem(STORAGE_PREFIX + '_filtermode_q' + n, 'adaptive');
    } catch (e) { return; }
    if (typeof setAdaptiveGoal === 'function') setAdaptiveGoal(n, GOAL);
    if (typeof selectQuiz === 'function' && typeof selectedQuizNum !== 'undefined' && selectedQuizNum !== n) selectQuiz(n);
    if (typeof setHomeCumulative === 'function') setHomeCumulative(false);
    if (typeof openHomeSetup === 'function') openHomeSetup('quiz');
    if (typeof renderExamSetup === 'function') renderExamSetup();
    // Once the page has come in: the ML section, pulsing.
    setTimeout(() => H.spotlight(document.getElementById('examMl')), 450);
  }

  function end() {
    if (!offer) return;
    const o = offer;
    offer = null;
    o.stop();
    H.release(NAME);
    H.restoreSlots(o.card);
  }
  window.endMlOffer = end;

  H.ready.then(() => show('load'));
  H.afterExam(() => show('exam'), 2);
})();
