// ── Scenario offer on Home ───────────────────────────────────────────────────
// Someone who keeps starting the same kind of practice exam (same set, Draw
// from and mode, 3 times or more in the last 3 weeks) and has no scenario
// for it finds a card in place of the empty Add scenario slots: save it as
// a scenario, with Save and a cross. Save puts it on Home straight away
// (js/home/scenarios.js scenarioOffer), named as the editor would name it, with
// the set's filter or ML as they stand now; the new card then pulses, so
// they see where it went.
//
// The moment: back on Home right after finishing a practice exam.
// How often: at least 24 h after this device first opened the site, at most once
// a week and twice in all, never again once saved. The rules every Home
// offer shares (one per load, 3 h apart, Home only, never in Safe Exam
// Browser) are in js/home/home-offers.js; it also needs a free slot.
(function () {
  const H = window.HomeOffers;
  if (!H) return;
  const NAME = 'scenario';
  const OFFER_KEY = STORAGE_PREFIX + '-scenario-offer';
  const MAX_SHOWS = 2;
  const MIN_STARTS = 3;
  const WINDOW = 21;   // days looked back

  // Testing: ?scenariooffer, see HomeOffers.forced.
  const forced = H.forced('scenariooffer') !== null;

  const record = () => H.readRecord(OFFER_KEY);
  function save(patch) {
    try { localStorage.setItem(OFFER_KEY, JSON.stringify(Object.assign(record(), patch))); } catch (e) { /* nothing kept */ }
  }
  const S = () => window.scenarioOffer;
  const attempts = () => { try { return typeof loadStats === 'function' ? loadStats() : []; } catch (e) { return []; } };
  const enabled = (n) => typeof QUIZZES !== 'undefined' && !!QUIZZES[n - 1] && QUIZZES[n - 1].enabled;

  // The kind of practice exam started most often lately with no scenario
  // yet: { quiz, cum, locked, count }, or null.
  function frequent(min) {
    const since = Date.now() - WINDOW * H.DAY;
    const seen = {};
    attempts().forEach((a) => {
      const t = Date.parse(a.date);
      if (!(t >= since) || !enabled(a.quizNum)) return;
      const cum = a.mode === 'cumulative' && a.quizNum >= 2;
      const k = `${a.quizNum}|${cum ? 1 : 0}|${a.locked ? 1 : 0}`;
      const e = seen[k] || (seen[k] = { quiz: a.quizNum, cum, locked: !!a.locked, count: 0, last: 0 });
      e.count++;
      e.last = Math.max(e.last, t);
    });
    return Object.values(seen)
      .filter((e) => e.count >= min && !S().has(e.quiz, e.cum, e.locked))
      .sort((a, b) => b.count - a.count || b.last - a.last)[0] || null;
  }

  function due() {
    const r = record();
    const now = Date.now();
    return !r.done && !!S() && S().room() && H.signedIn() &&
      now - H.firstSeen >= H.DAY &&
      (r.count || 0) < MAX_SHOWS &&
      now - (r.last || 0) >= 7 * H.DAY &&
      !!frequent(MIN_STARTS) &&
      H.open();
  }

  let offer = null;   // { card, sc, stop }

  function show() {
    if (offer) return;
    if (forced ? !(H.onHome() && S() && S().room()) : !due()) return;
    // Forced: the most frequent kind, else Set #1.
    const kind = frequent(forced ? 1 : MIN_STARTS) || (forced ? { quiz: 1, cum: false, locked: false } : null);
    const sc = kind && S().like(kind.quiz, kind.cum, kind.locked);
    if (!sc) return;
    const label = (kind.cum ? `Sets #1–${kind.quiz}` : `Set #${kind.quiz}`) + (kind.locked ? ' in lockdown' : '');
    const name = H.esc(sc.name);
    const card = H.card('scenario-offer', `Save ${sc.name} as a scenario`,
      `<span class="ho-glyph" aria-hidden="true">${H.icons.slot}</span>`,
      `Save “${name}”?`,
      `<span class="ao-wide">You often start ${label} | one tap next time</span><span class="ao-narrow">You often start ${label}</span>`,
      `<button type="button" class="to-btn to-yes ao-get" aria-label="Save ${name} as a scenario" title="Save it on Home">${H.icons.plus}<span>Save</span></button>
       <button type="button" class="to-btn to-no" aria-label="No, thanks" title="No, thanks">${H.icons.cross}</button>`);
    if (!H.claim(NAME, forced)) return;
    if (!H.place(card)) { H.release(NAME); return; }
    if (!forced) { const r = record(); save({ count: (r.count || 0) + 1, last: Date.now() }); }
    const stop = H.onLeaveHome(() => end());
    offer = { card, sc, stop };
    const yes = card.querySelector('.to-yes');
    yes.addEventListener('click', take);
    card.querySelector('.to-text').addEventListener('click', () => yes.click());
    card.querySelector('.to-no').addEventListener('click', () => end());
  }

  function take() {
    if (!offer) return;
    const saved = S().save(offer.sc);
    if (saved && !forced) save({ done: true });
    end();
    if (!saved) return;
    // The slots are drawn again by end(): the new scenario is the last one.
    const box = document.getElementById('homeSlots');
    const cards = box ? box.querySelectorAll('.home-scenario:not(.home-offer)') : [];
    setTimeout(() => H.spotlight(cards[cards.length - 1]), 120);
  }

  function end() {
    if (!offer) return;
    const o = offer;
    offer = null;
    o.stop();
    H.release(NAME);
    H.restoreSlots(o.card);
  }
  window.endScenarioOffer = end;

  // Right after a practice exam, back on Home (first in line then). Test
  // mode shows it on load.
  if (forced) H.ready.then(show);
  H.afterExam(show, 1);
})();
