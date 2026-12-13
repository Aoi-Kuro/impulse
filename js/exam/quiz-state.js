// What is chosen and what is on screen, shared by the exam and Entire set files
// below it in index.html: the set, the mode, the draw, the filters. Loads first
// of them, as its values are needed while the rest load.

// Reads a Study setting directly out of localStorage, bypassing
// getSetting() (js/screens/settings.js) entirely — this file's own top-level `let`
// initializers below run immediately as this script parses, long before
// settings.js (loaded later, via the tier-2 sequential loader) exists.
// Same "read the raw localStorage shape early" convention already used by
// html/page/before-paint.html's own anti-flicker inline script; kept minimal on purpose —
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
// SETTINGS_DEFAULTS.study in js/screens/settings.js for the Settings-tab-facing
// copy of these same defaults.
const _selectLastUsedQuiz  = _readStudySettingRaw('selectLastUsedQuiz', true) !== false;
const _cumulativeDefaultOn = _readStudySettingRaw('cumulativeDefaultOn', false);

let selectedQuizNum = _selectLastUsedQuiz ? _lastUsedQuizNum() : 1;
let selectedMode    = 'quiz'; // 'quiz' | 'solveall'
// Quiz 2+ defaults to cumulative (draws from every quiz up to and
// including the selected one) rather than single, when that setting is on
// — picking a later quiz number usually means wanting cumulative review,
// not just that one quiz alone. selectQuiz() (js/home/set-picker.js) still forces this
// back to 'single' the moment quiz #1 is ever selected, same as before.
let selectedCumulativeMode = (_cumulativeDefaultOn && selectedQuizNum >= 2) ? 'cumulative' : 'single';
let ACTIVE_PROBLEMS = QUIZZES[selectedQuizNum - 1].problems;


// ─── Answer checking ──────────────────────────────────────────────────────────
// Numbers, units, points and the live preview: js/problems/answer-check.js (gradeAnswer,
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
