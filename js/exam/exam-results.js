// A checked practice exam: the Results and Review tabs, the checked cards, and
// the cards under the score (ML forecast, Last attempts, Topics).

// ── After Check answers: Results | Review ──
// The attempt page becomes its results (#appPage.rd-results): the Results
// tab shows the score card, the ML forecast, Last attempts and Topics; the
// Review tab the checked problems. Next attempt (requestNewQuiz) draws a
// new exam and leaves this mode (newQuiz).
function _setResultsMode(on) {
  const app = document.getElementById('appPage');
  const nav = document.getElementById('resultsNav');
  if (!app || !nav) return;
  const was = app.classList.contains('rd-results');
  app.classList.toggle('rd-results', on);
  if (was && !on) scrollScreenToTop(); // Next attempt starts at the top
  nav.hidden = !on;
  if (on) setResultsTab('results', true);
  else delete app.dataset.rtab;
  if (on && !was) _replayResultsIn(app);
}

// The results (and each tab switch) fade in, as the ML forecast did on the
// old score panel. Opacity only, on the panels under the tabs: no transform,
// so nothing fixed inside #appPage moves, and #appPage's own fadeInPage is
// never touched (replacing its animation would replay it).
function _replayResultsIn(app) {
  app.classList.remove('rd-results-in');
  void app.offsetWidth;
  app.classList.add('rd-results-in');
  clearTimeout(_replayResultsIn.t);
  _replayResultsIn.t = setTimeout(() => app.classList.remove('rd-results-in'), 400);
}

function setResultsTab(tab, quiet) {
  const app = document.getElementById('appPage');
  if (!app) return;
  const prevTab = app.dataset.rtab;
  app.dataset.rtab = tab;
  document.querySelectorAll('#resultsNav [role="tab"]').forEach((b) => {
    const on = b.dataset.rtab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  if (!quiet) scrollScreenToTop();
  if (!quiet && prevTab !== tab) _replayResultsIn(app);
}

// ── A checked card in the Review tab ──
// What was typed, in a box edged in the result's colour (left blank: an en
// dash; every box the same width, a longer answer cut short with the whole
// of it on hover), the points, and what to fix:
// the correct answer when it was wrong, the unit when only the unit was
// off. Under it one note: the common mistake the answer matches
// (js/problems/common-mistakes.js puts it in the feedback; it moves here), or what
// was wrong with how it was written. The old field and feedback line are
// hidden by css/exam.css while the attempt shows its results.
function _prettyUnit(u) {
  const sup = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '' };
  return String(u || '').trim()
    .replace(/\^\(?([+-]?\d+)\)?/g, (m, e) => e.split('').map(c => sup[c] ?? c).join(''))
    .replace(/\s*\*\s*/g, ' ');
}
function _prettyAnswer(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  const m = t.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:[eE]([+-]?\d+)|\s*\*\s*10\s*\^\s*\(?([+-]?\d+)\)?)?\s*(.*)$/);
  if (!m) return t;
  const exp = m[2] || m[3];
  const sup = _prettyUnit('^' + (exp || ''));
  // (No-break spaces: a long answer breaks before its unit.)
  return (m[1] + (exp ? '\u00a0×\u00a010' + sup : '') + (m[4] ? ' ' + _prettyUnit(m[4]) : '')).trim();
}
function _keyText(p) {
  const n = Number(p.answer);
  const num = Number.isFinite(n) ? (Math.abs(n) >= 1e-3 && Math.abs(n) < 1e7 ? String(+n.toPrecision(4)) : n.toExponential(3)) : String(p.answer);
  const u = (p.units || [])[0];
  return '≈ ' + num + (u && u !== '(none)' ? ' ' + _prettyUnit(u) : '');
}
function _buildReviewLine(card, res, p, typed, fb) {
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const r = res.pts === 1 ? 'c' : res.pts === 0.9 ? 'p' : 'w';
  const u = (p.units || [])[0];
  const unit = u && u !== '(none)' ? _prettyUnit(u) : '';
  const mine = _prettyAnswer(typed);
  let extra = '';
  if (r === 'w') {
    extra = `<span class="rd-rv-key">Correct answer <span class="rd-rv-val">${esc(_keyText(p))}</span></span>`;
  } else if (r === 'p' && unit) {
    const label = res.unitStatus === 'missing' ? 'Missing unit' : 'Correct unit';
    extra = `<span class="rd-rv-key">${label} <span class="rd-rv-val rd-r-p">${esc(unit)}</span></span>`;
  }
  const line = document.createElement('div');
  line.className = 'rd-rv';
  line.innerHTML = `<div class="rd-rv-line">
      <span class="rd-rv-answer rd-r-${r}" role="img" aria-label="${mine ? 'Your answer: ' + esc(mine) : 'No answer'}"><span class="rd-rv-typed${mine ? '' : ' rd-rv-blank'}">${mine ? esc(mine) : '–'}</span></span>
      <span class="rd-rv-pts rd-r-${r}">${r === 'c' ? '+1' : r === 'p' ? '+0.9' : '0'}</span>
      ${extra}
    </div>`;
  // One note under it.
  const hit = card.querySelector('.mistake-hit:not(.card-ghost)');
  let note = null;
  if (hit) {
    note = hit;
    // "A common mistake: moving down, ..." as one sentence.
    if (!note.querySelector('.rd-rv-lead')) {
      const first = note.firstChild;
      // Lowercased unless it starts with an abbreviation (SI, N, ...).
      if (first && first.nodeType === 3 && /^(?:[A-Z][a-z]|A\s)/.test(first.nodeValue)) {
        first.nodeValue = first.nodeValue[0].toLowerCase() + first.nodeValue.slice(1);
      }
      note.insertAdjacentHTML('afterbegin', '<span class="rd-rv-lead">A common mistake: </span>');
    }
  } else if (res.unitStatus === 'invalid' && r === 'w') {
    note = document.createElement('div');
    note.textContent = 'The unit is written in a way that can’t be read: a space multiplies (N m), / divides (m/s^2).';
  } else if (res.cyrillic) {
    note = document.createElement('div');
    note.textContent = ANSWER_MESSAGES.cyrillic;
  }
  if (note) {
    note.classList.add('rd-rv-note', 'rd-r-' + r);
    line.appendChild(note);
  }
  const old = card.querySelector('.rd-rv');
  if (old) old.remove();
  const answerRow = card.querySelector('.answer-row');
  (answerRow || card.querySelector('.problem-text')).after(line);
}

// A past attempt from Last attempts: Stats, then that attempt's review.
function openAttemptFromResults(hash) {
  openFullStatsFromQuiz();
  const startedAt = Date.now();
  (function wait() {
    const stats = document.getElementById('statsScreen');
    if (stats && stats.classList.contains('visible') && typeof openAttemptReview === 'function') {
      openAttemptReview(hash);
      return;
    }
    if (Date.now() - startedAt < 3000) setTimeout(wait, 60);
  })();
}

// A problem chip: that problem's card in the Review tab.
function showReviewCard(i) {
  setResultsTab('review', true);
  const card = document.getElementById('card-' + i);
  if (card) requestAnimationFrame(() => card.scrollIntoView({ behavior: 'smooth', block: 'center' }));
}

// ─── P⇄Q toggle (cumulative-mode result rows) ──────────────────────────────
// Builds a chip's inner markup with both labels present (see the .pq-label
// CSS rules in style.css for why both are always rendered rather than
// swapped via JS) — one row's worth of chips share a single .pq-toggle-btn,
// added by the caller only when that row actually mixes more than one
// quiz (a row where every chip is already the same quiz has nothing
// useful to toggle to).
function pqChipInner(problemId, quizNum) {
  return `<span class="pq-label pq-label-p">${problemLabel(quizNum, problemId)}</span><span class="pq-label pq-label-q">Q${quizNum}</span>`;
}
function togglePQRow(btn) {
  const row = btn.closest('.pq-row');
  if (row) row.classList.toggle('show-q');
}
// Always renders the button, even for a single-quiz row — a real toggle
// when showToggle is true, a visibly disabled (low-opacity, unclickable)
// placeholder otherwise, so the control's position stays consistent
// between cumulative and single-quiz rows instead of the row's width
// jumping depending on which kind of attempt it was.
function pqToggleButton(showToggle) {
  return showToggle
    ? `<button type="button" class="pq-toggle-btn" onclick="togglePQRow(this)">P⇄Q</button>`
    : `<button type="button" class="pq-toggle-btn" disabled title="Only one set in this attempt">P⇄Q</button>`;
}
// "21 min 41 s" with each number in a larger accent-colored span and its
// unit in a smaller muted one — mirrors the big-number/small-denominator
// styling already used for the score itself, one size step down. Omits
// the "min" pair entirely under a minute rather than always showing
// "0 min", since that reads as noise on short attempts.
function formatAttemptDuration(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  const pair = (n, unit) => `<span class="result-duration-num">${n}</span><span class="result-duration-unit">${unit}</span>`;
  return (m > 0 ? pair(m, 'min') : '') + pair(s, 's');
}

// ─── Recent attempts mini-panel (last 5, shown under the result panel) ─────
// recordAttemptFromQuiz() (js/screens/stats.js) is async — its localStorage save
// only actually lands after an `await crypto.subtle.digest(...)` call, so
// the freshly-finished attempt is NOT yet in loadStats() synchronously
// right here in checkAll(). renderRecentAttemptsMini() is instead called
// from onAttemptRecorded(), a hook stats.js fires right after it saves —
// see that file. Calling it once here too would just flash a version of
// the list missing the attempt that was literally just taken.
function onAttemptRecorded() {
  renderRecentAttemptsMini();
  renderAttemptTopicsMini();
  _renderAdaptiveForecast();
}

// The score panel's Adaptive ML forecast, once per checked Adaptive ML
// attempt, after it is saved (so the model includes it). It also picks the
// next draw, which newQuiz then uses, so the forecast is for the very
// problems that come next.
function _renderAdaptiveForecast() {
  if (!_adaptiveForecastDue || !checked) return;
  _adaptiveForecastDue = false;
  if (typeof adaptiveForecast !== 'function' || !adaptiveAvailable(selectedQuizNum)) return;
  const panel = document.getElementById('resultPanel');
  const breakdown = document.getElementById('resultBreakdown');
  if (!panel || !breakdown || !panel.classList.contains('show')) return;
  let html;
  try {
    _adaptivePlan = adaptivePlanNext(selectedQuizNum, getAdaptiveGoal(selectedQuizNum), QUIZ_SIZE, _lastDrawnKeys);
    html = adaptiveForecastRowsHtml(adaptiveForecast(selectedQuizNum, _adaptivePlan));
  } catch (e) {
    console.error('Adaptive ML forecast failed', e);
    _adaptivePlan = null;
    return;
  }
  const box = document.createElement('section');
  box.id = 'resultForecast';
  box.className = 'rd-card rd-forecast-card';
  box.setAttribute('aria-label', 'ML forecast');
  box.innerHTML = html;
  panel.appendChild(box);
}

// ─── "Topics in this attempt" (under "Last attempts") ──────────────────────
// The topics that appeared in the attempt just recorded (up to QUIZ_SIZE),
// each with the same rows as the Stats screen's Topics card — average with
// its interval, best, hover details — over all history, this attempt
// included. No quiz grouping. Rows come from topicRowsForAttemptHtml()
// (js/screens/stats.js); same timing as the panel above (see onAttemptRecorded).
function renderAttemptTopicsMini() {
  const panel = document.getElementById('attemptTopicsPanel');
  const list  = document.getElementById('attemptTopicsList');
  if (!panel || !list || typeof loadStats !== 'function' || typeof attemptTopicRows !== 'function') return;
  const latest = loadStats().slice(-1)[0];          // append-ordered: the one just recorded
  const rows = attemptTopicRows(latest);
  if (!rows.length) { panel.classList.remove('show'); return; }
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pct = (v) => v == null ? '—' : Math.round(v * 100) + '%';
  list.innerHTML = rows.map(r => `
    <div class="rd-topic-row">
      <span class="rd-topic-name"><i class="rd-topic-dot rd-mark-${r.mark}" aria-hidden="true"></i>${esc(r.topic)}</span>
      <span class="rd-topic-bar" aria-hidden="true"><span class="rd-topic-avg" style="width:${Math.round((r.avg || 0) * 100)}%"></span>${r.best == null ? '' : `<span class="rd-topic-best" style="left:${Math.round(r.best * 100)}%"></span>`}</span>
      <span class="rd-topic-vals"><span>${pct(r.avg)}</span> | ${pct(r.best)}</span>
    </div>`).join('');
  panel.classList.add('show');
}

function renderRecentAttemptsMini() {
  const panel = document.getElementById('recentAttemptsPanel');
  const list  = document.getElementById('recentAttemptsList');
  if (!panel || !list || typeof loadStats !== 'function') return;

  // Most recent 3 across every set and mode — loadStats() is append-ordered
  // (oldest first), so the tail is the newest.
  const recent = loadStats().slice(-3).reverse();

  if (recent.length === 0) {
    list.innerHTML = '<div class="recent-attempts-empty">No previous attempts yet.</div>';
  } else {
    list.innerHTML = recent.map(a => {
      const d = new Date(a.date);
      const when = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', '
        + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      const scoreStr = Number.isInteger(a.score) ? a.score : a.score.toFixed(1);
      const setName = a.mode === 'cumulative' ? `Sets #1–${a.quizNum}` : `Set #${a.quizNum}`;
      const marks = (a.answers || []).map(ans => {
        const cls = ans.points === 1 ? 'correct' : ans.points === 0.9 ? 'partial' : 'wrong';
        const label = problemLabel(ans.quiz_num || a.quizNum, ans.problem_id);
        return `<span class="rd-mark rd-mark-${cls}" title="${label}: ${ans.points} pt"></span>`;
      }).join('');
      const hash = String(a.hash || '').replace(/[^A-Za-z0-9_-]/g, '');
      return `
        <button type="button" class="rd-attempt-row"${hash ? ` onclick="openAttemptFromResults('${hash}')"` : ' disabled'} aria-label="Attempt of ${when}: ${scoreStr} of ${a.maxScore}">
          <span class="rd-attempt-score">${scoreStr}</span>
          <span class="rd-attempt-when">${setName} | ${when}</span>
          <span class="rd-attempt-marks">${marks}</span>
          <svg class="rd-attempt-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"></path></svg>
        </button>`;
    }).join('');
  }

  panel.classList.add('show');
}

// Safely leaves the active quiz screen and lands on the full Stats screen —
// openStatsScreen() (js/screens/stats.js) assumes it's being called from the
// landing screen (it only fades *that* out), so appPage needs to be hidden
// here first or the quiz would keep showing underneath it. Mirrors the
// "leaving appPage" half of goToMainMenu()'s fromApp branch, just without
// the "go to landing" second half.
function openFullStatsFromQuiz() {
  const appPage = document.getElementById('appPage');
  if (!appPage.classList.contains('visible')) {
    if (typeof openStatsScreen === 'function') openStatsScreen();
    return;
  }
  appPage.classList.add('fading-out');
  setTimeout(() => {
    appPage.classList.remove('visible', 'fading-out');
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
    if (typeof openStatsScreen === 'function') openStatsScreen();
  }, 280);
}
