// Reads a Study setting directly out of localStorage, bypassing
// getSetting() (js/settings.js) entirely — this file's own top-level `let`
// initializers below run immediately as this script parses, long before
// settings.js (loaded later, via the tier-2 sequential loader) exists.
// Same "read the raw localStorage shape early" convention already used by
// index.html's own anti-flicker inline script; kept minimal on purpose —
// this only ever needs to peek at a few Study keys before settings.js is available.
function _readStudySettingRaw(key, defaultValue) {
  try {
    const raw = JSON.parse(localStorage.getItem('flux_settings') || 'null');
    if (raw && raw.study && Object.prototype.hasOwnProperty.call(raw.study, key)) return raw.study[key];
  } catch (e) { /* corrupted/foreign value — fall through to the default */ }
  return defaultValue;
}

// The set last started (Start, in Random N or Entire Set) on this device —
// written by startSelected().
const LAST_QUIZ_KEY = STORAGE_PREFIX + '_last_quiz';

// The set to preselect when "Select last used quiz" is on: the one in
// LAST_QUIZ_KEY, else (nothing started since that key existed) the set of
// the newest Random N attempt in Stats, else 1. Only available sets count.
function _lastUsedQuizNum() {
  const ok = (n) => (Number.isInteger(n) && QUIZZES[n - 1] && QUIZZES[n - 1].enabled ? n : null);
  try {
    const n = ok(parseInt(localStorage.getItem(LAST_QUIZ_KEY), 10));
    if (n) return n;
    const stats = JSON.parse(localStorage.getItem(STORAGE_PREFIX + '_stats_v2') || 'null');
    let newest = null;
    if (Array.isArray(stats)) {
      stats.forEach((a) => {
        if (a && ok(a.quizNum) && (!newest || new Date(a.date) > new Date(newest.date))) newest = a;
      });
    }
    if (newest) return newest.quizNum;
  } catch (e) { /* corrupted/foreign value — fall through */ }
  return 1;
}

// Settings > Study > "Select last used quiz by default" (default on) /
// "Default to cumulative for quiz 2+" (default off) — see
// SETTINGS_DEFAULTS.study in js/settings.js for the Settings-tab-facing
// copy of these same defaults.
const _selectLastUsedQuiz  = _readStudySettingRaw('selectLastUsedQuiz', true) !== false;
const _cumulativeDefaultOn = _readStudySettingRaw('cumulativeDefaultOn', false);

let selectedQuizNum = _selectLastUsedQuiz ? _lastUsedQuizNum() : 1;
let selectedMode    = 'quiz'; // 'quiz' | 'solveall'
// Quiz 2+ defaults to cumulative (draws from every quiz up to and
// including the selected one) rather than single, when that setting is on
// — picking a later quiz number usually means wanting cumulative review,
// not just that one quiz alone. selectQuiz() (below) still forces this
// back to 'single' the moment quiz #1 is ever selected, same as before.
let selectedCumulativeMode = (_cumulativeDefaultOn && selectedQuizNum >= 2) ? 'cumulative' : 'single';
let ACTIVE_PROBLEMS = QUIZZES[selectedQuizNum - 1].problems;


// ─── Answer checking ──────────────────────────────────────────────────────────
// Numbers, units, points and the live preview: js/answer-check.js (gradeAnswer,
// splitAnswer / joinAnswer, attachAnswerPreview), on the pt-answer engine in
// vendor/pt-answer. fmt / fmtUnit below format answers for display.

function fmt(n) {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e-3 && abs < 1e7) return +n.toPrecision(7) + "";
  return n.toExponential(5);
}

function fmtUnit(units) {
  const u = units[0];
  if (!u || u === "" || u === "(none)") return "dimensionless";
  return u;
}

// ─── State ───────────────────────────────────────────────────────────────────
let quiz = [];
let checked = false;
let selectedTopics = [];
// Per-quiz topic selections for cumulative mode: { quizIdx -> Set of topics }
let cumulativeTopics = {};
// Per-quiz filter type: 'none' | 'topic' | 'number' | 'type', cumulative mode only
let cumulativeFilterMode = {};
let cumulativeNumFilter  = {}; // quizIdx -> { incexc: 'include'|'exclude', ranges: Set<number> }
// Per-quiz "Type" filter (attempt-status based): quizIdx -> Set of
// 'unattempted' | 'wrong' | 'partial' | 'correct'
let cumulativeTypeFilter = {};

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
// of Last-attempt/Best-ever js/stats.js's own Problems-overview switch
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

// Whether quizIdx's filter block offers the "Adaptive ML" tab (js/adaptive.js):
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
    // via `display: contents` (css/style.css .type-filter-row) so its three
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

// Whether the draw on screen came from Adaptive ML (set in newQuiz).
let _lastDrawAdaptive = false;
// After an Adaptive ML attempt is checked: the next draw, already picked by
// the score panel's forecast (_renderAdaptiveForecast), for newQuiz to use.
let _adaptivePlan = null;
// Set by checkAll when the forecast is still to be shown for this attempt.
let _adaptiveForecastDue = false;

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
// describes its draw (js/adaptive.js); Topic / Number / Type say what they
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
// below included (css/style.css .filter-info-slot), and eases to a new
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

// ─── Live quiz timer (floating "00:00" clock, bottom-right — same visual
// slot/pattern as #stickyScore's own floating badge in Solve-All mode;
// never shown at the same time as that one since they belong to different
// screens) ───────────────────────────────────────────────────────────────
// Ticks once a second from newQuiz() until checkAll() submits or the
// person leaves the quiz screen (see exitAppOrChoiceToLanding's
// showLanding()). Deliberately keeps its own start timestamp rather than
// reading stats.js's private _attemptStart — the two are set within the
// same line of newQuiz() so they never visibly drift, and this way
// quiz-engine.js doesn't need to reach into another file's internal state
// just to display something. Purely visual: turning it off, or it being
// off from the start (see the Study setting in settings.js), never
// touches the actual recorded duration.
// ── Practice exam header (the redesign) ──
// "Set #N" (or "Sets #1–N"), the line under it, and the clock. The clock
// counts down from 50:00 when the attempt stops itself at 50 minutes
// (Settings > Study > Automatically stop after 50 minutes, also set on the
// setup page), and up from 00:00 when it keeps going. The bar under it
// fills towards 50:00 either way. It runs from the start of the attempt to
// Check answers, whatever "Show live timer" says (that setting is the
// floating clock, shown only once this one is scrolled away).
const ATTEMPT_LIMIT_SEC = 50 * 60;
let _attemptCountdown = false;
let _attemptClockStart = 0;
let _attemptClockTimer = null;

function _attemptStopsAt50() {
  // A scenario (js/scenarios.js) decides for its own exam only.
  if (typeof window.__scenarioStop === 'boolean') return window.__scenarioStop;
  return typeof getSetting === 'function'
    ? getSetting('study', 'autoStopAt50Min') === true
    : _readStudySettingRaw('autoStopAt50Min', false) === true;
}

function renderAttemptHeader() {
  const title = document.getElementById('attemptTitle');
  const meta = document.getElementById('attemptMeta');
  if (!title || !meta) return;
  const cumulative = selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  title.textContent = cumulative ? `Sets #1–${selectedQuizNum}` : `Set #${selectedQuizNum}`;
  // In lockdown: "Practice exam | Lockdown | stops at 50:00".
  const locked = typeof isLockdownSession === 'function' && isLockdownSession();
  const parts = locked ? ['Practice exam'] : ['Practice exam', `${QUIZ_SIZE} problems`];
  if (_adaptiveDrawActive()) {
    const g = typeof ADAPTIVE_GOALS !== 'undefined' && ADAPTIVE_GOALS.find(x => x.key === getAdaptiveGoal(selectedQuizNum));
    if (g) parts.push(`ML: ${g.label}`);
  }
  parts.push(locked ? 'Lockdown' : 'Ordinary');
  parts.push(_attemptCountdown ? 'stops at 50:00' : 'no time limit');
  meta.textContent = parts.join(' | ');
}

function _fmtClock(totalSec) {
  const m = Math.floor(totalSec / 60), sec = totalSec % 60;
  return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
}

// Seconds shown on the clocks: left (countdown) or gone (count-up).
function _attemptClockSeconds() {
  const used = _attemptClockStart ? Math.floor((Date.now() - _attemptClockStart) / 1000) : 0;
  return _attemptCountdown ? Math.max(0, ATTEMPT_LIMIT_SEC - used) : used;
}

function _paintAttemptClock() {
  const used = _attemptClockStart ? Math.floor((Date.now() - _attemptClockStart) / 1000) : 0;
  const val = document.getElementById('attemptTimerVal');
  const bar = document.getElementById('attemptTimerBar');
  if (val) val.textContent = _fmtClock(_attemptClockSeconds());
  if (bar) bar.style.width = Math.min(100, used / ATTEMPT_LIMIT_SEC * 100).toFixed(2) + '%';
}

function _startAttemptClock() {
  _stopAttemptClock();
  _attemptCountdown = _attemptStopsAt50();
  _attemptClockStart = Date.now();
  const timer = document.getElementById('attemptTimer');
  const label = document.getElementById('attemptTimerLabel');
  const text = _attemptCountdown ? 'Time left' : 'Time';
  if (label) label.textContent = text;
  if (timer) { timer.setAttribute('aria-label', text); timer.classList.toggle('counting-up', !_attemptCountdown); }
  renderAttemptHeader();
  _paintAttemptClock();
  _attemptClockTimer = setInterval(_paintAttemptClock, 1000);
}

// Stops the clock where it is (Check answers, or leaving the attempt).
function _stopAttemptClock() {
  if (_attemptClockTimer) { clearInterval(_attemptClockTimer); _attemptClockTimer = null; }
}

// The header's back button: the setup page, after the same "Leave this
// attempt?" question as the logo.
// "Setup" on an opened Entire set: back to its setup page, progress saved.
function backToEntireSetup() {
  window.__landingViewOnReturn = 'entire';
  _goToMainMenuNow();
}

function backToExamSetup() {
  confirmLeaveRandomQuiz(() => {
    window.__landingViewOnReturn = 'exam';
    if (typeof renderExamSetup === 'function') renderExamSetup();
    _goToMainMenuNow();
  });
}

// The floating clock (#liveQuizTimer) only shows once the header's clock
// has really scrolled up under the top bar (css/redesign.css,
// .rd-clock-away). Not merely "not in view": while the exam page is still
// hidden the clock has no box, and that read as scrolled away, so the
// floating clock blinked in the corner on every start until the first report.
(function () {
  const el = document.getElementById('attemptTimer');
  if (!el || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(([entry]) => {
    const r = entry.boundingClientRect;
    const top = entry.rootBounds ? entry.rootBounds.top : 56;
    const away = !entry.isIntersecting && r.height > 0 && r.bottom <= top + 1;
    document.body.classList.toggle('rd-clock-away', away);
  }, { rootMargin: '-56px 0px 0px 0px' }).observe(el);
})();

let _liveQuizTimerInterval = null;
// True whenever a Random-N/cumulative timed attempt is actually in
// progress, regardless of whether the floating clock itself is shown (the
// 'showLiveTimer' Study setting can be off while a quiz is still very much
// under way) — this is what the Notifications tab's "update outside quiz
// mode" detection AND the Study tab's 50-minute auto-stop (both below) read,
// since neither can rely on a display preference to know whether an
// attempt is actually still running.
let _quizTimerActive = false;
function isQuizTimerActive() { return _quizTimerActive; }
// How long the current timed attempt has been running (0 when none is) —
// lets an overdue update interrupt an attempt left open for hours (see
// maybeForceUpdateOutsideQuiz).
let _quizTimerStartedAt = 0;
function quizTimerRunningMs() { return _quizTimerActive ? Date.now() - _quizTimerStartedAt : 0; }

// Settings > Study > "Automatically stop after 50 minutes" — scheduled
// fresh in newQuiz() (see its own comment there) each time a new Random-N
// attempt actually starts, and cleared here whenever that attempt ends for
// real, same lifecycle as _quizTimerActive itself.
let _autoStopTimer = null;

// Just the floating clock's own interval + DOM visibility — no
// attempt-tracking side effects at all. Split out from
// startLiveQuizTimer/stopLiveQuizTimer below so the "Show live timer"
// setting's own onchange (settings.js) can show/hide *only* the clock
// without that ever being mistaken for the attempt itself starting or
// ending — before this split, switching that display setting off mid-quiz
// called the same stopLiveQuizTimer() that also means "the attempt is
// over", which would have wrongly cleared _quizTimerActive/_autoStopTimer
// (and could have fired an unwanted forced update-reload) just from hiding
// a clock.
function _clearLiveQuizTimerDisplay() {
  if (_liveQuizTimerInterval) { clearInterval(_liveQuizTimerInterval); _liveQuizTimerInterval = null; }
  const el = document.getElementById('liveQuizTimer');
  if (el) el.classList.remove('visible');
}
function _beginLiveQuizTimerDisplay() {
  const appPage = document.getElementById('appPage');
  if (!appPage || !appPage.classList.contains('visible') || checked) return;
  const el = document.getElementById('liveQuizTimer');
  if (!el) return;
  function tick() {
    const totalSec = _attemptClockSeconds();
    document.getElementById('liveQuizTimerMin').textContent = String(Math.floor(totalSec / 60)).padStart(2, '0');
    document.getElementById('liveQuizTimerSec').textContent = String(totalSec % 60).padStart(2, '0');
  }
  tick();
  el.classList.add('visible');
  _liveQuizTimerInterval = setInterval(tick, 1000);
}
// Called directly by the "Show live timer" setting's onchange (settings.js)
// instead of startLiveQuizTimer/stopLiveQuizTimer — only ever touches the
// clock's own visibility, never _quizTimerActive.
function setLiveQuizTimerDisplayEnabled(enabled) {
  _clearLiveQuizTimerDisplay();
  if (enabled && _quizTimerActive) _beginLiveQuizTimerDisplay();
}

function startLiveQuizTimer() {
  stopLiveQuizTimer(); // defensive: never leave a second interval/timer running if this somehow gets called twice in a row
  _quizTimerActive = true;
  _quizTimerStartedAt = Date.now();
  _startAttemptClock();
  // Semantic attempt lifecycle for lightweight UI that must exist only in
  // Random N mode (e.g. top-bar clock/battery). This is deliberately not
  // tied to whether the optional floating timer is visually enabled.
  window.dispatchEvent(new CustomEvent('quiztimer:activechange', { detail: { active: true } }));
  if (typeof getSetting === 'function' && getSetting('study', 'showLiveTimer') === false) return;
  // Also callable directly from the Study-tab toggle's onchange (settings.js)
  // when it's flipped back on mid-session — _beginLiveQuizTimerDisplay()'s
  // own guard is what stops that from popping the clock up while sitting on
  // the landing screen or anywhere else that isn't an active, unchecked
  // attempt.
  _beginLiveQuizTimerDisplay();
}
function stopLiveQuizTimer() {
  const wasActive = _quizTimerActive;
  _quizTimerActive = false;
  _stopAttemptClock();
  if (wasActive) {
    window.dispatchEvent(new CustomEvent('quiztimer:activechange', { detail: { active: false } }));
  }
  _clearLiveQuizTimerDisplay();
  if (_autoStopTimer) { clearTimeout(_autoStopTimer); _autoStopTimer = null; }
  // Only fire this when the call represents an attempt that was genuinely
  // running actually ending — startLiveQuizTimer() itself calls this
  // defensively before every new attempt starts, and that call must never
  // be mistaken for "the quiz just ended": at that exact instant
  // _quizTimerActive is transiently false right before being set true
  // again for the new attempt, and without this guard a pending update
  // would force a reload at the exact moment a fresh quiz begins.
  if (wasActive && typeof maybeForceUpdateOutsideQuiz === 'function') maybeForceUpdateOutsideQuiz();
}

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
    // Adaptive ML (js/adaptive.js) picks the whole draw for the chosen goal;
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
  // ── Floating live clock (see its own comment above for details/settings gate) ──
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
    // itself is hidden by css/redesign.css).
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
             are shown. js/solutions.js hides it unless this problem has a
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
// (js/common-mistakes.js puts it in the feedback; it moves here), or what
// was wrong with how it was written. The old field and feedback line are
// hidden by css/redesign.css while the attempt shows its results.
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
  const answers = []; // per-problem entered value/unit/points, for the synced attempt (js/attempts-sync.js) and its review screen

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
  // forum.js, which now hides the FAB during a plain Random 6 attempt but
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
  // so even the first tap on one opens at once (js/common-mistakes.js).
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
// recordAttemptFromQuiz() (js/stats.js) is async — its localStorage save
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
// (js/stats.js); same timing as the panel above (see onAttemptRecorded).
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
// openStatsScreen() (js/stats.js) assumes it's being called from the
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
// nickname is exited on this device (js/forum.js submitForumExitDevice),
// same reasoning as clearLocalAttemptsCache() in js/stats.js: this
// progress is synced to the outgoing identity, not owned by the device
// itself, so it shouldn't still be sitting there for whoever uses this
// device next.
function clearLocalSolveAllProgress() {
  Object.keys(localStorage).forEach(k => {
    if (k.startsWith(STORAGE_PREFIX + '_sa_q')) localStorage.removeItem(k);
  });
}

// Same shape as what used to be built inline in saveSolveAllProgress —
// pulled out so js/solve-all-sync.js can grab the current live state to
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
      // (mergeSolveAllSnapshots, js/solve-all-sync.js) sees every answer.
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
// state via mergeSolveAllSnapshots, js/solve-all-sync.js) onto the live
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
// result and the union merge (js/solve-all-sync.js) can't restore it.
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
  // 'adaptive' = Adaptive ML's order for this student (js/adaptive.js), each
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
    // After any round trip still running, not alongside it (js/solve-all-sync.js).
    pushSolveAllProgressOnExit(selectedQuizNum, selectedCumulativeMode === 'cumulative', finalSnap);
  }

  _exitSolveAllScreenDom();
}

// Called by js/solve-all-sync.js's _saSyncRoundTrip when a sync (on open, on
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
  // next time it syncs — see js/solve-all-sync.js.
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
  // flashed for a moment before the page (css/redesign.css, .rd-held).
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
  // Its sets' maths built at deploy (js/math-cache.js) too.
  const sets = solveAllProblems.map(p => p._quizNum || selectedQuizNum);
  // The loading screen goes up now, not after the cache and the prebuilt
  // maths load: until then the page showed empty (user 2026-12-05).
  if (container) container.style.opacity = '0';
  if (screen) { screen.classList.remove('colliding', 'leaving'); screen.classList.add('active'); }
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
    // Figures go into the cache as their original <img> (js/figure-style.js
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

// The button's name when it shows only a mark (css/redesign.css).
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
    // merge (_saStatusRank, js/solve-all-sync.js), so going back to them
    // would only be undone by the next sync.
    solveAllChecked.set(i, wasRevealed ? 'revealed' : resultType);
    if (resultType === 'wrong' && typeof flashCheckResult === 'function') flashCheckResult(btn, 'wrong');
    // Every wrong answer lights Solution up for a moment (css/redesign.css).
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
  // device's own Check, never on a sync or a reopen (js/solve-all-celebrate.js).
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

// ─── Theme toggle ─────────────────────────────────────────────────────────────
// The mode the page is switching to while a crossfade (runThemeChange in
// js/themes.js) hasn't applied it yet — the change runs a frame later, so
// a quick second tap must flip from where the first one is heading, not
// from the still-unchanged <body>.
let _pendingLightMode = null;
function _currentLightMode() {
  return _pendingLightMode !== null ? _pendingLightMode : document.body.classList.contains('light');
}

function toggleTheme() {
  const isLight = !_currentLightMode();
  _pendingLightMode = isLight;
  const apply = () => {
    if (_pendingLightMode === isLight) _pendingLightMode = null;
    if (window.themeFadeTick) themeFadeTick();
    document.body.classList.toggle('light', isLight);
    document.getElementById('themeTrack').classList.toggle('on', isLight);
    localStorage.setItem(STORAGE_PREFIX + '-theme', isLight ? 'light' : 'dark');
    if (window.__applyCustomOnModeChange) window.__applyCustomOnModeChange();
    // Day/night also flips --accent/--correct/--partial/--wrong for preset
    // themes (not just custom, which __applyCustomOnModeChange already
    // covers above) — recompute text-on-color contrast either way.
    if (window.__updateOnColorVars) window.__updateOnColorVars();
    if (window.__onModeChanged) window.__onModeChanged();
    if (typeof settingsSyncNoteLocalChanges === 'function') settingsSyncNoteLocalChanges(); // js/settings-sync.js
  };
  if (window.runThemeChange) runThemeChange(apply); else apply();
}

// The 🌙 and ☀️ beside the switch: each picks its own mode (no-op if it's
// already on) rather than flipping, so the icon you tap is what you get.
function setThemeMode(light) {
  if (_currentLightMode() !== light) toggleTheme();
}

// Restore saved preference. Follow device (display.followDeviceTheme, on by
// default, js/settings.js) or nothing saved yet: the device's mode from the
// first paint, so a light phone never flashes dark first.
function _deviceModeAtStart() {
  let follow = true;
  try {
    const saved = JSON.parse(localStorage.getItem('flux_settings') || 'null');
    if (saved && saved.display && saved.display.followDeviceTheme === false && localStorage.getItem('flux_follow_device')) follow = false;
  } catch (e) { /* default: follow */ }
  const stored = localStorage.getItem(STORAGE_PREFIX + '-theme');
  if ((follow || !stored) && window.matchMedia) return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  return stored === 'light' ? 'light' : 'dark';
}
(function () {
  if (_deviceModeAtStart() === 'light') {
    document.body.classList.add('light');
    document.getElementById('themeTrack').classList.add('on');
  }
  if (window.__applyCustomOnModeChange) window.__applyCustomOnModeChange();
  if (window.__updateOnColorVars) window.__updateOnColorVars();
})();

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

// ─── Screen scroll helpers ───────────────────────────────────────────────────
// Full-screen views are normal in-flow pages, so hiding one while the window
// is scrolled leaves window.scrollY unchanged. When the replacement view is
// shown, that old offset can therefore land the user halfway down the new
// page. Keep the host page's exact position and explicitly start replacement
// views at the top.
function captureScreenScroll() {
  return window.scrollY || window.pageYOffset || 0;
}

function scrollScreenToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
}

function restoreScreenScroll(y) {
  const top = Number.isFinite(y) ? y : 0;
  // At once, in the frame the screen comes back (scrolling makes the browser
  // lay the page out first, so the height is real): waiting showed the screen
  // at the old place for a frame or two and then jumped. Checked again two
  // frames on, for a page that grew in between.
  window.scrollTo({ top, left: 0, behavior: 'auto' });
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (Math.abs((window.scrollY || 0) - top) > 1) window.scrollTo({ top, left: 0, behavior: 'auto' });
    });
  });
}

// The main screen coming back from Stats, Settings, Manual, the Forum or the
// license page: it fades in, as the other screen faded out, instead of
// appearing all at once.
function revealLandingScreen(landing) {
  if (typeof fadeInScreen === 'function') fadeInScreen(landing, 240);
  else landing.classList.remove('hidden');
}

// ─── Screen transition helpers ────────────────────────────────────────────────
function fadeOutScreen(el, duration, callback) {
  if (!el || el.classList.contains('hidden')) { if (callback) callback(); return; }
  el.classList.add('fading-out');
  setTimeout(() => {
    el.classList.remove('fading-out');
    el.classList.add('hidden');
    if (callback) callback();
  }, duration);
}

function fadeInScreen(el, duration) {
  el.classList.remove('hidden', 'fading-out');
  el.style.opacity    = '0';
  el.style.transition = '';
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${duration}ms ease`;
      el.style.opacity    = '1';
      setTimeout(() => { el.style.transition = ''; el.style.opacity = ''; }, duration + 20);
    });
  });
}

// Quiz attempts now sync to a claimed forum identity (js/attempts-sync.js),
// so starting a quiz needs one to exist first — same identity system the
// forum already uses (js/forum.js), not a separate account system. A
// device that's never claimed a name sees the "Getting Started!" screen
// first (js/forum.js openGettingStartedModal — new or returning, plus why
// it's needed, an FAQ), and only after tapping through that gets the
// claim modal itself, in its 'create' mode. startSelected() only actually
// proceeds once a name is resolved (or immediately, if one's already
// claimed on this device). With the database off (js/db-status.js) the name
// is made on this device instead and registered later, and an account made
// that way can be held here until it is renamed or the database is back:
// offlineAccountGate, js/offline-account.js.
function startSelected(pastGate) {
  // getForumNickname/openGettingStartedModal/openForumClaimModal all live
  // in js/forum.js, which (see index.html's tier-2 loader) can still be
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
  // reach the normal browser another way (see js/lockdown.js), so that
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
      // resetSolveAll()/handleRemoteSolveAllReset() above. #choicePage is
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
      // The Entire set setup page (js/entire-setup.js) hands over its pick.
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

// A Random N attempt, once the way of taking it is settled (js/lockdown.js).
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

// ─── Full-screen button next to "New exam ↺" ─────────────────────────────────
// Video-player style: four corners pointing out = enter full screen, pointing
// in = leave it. Works whatever Settings > Study > "Full screen for Random N"
// says. Hidden where the page can't go full screen (iPhone Safari) and in
// lockdown, where Safe Exam Browser already fills the screen.
function toggleQuizFullscreen() {
  try {
    const req = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    if (req && typeof req.catch === 'function') req.catch(() => {});
  } catch (e) { /* Fullscreen API unavailable */ }
}

function syncQuizFullscreenBtn() {
  const btn = document.getElementById('quizFullscreenBtn');
  if (!btn) return;
  btn.hidden = !document.fullscreenEnabled;
  const on = !!document.fullscreenElement;
  btn.classList.toggle('is-fullscreen', on);
  const label = on ? 'Exit full screen' : 'Full screen';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

document.addEventListener('fullscreenchange', syncQuizFullscreenBtn);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncQuizFullscreenBtn);
else syncQuizFullscreenBtn();

// ─── "Leave this attempt?" guard ─────────────────────────────────────────────
// The site logo, the quiz ✕ (both goToMainMenu) and "New quiz ↺" all throw
// away an unchecked Random N/cumulative attempt. Settings > Study > "Warn
// before leaving a quiz" asks first — but only once there's something worth
// keeping: at least one answer typed and 30+ seconds spent.
let _attemptStartedAt = 0;
let _pendingLeaveAction = null;

function _randomAttemptAtRisk() {
  if (typeof getSetting === 'function' && getSetting('study', 'warnBeforeLeavingQuiz') === false) return false;
  if (checked) return false;
  const appPage = document.getElementById('appPage');
  if (!appPage || !appPage.classList.contains('visible') || appPage.classList.contains('fading-out')) return false;
  if (document.getElementById('solveAllMode').classList.contains('active')) return false;
  if (Date.now() - _attemptStartedAt < 30 * 1000) return false;
  return [...document.querySelectorAll('#quizContainer .answer-input')].some(el => el.value.trim() !== '');
}

function confirmLeaveRandomQuiz(proceed) {
  if (!_randomAttemptAtRisk()) { proceed(); return; }
  _pendingLeaveAction = proceed;
  document.getElementById('leaveQuizModal').classList.add('open');
}

function resolveLeaveQuiz(leave) {
  const action = _pendingLeaveAction;
  _pendingLeaveAction = null;
  document.getElementById('leaveQuizModal').classList.remove('open');
  if (leave && action) action();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && _pendingLeaveAction) resolveLeaveQuiz(false);
});

function requestNewQuiz() {
  confirmLeaveRandomQuiz(newQuiz);
}

function goToMainMenu() {
  confirmLeaveRandomQuiz(_goToMainMenuNow);
}

function _goToMainMenuNow() {
  // The Solution screen sits on top of whatever it was opened from (which
  // it hides), so it has to be checked first: none of the checks below can
  // see it, and the landing screen used to appear with the solution still
  // showing underneath.
  if (typeof isSolutionScreenOpen === 'function' && isSolutionScreenOpen()) {
    closeSolutionScreen(true);
    return;
  }

  // Forum and Stats screens used to only ever be opened from the landing
  // screen, so if either was open, closing it *was* going to the main menu —
  // nothing else could be active underneath it. That's no longer quite true
  // for the Forum: the floating Forum button (forum.js) can now open it from
  // mid-quiz (Solve-all) or Stats too, hiding that screen instead of
  // landing. Tapping the main-menu logo while the Forum is open should still
  // always land you back on the landing screen either way — a distinct, more
  // explicit "take me all the way home" than the Forum's own ✕ button,
  // which instead returns to wherever it was actually opened from — so this
  // passes `true` ("force landing") rather than just closing it plainly.
  const forum = document.getElementById('forumScreen');
  if (forum && forum.classList.contains('visible')) {
    closeForumScreen(true);
    return;
  }

  const stats = document.getElementById('statsScreen');
  if (stats.classList.contains('visible')) {
    closeStatsScreen();
    return;
  }

  const manual = document.getElementById('manualScreen');
  if (manual && manual.classList.contains('visible')) {
    closeManualScreen(true);
    return;
  }

  // Checked via isSettingsScreenOpen() rather than the DOM class directly:
  // settings.js only adds/removes 'visible' once its own open/close fade
  // finishes (280ms later), so reading the class here could still see the
  // stale pre-animation state for a beat. isSettingsScreenOpen() reflects
  // the moment open/close was actually decided instead.
  if (typeof isSettingsScreenOpen === 'function' && isSettingsScreenOpen()) {
    closeSettingsScreen(true);
    return;
  }

  // Checked after Manual/Settings: either can be open on top of it, and
  // closing them with forceLanding already goes home.
  if (typeof isLicenseScreenOpen === 'function' && isLicenseScreenOpen()) {
    closeLicenseScreen(true);
    return;
  }

  exitAppOrChoiceToLanding();
}

// Hides whichever of appPage/choicePage is currently showing (exiting
// solve-all mode first if needed) and fades the landing screen back
// in. Pulled out of goToMainMenu() as its own function so forum.js can reuse
// it too: closing the Forum via the main-menu logo (rather than its own ✕
// button) after it was opened mid-quiz by the floating Forum button needs
// this exact same cleanup — not just "hide forum, reveal landing" — or
// solve-all state would be left stale for next time.
function exitAppOrChoiceToLanding() {
  const appPage   = document.getElementById('appPage');
  const choice    = document.getElementById('choicePage');
  const landing   = document.getElementById('landingScreen');
  // A solution left hidden under Settings / Manual / the forum (they close
  // straight to here with the logo) is dropped as well — see js/solutions.js.
  if (typeof abandonSolutionScreen === 'function') abandonSolutionScreen();
  // The same for Settings and the forum left under the Manual, and for the
  // refreshing of Stats, which its own close would have stopped.
  if (typeof abandonSettingsScreen === 'function') abandonSettingsScreen();
  if (typeof abandonForumScreen === 'function') abandonForumScreen();
  if (typeof stopStatsPanelPolling === 'function') stopStatsPanelPolling();

  // Settings > Study > "Full screen for Random N" enters fullscreen the
  // moment an attempt starts (see the requestFullscreen() call above), and
  // it stays on through Check answers and New exam, so this is where it
  // ends: without this the browser stayed stuck in fullscreen after landing
  // back on the main menu. This is the one shared "go home" path both the direct
  // logo tap and the Forum's forceLanding route funnel through, so it's
  // covered here rather than duplicated at each call site — same reasoning
  // as the Attempt Review cleanup just below. Only acts if fullscreen is
  // actually active right now, same guard as checkAll()'s own exit.
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  // "All the way home" needs to also leave the Attempt Review screen behind,
  // and it's not covered by anything above: openAttemptReview() (stats.js)
  // removes Stats' own `visible` class when it opens, so by the time we get
  // here goToMainMenu()'s stats-check is already false and this function is
  // the only thing that runs — yet #reviewScreen itself was never touched.
  // Its `visible` class is normally only ever removed by its own ✕
  // (closeAttemptReview()), so tapping the site logo while reviewing an
  // attempt left it stuck on, ready to flash back into view the next time
  // something else (e.g. the Forum FAB's host detection in forum.js, which
  // just reads that same class) looks at it. Same story for opening the
  // Forum from a per-problem button while reviewing an attempt, then
  // closing the Forum with the logo: that route lands here too
  // (closeForumScreen's forceLanding branch), without ever going through
  // closeAttemptReview()'s own cleanup either. Clearing it here — the one
  // shared "go home" path both routes funnel through — covers both cases at
  // once instead of duplicating the fix at each call site.
  const review = document.getElementById('reviewScreen');
  if (review && review.classList.contains('visible')) {
    review.classList.remove('visible', 'fading-out');
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
  }

  // Determine which screen is currently visible and fade it out
  const fromApp    = appPage.classList.contains('visible');
  const fromChoice = !choice.classList.contains('hidden');

  function showLanding() {
    // Exit solve-all mode only once appPage is hidden/faded, so the
    // underlying quiz-mode UI never flashes into view mid-fade.
    if (document.getElementById('solveAllMode').classList.contains('active')) {
      exitSolveAll();
    }
    // Covers leaving a *checked* plain Random 6 attempt too — exitSolveAll()
    // above only stops the poll it itself started. Idempotent either way.
    if (typeof stopForumProblemCountsPolling === 'function') stopForumProblemCountsPolling();
    // Covers abandoning an unchecked attempt (checkAll() already stops this
    // on a normal submit, so this is a no-op then) — leaving the quiz
    // screen mid-attempt shouldn't leave the floating clock's interval
    // ticking in the background.
    if (typeof stopLiveQuizTimer === 'function') stopLiveQuizTimer();
    // stopLiveQuizTimer() above only re-checks a pending update when
    // _quizTimerActive was true — which it never is for Solve-All
    // (only a Random-6/cumulative attempt sets it), so leaving those modes
    // silently skipped the "update anyway outside quiz mode" check
    // entirely. This is the actual "leaving a quiz" moment for every mode,
    // so check unconditionally here too.
    if (typeof maybeForceUpdateOutsideQuiz === 'function') maybeForceUpdateOutsideQuiz();
    appPage.classList.remove('visible', 'fading-out');
    choice.classList.add('hidden');
    if (typeof setHomeView === 'function') setHomeView(window.__landingViewOnReturn || 'home');
    window.__landingViewOnReturn = null;
    if (typeof showNewSplash === 'function') showNewSplash();
    fadeInScreen(landing, 380);
  }

  if (fromApp) {
    appPage.classList.add('fading-out');
    setTimeout(() => showLanding(), 280);
  } else if (fromChoice) {
    fadeOutScreen(choice, 280, showLanding);
  } else {
    showLanding();
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
// Deliberately NOT gated on DOMContentLoaded. That event only fires once the
// parser reaches the end of the document — which, with every <script> tag
// down here being a plain blocking one (no defer/async), means waiting on
// EVERY script listed after this one too: forum.js, manual.js,
// push-notifications.js, and the external jsdelivr-hosted supabase-js CDN
// script in particular. On a slow connection that CDN fetch alone can take
// a while, and none of those scripts have anything to do with the quiz
// button grid. Meanwhile <script src="js/quiz-engine.js"> itself sits near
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
  // _cumulativeDefaultOn above), sync the toggle/labels to match here the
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

// ─── Version checker ──────────────────────────────────────────────────────────
// This page's current version. Bump this string whenever you publish an update.
const CURRENT_VERSION = '9.4.0';

// The manifest is polled every "poll.update" of site-version.json
// (js/site-config.js), 5 minutes by default, while the tab is visible.

// URL of the tiny JSON manifest file you host next to this HTML, with
// content like {"version":"1.0.0","editor":"1.0.0"}. Update "version" there
// whenever you publish a new release of the site; "editor" is the editor's
// own number (editor/editor.js "site version"), which this page ignores, so
// an editor-only release never asks students to reload. The optional
// settings next to them (min_version, poll, off, sync_paused, purge_id) are
// described in js/site-config.js.
//
// Not "version.json" any more, on purpose: up to 12.4.4 the code polled that
// name, and up to 12.4.3, on every mismatch, it made its (old) service worker
// re-download the whole precache list — ~2 MB every 5 minutes for as long as
// such a tab stayed open. With that name gone, those tabs get a 404, which
// their checkForUpdate() treats as "server unavailable" and skips (they still
// get every update on their next reload). Never bring the old name back.
const VERSION_MANIFEST_URL = 'site-version.json';

let _updateDismissed = false;
// True once a real version mismatch has actually been seen — independent
// of whether the banner itself is showing, so maybeForceUpdateOutsideQuiz()
// (below) still has something to act on even while Notifications >
// "Hide update reminder" keeps checkForUpdate() from ever calling
// BannerManager.request in the first place.
let _updatePending = false;
// The site-version.json value behind _updatePending: what the cache purge below
// is keyed to.
let _latestVersion = null;
// When the last site-version.json request went out, so coming back to the tab
// (visibilitychange below) doesn't fire one on every tab switch.
let _lastUpdateCheckAt = 0;

// An update that has been waiting this long is applied without asking —
// outside a timed attempt, or during one that has itself run this long.
// Counted from the first time any tab of this browser saw that the running
// version (CURRENT_VERSION) is outdated, so a newer release arriving in
// the meantime doesn't restart the clock.
const UPDATE_FORCE_AFTER = 48 * 60 * 60 * 1000;
const UPDATE_FORCE_DURING_QUIZ_AFTER = 3 * 60 * 60 * 1000;
const UPDATE_OUTDATED_KEY = STORAGE_PREFIX + '-update-outdated';  // { from: CURRENT_VERSION, at }
let _updateSeenAt = 0;  // same, for this tab only (localStorage can be unavailable)
// site-version.json's "min_version" is above CURRENT_VERSION: the update is
// overdue at once instead of after UPDATE_FORCE_AFTER. No min_version (or
// an unreadable one) means no minimum.
let _belowMinVersion = false;

// -1, 0 or 1 for dotted numeric versions ("12.4.10" > "12.4.9").
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

function _noteOutdated() {
  if (!_updateSeenAt) _updateSeenAt = Date.now();
  try {
    const rec = JSON.parse(localStorage.getItem(UPDATE_OUTDATED_KEY) || 'null');
    if (rec && rec.from === CURRENT_VERSION) return;
    localStorage.setItem(UPDATE_OUTDATED_KEY, JSON.stringify({ from: CURRENT_VERSION, at: _updateSeenAt }));
  } catch (_) {}
}

function _updateWaitedMs() {
  let since = _updateSeenAt || Date.now();
  try {
    const rec = JSON.parse(localStorage.getItem(UPDATE_OUTDATED_KEY) || 'null');
    if (rec && rec.from === CURRENT_VERSION && rec.at < since) since = rec.at;
  } catch (_) {}
  return Date.now() - since;
}

// Update always takes top priority — it has no hider, since nothing outranks it.
// One BannerManager slot, two banners: the plain "new version" one, or the
// countdown below once the update is overdue.
BannerManager.register('update', () => {
  document.getElementById(_forcedUpdate ? 'update-forced-banner' : 'update-banner').classList.add('visible');
});

function _updateOverdue() {
  return _belowMinVersion || _updateWaitedMs() >= UPDATE_FORCE_AFTER;
}

// Applies a pending update when either:
//   • Notifications > "Update anyway outside quiz mode" (settings.js) is on
//     together with "Hide update reminder" — the point is to still get the
//     update applied for someone who's opted out of ever seeing the nag
//     banner. A silent reload straight away, as that setting promises; or
//   • the update has been waiting UPDATE_FORCE_AFTER (48 h), or this
//     version is below site-version.json's "min_version", whatever the
//     settings or a dismissed banner say — a tab kept open for days must
//     not stay on old code forever. Never a reload out of the blue: a
//     banner counts down UPDATE_FORCE_COUNTDOWN (5 min) first, also when
//     the hide settings or Go silent are on, since it warns about a reload
//     that happens either way (_syncForcedUpdate below).
// Never during a live timed attempt, except an overdue update once that
// attempt has run UPDATE_FORCE_DURING_QUIZ_AFTER (3 h): nobody is still
// working on it by then. Called right after a mismatch is detected, on
// every poll, and the instant a quiz attempt ends (see stopLiveQuizTimer
// above) so a pending update doesn't sit around for up to another update
// poll (poll.update) once it's finally safe to apply.
async function maybeForceUpdateOutsideQuiz() {
  if (!_updatePending) return;
  if (_updateOverdue()) { _syncForcedUpdate(); return; }
  if (_forcedUpdate) _endForcedUpdate(); // min_version taken back out
  if (typeof getSetting !== 'function') return;
  const hidden = getSetting('notifications', 'hideUpdateReminder') === true;
  const forceOutside = getSetting('notifications', 'forceRefreshOutsideQuiz') === true;
  if (!hidden || !forceOutside) return;
  if (isQuizTimerActive()) return;
  if (!_claimForcedReload()) return;
  await purgeUpdateCacheAndWait();
  location.reload();
}

// A forced reload that didn't bring the new version (site-version.json bumped
// without CURRENT_VERSION, say) would land straight back here and reload
// again, forever, for every visitor. So: one forced reload per outdated
// version per tab per UPDATE_FORCED_GAP. Per tab (sessionStorage, which
// survives the reload but isn't shared), so the first tab to reload doesn't
// leave the browser's other old tabs counting down to a reload that never
// comes. Without sessionStorage there's no way to tell, so no forced reload
// at all.
const UPDATE_FORCED_GAP = 24 * 60 * 60 * 1000;
const UPDATE_FORCED_KEY = STORAGE_PREFIX + '-update-forced';  // { from: CURRENT_VERSION, at }
function _forcedReloadAllowed() {
  try {
    const rec = JSON.parse(sessionStorage.getItem(UPDATE_FORCED_KEY) || 'null');
    return !(rec && rec.from === CURRENT_VERSION && Date.now() - rec.at < UPDATE_FORCED_GAP);
  } catch (_) { return false; }
}
function _claimForcedReload() {
  if (!_forcedReloadAllowed()) return false;
  try {
    sessionStorage.setItem(UPDATE_FORCED_KEY, JSON.stringify({ from: CURRENT_VERSION, at: Date.now() }));
    return true;
  } catch (_) { return false; }
}

// ─── Overdue update countdown ────────────────────────────────────────────────
// Outside a timed attempt the countdown runs; during one (under 3 h) it
// waits, and the banner says the reload comes UPDATE_FORCE_COUNTDOWN after
// the quiz. A quiz started mid-countdown puts it back to waiting, and the
// end of that quiz starts a full countdown again, so finishing a quiz never
// reloads the page under the results. While waiting, the banner has ✕ instead
// of Reload now (a reload would lose the attempt): it hides the banner until
// the quiz ends, when the countdown shows up. The deadline is a timestamp checked
// every second, so a hidden tab's throttled timers still reload it about on
// time, out of sight.
const UPDATE_FORCE_COUNTDOWN = 5 * 60 * 1000;
let _forcedUpdate = false;    // countdown banner owns the 'update' slot
let _forcedDeadline = 0;      // 0 while waiting for a quiz to end
let _forcedTicker = null;
let _forcedRendered = '';     // headline/body last written, so a tick only touches the clock
let _forcedHiddenForQuiz = false;  // ✕ while waiting: off screen until the quiz ends

function _forcedWaitingForQuiz() {
  return isQuizTimerActive() && quizTimerRunningMs() < UPDATE_FORCE_DURING_QUIZ_AFTER;
}

// Waiting or counting down, by whether a timed quiz is under way now.
function _updateForcedDeadline() {
  if (_forcedWaitingForQuiz()) { _forcedDeadline = 0; return; }
  if (_forcedDeadline) return;
  _forcedDeadline = Date.now() + UPDATE_FORCE_COUNTDOWN;
  // The quiz is over: a banner hidden for it comes back for the countdown.
  if (_forcedHiddenForQuiz) {
    _forcedHiddenForQuiz = false;
    const banner = document.getElementById('update-forced-banner');
    banner.classList.remove('hiding');
    banner.classList.add('visible');
  }
}

function _syncForcedUpdate() {
  if (!_forcedReloadAllowed()) { if (_forcedUpdate) _endForcedUpdate(); return; }
  _updateForcedDeadline();
  if (!_forcedUpdate) {
    _forcedUpdate = true;
    // Already on screen as the plain banner: swap in place, BannerManager
    // still has 'update' active and would ignore another request.
    const plain = document.getElementById('update-banner');
    if (plain.classList.contains('visible')) {
      plain.classList.remove('visible');
      document.getElementById('update-forced-banner').classList.add('visible');
    }
    BannerManager.request('update');
  }
  if (!_forcedTicker) _forcedTicker = setInterval(_forcedTick, 1000);
  _renderForcedUpdateBanner();
}

function _endForcedUpdate() {
  _forcedUpdate = false;
  _forcedDeadline = 0;
  _forcedRendered = '';
  _forcedHiddenForQuiz = false;
  clearInterval(_forcedTicker);
  _forcedTicker = null;
  document.getElementById('update-forced-banner').classList.remove('visible');
  BannerManager.release('update');
}

// ✕, only offered while waiting for a quiz. Keeps the 'update' slot, so no
// other banner pops up mid-quiz in its place.
function dismissForcedUpdateForQuiz() {
  if (!_forcedUpdate || _forcedDeadline) return;
  _forcedHiddenForQuiz = true;
  const banner = document.getElementById('update-forced-banner');
  banner.classList.add('hiding');
  const done = () => {
    banner.removeEventListener('animationend', onEnd);
    clearTimeout(fallback);
    banner.classList.remove('hiding');
    if (_forcedHiddenForQuiz) banner.classList.remove('visible'); // the quiz may have ended mid-fade
  };
  // The blinking icon's animation never ends, but filter by target anyway.
  const onEnd = (e) => { if (e.target === banner) done(); };
  banner.addEventListener('animationend', onEnd);
  const fallback = setTimeout(done, 380); // reduced motion can skip animationend
}

function _forcedTick() {
  _updateForcedDeadline();
  if (_forcedDeadline && Date.now() >= _forcedDeadline) {
    clearInterval(_forcedTicker);
    _forcedTicker = null;
    if (!_claimForcedReload()) { _endForcedUpdate(); return; }
    // Nobody watched the countdown: say why on the reloaded page.
    if (document.hidden || _lastInputAt < _forcedDeadline - UPDATE_FORCE_COUNTDOWN) _noteUpdatedWhileAway(document.hidden);
    reloadForUpdate();
    return;
  }
  if (!document.hidden) _renderForcedUpdateBanner();
}

function _renderForcedUpdateBanner() {
  const banner = document.getElementById('update-forced-banner');
  const critical = _belowMinVersion;
  const waiting = !_forcedDeadline;
  const key = `${critical}|${waiting}|${Math.floor(_updateWaitedMs() / 86400000)}`;
  if (key !== _forcedRendered) {
    _forcedRendered = key;
    const days = Math.max(2, Math.floor(_updateWaitedMs() / 86400000));
    banner.classList.toggle('critical', critical);
    banner.classList.toggle('waiting', waiting);
    document.getElementById('update-forced-title').textContent = critical
      ? 'A recent update was marked critical.'
      : `You’re ${days} days behind the latest update.`;
    // The ticking clock is aria-live="off": announced once with the
    // sentence, not every second.
    const when = waiting
      ? `${UPDATE_FORCE_COUNTDOWN / 60000} minutes after this exam`
      : 'in <span class="forced-time" aria-live="off"></span>';
    document.getElementById('update-forced-body').innerHTML = critical
      ? `You’ll be updated automatically ${when}, or update now yourself.`
      : `The site will reload automatically ${when}, or reload now yourself.`;
    document.getElementById('update-forced-btn').textContent = critical ? 'Update now' : 'Reload now';
  }
  const clock = banner.querySelector('.forced-time');
  if (clock) {
    const sec = Math.max(0, Math.ceil((_forcedDeadline - Date.now()) / 1000));
    clock.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }
}

// A quiz started mid-countdown: back to waiting at once, not on the next tick.
window.addEventListener('quiztimer:activechange', (event) => {
  if (_forcedUpdate && event.detail && event.detail.active) _syncForcedUpdate();
});

// ─── "Updated while you were away" ───────────────────────────────────────────
// A countdown that ran out in a hidden tab, or with no input at all since it
// started, reloaded a page nobody was looking at. The reloaded page then says
// why, once the person is back: a hidden tab as soon as it's shown again, a
// tab left on screen at the first mouse move, tap or key. It stays
// UPDATE_DONE_MS of on-screen time (paused while the tab is hidden), with
// the outline receding like the full-screen reminder's. Kept in
// sessionStorage, so only that tab says it, and only if the reload really
// brought a newer version.
const UPDATE_DONE_MS = 10 * 1000;
const UPDATE_AWAY_KEY = STORAGE_PREFIX + '-update-away';  // { from, critical, days, hidden, at }
let _lastInputAt = Date.now();
['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach((type) => {
  window.addEventListener(type, () => { _lastInputAt = Date.now(); }, { passive: true, capture: true });
});

function _noteUpdatedWhileAway(hidden) {
  try {
    sessionStorage.setItem(UPDATE_AWAY_KEY, JSON.stringify({
      from: CURRENT_VERSION,
      critical: _belowMinVersion,
      days: Math.max(2, Math.floor(_updateWaitedMs() / 86400000)),
      hidden,
      at: Date.now(),
    }));
  } catch (_) {}
}

function _takeUpdatedWhileAwayNote() {
  try {
    const rec = JSON.parse(sessionStorage.getItem(UPDATE_AWAY_KEY) || 'null');
    sessionStorage.removeItem(UPDATE_AWAY_KEY);
    if (!rec || rec.from === CURRENT_VERSION || Date.now() - rec.at > UPDATE_FORCED_GAP) return null;
    return rec;
  } catch (_) { return null; }
}

let _updateDone = null;  // { note, timer, fadeTimer, finished, left, since }

BannerManager.register('update-done',
  () => { // show
    if (!_updateDone || _updateDone.finished) { setTimeout(() => BannerManager.release('update-done'), 0); return; }
    showUpdateDoneBanner();
  },
  () => { // hide (an update banner preempted it): it was a passing notice, so it's over
    if (_updateDone) _updateDone.finished = true;
    _resetUpdateDoneBanner();
  }
);

function showUpdateDoneBanner() {
  const banner = document.getElementById('update-done-banner');
  const { note } = _updateDone;
  banner.classList.toggle('critical', !!note.critical);
  document.getElementById('update-done-text').innerHTML = note.critical
    ? 'The site was updated while you were away, <strong>due to a critical fix in the latest update</strong>.'
    : `The site was updated while you were away, <strong>since you were ${Number(note.days) || 2} days behind the latest update</strong>.`;
  banner.hidden = false;
  banner.classList.remove('hiding', 'running');
  banner.classList.add('visible');
  // Same geometry as _drawFullscreenHintRing: the ring's viewBox is the
  // banner's own pixel size so its corners match the border radius.
  const ring = banner.querySelector('.banner-ring');
  const rect = ring.querySelector('rect');
  const w = banner.offsetWidth, h = banner.offsetHeight, inset = 0.75;
  const radius = parseFloat(getComputedStyle(banner).borderTopLeftRadius) || 0;
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  rect.setAttribute('x', inset);
  rect.setAttribute('y', inset);
  rect.setAttribute('width', Math.max(0, w - inset * 2));
  rect.setAttribute('height', Math.max(0, h - inset * 2));
  rect.setAttribute('rx', Math.max(0, radius - inset));
  banner.style.setProperty('--done-ms', UPDATE_DONE_MS + 'ms');
  banner.classList.remove('paused');
  void banner.offsetWidth; // restart the ring animation
  banner.classList.add('running');
  _updateDone.left = UPDATE_DONE_MS;
  _resumeUpdateDoneBanner();
}

// Only on-screen time counts: the timer and the ring stop while hidden.
function _resumeUpdateDoneBanner() {
  clearTimeout(_updateDone.timer);
  _updateDone.since = Date.now();
  _updateDone.timer = setTimeout(closeUpdateDoneBanner, _updateDone.left);
  document.getElementById('update-done-banner').classList.remove('paused');
}
function _pauseUpdateDoneBanner() {
  clearTimeout(_updateDone.timer);
  _updateDone.left = Math.max(0, _updateDone.left - (Date.now() - _updateDone.since));
  document.getElementById('update-done-banner').classList.add('paused');
}

function _resetUpdateDoneBanner() {
  if (_updateDone) { clearTimeout(_updateDone.timer); clearTimeout(_updateDone.fadeTimer); }
  const banner = document.getElementById('update-done-banner');
  banner.classList.remove('visible', 'hiding', 'running', 'paused');
  banner.hidden = true;
}

// The 10 s ran out, or the banner was tapped.
function closeUpdateDoneBanner() {
  if (!_updateDone || _updateDone.finished) return;
  _updateDone.finished = true;
  clearTimeout(_updateDone.timer);
  const banner = document.getElementById('update-done-banner');
  // The ring's own animationend bubbles up here too: only the banner's counts.
  const onEnd = (e) => { if (e.target === banner) done(); };
  const done = () => {
    banner.removeEventListener('animationend', onEnd);
    _resetUpdateDoneBanner();
    BannerManager.cancel('update-done');
  };
  banner.classList.add('hiding');
  banner.addEventListener('animationend', onEnd);
  _updateDone.fadeTimer = setTimeout(done, 380); // reduced motion can skip animationend
}

window.addEventListener('DOMContentLoaded', () => {
  const note = _takeUpdatedWhileAwayNote();
  if (!note) return;
  _updateDone = { note, timer: null, fadeTimer: null, finished: false, left: 0, since: 0 };
  const loadedAt = Date.now();
  const inputs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
  const show = () => {
    if (document.hidden) return;
    if (!note.hidden && _lastInputAt <= loadedAt) return;  // left on screen: wait for a sign of life
    document.removeEventListener('visibilitychange', show);
    inputs.forEach((type) => window.removeEventListener(type, show, true));
    BannerManager.request('update-done');
  };
  document.addEventListener('visibilitychange', show);
  // Added after the _lastInputAt listeners (same phase), so it sees the new time.
  inputs.forEach((type) => window.addEventListener(type, show, { passive: true, capture: true }));
  show();
  document.addEventListener('visibilitychange', () => {
    if (!_updateDone || _updateDone.finished || !_updateDone.since) return;
    if (document.hidden) _pauseUpdateDoneBanner();
    else _resumeUpdateDoneBanner();
  });
});

// A dismissed banner keeps polling: the manifest also carries the settings
// in js/site-config.js, which have to reach every open tab. It just isn't
// shown again this session.
async function checkForUpdate() {
  _lastUpdateCheckAt = Date.now();
  try {
    const res = await fetch(VERSION_MANIFEST_URL + '?_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return; // server unavailable — fail silently
    const data = await res.json();
    // Kept apart so a fault in the settings can never stop update detection.
    try { applySiteConfig(data); } catch (e) { console.error('site-version.json settings not applied:', e); }
    const min =typeof data.min_version === 'string' ? data.min_version.trim() : '';
    _belowMinVersion = /^\d+(\.\d+)*$/.test(min) && compareVersions(CURRENT_VERSION, min) < 0;
    const latest = (data.version || '').trim();
    if (latest && latest !== CURRENT_VERSION) {
      _updatePending = true;
      // Fire-and-forget: gets a head start on the reload button/auto-reload
      // below (both also await this themselves, so it's safe either way) —
      // by the time either actually fires, the purge has usually already
      // completed instead of adding its ~instant caches.delete() latency to
      // the critical path of the click itself.
      _latestVersion = latest;
      _noteOutdated();
      purgeUpdateCacheAndWait();
      document.getElementById('banner-new-version').textContent = latest;
      // Opted in to silent updates, or the update is overdue: see if this
      // is already a safe moment to apply it.
      maybeForceUpdateOutsideQuiz();
      // Dismissed, or reminder hidden: never occupy BannerManager's queue for it.
      if (_updateDismissed) return;
      if (typeof getSetting === 'function' && getSetting('notifications', 'hideUpdateReminder') === true) return;
      BannerManager.request('update');
    }
  } catch (_) {
    // Network error or JSON parse failure — fail silently
  }
}

// Wipes sw.js's CACHE_NAME (see that file's matching listener) so the very
// next reload's fetches for style.css/course-config.js/banner-manager.js/
// themes.js/the MathJax bundle miss cache and hit the network fresh, instead
// of stale-while-revalidate needing a second reload to actually show up.
// Only ever called from an actual version-mismatch path below — ordinary
// browsing never touches this, so the normal cache-first speed is untouched
// outside of an update. Resolves either way (network error, no controller
// yet, or the SW just not answering in time) so a reload is never blocked.
//
// At most once per new version per browser: the worker refills the whole
// precache list after every purge, and before this guard a tab left open on
// an old version repeated that on every update poll (~2.7 MB each time).
// The worker's cache is shared by every tab, so one purge (UPDATE_PURGED_KEY)
// covers them all; _purge covers this tab when localStorage is unavailable.
const UPDATE_PURGED_KEY = STORAGE_PREFIX + '-update-purged';
let _purge = null;  // { version, promise }
function purgeUpdateCacheAndWait() {
  if (_purge && _purge.version === _latestVersion) return _purge.promise;
  let purgedFor = null;
  try { purgedFor = localStorage.getItem(UPDATE_PURGED_KEY); } catch (_) {}
  const promise = (_latestVersion && purgedFor === _latestVersion) ? Promise.resolve() : new Promise((resolve) => {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { resolve(); return; }
    const channel = new MessageChannel();
    const timeout = setTimeout(resolve, 2000); // don't let an unresponsive SW hang the reload
    channel.port1.onmessage = () => { clearTimeout(timeout); resolve(); };
    try {
      navigator.serviceWorker.controller.postMessage({ type: 'purge-update-cache' }, [channel.port2]);
      try { if (_latestVersion) localStorage.setItem(UPDATE_PURGED_KEY, _latestVersion); } catch (_) {}
    } catch (_) {
      clearTimeout(timeout);
      resolve();
    }
  });
  _purge = { version: _latestVersion, promise };
  return promise;
}

// Called by the update banner's Reload button. Purges first (a no-op when
// checkForUpdate() above already fired it for this version) so this single
// reload actually shows the update, not just schedules it for next time.
async function reloadForUpdate() {
  await purgeUpdateCacheAndWait();
  location.reload();
}

function dismissUpdate() {
  _updateDismissed = true;
  document.getElementById('update-banner').classList.remove('visible');
  BannerManager.release('update');
}

// ─── Random N full-screen reminder ───────────────────────────────────────────
// Shares BannerManager with update/bug/theme so it never overlaps them. It
// stays visible for 10 seconds of actual on-screen time; if the update banner
// preempts it, both the timeout and the receding outline pause and resume when
// this banner gets its turn again.
const FULLSCREEN_HINT_DURATION = 10 * 1000;
const FULLSCREEN_HINT_FADE_MS = 300;
let _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
let _fullscreenHintTimer = null;
let _fullscreenHintFadeTimer = null;
let _fullscreenHintFadeEndHandler = null;
let _fullscreenHintFading = false;
let _fullscreenHintVisibleAt = 0;
let _fullscreenHintRequested = false;
let _fullscreenHintShownThisFullscreen = false;
let _fullscreenHintWasFullscreen = !!document.fullscreenElement;
// The hint turns itself off after this many showings (Settings > Study >
// "Don't show full-screen reminder" switches on). A showing counts once,
// when it first appears; a pause behind the update banner doesn't count again.
const FULLSCREEN_HINT_MAX_SHOWS = 2;
let _fullscreenHintCounted = false;

function _studySettingNow(key, defaultValue) {
  return (typeof getSetting === 'function')
    ? getSetting('study', key)
    : _readStudySettingRaw(key, defaultValue);
}

function _fullscreenHintEligible() {
  if (!document.fullscreenElement) return false;
  if (typeof isQuizTimerActive !== 'function' || !isQuizTimerActive()) return false;
  if (_studySettingNow('fullscreenRandomN', false) !== true) return false;
  if (_studySettingNow('hideFullscreenHint', false) === true) return false;
  if (typeof getSetting === 'function' && getSetting('notifications', 'goSilent') === true) return false;
  return true;
}

function _drawFullscreenHintRing(durationMs) {
  const banner = document.getElementById('fullscreen-hint-banner');
  const ring = banner && banner.querySelector('.fullscreen-hint-ring');
  const rect = ring && ring.querySelector('rect');
  if (!banner || !ring || !rect) return;

  const w = banner.offsetWidth, h = banner.offsetHeight;
  const strokeW = 1.5;
  const inset = strokeW / 2;
  const radius = parseFloat(getComputedStyle(banner).borderTopLeftRadius) || 0;
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  rect.setAttribute('x', inset);
  rect.setAttribute('y', inset);
  rect.setAttribute('width', Math.max(0, w - inset * 2));
  rect.setAttribute('height', Math.max(0, h - inset * 2));
  rect.setAttribute('rx', Math.max(0, radius - inset));

  const len = rect.getTotalLength();
  const elapsedFraction = Math.max(0, Math.min(1, 1 - durationMs / FULLSCREEN_HINT_DURATION));
  rect.style.transition = 'none';
  rect.style.strokeDasharray = len;
  rect.style.strokeDashoffset = len * elapsedFraction;
  void rect.getBoundingClientRect();
  rect.style.transition = `stroke-dashoffset ${Math.max(0, durationMs)}ms linear`;
  requestAnimationFrame(() => { rect.style.strokeDashoffset = len; });
}

function _pauseFullscreenHint() {
  if (!_fullscreenHintVisibleAt) return;
  const elapsed = performance.now() - _fullscreenHintVisibleAt;
  _fullscreenHintRemaining = Math.max(0, _fullscreenHintRemaining - elapsed);
  _fullscreenHintVisibleAt = 0;
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = null;
}

function _clearFullscreenHintFadeWait() {
  clearTimeout(_fullscreenHintFadeTimer);
  _fullscreenHintFadeTimer = null;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner && _fullscreenHintFadeEndHandler) {
    banner.removeEventListener('animationend', _fullscreenHintFadeEndHandler);
  }
  _fullscreenHintFadeEndHandler = null;
}

function _hideFullscreenHintVisual() {
  _pauseFullscreenHint();
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }
}

function _countFullscreenHintShow() {
  if (_fullscreenHintCounted || typeof setSetting !== 'function') return;
  _fullscreenHintCounted = true;
  const shows = Number(_studySettingNow('fullscreenHintShows', 0)) || 0;
  setSetting('study', 'fullscreenHintShows', shows + 1);
}

// Run when a counted showing ends (faded, tapped, or cut short by leaving
// full screen). Switching the setting on only then, not when the 2nd showing
// starts, keeps that showing from being cancelled as no longer eligible if
// the update banner pauses it.
function _retireFullscreenHintIfDone() {
  if (!_fullscreenHintCounted) return;
  _fullscreenHintCounted = false;
  if (typeof setSetting !== 'function') return;
  const shows = Number(_studySettingNow('fullscreenHintShows', 0)) || 0;
  if (shows >= FULLSCREEN_HINT_MAX_SHOWS && _studySettingNow('hideFullscreenHint', false) !== true) {
    setSetting('study', 'hideFullscreenHint', true);
  }
}

function _completeFullscreenHintFade() {
  if (!_fullscreenHintFading) return;
  _retireFullscreenHintIfDone();
  _clearFullscreenHintFadeWait();
  _fullscreenHintFading = false;
  _fullscreenHintVisibleAt = 0;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  _fullscreenHintRequested = false;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }

  // cancel(), rather than release(), also removes this hint if an update
  // banner happened to preempt it during the short fade-out animation.
  if (window.BannerManager && typeof BannerManager.cancel === 'function') BannerManager.cancel('fullscreen-hint');
  else if (window.BannerManager) BannerManager.release('fullscreen-hint');
}

function _fadeOutFullscreenHint() {
  if (_fullscreenHintFading) return;
  _pauseFullscreenHint();
  _fullscreenHintFading = true;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (!banner || !banner.classList.contains('visible')) {
    _completeFullscreenHintFade();
    return;
  }

  banner.classList.add('hiding');
  _fullscreenHintFadeEndHandler = (event) => {
    if (event.target === banner) _completeFullscreenHintFade();
  };
  banner.addEventListener('animationend', _fullscreenHintFadeEndHandler);
  // Fallback for browsers/reduced-motion combinations that skip animationend.
  _fullscreenHintFadeTimer = setTimeout(_completeFullscreenHintFade, FULLSCREEN_HINT_FADE_MS + 80);
}

function _showFullscreenHintVisual() {
  // If another banner preempted us during our fade, do not let the queue
  // resurrect a hint the user already dismissed (or whose 10s expired).
  if (_fullscreenHintFading) {
    _completeFullscreenHintFade();
    return;
  }
  if (!_fullscreenHintEligible()) {
    _cancelFullscreenHint();
    return;
  }
  const banner = document.getElementById('fullscreen-hint-banner');
  if (!banner) {
    _cancelFullscreenHint();
    return;
  }
  _clearFullscreenHintFadeWait();
  banner.hidden = false;
  banner.classList.remove('hiding');
  banner.classList.add('visible');
  _countFullscreenHintShow();
  _fullscreenHintVisibleAt = performance.now();
  _drawFullscreenHintRing(_fullscreenHintRemaining);
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = setTimeout(_fadeOutFullscreenHint, _fullscreenHintRemaining);
}

function _cancelFullscreenHint() {
  _retireFullscreenHintIfDone();
  clearTimeout(_fullscreenHintTimer);
  _fullscreenHintTimer = null;
  _clearFullscreenHintFadeWait();
  _fullscreenHintFading = false;
  _fullscreenHintVisibleAt = 0;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  _fullscreenHintRequested = false;
  const banner = document.getElementById('fullscreen-hint-banner');
  if (banner) { banner.classList.remove('visible', 'hiding'); banner.hidden = true; }
  if (window.BannerManager && typeof BannerManager.cancel === 'function') BannerManager.cancel('fullscreen-hint');
  else if (window.BannerManager) BannerManager.release('fullscreen-hint');
}

// The entire hint is clickable/tappable. Start fading immediately, then route
// directly to the Study tab and the full-screen setting instead of making the
// user hunt through Settings.
function openFullscreenHintSettings() {
  _fadeOutFullscreenHint();
  if (typeof openSettingsStudySection === 'function') {
    openSettingsStudySection('fullscreenRandomN');
  } else if (typeof openSettingsScreen === 'function') {
    openSettingsScreen('study', 'fullscreenRandomN');
  }
}

function _maybeShowFullscreenHint() {
  if (_fullscreenHintShownThisFullscreen || _fullscreenHintRequested || !_fullscreenHintEligible()) return;
  _fullscreenHintShownThisFullscreen = true;
  _fullscreenHintRequested = true;
  _fullscreenHintRemaining = FULLSCREEN_HINT_DURATION;
  BannerManager.request('fullscreen-hint');
}

// Called by the two Settings > Study switches so changing either preference
// takes effect immediately without requiring a new quiz or fullscreen cycle.
function syncFullscreenHintPreference() {
  if (_fullscreenHintEligible()) _maybeShowFullscreenHint();
  else _cancelFullscreenHint();
}

BannerManager.register('fullscreen-hint', _showFullscreenHintVisual, _hideFullscreenHintVisual);

document.addEventListener('fullscreenchange', () => {
  const nowFullscreen = !!document.fullscreenElement;
  if (nowFullscreen && !_fullscreenHintWasFullscreen) {
    _fullscreenHintShownThisFullscreen = false;
    _maybeShowFullscreenHint();
  } else if (!nowFullscreen) {
    _cancelFullscreenHint();
    _fullscreenHintShownThisFullscreen = false;
  }
  _fullscreenHintWasFullscreen = nowFullscreen;
});

window.addEventListener('quiztimer:activechange', (event) => {
  if (event && event.detail && event.detail.active) _maybeShowFullscreenHint();
  else _cancelFullscreenHint();
});

// Run immediately on load, then on the set interval
window.addEventListener('DOMContentLoaded', () => {
  checkForUpdate();
  // Hidden tabs don't poll: every poll is a billed request, and a tab nobody
  // is looking at has no use for an update until it's shown again (below).
  startSitePoll('update', () => { if (!document.hidden && sitePollDue('update', _lastUpdateCheckAt)) checkForUpdate(); });

  // The bug-report and theme-nudge banners are gone: drop what they kept.
  ['-bug-nudge-shown', '-bug-nudge-refusals', '-theme-nudge-shown', '-theme-nudge-refusals']
    .forEach((k) => { try { localStorage.removeItem(STORAGE_PREFIX + k); } catch (e) { /* storage blocked */ } });

  // Coming back to the tab: catch up on the polls skipped while it was
  // hidden — at most one request per interval, however often tabs are
  // switched. Otherwise just retry a pending silent/overdue update, which
  // was only ever re-checked when *leaving* a quiz (showLanding() above) or
  // on the next 5-min poll.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (Date.now() - _lastUpdateCheckAt >= sitePollMs('update')) checkForUpdate();
    else maybeForceUpdateOutsideQuiz();
  });
});
