// The filter of a practice exam: which problems of each set can be drawn (by
// topic, by number, by how they went before), its panel at the top of the exam,
// and the notes saying what is filtered.

// The four attempt-status checks the "Type" filter offers, in display order.
// Internal keys line up with the score classification problemPassesFilter
// and the Stats "Problems overview" grid both already use (1 / 0.9 / other).
// `cls` is that same grid's .score-box-* class, reused here (see
// renderFilterConfigArea's 'type' branch) as a small colored swatch next to
// each label — so a box's color out in the quiz/Stats views can be matched
// straight back to the checkbox that controls it.
const FILTER_TYPE_STATUS_OPTIONS = [
  { key: 'unattempted', label: 'Not attempted',            cls: 'score-box-unattempted' },
  { key: 'wrong',        label: 'Attempted wrong',          cls: 'score-box-wrong' },
  { key: 'partial',      label: 'Attempted almost correct', cls: 'score-box-partial' },
  { key: 'correct',      label: 'Attempted correct',        cls: 'score-box-correct' },
];

// Parses "5-6, 3, 15-19" into a Set of integers
function parseNumRanges(raw) {
  const set = new Set();
  if (!raw) return set;
  raw.split(',').forEach(part => {
    part = part.trim();
    if (!part) return;
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      let a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a > b) [a, b] = [b, a];
      for (let n = a; n <= b; n++) set.add(n);
    } else if (/^\d+$/.test(part)) {
      set.add(parseInt(part, 10));
    }
  });
  return set;
}

// Lazily-built, per-batch cache of problem attempt scores for the "Type"
// filter — invalidated (see below) at the start of every newQuiz()/
// _filterNarrowsCurrentPool() pass instead of being rebuilt on every single
// problemPassesFilter() call within that pass (which, across a whole
// cumulative-mode pool, can be called hundreds of times). Reads whichever
// of Last-attempt/Best-ever js/screens/stats.js's own Problems-overview switch
// (_poMode) is currently set to, so "attempted correct" etc. here means the
// same thing it means over there — one shared notion of "correct" rather
// than a second, independent one.
let _typeFilterScoresCache = null;
function _invalidateTypeFilterScoresCache() { _typeFilterScoresCache = null; }
function _typeFilterScores() {
  if (_typeFilterScoresCache) return _typeFilterScoresCache;
  const useBest = typeof _poMode !== 'undefined' && _poMode === 'best';
  _typeFilterScoresCache = useBest && typeof _buildBestProblemScores === 'function'
    ? _buildBestProblemScores()
    : (typeof _buildLatestProblemScores === 'function' ? _buildLatestProblemScores() : new Map());
  return _typeFilterScoresCache;
}
function _problemAttemptStatus(p, quizNum) {
  const rec = _typeFilterScores().get(`${quizNum}_${p.id}`);
  if (!rec) return 'unattempted';
  return rec.points === 1 ? 'correct' : rec.points === 0.9 ? 'partial' : 'wrong';
}

// Type and ML guidance go by your past attempts. Safe Exam Browser has its own,
// empty storage and never sees them, so there only Topic and Number are offered.
function _pastAttemptsInReach() {
  return !(typeof isLockdownSession === 'function' && isLockdownSession());
}

// Whether quizIdx's filter block offers the "Adaptive ML" tab (js/exam/adaptive.js):
// a single-set draw, of a set this course has a trained model for.
function _adaptiveTabAllowed(quizIdx) {
  return _pastAttemptsInReach() && typeof adaptiveAvailable === 'function' && adaptiveAvailable(quizIdx + 1)
    && !(selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2);
}

// True when the next Random N draw is picked by Adaptive ML.
function _adaptiveDrawActive() {
  return _adaptiveTabAllowed(selectedQuizNum - 1) && cumulativeFilterMode[selectedQuizNum - 1] === 'adaptive';
}

// Whether problem p passes quizIdx's active filter. Adaptive ML passes
// everything: it picks from the whole set itself (newQuiz).
function problemPassesFilter(p, quizIdx) {
  const mode = cumulativeFilterMode[quizIdx] || 'topic';
  if (mode === 'none' || mode === 'adaptive') return true;
  if (mode === 'number') {
    const nf = cumulativeNumFilter[quizIdx];
    if (!nf) return true;
    // Numbers the user types refer to the numbers they SEE (position in the
    // quiz), not the stored id — see problemNumber() in quizzes.js.
    const num = problemNumber(quizIdx + 1, p.id);
    const inSet = nf.ranges.has(num);
    return nf.incexc === 'exclude' ? !inSet : inSet;
  }
  if (mode === 'type') {
    const sel = cumulativeTypeFilter[quizIdx];
    if (!sel || sel.size === 0) return true;
    return sel.has(_problemAttemptStatus(p, quizIdx + 1));
  }
  const filter = cumulativeTopics[quizIdx];
  return !filter || filter.size === 0 || filter.has(p.topic);
}

// ── Reset button: tap-to-arm confirmation instead of a blocking confirm()
// dialog ── First tap arms it: label swaps to "Sure?" and a red ring traces
// out of its border over RESET_CONFIRM_MS (see _armResetConfirm/css
// .reset-confirm-ring) as a visual countdown. A second tap while armed
// commits the reset; letting the ring finish (no second tap) just disarms
// back to normal — same "nothing happens unless you mean it" guarantee the
// old confirm() gave, without stopping the page to ask.
const RESET_CONFIRM_MS = 3000;
let _resetConfirmArmed = false;
let _resetConfirmTimer = null;

function handleResetClick() {
  const btn = document.getElementById('filterResetBtn');
  if (!btn) return;
  if (_resetConfirmArmed) {
    _disarmResetConfirm(btn);
    doResetFilterPreferences();
    return;
  }
  _armResetConfirm(btn);
}

function _armResetConfirm(btn) {
  _resetConfirmArmed = true;
  btn.classList.add('confirming');
  btn.title = 'Tap again to confirm reset';
  const label = btn.querySelector('.filter-reset-label');
  if (label) label.textContent = 'Sure?';

  // Size the ring's rect to the button's *actual* current border box —
  // same width/height, and the same corner radius the button's own CSS is
  // using right now (read live via getComputedStyle rather than a
  // hardcoded rx), inset by exactly half the stroke width so the stroke
  // centers on the button's real edge. That's what keeps the line looking
  // like the button's own border animating, instead of a separate,
  // differently-sized-and-rounded shape sitting on top of it.
  const ring = btn.querySelector('.reset-confirm-ring');
  const rect = ring && ring.querySelector('rect');
  if (ring && rect) {
    const w = btn.offsetWidth, h = btn.offsetHeight;
    const strokeW = 1.5;
    const inset = strokeW / 2;
    const radius = parseFloat(getComputedStyle(btn).borderTopLeftRadius) || 0;
    ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
    rect.setAttribute('x', inset);
    rect.setAttribute('y', inset);
    rect.setAttribute('width', Math.max(0, w - inset * 2));
    rect.setAttribute('height', Math.max(0, h - inset * 2));
    rect.setAttribute('rx', Math.max(0, radius - inset));
    const len = rect.getTotalLength();
    rect.style.transition = 'none';
    rect.style.strokeDasharray = len;
    rect.style.strokeDashoffset = 0; // fully visible outline (the "full 2π")
    void rect.getBoundingClientRect(); // force reflow before transitioning
    rect.style.transition = `stroke-dashoffset ${RESET_CONFIRM_MS}ms linear`;
    // One dash the length of the whole perimeter, offset all the way around
    // it: the visible portion recedes from the start point instead of the
    // outline just fading, i.e. it un-draws itself back down to nothing.
    requestAnimationFrame(() => { rect.style.strokeDashoffset = len; });
  }

  clearTimeout(_resetConfirmTimer);
  _resetConfirmTimer = setTimeout(() => _disarmResetConfirm(btn), RESET_CONFIRM_MS);
}

function _disarmResetConfirm(btn) {
  _resetConfirmArmed = false;
  clearTimeout(_resetConfirmTimer);
  _resetConfirmTimer = null;
  // Removing "confirming" is also what hides the ring (opacity, css/
  // style.css .reset-confirm-ring) — visibility is gated purely on that
  // class rather than on the rect's own left-over stroke-dashoffset value,
  // so there's no stale "fully drawn but nobody hid it" state to get stuck
  // showing a permanent outline after the first arm/disarm cycle.
  btn.classList.remove('confirming');
  btn.title = 'Reset all filter preferences';
  const label = btn.querySelector('.filter-reset-label');
  if (label) label.textContent = 'Reset';
}

function doResetFilterPreferences() {
  Object.keys(localStorage).forEach(k => {
    if (k.startsWith(STORAGE_PREFIX + '_topics_q') || k.startsWith(STORAGE_PREFIX + '_filtermode_q') ||
        k.startsWith(STORAGE_PREFIX + '_numfilter_q') || k.startsWith(STORAGE_PREFIX + '_typefilter_q') ||
        k.startsWith(STORAGE_PREFIX + '_adaptivegoal_q')) {
      localStorage.removeItem(k);
    }
  });
  // initTopics() clears and rebuilds #topicSelector's own children in
  // place (same element, not a replacement one) — exactly what
  // _animateHeightChange expects, so switching from whatever filter was
  // showing back down to "No filter" (now much shorter — see the mode
  // fallback above) animates smoothly instead of the container snapping
  // straight to its new, shorter height.
  const container = document.getElementById('topicSelector');
  _animateHeightChange(container, () => initTopics());
}

function loadTopicsForQuiz(quizIdx) {
  const problems = QUIZZES[quizIdx].problems;
  const allTopics = [...new Set(problems.map(p => p.topic))].sort();
  const key = STORAGE_PREFIX + '_topics_q' + (quizIdx + 1);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch(e) {}
  let sel = Array.isArray(saved) ? saved.filter(t => allTopics.includes(t)) : [];
  if (sel.length === 0) sel = [...allTopics];
  return { allTopics, sel };
}

// Loads (or defaults, all-checked, same convention as topics) this quiz's
// saved Type-filter selection.
function loadTypeFilterForQuiz(quizIdx) {
  const key = STORAGE_PREFIX + '_typefilter_q' + (quizIdx + 1);
  const allKeys = FILTER_TYPE_STATUS_OPTIONS.map(o => o.key);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch(e) {}
  let sel = Array.isArray(saved) ? saved.filter(k => allKeys.includes(k)) : [];
  if (sel.length === 0) sel = [...allKeys];
  return sel;
}

// Animates `el` between its pre- and post-mutation heights instead of
// letting a fresh innerHTML swap just pop to the new size — measures the
// real before/after heights (rather than guessing) so it holds up for any
// combination of filter blocks (a one-line number input vs. a wrapping
// grid of topic/type chips) without per-case tuning.
function _animateHeightChange(el, mutateFn) {
  if (!el) { mutateFn(); return; }
  const startH = el.getBoundingClientRect().height;
  mutateFn();
  // The natural height of the new content: its layout box, measured with no
  // height of our own left on it (a switch made mid-animation). Not
  // scrollHeight, which also counts a child's transform, such as the
  // fade-in's translateY on a newly shown Stats group, and ended the
  // animation a few px too tall, so everything below snapped back.
  el.style.transition = '';
  el.style.height = '';
  const endH = el.getBoundingClientRect().height;
  if (Math.abs(endH - startH) < 1) {
    el.style.overflow = '';
    return; // nothing worth animating
  }
  el.style.overflow = 'hidden';
  el.style.height = startH + 'px';
  void el.offsetHeight; // force reflow so the next assignment transitions
  el.style.transition = 'height 0.32s ease';
  requestAnimationFrame(() => { el.style.height = endH + 'px'; });
  const cleanup = () => {
    el.style.transition = '';
    el.style.height = '';
    el.style.overflow = '';
    el.removeEventListener('transitionend', cleanup);
  };
  el.addEventListener('transitionend', cleanup);
  // Belt-and-braces cleanup in case transitionend never fires (e.g. the
  // element got hidden/removed mid-transition).
  setTimeout(cleanup, 400);
}

// Builds the config block for whichever filter type is currently active —
// nothing for "No filter", topic chips, the number-range input, or the
// Type (attempt-status) chips. Re-invoked (inside _animateHeightChange)
// every time the 4-way switch changes; the individual chip/input change
// handlers below patch their own state in place instead of re-calling this.
function renderFilterConfigArea(quizIdx, area) {
  const mode = cumulativeFilterMode[quizIdx] || 'topic';
  area.innerHTML = '';
  if (mode === 'none') return;

  if (mode === 'adaptive') {
    if (typeof adaptiveRenderConfig === 'function') adaptiveRenderConfig(quizIdx, area);
    return;
  }

  if (mode === 'topic') {
    const { allTopics } = loadTopicsForQuiz(quizIdx);
    const topicKey = STORAGE_PREFIX + '_topics_q' + (quizIdx + 1);
    const counts = {};
    QUIZZES[quizIdx].problems.forEach(p => { counts[p.topic] = (counts[p.topic] || 0) + 1; });
    const save = () => {
      localStorage.setItem(topicKey, JSON.stringify([...cumulativeTopics[quizIdx]]));
      updateFilterActiveNote();
    };
    const block = document.createElement('div');
    block.className = 'topic-chip-block';
    const chips = [];
    allTopics.forEach(topic => {
      const isChecked = cumulativeTopics[quizIdx].has(topic);
      const lbl = document.createElement('label');
      lbl.className = 'topic-chip' + (isChecked ? ' active' : '');
      lbl.innerHTML = `<input type="checkbox" value="${topic}" ${isChecked ? 'checked' : ''}>${topic}<span class="topic-chip-count">${counts[topic] || 0}</span>`;
      const input = lbl.querySelector('input');
      input.addEventListener('change', e => {
        if (e.target.checked) { cumulativeTopics[quizIdx].add(topic); lbl.classList.add('active'); }
        else { cumulativeTopics[quizIdx].delete(topic); lbl.classList.remove('active'); }
        save();
      });
      chips.push({ topic, lbl, input });
      block.appendChild(lbl);
    });
    area.appendChild(block);
    // Select all / Clear. An empty selection means no topic filter (every
    // problem can be drawn), same as before.
    const links = document.createElement('div');
    links.className = 'topic-chip-links';
    links.innerHTML = '<button type="button" data-all="1">Select all</button><button type="button" data-all="0">Clear</button>';
    links.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      const all = b.dataset.all === '1';
      cumulativeTopics[quizIdx] = new Set(all ? allTopics : []);
      chips.forEach(c => { c.input.checked = all; c.lbl.classList.toggle('active', all); });
      save();
    }));
    area.appendChild(links);
    return;
  }

  if (mode === 'number') {
    const numKey = STORAGE_PREFIX + '_numfilter_q' + (quizIdx + 1);
    // Displays the raw text last typed (rangesRaw), not a string rebuilt
    // from the parsed Set — rebuilding would flatten "5-6, 3, 15-19" into
    // individual enumerated numbers on every switch away and back.
    const numMeta = { incexc: cumulativeNumFilter[quizIdx]?.incexc || 'include',
                       ranges: cumulativeNumFilter[quizIdx]?.rangesRaw || '' };
    const block = document.createElement('div');
    block.className = 'num-filter-block';
    const exc = numMeta.incexc === 'exclude';
    block.innerHTML = `
      <div class="incexc-row rd-seg" role="radiogroup" aria-label="Include or exclude">
        <button type="button" role="radio" class="rd-seg-btn${exc ? '' : ' active'}" data-opt="include" aria-checked="${!exc}">Include</button>
        <button type="button" role="radio" class="rd-seg-btn${exc ? ' active' : ''}" data-opt="exclude" aria-checked="${exc}">Exclude</button>
      </div>
      <input type="text" class="num-filter-input" id="numRangesInput_${quizIdx}" aria-label="Problem numbers" placeholder="e.g. 5-6, 3, 15-19" value="${numMeta.ranges || ''}">`;
    area.appendChild(block);
    const segBtns = [...block.querySelectorAll('.incexc-row .rd-seg-btn')];
    segBtns.forEach(btn => btn.addEventListener('click', () => {
      const next = btn.dataset.opt;
      cumulativeNumFilter[quizIdx].incexc = next;
      localStorage.setItem(numKey, JSON.stringify({ incexc: next, ranges: cumulativeNumFilter[quizIdx].rangesRaw }));
      segBtns.forEach(b => {
        b.classList.toggle('active', b.dataset.opt === next);
        b.setAttribute('aria-checked', String(b.dataset.opt === next));
      });
      updateFilterActiveNote();
    }));
    block.querySelector(`#numRangesInput_${quizIdx}`).addEventListener('input', e => {
      cumulativeNumFilter[quizIdx].rangesRaw = e.target.value;
      cumulativeNumFilter[quizIdx].ranges = parseNumRanges(e.target.value);
      localStorage.setItem(numKey, JSON.stringify({ incexc: cumulativeNumFilter[quizIdx].incexc, ranges: e.target.value }));
      updateFilterActiveNote();
    });
    return;
  }

  if (mode === 'type') {
    const typeKey = STORAGE_PREFIX + '_typefilter_q' + (quizIdx + 1);
    // Three-column grid (checkbox / label / sample score-box) instead of
    // the topic filter's wrapping chips — a fixed column layout reads
    // better here since every row needs to line up with the others, and
    // the third column doubles as a color key back to the score-box grid
    // (Stats "Problems overview") and in-quiz score boxes: same classes,
    // same colors, just a stand-in "P0" id since no real problem applies.
    // One shared parent grid (not four independent per-row grids) is what
    // actually keeps column 3 aligned regardless of how long each row's
    // label text runs — each row is a `label` element kept in normal flow
    // via `display: contents` (css/exam.css .type-filter-row) so its three
    // children slot directly into the parent's three grid columns while the
    // label itself still toggles its checkbox on a click anywhere in the row.
    const block = document.createElement('div');
    block.className = 'type-filter-chips';
    FILTER_TYPE_STATUS_OPTIONS.forEach(opt => {
      const isChecked = cumulativeTypeFilter[quizIdx].has(opt.key);
      const lbl = document.createElement('label');
      lbl.className = 'topic-chip type-chip' + (isChecked ? ' active' : '');
      lbl.innerHTML = `<input type="checkbox" class="type-filter-checkbox" value="${opt.key}" ${isChecked ? 'checked' : ''}>`
        + `<span class="type-chip-dot type-chip-${opt.key}" aria-hidden="true"></span>${opt.label}`;
      lbl.querySelector('input').addEventListener('change', e => {
        if (e.target.checked) { cumulativeTypeFilter[quizIdx].add(opt.key); lbl.classList.add('active'); }
        else { cumulativeTypeFilter[quizIdx].delete(opt.key); lbl.classList.remove('active'); }
        localStorage.setItem(typeKey, JSON.stringify([...cumulativeTypeFilter[quizIdx]]));
        updateFilterActiveNote();
      });
      block.appendChild(lbl);
    });
    area.appendChild(block);
    return;
  }
}

// Switches quizIdx's filter type (No filter / Topic / Number / Type),
// persists it, re-syncs every button's active state, and animates the
// config area to its new content's height instead of letting it jump.
function setFilterMode(quizIdx, mode, tabsRow) {
  cumulativeFilterMode[quizIdx] = mode;
  localStorage.setItem(STORAGE_PREFIX + '_filtermode_q' + (quizIdx + 1), mode);
  tabsRow.querySelectorAll('.filter-type-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  const area = document.getElementById(`filterConfigArea_${quizIdx}`);
  _animateHeightChange(area, () => renderFilterConfigArea(quizIdx, area));
  updateFilterActiveNote();
}

function buildQuizTopicBlock(container, quizIdx, label) {
  const { sel } = loadTopicsForQuiz(quizIdx);
  cumulativeTopics[quizIdx] = new Set(sel);
  cumulativeTypeFilter[quizIdx] = new Set(loadTypeFilterForQuiz(quizIdx));

  const modeKey = STORAGE_PREFIX + '_filtermode_q' + (quizIdx + 1);
  const numKey  = STORAGE_PREFIX + '_numfilter_q'  + (quizIdx + 1);

  const savedMode = localStorage.getItem(modeKey);
  // Default (no saved preference — including right after Reset, which wipes
  // this same key) is "No filter", not "Topic": resetting should hand back
  // the full, unfiltered pool rather than silently re-opting into one
  // particular filter type.
  // 'adaptive' only where that tab exists: a saved choice from a single-set
  // draw falls back to "No filter" in a multi-set one (they share this key).
  const adaptiveOk = _adaptiveTabAllowed(quizIdx);
  const typeOk = _pastAttemptsInReach();
  const mode = ['none', 'topic', 'number', ...(typeOk ? ['type'] : [])].includes(savedMode) || (adaptiveOk && savedMode === 'adaptive')
    ? savedMode : 'none';
  let numMeta;
  try { numMeta = JSON.parse(localStorage.getItem(numKey)); } catch(e) {}
  if (!numMeta || typeof numMeta !== 'object') numMeta = { incexc: 'include', ranges: '' };

  cumulativeFilterMode[quizIdx] = mode;
  cumulativeNumFilter[quizIdx]  = { incexc: numMeta.incexc, ranges: parseNumRanges(numMeta.ranges), rangesRaw: numMeta.ranges || '' };

  // No heading when there is only one set's filter (label null): the exam's
  // title already names the set.
  if (label) {
    const header = document.createElement('div');
    header.className = 'topic-selector-header';
    header.textContent = label;
    container.appendChild(header);
  }

  // ── Filter-type tabs: No filter / Topic / Number / Type (/ Adaptive ML) ──
  const tabsRow = document.createElement('div');
  tabsRow.className = 'filter-type-tabs';
  tabsRow.dataset.quizIdx = quizIdx; // _syncFilterPending finds this set's tabs by it
  tabsRow.innerHTML = [
    { key: 'none',   label: 'No filter' },
    { key: 'topic',  label: 'Topic' },
    { key: 'number', label: 'Number' },
    ...(typeOk ? [{ key: 'type', label: 'Type' }] : []),
    ...(adaptiveOk ? [{ key: 'adaptive', label: 'ML guidance' }] : []),
  ].map(t => `<button type="button" class="filter-type-tab${mode === t.key ? ' active' : ''}" data-mode="${t.key}">${t.label}</button>`).join('');
  container.appendChild(tabsRow);
  tabsRow.querySelectorAll('.filter-type-tab').forEach(btn => {
    btn.addEventListener('click', () => setFilterMode(quizIdx, btn.dataset.mode, tabsRow));
  });

  // ── Config area for whichever tab is active ──
  const area = document.createElement('div');
  area.className = 'filter-config-area';
  area.id = `filterConfigArea_${quizIdx}`;
  container.appendChild(area);
  renderFilterConfigArea(quizIdx, area);
}

function initTopics() {
  const container = document.getElementById("topicSelector");
  // The Reset button sits in the bottom row of this box, which is rebuilt
  // below: taken out first and put back, the same element survives with its
  // "Sure?" confirmation state.
  const resetBtn = document.getElementById('filterResetBtn');
  if (resetBtn) resetBtn.remove();
  container.innerHTML = '';
  cumulativeTopics = {};
  cumulativeFilterMode = {};
  cumulativeNumFilter = {};
  cumulativeTypeFilter = {};
  _invalidateTypeFilterScoresCache();

  if (selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2) {
    for (let i = 0; i < selectedQuizNum; i++) {
      buildQuizTopicBlock(container, i, `Set #${i + 1} | ${QUIZZES[i].name}`);
    }
  } else {
    // Single quiz mode — shares the same filter block (and localStorage
    // keys) as this quiz number's slot in cumulative mode, via the same
    // quizIdx = selectedQuizNum - 1. Every filter type here (No filter/
    // Topic/Number/Type) therefore already applies identically whichever
    // mode the quiz itself is drawn in. No heading: the bar above says
    // "Problem pool filter" and the exam's title names the set.
    buildQuizTopicBlock(container, selectedQuizNum - 1, null);
  }
  // The bottom row of the box: Reset and one Apply button for the whole
  // panel, on the right (filter changes only take effect on a new draw;
  // Apply pulses while there is one to make, _syncFilterPending).
  const applyRow = document.createElement('div');
  applyRow.className = 'filter-apply-row';
  applyRow.innerHTML = '<div class="filter-apply-actions">'
    + '<button type="button" class="btn filter-apply-btn" id="filterApplyBtn" onclick="applyFilter()" disabled>Apply and redraw</button>'
    + '</div>';
  if (resetBtn) applyRow.querySelector('#filterApplyBtn').before(resetBtn);
  container.appendChild(applyRow);
  _restoreFilterPanelOpen();
  updateFilterActiveNote();
}

// Whether the active Topic/Number filter is actually excluding at least
// one problem from the pool this newQuiz() draw pulls from. Covers both
// single mode (just the selected quiz) and cumulative mode (every quiz
// number folded into the draw, same range newQuiz()'s prevPool/currPool
// loop below covers) — so the header note reflects whichever quizzes are
// actually contributing to this attempt, not just the one currently
// selected.
function _filterNarrowsCurrentPool() {
  const indices = (selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2)
    ? Array.from({ length: selectedQuizNum }, (_, i) => i)
    : [selectedQuizNum - 1];
  return indices.some(i => {
    const problems = QUIZZES[i].problems;
    const passing = problems.filter(p => problemPassesFilter(p, i)).length;
    return passing < problems.length;
  });
}

// ── Filter changes apply on the next draw ──
// What each set's filter does, as text, per set of the draw. Settings that
// change nothing count as no filter (every topic or type ticked, or none;
// no numbers typed), so they are not shown as waiting to be applied.
function _filterSignatures() {
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  const indices = cumulative ? Array.from({ length: selectedQuizNum }, (_, i) => i) : [selectedQuizNum - 1];
  return indices.map(i => {
    const mode = cumulativeFilterMode[i] || 'none';
    if (mode === 'adaptive') return _adaptiveTabAllowed(i) ? 'adaptive:' + getAdaptiveGoal(i + 1) : 'none';
    if (mode === 'topic') {
      const all = new Set(QUIZZES[i].problems.map(p => p.topic));
      const sel = [...(cumulativeTopics[i] || [])].filter(t => all.has(t)).sort();
      return sel.length === 0 || sel.length === all.size ? 'none' : 'topic:' + sel.join('|');
    }
    if (mode === 'number') {
      const nf = cumulativeNumFilter[i] || {};
      const r = [...(nf.ranges || [])].sort((a, b) => a - b);
      return r.length ? `number:${nf.incexc}:${r.join(',')}` : 'none';
    }
    if (mode === 'type') {
      const sel = [...(cumulativeTypeFilter[i] || [])].sort();
      return sel.length === 0 || sel.length === FILTER_TYPE_STATUS_OPTIONS.length ? 'none' : 'type:' + sel.join(',');
    }
    return 'none';
  });
}

// The signatures the exam on screen was drawn with (newQuiz), or null before
// the first draw.
let _drawFilterSigs = null;

// Per set of the draw: true where the panel's settings differ from the draw's.
function _filterPendingSets() {
  const now = _filterSignatures();
  if (!_drawFilterSigs || _drawFilterSigs.length !== now.length) return now.map(() => false);
  return now.map((s, k) => s !== _drawFilterSigs[k]);
}
function _filterPending() { return _filterPendingSets().some(Boolean); }

// The selected tab of each changed set pulses; the Apply button wakes up.
function _syncFilterPending() {
  const pendingSets = _filterPendingSets();
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  document.querySelectorAll('#topicSelector .filter-type-tabs').forEach(row => {
    const idx = Number(row.dataset.quizIdx);
    const k = cumulative ? idx : 0;
    row.querySelectorAll('.filter-type-tab').forEach(tab => {
      tab.classList.toggle('pending', !!pendingSets[k] && tab.classList.contains('active'));
    });
  });
  const pending = pendingSets.some(Boolean);
  const btn = document.getElementById('filterApplyBtn');
  if (btn) btn.disabled = !pending;
}

// What the info box above the cards says about the active filter, as
// { title, lines }, or null when no filter narrows the draw. Adaptive ML
// describes its draw (js/exam/adaptive.js); Topic / Number / Type say what they
// keep, per set, and how many problems that leaves.
function _filterInfo() {
  if (_filterPending()) {
    return { title: 'Filter changed: not applied yet', lines: ['Press Apply and redraw to draw a new exam with it.'] };
  }
  if (_adaptiveDrawActive()) {
    const n = _lastDrawAdaptive && typeof adaptiveNote === 'function' ? adaptiveNote() : null;
    if (!n) return { title: 'ML guidance', lines: ['Your next draw (New exam) is picked for you.'] };
    return { title: `ML guidance | ${n.goal}`, lines: [n.text, n.mix].filter(Boolean), extra: n.extra };
  }
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  const indices = cumulative ? Array.from({ length: selectedQuizNum }, (_, i) => i) : [selectedQuizNum - 1];
  const lines = [];
  indices.forEach(i => {
    const problems = QUIZZES[i].problems;
    const kept = problems.filter(p => problemPassesFilter(p, i)).length;
    if (kept >= problems.length) return;
    const mode = cumulativeFilterMode[i] || 'topic';
    let what = '';
    if (mode === 'topic') {
      const all = new Set(problems.map(p => p.topic)).size;
      const sel = [...(cumulativeTopics[i] || [])];
      what = `Topic: ${sel.length} of ${all} topics` + (sel.length && sel.length <= 3 ? ` (${sel.join(', ')})` : '');
    } else if (mode === 'number') {
      const nf = cumulativeNumFilter[i] || {};
      what = `Number: ${nf.incexc === 'exclude' ? 'without' : 'only'} ${(nf.rangesRaw || '').trim()}`;
    } else if (mode === 'type') {
      const sel = cumulativeTypeFilter[i] || new Set();
      what = 'Type: ' + FILTER_TYPE_STATUS_OPTIONS.filter(o => sel.has(o.key)).map(o => o.label.toLowerCase()).join(', ');
    }
    // An empty pool: newQuiz() falls back to the whole current set; an
    // earlier set in a multi-set draw just gives none.
    const pool = kept > 0 ? `${kept} of ${problems.length} problems`
      : i === selectedQuizNum - 1 ? 'no problems match, so the whole set is used' : 'no problems match';
    lines.push((cumulative ? `Set #${i + 1} | ` : '') + `${what} | ${pool}`);
  });
  return lines.length ? { title: 'Filter is active', lines } : null;
}

// The info box: first in the problem list, under the header line. It sits
// in a slot that stays on the page (render() keeps it when it replaces the
// cards), so it can move instead of jumping: it folds open and shut, gap
// below included (css/exam.css .filter-info-slot), and eases to a new
// height when its text changes. render() calls this again after each draw.
// While the exam screen is opening (_filterInfoEntering, set by
// startRandomQuiz until the first frame) it takes its final state at once:
// the first call there can come before the draw (an Adaptive ML note is not
// ready yet), and a fold started then would stall behind the typesetting of
// the new problems and finish with a jump.
let _filterInfoEntering = false;
function _syncFilterInfoBox() {
  const container = document.getElementById('quizContainer');
  if (!container) return;
  let slot = document.getElementById('filterInfoSlot');
  const info = _filterInfo();
  const fresh = !slot;
  if (fresh) {
    if (!info) return; // nothing to show, nothing to fold away
    slot = document.createElement('div');
    slot.id = 'filterInfoSlot';
    slot.className = 'filter-info-slot collapsed';
    slot.innerHTML = '<div class="filter-info-slot-inner"><div class="filter-info" id="filterInfoBox" role="note">'
      + '<svg class="filter-info-icon" viewBox="0 0 24 24" aria-hidden="true">'
      + '<circle cx="12" cy="12" r="9"/><path d="M12 10.8v5.7"/>'
      + '<circle cx="12" cy="7.6" r="1.05" fill="currentColor" stroke="none"/></svg>'
      + '<div class="filter-info-body"><div class="filter-info-title"></div></div></div></div>';
    container.prepend(slot);
  } else if (container.firstElementChild !== slot) {
    container.prepend(slot);
  }
  const snap = (fn) => {
    slot.classList.add('instant');
    fn();
    void slot.offsetHeight;
    slot.classList.remove('instant');
  };
  if (!info) {
    if (_filterInfoEntering) snap(() => slot.classList.add('collapsed'));
    else slot.classList.add('collapsed');
    slot.setAttribute('aria-hidden', 'true');
    return;
  }
  slot.removeAttribute('aria-hidden');
  const sig = JSON.stringify(info);
  const write = () => {
    const body = slot.querySelector('.filter-info-body');
    body.querySelector('.filter-info-title').textContent = info.title;
    body.querySelectorAll('.filter-info-line, .filter-info-extra').forEach(el => el.remove());
    [...info.lines.map(t => ['filter-info-line', t]), ...(info.extra ? [['filter-info-extra', info.extra]] : [])]
      .forEach(([cls, t]) => {
        const line = document.createElement('div');
        line.className = cls;
        line.textContent = t;
        body.appendChild(line);
      });
    slot.dataset.sig = sig;
  };
  if (fresh || _filterInfoEntering) {
    // First time on this exam screen, or the screen is just opening: shown
    // at once, no fold.
    snap(() => { write(); slot.classList.remove('collapsed'); });
  } else if (slot.classList.contains('collapsed')) {
    write();
    slot.classList.remove('collapsed'); // folds open
  } else if (slot.dataset.sig !== sig) {
    _animateHeightChange(slot, write); // eases to the new text's height
  }
}

function updateFilterActiveNote() {
  // The header line is retired: the info box above the cards says it all.
  const note = document.getElementById('filterActiveNote');
  if (note) note.style.display = 'none';
  _syncFilterInfoBox();
  _syncFilterToggleState();
  _syncFilterPending();
}

// ── The filter's bar at the top of the practice exam ──
// Collapsed by default; opening or closing it is remembered in this browser.
const FILTER_OPEN_KEY = STORAGE_PREFIX + '_filter_open';

function _filterModeLabel(quizIdx) {
  const mode = cumulativeFilterMode[quizIdx] || 'none';
  if (mode === 'adaptive') {
    const g = typeof ADAPTIVE_GOALS !== 'undefined' && ADAPTIVE_GOALS.find(x => x.key === getAdaptiveGoal(quizIdx + 1));
    return 'ML guidance' + (g ? ` | ${g.label}` : '');
  }
  return { none: 'No filter', topic: 'Topic', number: 'Number', type: 'Type' }[mode] || 'No filter';
}

// What the bar says is chosen: the one set's filter, or each filtered set's.
// The line beside "Filter": what the next draw uses, e.g. "9 of 11 topics |
// 120 problems". With several sets (cumulative), each set's filter.
function _filterSummary(quizIdx) {
  const problems = QUIZZES[quizIdx].problems;
  const mode = cumulativeFilterMode[quizIdx] || 'none';
  const kept = problems.filter(p => problemPassesFilter(p, quizIdx)).length;
  const pool = `${kept} problem${kept === 1 ? '' : 's'}`;
  if (mode === 'adaptive') return _filterModeLabel(quizIdx);
  if (mode === 'topic') {
    const all = new Set(problems.map(p => p.topic)).size;
    const sel = (cumulativeTopics[quizIdx] || new Set()).size;
    return `${sel || all} of ${all} topics | ${pool}`;
  }
  if (mode === 'number') {
    const nf = cumulativeNumFilter[quizIdx] || {};
    return `${nf.incexc === 'exclude' ? 'Excluding' : 'Including'} problem numbers | ${pool}`;
  }
  if (mode === 'type') {
    const sel = (cumulativeTypeFilter[quizIdx] || new Set()).size;
    return `${sel || FILTER_TYPE_STATUS_OPTIONS.length} of ${FILTER_TYPE_STATUS_OPTIONS.length} types | ${pool}`;
  }
  return `No filter | all ${problems.length} problems`;
}

function _syncFilterToggleState() {
  const el = document.getElementById('filterToggleState');
  if (!el) return;
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  let text;
  let active;
  if (!cumulative) {
    text = _filterSummary(selectedQuizNum - 1);
    active = (cumulativeFilterMode[selectedQuizNum - 1] || 'none') !== 'none';
  } else {
    const parts = [];
    for (let i = 0; i < selectedQuizNum; i++) {
      if ((cumulativeFilterMode[i] || 'none') !== 'none') parts.push(`Set #${i + 1}: ${_filterModeLabel(i)}`);
    }
    text = parts.length ? parts.join(' | ') : 'No filter';
    active = parts.length > 0;
  }
  const pending = _filterPending();
  el.textContent = text + (pending ? ' | not applied' : '');
  el.classList.toggle('active', active);
  el.classList.toggle('pending', pending);
}

function _filterFoldMs() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;
}

// Opens or closes the panel. The fold itself is a CSS transition; without
// `animate` (restoring the remembered state) it snaps instead.
function _setFilterPanelOpen(open, animate) {
  const wrap = document.getElementById('topicSelectorWrap');
  const btn = document.getElementById('filterToggle');
  if (!wrap || !btn) return;
  if (!animate) wrap.classList.add('filter-instant');
  wrap.classList.toggle('collapsed', !open);
  btn.setAttribute('aria-expanded', String(open));
  if (!animate) {
    void wrap.offsetHeight; // settle the snapped size before transitions come back
    wrap.classList.remove('filter-instant');
  }
}

// The Apply button: asks first if answers would be lost, then folds the
// filter away (and keeps it closed next time) and draws the new exam once
// the fold has finished, so the heavy redraw never stutters the animation.
// Cancelling the question leaves the panel open and nothing drawn.
let _applyTimer = null;
function applyFilter() {
  confirmLeaveRandomQuiz(() => {
    // With no filter left, the new exam has no info box: fold it away now,
    // together with the panel, rather than during the redraw, when the page
    // is too busy (cards, maths) to animate it smoothly.
    if (!_adaptiveDrawActive() && !_filterNarrowsCurrentPool()) {
      const slot = document.getElementById('filterInfoSlot');
      if (slot) { slot.classList.add('collapsed'); slot.setAttribute('aria-hidden', 'true'); }
    }
    _setFilterPanelOpen(false, true);
    try { localStorage.setItem(FILTER_OPEN_KEY, '0'); } catch (e) { /* not remembered */ }
    clearTimeout(_applyTimer);
    _applyTimer = setTimeout(() => {
      _applyTimer = null;
      // Only if the exam is still on screen (not left during the fold).
      const appPage = document.getElementById('appPage');
      if (appPage && appPage.classList.contains('visible') && !document.getElementById('solveAllMode').classList.contains('active')) newQuiz();
    }, _filterFoldMs());
  });
}

function toggleFilterPanel() {
  const open = document.getElementById('topicSelectorWrap').classList.contains('collapsed');
  _setFilterPanelOpen(open, true);
  try { localStorage.setItem(FILTER_OPEN_KEY, open ? '1' : '0'); } catch (e) { /* not remembered */ }
}

function _restoreFilterPanelOpen() {
  let open = false;
  try { open = localStorage.getItem(FILTER_OPEN_KEY) === '1'; } catch (e) { /* default: closed */ }
  _setFilterPanelOpen(open, false);
}
