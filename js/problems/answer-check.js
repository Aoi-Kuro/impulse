// ─── Answer checking: one field for number and unit ──────────────────────────
// Students type the whole answer in one field ("9.81 m/s^2"), like Moodle,
// and see it previewed under the field while they type. Reading the number,
// the unit and the preview is the pt-answer engine's job
// (vendor/pt-answer/pt-answer.min.js, global PTAnswer; its source, rules and
// tests are in vendor-src/pt-answer). This file applies the course's rules
// on top of it:
//
//   - answer type "numeric": numbers with + - * / ^, brackets and pi
//     (9.81, 1.5e3, 2*10^-3, 3/4, 2*pi); no functions
//   - p.units lists the accepted units ([] = none); p.answer is in units[0]
//   - "none" and "(none)" written alone mean no unit, either way round
//   - units convert by SI prefix and SI equivalence (500 cm = 5 m, J = N m,
//     V/m = N/C, eV = J), never through other non-SI units (km/h is not m/s)
//   - m^(2) and m/s/s are read as m^2 and m/s^2 (courseUnit)
//   - points: right value and unit 1; right value, wrong, missing or invalid
//     unit 0.9, as in Moodle; wrong value 0. A unit that can't be used, even
//     one that can't be read at all ("5 m.", "9500 K3"), never converts: the
//     number as typed is compared with the stored answer, and a match is 0.9
//     (Moodle gives 0 when it can't read the unit)
//   - Cyrillic letters (е, К, м …) are never read as Latin ones; the preview
//     and the feedback warn about them instead (hasCyrillic)
//
// The real qtype_formulas plugin is the reference for all of this. Where the
// site differs from it on purpose is listed in
// vendor-src/pt-answer/test/moodle-marks.json, which site.test.mjs checks.
//
// Answers are stored as before, as two strings: entered_value/entered_unit
// in attempts, {ans, unit} in Solve-them-all progress. splitAnswer() makes
// them from the field and joinAnswer() puts them back.

const ANSWER_TYPE = 'numeric';

// What the engine's error codes say in the field's preview.
const ANSWER_MESSAGES = {
  empty: 'Enter an answer.',
  'too-long': 'That answer is too long.',
  syntax: 'Not a valid number. Use a period for decimals: 3.14, 1.6e-19, 2*10^-3.',
  'number-expected': 'Enter a number.',
  'operator-not-allowed': 'That operator isn’t allowed here: use + - * / ^.',
  'function-not-allowed': 'Functions aren’t allowed: enter a number.',
  'identifier-not-allowed': 'Letters belong in the unit, after the number.',
  'syntax-not-allowed': 'Enter a number, then its unit.',
  'not-a-number': 'This doesn’t work out to a number.',
  domain: 'This can’t be worked out (division by zero?).',
  budget: 'That answer is too complex.',
  'unit-syntax': 'Not a valid unit. Multiply with a space (N m), divide with / (m/s^2).',
  'unit-unknown': 'Unknown unit.',
  'unit-missing': 'Add a unit.',
  cyrillic: 'You are using Cyrillic letters! Watch out: switch your keyboard to English.',
};

// A Cyrillic letter that looks like a Latin one ("1.2е5", "300 К") is an easy
// slip on a Russian or Kazakh keyboard, and the site can't read it.
const CYRILLIC_LETTER = /[Ѐ-ӿ]/;
function hasCyrillic(text) {
  return CYRILLIC_LETTER.test(text || '');
}

const NO_UNIT = new Set(['', 'none', '(none)']);
function unitOrNone(u) {
  const s = (u || '').trim();
  return NO_UNIT.has(s) ? '' : s;
}

// The spellings the engine's strict reading refuses but whose meaning is
// plain: brackets around a whole power ("m^(2)") and dividing twice ("m/s/s",
// read as m/s^2; "kg/m/s" as kg/(m s)). splitAnswer() keeps what was typed;
// this is only how it's read. A * between units stays invalid.
function courseUnit(unit) {
  const u = (unit || '').replace(/\^\(\s*(\d+)\s*\)/g, '^$1');
  const parts = u.split('/');
  if (parts.length < 3 || /[()]/.test(u)) return u;
  const top = PTAnswer.tryParseStudentUnit(parts[0]);
  if (!top || !Object.keys(top).length) return u;
  const bottom = {};
  for (const part of parts.slice(1)) {
    const names = PTAnswer.tryParseStudentUnit(part);
    if (!names || !Object.keys(names).length) return u;
    for (const [name, exp] of Object.entries(names)) {
      if (name in top || exp < 0) return u;
      bottom[name] = (bottom[name] || 0) + exp;
    }
  }
  const under = Object.entries(bottom).map(([name, exp]) => (exp === 1 ? name : `${name}^${exp}`));
  return `${parts[0].trim()}/${under.length > 1 ? `(${under.join(' ')})` : under[0]}`;
}

// Every name in the unit is one the engine knows (m, kOhm, eV …).
function isKnownUnit(unit) {
  const u = PTAnswer.tryParseUnit(unit);
  return !!u && Object.keys(u).length > 0 && Object.keys(u).every(n => PTAnswer.DEFAULT_UNIT_TABLE.lookup(n));
}

// "9.81 m/s^2" → { value: "9.81", unit: "m/s^2" }.
//   - A whole answer that is a number on its own isn't split at an unknown
//     "unit": "2pi" is 2π, not 2 of a unit called pi.
//   - A number followed by a unit that isn't valid splits there ("0.5 m m",
//     "3 m/s/s"), so it's marked as a unit mistake, not a wrong number.
//   - Anything else that can't be split stays whole in value ("abc").
const NUMBER_THEN_UNIT = /^(.*?[\d).\s])\s*([\p{L}µ°Ω%].*)$/u;
function splitAnswer(text) {
  const s = (text || '').trim();
  if (!s) return { value: '', unit: '' };
  const split = PTAnswer.splitCombinedAnswer(s, ANSWER_TYPE);
  const wholeIsNumber = PTAnswer.validateAnswer(s, ANSWER_TYPE).ok;
  if (split.unit && !isKnownUnit(split.unit) && wholeIsNumber) return { value: s, unit: '' };
  if (!split.unit && !wholeIsNumber) {
    const longest = _longestNumberFirst(s, 0);
    if (longest) return longest;
    const m = NUMBER_THEN_UNIT.exec(s);
    if (m && PTAnswer.validateAnswer(m[1], ANSWER_TYPE).ok) return { value: m[1].trim(), unit: m[2].trim() };
  }
  if (split.unit && PTAnswer.tryParseStudentUnit(courseUnit(split.unit)) === null) {
    return _longestNumberFirst(s, split.value.length) || split;
  }
  return split;
}

// With a unit that isn't valid, splitting at the first letter can cut a power
// of ten off the number: "0.95E4 K3" would be 0.95 and "E4 K3". This keeps the
// longest start of the text that is a number and is followed by what could
// begin a unit (a letter, µ ° Ω %, or a bracket): 0.95E4 and K3. "2,5 m" is
// not 2 and ",5 m". null when there is none longer than `minLength`.
const UNIT_START = /^[\p{L}µ°Ω%([]/u;
function _longestNumberFirst(s, minLength) {
  for (let end = s.length - 1; end > minLength; end--) {
    const head = s.slice(0, end);
    if (head !== head.trimEnd()) continue;
    const rest = s.slice(end).trim();
    if (UNIT_START.test(rest) && PTAnswer.validateAnswer(head, ANSWER_TYPE).ok) return { value: head.trim(), unit: rest };
  }
  return null;
}

function joinAnswer(value, unit) {
  return [value, unit].map(x => (x || '').trim()).filter(Boolean).join(' ');
}

// Conversion factor from the student's unit to an accepted one, or false.
function answerUnitFactor(student, accepted) {
  if (!student || !accepted) return student === accepted ? 1 : false;
  return PTAnswer.areCompatible(student, accepted);
}

/** Grades the text of an answer field against problem p.
    → { pts: 1 | 0.9 | 0, valueOk, unitStatus, value, unit, cyrillic }, where
    unitStatus is 'ok', 'wrong', 'missing' (none typed, one expected) or
    'invalid' (not a valid unit, even one that can't be read). A wrong,
    missing or invalid unit costs 0.1; the number is then taken as typed,
    not converted. cyrillic: the text has a Cyrillic letter (hasCyrillic). */
function gradeAnswer(text, p) {
  const { value, unit } = splitAnswer(text);
  const read = courseUnit(unit);
  const out = { pts: 0, valueOk: false, unitStatus: 'ok', value, unit, cyrillic: hasCyrillic(text) };
  const invalid = !!read && PTAnswer.tryParseStudentUnit(read) === null;
  // units[0] first: the stored answer is written in it
  let factor = false;
  if (invalid) {
    out.unitStatus = 'invalid';
  } else {
    const student = unitOrNone(read);
    for (const a of (p.units && p.units.length ? p.units : ['']).map(unitOrNone)) {
      factor = answerUnitFactor(student, a);
      if (factor !== false) break;
    }
    if (factor === false) out.unitStatus = student ? 'wrong' : 'missing';
  }
  const v = PTAnswer.validateAnswer(value, ANSWER_TYPE);
  if (!v.ok) return out;
  out.valueOk = PTAnswer.withinTolerance(v.value * (factor === false ? 1 : factor), p.answer, { tolerance: {} });
  out.pts = out.valueOk ? (out.unitStatus === 'ok' ? 1 : 0.9) : 0;
  return out;
}

// The stored answer, as a student would type it ("8.99e9 N m^2/C").
function expectedAnswerText(p) {
  const u = (p.units || [])[0];
  return joinAnswer(fmt(p.answer), u === '(none)' ? '' : u);
}

// The Cyrillic warning, added under the feedback or notice of an answer that
// has a Cyrillic letter.
function _withCyrillicWarning(html, res) {
  if (!res.cyrillic) return html;
  return `${html}<span class="answer-cyrillic">⚠ ${ANSWER_MESSAGES.cyrillic}</span>`;
}

// Feedback line under a checked answer. withExpected: also say what the
// answer was (Random quiz and review do; the practice modes let you retry).
function answerFeedbackHtml(res, p, withExpected) {
  return _withCyrillicWarning(_answerFeedbackLine(res, p, withExpected), res);
}
function _answerFeedbackLine(res, p, withExpected) {
  const unit = `<strong>${fmtUnit(p.units)}</strong>`;
  const expected = withExpected ? ` Expected ≈ <strong>${fmt(p.answer)}</strong> ${fmtUnit(p.units)}` : '';
  if (res.pts === 1) return `✓ Correct <span class="pts-badge pts-full">+1 pt</span>`;
  if (res.pts === 0.9) {
    const hint = res.unitStatus === 'missing' ? `the unit is missing: ${unit}`
      : res.unitStatus === 'invalid' ? `the unit isn't valid: it should be ${unit}` : `unit should be ${unit}`;
    return `✓ Value correct, but ${hint} <span class="pts-badge pts-partial">+0.9 pt</span>`;
  }
  if (res.unitStatus === 'invalid') {
    return `✗ Unit format invalid: a space multiplies (N m), / divides (m/s^2).${expected} <span class="pts-badge pts-zero">+0 pt</span>`;
  }
  return withExpected
    ? `✗${expected} <span class="pts-badge pts-zero">+0 pt</span>`
    : `✗ Wrong answer <span class="pts-badge pts-zero">+0 pt</span>`;
}

// The line under the field in the Inline and Tabs layouts, where the Check
// button shows right or wrong: only what there is to fix, or nothing.
// `answerSeen`: a card whose answer was revealed earns nothing until solved.
function answerNoticeHtml(res, p, answerSeen) {
  return _withCyrillicWarning(_answerNoticeLine(res, p, answerSeen), res);
}
function _answerNoticeLine(res, p, answerSeen) {
  const unit = `<strong>${fmtUnit(p.units)}</strong>`;
  if (res.pts === 0.9) {
    const hint = res.unitStatus === 'missing' ? `the unit is missing: ${unit}`
      : res.unitStatus === 'invalid' ? `the unit isn't valid: it should be ${unit}` : `the unit should be ${unit}`;
    return `Number is correct, but ${hint}${answerSeen ? '' : ' (0.9 pt)'}`;
  }
  if (res.pts === 1) return '';
  if (res.unitStatus === 'invalid') return 'Unit format invalid: a space multiplies (N m), / divides (m/s^2).';
  return '';
}

const ANSWER_RESULT_CLASSES = ['correct-input', 'partial-input', 'wrong-input'];
function markAnswerInput(input, pts) {
  input.classList.remove(...ANSWER_RESULT_CLASSES);
  if (pts != null) input.classList.add(pts === 1 ? 'correct-input' : pts === 0.9 ? 'partial-input' : 'wrong-input');
}

// maxlength: the attempts sync (superbase/edge-functions/sync-quiz-attempts.ts)
// refuses a whole batch if entered_value or entered_unit is over 200
// characters; the split pieces can't be longer than what was typed.
// The ⓘ inside the field's right end opens the manual's "Entering answers
// & scoring" page (js/screens/manual.js). tabindex -1 keeps Tab going from one
// answer field straight to the next.
const ANSWER_INFO_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
  + '<circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" stroke-width="1.2"/>'
  + '<circle cx="8" cy="4.85" r="0.95" fill="currentColor"/>'
  + '<path d="M8 7.3v4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

function answerInputHtml(id) {
  return `<span class="answer-field"><input class="answer-input" id="${id}" type="text" placeholder="Answer" maxlength="200"
    autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Answer: number and unit"><button type="button"
    class="answer-info-btn" tabindex="-1" title="How to write answers" aria-label="How to write answers"
    onclick="if (typeof openManualScreen === 'function') openManualScreen('quizzes-scoring')">${ANSWER_INFO_ICON}</button></span>`;
}

// ── Live preview ──
// Moodle-style: while a field has focus, a box under it shows the answer as
// read ("67 m/s" with a proper fraction) or what's wrong with it. A plain
// number shows nothing, so a missing unit isn't hinted at. One box for the
// whole page, attached to <body> (the cards clip their overflow), placed
// under the focused field and kept there on scroll and resize.
let _previewBox = null, _previewFor = null, _previewTimer = 0, _previewShown = '';

function _previewEl() {
  if (!_previewBox) {
    _previewBox = document.createElement('div');
    _previewBox.className = 'answer-preview';
    _previewBox.setAttribute('role', 'status');
    _previewBox.hidden = true;
    document.body.appendChild(_previewBox);
    const follow = () => { if (_previewFor && !_previewBox.hidden) _placePreview(); };
    window.addEventListener('scroll', follow, { capture: true, passive: true });
    window.addEventListener('resize', follow, { passive: true });
  }
  return _previewBox;
}

function _placePreview() {
  const box = _previewBox;
  const r = _previewFor.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (r.bottom + (box.classList.contains('in-card') ? 8 : 4)) + 'px';
}

function _hidePreview() {
  clearTimeout(_previewTimer);
  if (_previewBox) _previewBox.hidden = true;
  _previewFor = null;
}

// What the preview shows for a field's text: { ok, latex } or { ok: false,
// error }, or null for nothing. A number with no unit is read as splitAnswer
// reads it (2pi is 2π); a plain one ("67") shows nothing, as in Moodle.
function answerPreview(text) {
  const s = (text || '').trim();
  if (!s) return null;
  if (hasCyrillic(s)) return { ok: false, error: 'cyrillic' };
  const { value, unit } = splitAnswer(s);
  const read = courseUnit(unit);
  if (!unit && value === s && PTAnswer.validateAnswer(s, ANSWER_TYPE).ok) {
    return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s) ? null : PTAnswer.validateField(s, ANSWER_TYPE, false);
  }
  return PTAnswer.validateField(read === unit ? s : joinAnswer(value, read), ANSWER_TYPE, true);
}

function _showPreview(input) {
  if (document.activeElement !== input || input.disabled || input.readOnly) return _hidePreview();
  const r = answerPreview(input.value);
  if (!r) return _hidePreview();
  const box = _previewEl();
  const key = r.ok ? 'ok:' + r.latex : 'error:' + r.error;
  // Always floats over the page under the field, like Moodle's, so the card
  // never grows (and the cards' paint containment can't clip it). In the
  // redesign's cards (practice exam, Entire set) it takes their look.
  if (box.parentElement !== document.body) document.body.appendChild(box);
  box.classList.toggle('in-card', !!input.closest('#quizContainer .answer-row, #solveAllContainer .answer-row'));
  _previewFor = input;
  if (key !== _previewShown || box.hidden) {
    _previewShown = key;
    if (window.MathJax && MathJax.typesetClear) { try { MathJax.typesetClear([box]); } catch (e) { /* ignore */ } }
    box.classList.toggle('error', !r.ok);
    box.textContent = r.ok ? `\\(${r.latex}\\)` : PTAnswer.message(r.error, ANSWER_MESSAGES);
    box.hidden = false;
    _placePreview();
    if (r.ok) renderMathIn(box).then(() => { if (_previewFor === input) _placePreview(); });
  } else {
    _placePreview();
  }
}

function attachAnswerPreview(input) {
  if (!input) return;
  input.addEventListener('input', () => {
    clearTimeout(_previewTimer);
    _previewTimer = setTimeout(() => _showPreview(input), 300);
  });
  input.addEventListener('focus', () => _showPreview(input));
  input.addEventListener('blur', () => { if (_previewFor === input || !_previewFor) _hidePreview(); });
}
