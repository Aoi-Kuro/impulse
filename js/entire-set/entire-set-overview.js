// Entire set at a glance: the All problems card and window, the jump to a
// problem, and the progress box (#stickyScore).

// ── All problems, above the first card ──
// The Stats card's grid for the open set, by number whatever order the cards
// are in, coloured by this Entire set's own progress (Stats has the practice
// exams'). Patched in place on every change, so a box fades to its colour. Twice:
// the card, and the window the progress box opens once the card has scrolled
// away (openSolveAllGrid).
let _saOverviewFor = null;   // the solveAllProblems the grid was built for
const SA_OVERVIEW_LOOK = {
  correct:  ['score-box-correct', 'solved'],
  partial:  ['score-box-partial', 'solved, unit off (0.9)'],
  wrong:    ['score-box-wrong', 'wrong so far'],
  revealed: ['score-box-wrong', 'answer revealed'],
};
function syncSolveAllOverview() {
  const card = document.getElementById('saOverviewGrid');
  const pop = document.getElementById('saGridPop');
  if (!card || !pop) return;
  if (_saOverviewFor !== solveAllProblems) {
    _saOverviewFor = solveAllProblems;
    const place = (p) => {
      const n = p._quizNum || selectedQuizNum;
      return n * 1000 + QUIZZES[n - 1].problems.findIndex((x) => x.id === p.id);
    };
    [card, pop].forEach((grid) => grid.replaceChildren(...solveAllProblems
      .map((p, i) => [place(p), p, i])
      .sort((a, b) => a[0] - b[0])
      .map(([, p, i]) => {
        const n = p._quizNum || selectedQuizNum;
        const box = document.createElement('button');
        box.type = 'button';
        if (grid === card) box.tabIndex = -1;   // the cards themselves are the keyboard's way through
        box.dataset.i = String(i);
        box.dataset.name = (n === selectedQuizNum ? '' : `Set ${n} `) + problemLabel(n, p.id);
        box.textContent = String(problemNumber(n, p.id) || p.id);
        box.onclick = () => { closeSolveAllGrid(); goToSolveAllCard(i); };
        return box;
      })));
  }
  [...card.children, ...pop.children].forEach((box) => {
    const [cls, word] = SA_OVERVIEW_LOOK[solveAllChecked.get(+box.dataset.i)] || ['score-box-unattempted', 'not tried yet'];
    const name = 'score-box ' + cls;
    const title = `${box.dataset.name} | ${word}`;
    if (box.className !== name) box.className = name;
    if (box.title !== title) { box.title = title; box.setAttribute('aria-label', title); }
  });
}

// The progress box's button for the same grid: there once the card has gone
// up under the top bar, away again when it is back on view.
(function watchSolveAllOverview() {
  const card = document.getElementById('saOverview');
  const tools = document.getElementById('stickyTools');
  if (!card || !tools || !('IntersectionObserver' in window)) return;
  new IntersectionObserver((entries) => {
    const e = entries[entries.length - 1];
    // No height: the set is closed.
    const past = !e.isIntersecting && e.boundingClientRect.height > 0 && e.boundingClientRect.top < 0;
    tools.classList.toggle('has-grid', past);
  }, { rootMargin: '-56px 0px 0px 0px' }).observe(card);
})();

// The window grows out of that button and closes back into it.
function openSolveAllGrid() {
  const modal = document.getElementById('saGridModal');
  const btn = document.getElementById('stickyGridBtn');
  if (!modal || modal.classList.contains('open')) return;
  const box = modal.querySelector('.modal-box');
  const b = btn.getBoundingClientRect();
  // Its place without the closed state's scale: centred in the window.
  const left = (window.innerWidth - box.offsetWidth) / 2, top = (window.innerHeight - box.offsetHeight) / 2;
  box.style.transformOrigin = `${Math.round(b.left + b.width / 2 - left)}px ${Math.round(b.top + b.height / 2 - top)}px`;
  modal.classList.add('open');
  document.getElementById('saGridClose').focus({ preventScroll: true });
}
function closeSolveAllGrid() {
  const modal = document.getElementById('saGridModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  document.getElementById('stickyGridBtn').focus({ preventScroll: true });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.getElementById('saGridModal')?.classList.contains('open')) {
    e.stopPropagation();
    closeSolveAllGrid();
  }
}, true);
// The top bar stays in reach above the window: going elsewhere from it
// closes the window too.
document.addEventListener('click', (e) => {
  const modal = document.getElementById('saGridModal');
  if (modal && modal.classList.contains('open') && !modal.contains(e.target) && !e.target.closest?.('#stickyGridBtn')) closeSolveAllGrid();
}, true);

// Brings card i under the top bar and lights its outline for a moment. A
// near one is scrolled to; for a far one the page fades out and back in
// there, since the cards between have no real height until they are drawn
// and a scroll past them would stutter and miss.
let _saGoing = false;
async function goToSolveAllCard(i) {
  const card = document.getElementById('sa-card-' + i);
  const mode = document.getElementById('solveAllMode');
  if (!card || _saGoing) return;
  const hidden = !card.getClientRects().length;   // by "flagged only"
  const still = document.documentElement.classList.contains('settings-reduce-motion') ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  const line = (parseFloat(getComputedStyle(document.body).getPropertyValue('--top-bar-h')) || 56) + 16;
  const off = () => card.getBoundingClientRect().top - line;
  const light = () => {
    if (!still) card.animate([{ borderColor: 'var(--accent)', offset: 0 }, { borderColor: 'var(--accent)', offset: 0.5 }], { duration: 1400, easing: 'ease' });
  };
  if (!still && !hidden && Math.abs(off()) < window.innerHeight * 1.5) {
    window.scrollBy({ top: off(), behavior: 'smooth' });
    light();
    return;
  }
  _saGoing = true;
  const fade = still ? null : mode.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease', fill: 'forwards' });
  try {
    if (fade) await fade.finished;
    if (hidden) { setSolveAllFlagFilter(false, true); syncSolveAllFlagFilter(true); }
    // The cards around it get their real heights as they are drawn: until it stays put.
    for (let k = 0, ok = 0; k < 20 && ok < 3; k++) {
      const before = window.scrollY;
      if (Math.abs(off()) >= 1) window.scrollBy({ top: off(), behavior: 'instant' });
      ok = Math.abs(window.scrollY - before) < 1 ? ok + 1 : 0;
      await new Promise((r) => requestAnimationFrame(r));
    }
  } finally {
    if (fade) { mode.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease' }); fade.cancel(); }
    _saGoing = false;
  }
  light();
}

function updateStickyScore() {
  syncSolveAllOverview();
  const total = solveAllProblems.length;
  let nCorrect = 0, nPartial = 0, nWrong = 0;
  for (const v of solveAllChecked.values()) {
    if      (v === 'correct')               nCorrect++;
    else if (v === 'partial')               nPartial++;
    else  /* 'wrong' | 'revealed' */        nWrong++;
  }
  // Solved: right, or right but for the unit (0.9).
  const solved = nCorrect + nPartial;
  document.getElementById('stickyNum').textContent     = solved;
  document.getElementById('stickyDen').textContent     = total;
  document.getElementById('stickyCorrect').textContent = nCorrect;
  document.getElementById('stickyPartial').textContent = nPartial;
  document.getElementById('stickyWrong').textContent   = nWrong;
  const label = (id, text) => { const el = document.getElementById(id); if (el) el.setAttribute('aria-label', text); };
  label('stickyCorrectWrap', `${nCorrect} correct`);
  label('stickyPartialWrap', `${nPartial} almost correct`);
  label('stickyWrongWrap', `${nWrong} wrong`);
  const bar = document.getElementById('stickyBar');
  if (bar) bar.style.width = total ? `${(solved / total * 100).toFixed(1)}%` : '0';
}
