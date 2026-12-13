// The cards of an Entire set: building them, keeping their typeset maths for the
// next visit, checking one answer, showing and hiding the correct one.

// Called after each batch of cards actually gets typeset by MathJax (i.e.
// excluding cards restored from cache). Captures the fresh output — HTML
// plus the exact CSS rules it needs (extractCssForHtml), as one bundle —
// so the next time solve-all is opened, even after a reload, these same
// cards can skip MathJax entirely and still render correctly on their
// own. See math-cache.js's file header for why HTML and CSS are stored
// together rather than through a separate shared stylesheet.
//
// Async, and every write below is awaited (not fire-and-forget):
// storeCachedMathHTML returns its IndexedDB write's own promise,
// resolving only once that transaction's oncomplete actually fires —
// i.e. once the browser considers it durably committed, not just handed
// off. renderMathInBatches awaits this function before starting the next
// batch, so a reload can't land between "this batch looked done" and
// "its write actually finished" — the remaining risk is only ever
// whatever's still in the very batch the user interrupted mid-typeset,
// which was never cached at all and just re-typesets cleanly next time.
//
// Also records each card in _freshlyCachedThisRender so
// finalizeFreshMathCache can double-check it once the whole render is
// done (see that function for why).
let _freshlyCachedThisRender = [];

// The problem, and its cache key, that each Solve-All card was built for.
// Typesetting runs a batch at a time, asynchronously: by the time a batch is
// cached, Solve-All may already have been reopened for another quiz, and
// solveAllProblems[i] / selectedQuizNum then describe a different problem.
// Looking them up that late stored one quiz's cards under another quiz's
// keys, with a matching text hash, so those problems later showed the wrong
// text from the cache.
const _saCardSource = new WeakMap();

async function cacheTypesetBatch(batch) {
  for (const card of batch) {
    const src = _saCardSource.get(card);
    if (!src) continue;
    const textEl = card.querySelector('.problem-text');
    if (!textEl) continue;
    // Figures go into the cache as their original <img> (js/maths/figure-style.js
    // swaps in the redrawn SVG on display), so a cached card never keeps a
    // drawing that a later export has changed.
    const html = typeof figuresAsOriginal === 'function' ? figuresAsOriginal(textEl.innerHTML) : textEl.innerHTML;
    const css = extractCssForHtml(html);
    await storeCachedMathHTML(src.key, mathCacheHashOf(src.p.text), html, css);
    _freshlyCachedThisRender.push(src);
  }
}

// Safety net, run once after the whole card-building pass finishes (see
// renderSolveAll). extractCssForHtml is called
// per-batch, immediately after that batch's own typesetting — real
// testing found that MathJax's dynamic stylesheet can still lag a frame
// behind at that exact point even with the frame tick renderMathInBatches
// now inserts first, so a card can end up cached with only some (or
// none) of the CSS rules it actually needs. By the time the *entire*
// render is finished, that stylesheet is unambiguously complete and
// stable — so re-running extraction here, against the final state, and
// overwriting anything that was captured incompletely, closes the gap
// for good regardless of exactly where the per-batch timing lands.
async function finalizeFreshMathCache() {
  const entries = _freshlyCachedThisRender;
  _freshlyCachedThisRender = [];
  for (const { p, key } of entries) {
    const existing = getCachedMathHTML(key, p.text);
    if (!existing) continue; // text changed again already, or something else invalidated it — skip
    const css = extractCssForHtml(existing.html);
    if (css && css !== existing.css) {
      await storeCachedMathHTML(key, mathCacheHashOf(p.text), existing.html, css);
    }
  }
}

// Builds solve-all cards in small batches, yielding a frame between
// each — a plain forEach over 100+ cards is fast in absolute terms but
// still blocks the main thread long enough to freeze the loading
// animation (see runWithLoadingScreen in math-render.js for why that
// matters). Returns a promise so the caller can wait for it to finish.
function buildSolveAllCards(container, batchSize = 12) {
  if (typeof releaseCardMotion === 'function') releaseCardMotion(container);
  container.innerHTML = '';

  // Every card restored from cache carries its own CSS bundled with its
  // HTML (see math-cache.js) — collect those snippets as we go and keep
  // injecting the running union after each batch, so cards already on
  // screen always have the rules they need by the time they're visible,
  // without waiting for the whole set to finish building.
  const restoredCss = [];

  return new Promise((resolve, reject) => {
    let i = 0;

    function step() {
      try {
        const frag = document.createDocumentFragment();
        const end = Math.min(i + batchSize, solveAllProblems.length);
        const batchStart = i;

        for (; i < end; i++) {
          const p = solveAllProblems[i];
          const card = document.createElement('div');
          card.className = 'problem-card';
          card.id = 'sa-card-' + i;
          _saCardSource.set(card, { p, key: mathCacheKeyFor(p) });

          // If this exact problem text was already typeset in a previous
          // visit, reuse that HTML+CSS bundle directly and skip MathJax
          // for this card entirely (see math-cache.js). A 'mj-cached'
          // card whose text hasn't changed since caching needs no
          // re-typesetting; if the text has changed, getCachedMathHTML
          // returns null and we fall back to the normal raw-text path
          // below (MathJax will typeset it and cacheTypesetBatch will
          // capture a fresh bundle for it).
          const cached = getCachedMathHTML(mathCacheKeyFor(p), p.text);
          if (cached !== null) {
            card.classList.add('mj-cached');
            if (cached.css) restoredCss.push(cached.css);
          }

          card.innerHTML = `
            <div class="card-header">
              <span class="problem-index">${problemNumber(p._quizNum || selectedQuizNum, p.id)}</span>
              <span class="problem-num">${problemLabel(p._quizNum || selectedQuizNum, p.id)}</span>
              ${typeof adaptiveChipHtml === 'function' ? adaptiveChipHtml(p) : ''}
              ${typeof handoutButtonHtml === 'function' ? handoutButtonHtml(p._quizNum || selectedQuizNum) : ''}
              <span class="problem-topic">${p.topic}</span>
              ${typeof problemFlagHtml === 'function' ? problemFlagHtml(p._quizNum || selectedQuizNum, p.id) : ''}
            </div>
            ${typeof adaptiveWhyHtml === 'function' ? adaptiveWhyHtml(p) : ''}
            <div class="problem-text">${cached !== null ? cached.html : p.text}</div>
            <div class="answer-row">
              ${answerInputHtml(`sa-ans-${i}`)}
            </div>
            <div class="card-result">
              <div class="feedback" id="sa-fb-${i}"></div>
              <div class="card-fold"><div class="card-fold-text"></div></div>
            </div>
            <div class="card-check-row" id="sa-btnrow-${i}">
              <button class="forum-problem-btn" id="sa-forum-btn-${i}" title="Forum thread for ${problemLabel(p._quizNum || selectedQuizNum, p.id)}"
                aria-label="Discuss ${problemLabel(p._quizNum || selectedQuizNum, p.id)}"
                onclick="openForumForProblem(${p._quizNum || selectedQuizNum}, '${p.id}')">
                💬 <span class="forum-tab-label">Discuss</span> <span id="sa-forum-total-${i}"></span>
                <span class="forum-problem-btn-badge" id="sa-forum-badge-${i}" style="display:none;"></span>
                <span class="forum-problem-btn-at" id="sa-forum-at-${i}" style="display:none;">@</span>
              </button>
              <!-- Solve-them-all is the "work through it with help" mode, so
                   the solution is available from the start (unlike Random
                   quiz, where it only appears once scores are revealed). -->
              <button class="solution-btn" data-quiz="${p._quizNum || selectedQuizNum}" data-problem="${p.id}" style="display:none;"
                title="Worked solution for ${problemLabel(p._quizNum || selectedQuizNum, p.id)}"
                onclick="openSolution(${p._quizNum || selectedQuizNum}, '${p.id}')">📘 Solution</button>
              ${typeof mistakeButtonHtml === 'function' ? mistakeButtonHtml(p._quizNum || selectedQuizNum, p.id) : ''}
              <button class="check-problem-btn" id="sa-check-btn-${i}" onclick="checkSingleProblem(${i})">Check</button>
            </div>
          `;

          if (typeof placeCardParts === 'function') placeCardParts(card);
          frag.appendChild(card);

          // `i` is declared once, outside this for-loop, and shared across
          // the whole step() (it's how the function tracks progress across
          // requestAnimationFrame batches) — so a listener closing over it
          // directly would see whatever `i` has advanced to by the time
          // Enter is actually pressed, not this card's own index. Capture
          // it per-iteration so each card's listener checks itself.
          const idx = i;
          const ansInput = card.querySelector(`#sa-ans-${i}`);
          attachAnswerPreview(ansInput);
          ansInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); checkSingleProblem(idx); }
          });
          ansInput.addEventListener('input', () => _editSolveAllAnswer(idx, false));
        }

        // Attach this batch to the live DOM *before* restoring any saved
        // state below — restoreSolveAllCard looks elements up by ID via
        // document.getElementById, which only finds nodes that are
        // actually in the document (not ones still sitting in a fragment).
        container.appendChild(frag);
        // Same pass the Random-quiz render() does, once per batch so the
        // 📘 buttons appear as cards stream in.
        if (typeof refreshSolutionButtons === 'function') refreshSolutionButtons();

        // Cheap dedup-by-selector pass over whatever's been restored so
        // far (see injectRestoredStyles) — cards from this and every
        // earlier batch this build are covered before the browser gets a
        // chance to paint them without their glyph rules.
        if (restoredCss.length) injectRestoredStyles(restoredCss);

        for (let j = batchStart; j < end; j++) {
          const p = solveAllProblems[j];
          const status = solveAllChecked.get(j);
          if (status) restoreSolveAllCard(j, p, status, solveAllAnswers[p.id]);
        }

        if (i < solveAllProblems.length) {
          requestAnimationFrame(step);
        } else {
          resolve();
        }
      } catch (err) {
        reject(err);
      }
    }

    requestAnimationFrame(step);
  });
}

function restoreSolveAllCard(i, p, status, savedAnswer) {
  const card   = document.getElementById('sa-card-' + i);
  const ansEl  = document.getElementById('sa-ans-' + i);
  const fb     = document.getElementById('sa-fb-' + i);
  const btn    = document.getElementById('sa-check-btn-' + i);
  const btnRow = document.getElementById('sa-btnrow-' + i);
  // Saved as {ans, unit}; the field shows them together
  const saved = savedAnswer ? joinAnswer(savedAnswer.ans, savedAnswer.unit) : '';

  fb.classList.add('show');
  card.classList.remove('rd-editing');
  _saCheckLabel(btn, status);

  if (status === 'correct') {
    card.classList.add('correct');
    // Restore typed answer; fall back to correct answer if missing
    ansEl.value = savedAnswer ? saved : expectedAnswerText(p);
    ansEl.disabled = true;
    markAnswerInput(ansEl, 1);
    fb.classList.add('correct-fb');
    fb.innerHTML = `✓ Correct <span class="pts-badge pts-full">+1 pt</span>`;
    btn.textContent = '✓ Correct'; btn.classList.add('checked'); btn.disabled = true;

  } else if (status === 'partial') {
    card.classList.add('partial');
    ansEl.value = saved;
    ansEl.disabled = false;
    markAnswerInput(ansEl, 0.9);
    fb.classList.add('partial-fb');
    fb.innerHTML = `✓ Value correct, but unit needs fixing <span class="pts-badge pts-partial">+0.9 pt</span>`;
    btn.textContent = 'Retry'; btn.disabled = false;
    syncSeeAnswerButton(i);

  } else if (status === 'wrong') {
    card.classList.add('wrong');
    ansEl.value = saved;
    ansEl.disabled = false;
    markAnswerInput(ansEl, 0);
    fb.classList.add('wrong-fb');
    fb.innerHTML = `✗ Wrong answer <span class="pts-badge pts-zero">+0 pt</span>`;
    if (typeof showMistakeHit === 'function') showMistakeHit(fb, saved, p, p._quizNum || selectedQuizNum);
    btn.textContent = 'Retry'; btn.disabled = false;
    syncSeeAnswerButton(i);

  } else if (status === 'revealed') {
    // Answer seen but not solved yet: still open to try again (revealAnswer).
    card.classList.add('wrong');
    ansEl.value = saved;
    ansEl.disabled = false;
    markAnswerInput(ansEl, 0);
    fb.classList.add('wrong-fb');
    fb.innerHTML = solveAllAnswerHidden.has(i) ? hiddenAnswerFeedbackHtml() : revealedFeedbackHtml(p);
    if (typeof showMistakeHit === 'function') showMistakeHit(fb, saved, p, p._quizNum || selectedQuizNum);
    btn.textContent = 'Retry'; btn.classList.remove('checked'); btn.disabled = false;
    syncSeeAnswerButton(i);
  }
  syncCardFold(i);
}

function resetCardVisuals(i) {
  const card   = document.getElementById('sa-card-' + i);
  const ansEl  = document.getElementById('sa-ans-' + i);
  const fb     = document.getElementById('sa-fb-' + i);

  card.classList.remove('correct', 'partial', 'wrong', 'rd-editing');
  markAnswerInput(ansEl, null);
  fb.classList.remove('show', 'correct-fb', 'partial-fb', 'wrong-fb');
  fb.innerHTML = '';
  if (typeof clearMistakeHit === 'function') clearMistakeHit(card);
  if (typeof clearCardResult === 'function') clearCardResult(card);
  ansEl.disabled = false;
  ansEl.value = '';
}

// A wrong answer in Solve them all briefly lights up the card's
// "📘 Solution" button (css/solutions.css, .solution-btn-hint), a nudge
// toward it. Nothing when the problem has no solution (button hidden).
function hintSolutionButton(row) {
  const sol = row && row.querySelector('.solution-btn');
  if (!sol || sol.style.display === 'none') return;
  sol.classList.remove('solution-btn-hint');
  void sol.offsetWidth;                 // restart it on a second wrong answer
  sol.classList.add('solution-btn-hint');
}

// A wrong or almost-right card being answered again (the redesign): its
// result steps aside and the button reads Check until it is graded. Retry
// does this without grading the same answer again, and so does typing in
// the field. What was saved stays as it is until the new answer is checked.
function _editSolveAllAnswer(i, focus) {
  const card  = document.getElementById('sa-card-' + i);
  const ansEl = document.getElementById('sa-ans-' + i);
  const btn   = document.getElementById('sa-check-btn-' + i);
  if (!card || !ansEl || !btn || solveAllLocked.has(i)) return;
  if (!card.classList.contains('wrong') && !card.classList.contains('partial')) return;
  if (!card.classList.contains('rd-editing')) {
    card.classList.add('rd-editing');
    btn.textContent = 'Check';
    btn.removeAttribute('aria-label');
    btn.classList.remove('just-wrong');
    markAnswerInput(ansEl, null);
    ansEl.disabled = false;
  }
  if (focus) { ansEl.focus(); ansEl.select(); }
}

// The button's name when it shows only a mark (css/entire-set.css).
function _saCheckLabel(btn, status) {
  if (status === 'correct') btn.setAttribute('aria-label', 'Solved');
  else if (status === 'partial') btn.setAttribute('aria-label', 'Solved, 0.9 pt. Answer again');
  else btn.removeAttribute('aria-label');
}

function checkSingleProblem(i) {
  // Solved already: locked for good
  if (solveAllLocked.has(i)) return;
  {
    // Retry (or the ✓ of an almost-right answer): ready for a new answer.
    const c = document.getElementById('sa-card-' + i);
    if (c && (c.classList.contains('wrong') || c.classList.contains('partial')) && !c.classList.contains('rd-editing')) {
      _editSolveAllAnswer(i, true);
      return;
    }
  }
  // Answering again: the old result (eye, notes, the answer if it was shown)
  // stays hidden until the new one is in, or it would show for a moment.
  const wasEditing = document.getElementById('sa-card-' + i)?.classList.contains('rd-editing');
  const wasRevealed = solveAllChecked.get(i) === 'revealed';

  const p      = solveAllProblems[i];
  const card   = document.getElementById('sa-card-' + i);
  const ansEl  = document.getElementById('sa-ans-' + i);
  const fb     = document.getElementById('sa-fb-' + i);
  const btn    = document.getElementById('sa-check-btn-' + i);
  const btnRow = document.getElementById('sa-btnrow-' + i);

  const res = gradeAnswer(ansEl.value, p);
  const pts = res.pts;

  // Reset previous styling before re-applying
  card.classList.remove('correct', 'partial', 'wrong');
  fb.classList.remove('correct-fb', 'partial-fb', 'wrong-fb');

  // Disable the field while showing the result, and style it
  ansEl.disabled = true;
  markAnswerInput(ansEl, pts);

  // Card border
  if      (pts === 1)   card.classList.add('correct');
  else if (pts === 0.9) card.classList.add('partial');
  else                  card.classList.add('wrong');

  // Feedback + build button row
  fb.classList.add('show');

  if (pts === 1) {
    // ── Correct: lock permanently ──────────────────────────────────────────
    fb.classList.add('correct-fb');
    fb.innerHTML = `✓ Correct <span class="pts-badge pts-full">+1 pt</span>`;

    solveAllChecked.set(i, 'correct');
    solveAllLocked.add(i);

    btn.textContent = '✓ Correct';
    btn.classList.add('checked');
    btn.disabled = true;
    if (typeof flashCheckResult === 'function') flashCheckResult(btn, 'right');
    // Remove any old retry/see-answer buttons
    card.querySelectorAll('.btn-retry').forEach(el => el.remove());
    if (wasEditing) {
      // Nothing of the old result is on screen: take it away unseen.
      card.querySelector('.btn-see-answer')?.remove();
      if (typeof clearMistakeHit === 'function') clearMistakeHit(card);
      syncCardFold(i);
      card.classList.remove('rd-editing');
    } else {
      removeSeeButton(card);
      smoothCardChange(card, () => {
        if (typeof clearMistakeHit === 'function') clearMistakeHit(card);
        syncCardFold(i);
      });
    }

  } else {
    // ── Wrong or partial: allow retry ──────────────────────────────────────
    const resultType = pts === 0.9 ? 'partial' : 'wrong';
    // Once its answer has been seen a problem stays 'revealed' until it is
    // solved: that status outranks wrong and partial in the cross-device
    // merge (_saStatusRank, js/account/solve-all-sync.js), so going back to them
    // would only be undone by the next sync.
    solveAllChecked.set(i, wasRevealed ? 'revealed' : resultType);
    if (resultType === 'wrong' && typeof flashCheckResult === 'function') flashCheckResult(btn, 'wrong');
    // Every wrong answer lights Solution up for a moment (css/exam.css).
    if (resultType === 'wrong') hintSolutionButton(btnRow);

    // Settings > Study > "Reveal wrong answer instantly" — a genuinely
    // wrong answer (not partial-credit unit slip-ups, which still get a
    // real shot at just fixing the unit) skips straight to revealAnswer(i)
    // instead of the manual "See correct answer" step below.
    if (!wasRevealed && resultType === 'wrong' && typeof getSetting === 'function' && getSetting('study', 'revealWrongInstantly') === true) {
      revealAnswer(i);
      return;
    }

    fb.classList.add(pts === 0.9 ? 'partial-fb' : 'wrong-fb');
    // The answer is no secret any more once revealed: a wrong one shows
    // it, unless it was hidden again.
    fb.innerHTML = answerFeedbackHtml(res, p, wasRevealed && !solveAllAnswerHidden.has(i));

    // Update check button label but keep it active for retry
    btn.textContent = 'Retry';
    btn.classList.remove('checked');
    btn.disabled = false;
    // Re-enable the field for retry
    ansEl.disabled = false;

    syncSeeAnswerButton(i);
    smoothCardChange(card, () => {
      card.classList.remove('rd-editing');
      if (typeof showMistakeHit === 'function') showMistakeHit(fb, ansEl.value, p, p._quizNum || selectedQuizNum, true);
      syncCardFold(i);
    });
  }

  _saCheckLabel(btn, solveAllChecked.get(i));
  updateStickyScore();
  saveSolveAllProgress();
  if (typeof broadcastSolveAllChange === 'function') broadcastSolveAllChange();

  // That was the last one: every problem is correct now. Only on this
  // device's own Check, never on a sync or a reopen (js/entire-set/solve-all-celebrate.js).
  if (pts === 1 && typeof playSolveAllCelebration === 'function'
      && solveAllProblems.every((_, j) => solveAllChecked.get(j) === 'correct')) {
    const n = selectedQuizNum;
    const label = selectedCumulativeMode === 'cumulative' && n >= 2 ? `Sets 1–${n}` : `Set ${n}`;
    const total = solveAllProblems.length;
    // After the card's own ✓ flash.
    setTimeout(() => playSolveAllCelebration({ total, label }), 450);
  }
}

// The feedback line of a card whose answer was revealed, and of one whose
// answer was hidden again.
function revealedLineHtml(p) {
  return `👁 Correct answer ≈ <strong>${fmt(p.answer)}</strong> ${fmtUnit(p.units)}`;
}
function revealedFeedbackHtml(p) {
  return `${revealedLineHtml(p)} <span class="pts-badge pts-zero">+0 pt</span>`;
}
function hiddenAnswerFeedbackHtml() {
  return `👁 Correct answer hidden <span class="pts-badge pts-zero">+0 pt</span>`;
}

// The card's answer button, added if missing: "See correct answer", or
// "Hide correct answer" while a revealed answer is on show.
function syncSeeAnswerButton(i) {
  const card = document.getElementById('sa-card-' + i);
  const btn  = document.getElementById('sa-check-btn-' + i);
  if (!card || !btn) return;
  let seeBtn = card.querySelector('.btn-see-answer');
  if (!seeBtn) {
    seeBtn = document.createElement('button');
    seeBtn.className = 'btn-see-answer see-entering';
    seeBtn.addEventListener('animationend', () => seeBtn.classList.remove('see-entering'), { once: true });
    seeBtn.innerHTML = SEE_ANSWER_HTML;
    btn.before(seeBtn);
    placeCardParts(card);
  }
  const shown = solveAllChecked.get(i) === 'revealed' && !solveAllAnswerHidden.has(i);
  const label = shown ? 'Hide correct answer' : 'See correct answer';
  seeBtn.title = label;
  seeBtn.setAttribute('aria-label', label);
  seeBtn.classList.toggle('open', shown);
  seeBtn.onclick = () => (shown ? hideRevealedAnswer(i) : revealAnswer(i));
}

// The box under the field (Inline and Tabs): what's left to fix in the answer,
// and the correct answer while it's on show.
function syncCardFold(i) {
  const card = document.getElementById('sa-card-' + i);
  const fold = card && card.querySelector('.card-fold');
  if (!fold) return;
  const status = solveAllChecked.get(i);
  const p = solveAllProblems[i];
  const lines = [];
  if (status && status !== 'correct') {
    const notice = answerNoticeHtml(gradeAnswer(document.getElementById('sa-ans-' + i).value, p), p, status === 'revealed');
    // The unit as it is written: in³, m/s².
    if (notice) lines.push(`<div class="rd-fold-notice">${notice.replace(/<strong>([^<]*)<\/strong>/g, (m, u) => `<strong>${_prettyUnit(u)}</strong>`)}</div>`);
    if (status === 'revealed' && !solveAllAnswerHidden.has(i)) {
      const key = String(_keyText(p)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      lines.push(`<div class="rd-fold-key">Correct answer <span class="rd-fold-val">${key}</span></div>`);
    }
  }
  setCardFold(fold, lines.join(''));
}

// "Hide correct answer": takes the answer off the card again. The card
// still counts as revealed; "See correct answer" brings it back.
function hideRevealedAnswer(i) {
  const fb = document.getElementById('sa-fb-' + i);
  solveAllAnswerHidden.add(i);
  const p = solveAllProblems[i];
  if (fb) fb.innerHTML = hiddenAnswerFeedbackHtml();
  if (typeof showMistakeHit === 'function') showMistakeHit(fb, document.getElementById('sa-ans-' + i).value, p, p._quizNum || selectedQuizNum);
  syncSeeAnswerButton(i);
  smoothCardChange(fb.closest('.problem-card'), () => syncCardFold(i));
}

// "See correct answer": shows the answer under the field without locking
// the card — the worked solution is open from the start in this mode
// anyway. The card counts as ✗ ('revealed') until it is answered
// correctly, which then counts as ✓ like any other correct answer.
function revealAnswer(i) {
  const p      = solveAllProblems[i];
  const card   = document.getElementById('sa-card-' + i);
  const ansEl  = document.getElementById('sa-ans-' + i);
  const fb     = document.getElementById('sa-fb-' + i);
  const btn    = document.getElementById('sa-check-btn-' + i);

  solveAllChecked.set(i, 'revealed');
  solveAllAnswerHidden.delete(i);
  card.classList.remove('rd-editing');

  // Wrong colour: it isn't solved. What the student typed stays in the field.
  card.classList.remove('correct', 'partial', 'wrong');
  card.classList.add('wrong');
  markAnswerInput(ansEl, 0);
  ansEl.disabled = false;

  fb.classList.remove('correct-fb', 'partial-fb', 'wrong-fb');
  fb.classList.add('show', 'wrong-fb');
  fb.innerHTML = revealedFeedbackHtml(p);
  if (typeof showMistakeHit === 'function') showMistakeHit(fb, ansEl.value, p, p._quizNum || selectedQuizNum);

  btn.textContent = 'Retry';
  btn.classList.remove('checked');
  btn.disabled = false;

  // Now "Hide correct answer"
  card.querySelectorAll('.btn-retry').forEach(el => el.remove());
  syncSeeAnswerButton(i);
  smoothCardChange(card, () => syncCardFold(i));

  updateStickyScore();
  saveSolveAllProgress();
  if (typeof broadcastSolveAllChange === 'function') broadcastSolveAllChange();
}
