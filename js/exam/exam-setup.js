// ── Practice exam setup (the redesign) ──────────────────────────────────────
// The page the Practice exam card on Home opens (#landingScreen
// data-view="exam"): Set, Draw from (Set #2 and later), ML guidance with
// its goal, Mode (Ordinary or Lockdown), When 50 minutes pass, and the
// "Your attempt" summary with Start. Every choice is the one the site
// already had, set from here:
//   Set, Draw from  — selectQuiz / toggleCumulativeMode (js/home/set-picker.js)
//   ML guidance     — the "Adaptive ML" filter tab of the set
//                     (STORAGE_PREFIX_filtermode_qN = 'adaptive') and its
//                     goal (get/setAdaptiveGoal, js/exam/adaptive.js); shown only
//                     for a single set with a trained model
//   Mode            — preselected from Settings > Study > Starting a
//                     practice exam; Start goes straight to it
//                     (setQuizStartChoice, js/exam/lockdown.js). Lockdown can
//                     always be picked; where Safe Exam Browser can't be
//                     used, its card says why (lockdownBlockReason)
//   50 minutes      — Settings > Study > Automatically stop after 50 minutes
// Inside Safe Exam Browser the older set picker (data-view="setup") is used.

(function () {
  const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
  const size = typeof QUIZ_SIZE === 'number' && QUIZ_SIZE > 0 ? QUIZ_SIZE : 7;
  const sizeWord = WORDS[size] || String(size);
  const $ = (id) => document.getElementById(id);
  if (!$('examSetup')) return;

  const ICONS = {
    ordinary: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8"></path><path d="M12 16v4"></path></svg>',
    lockdown: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>',
  };
  const MODES = [
    { id: 'ordinary', name: 'Ordinary', desc: 'Directly in this browser.' },
    { id: 'lockdown', name: 'Lockdown', desc: 'Full lockdown like the real exam, in Safe Exam Browser.' },
  ];

  let startMode = 'ordinary';

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* not remembered */ } },
  };

  function studySetting(key, fallback) {
    if (typeof getSetting === 'function') {
      const v = getSetting('study', key);
      return v === undefined ? fallback : v;
    }
    return typeof _readStudySettingRaw === 'function' ? _readStudySettingRaw(key, fallback) : fallback;
  }
  function lockdownOk() {
    return typeof lockdownAvailable === 'function' && lockdownAvailable();
  }
  function cumulative() {
    return selectedCumulativeMode === 'cumulative' && selectedQuizNum >= 2;
  }
  function mlAvailable() {
    return typeof adaptiveAvailable === 'function' && adaptiveAvailable(selectedQuizNum) && !cumulative();
  }
  function filterKey() { return STORAGE_PREFIX + '_filtermode_q' + selectedQuizNum; }
  function mlOn() { return mlAvailable() && store.get(filterKey()) === 'adaptive'; }
  function goals() { return typeof ADAPTIVE_GOALS !== 'undefined' ? ADAPTIVE_GOALS : []; }
  function goal() {
    const key = typeof getAdaptiveGoal === 'function' ? getAdaptiveGoal(selectedQuizNum) : '';
    return goals().find((g) => g.key === key) || goals()[0] || { key: '', label: '', hint: '' };
  }
  function autoStop() { return studySetting('autoStopAt50Min', false) === true; }

  function segButtons(items) {
    return items.map((it) => `<button type="button" role="radio" class="rd-seg-btn${it.on ? ' active' : ''}" aria-checked="${it.on}" onclick="${it.action}">${esc(it.name)}</button>`).join('');
  }

  function render() {
    const n = selectedQuizNum;
    // Set
    rdSetHTML($('examSets'), QUIZZES.map((q, i) => {
      const on = i + 1 === n;
      return q.enabled
        ? `<button type="button" role="radio" class="exam-set-btn${on ? ' selected' : ''}" aria-checked="${on}" onclick="examSetupPick('set', ${i + 1})">Set #${i + 1}</button>`
        : `<button type="button" role="radio" class="exam-set-btn" aria-checked="false" aria-disabled="true" disabled>Set #${i + 1}</button>`;
    }).join(''));

    // Draw from
    rdReveal($('examScopeSec'), n >= 2);
    rdSetHTML($('examScope'), segButtons([
      { name: `Set #${n} only`, on: !cumulative(), action: "examSetupPick('scope', false)" },
      { name: `Sets #1–${n}`, on: cumulative(), action: "examSetupPick('scope', true)" },
    ]));

    // ML guidance
    const ml = mlOn();
    const g = goal();
    rdReveal($('examMl'), mlAvailable());
    const sw = $('examMlSwitch');
    sw.setAttribute('aria-checked', String(ml));
    sw.classList.toggle('on', ml);
    rdReveal($('examMlGoals'), ml);
    rdSetHTML($('examGoals'), goals().map((x) => {
      const on = x.key === g.key;
      return `<button type="button" role="radio" class="exam-goal${on ? ' active' : ''}" aria-checked="${on}" onclick="examSetupPick('goal', '${x.key}')">${esc(x.label)}</button>`;
    }).join(''));
    $('examGoalHint').textContent = g.hint;

    // Mode
    rdSetHTML($('examModes'), MODES.map((m) => {
      const on = m.id === startMode;
      return `<button type="button" role="radio" class="exam-mode${on ? ' selected' : ''}" aria-checked="${on}" onclick="examSetupPick('mode', '${m.id}')">
        <span class="exam-icon-box">${ICONS[m.id]}</span>
        <span class="exam-mode-text"><span class="exam-mode-name">${m.name}</span><span class="exam-mode-desc">${m.desc}</span></span>
        <span class="exam-radio" aria-hidden="true"></span>
      </button>`;
    }).join(''));

    // When 50 minutes pass
    const stop = autoStop();
    rdSetHTML($('examStops'), segButtons([
      { name: 'Stop automatically', on: stop, action: "examSetupPick('stop', true)" },
      { name: 'Keep going', on: !stop, action: "examSetupPick('stop', false)" },
    ]));

    // Your attempt
    const chosen = cumulative() ? `Sets #1–${n}` : `Set #${n}`;
    const problems = ml ? `${size}, ML: ${g.label}` : `${size}, random`;
    const modeName = startMode === 'lockdown' ? 'Lockdown' : 'Ordinary';
    const stopName = stop ? 'Submits automatically' : 'Keeps going';
    $('examChosen').textContent = chosen;
    $('examSumProblems').textContent = problems;
    $('examSumMode').textContent = modeName;
    $('examSumStop').textContent = stopName;
    $('examSumLine').textContent = `${problems} | ${modeName} | ${stopName}`;
    $('examSumChosenInline').textContent = chosen;
  }

  window.examSetupPick = function (what, value) {
    if (what === 'set') {
      if (typeof selectQuiz === 'function') selectQuiz(value);
    } else if (what === 'scope') {
      if (typeof setHomeCumulative === 'function') setHomeCumulative(!!value);
    } else if (what === 'goal') {
      if (typeof setAdaptiveGoal === 'function') setAdaptiveGoal(selectedQuizNum, value);
    } else if (what === 'mode') {
      if (value === 'ordinary' || value === 'lockdown') startMode = value;
    } else if (what === 'stop') {
      if (typeof setSetting === 'function') setSetting('study', 'autoStopAt50Min', !!value);
    }
    render();
  };

  window.toggleExamMl = function () {
    if (!mlAvailable()) return;
    store.set(filterKey(), mlOn() ? 'none' : 'adaptive');
    render();
  };

  // The Mode picked on the page (js/core/address.js writes it into the address).
  window.examSetupMode = () => startMode;

  // Called when the page opens (js/home/home.js).
  window.renderExamSetup = function () {
    startMode = studySetting('quizStartMode', 'ask') === 'lockdown' && lockdownOk() ? 'lockdown' : 'ordinary';
    render();
  };

  window.startExamFromSetup = function () {
    if (typeof selectedMode !== 'undefined' && selectedMode !== 'quiz' && typeof toggleMode === 'function') toggleMode();
    if (typeof setQuizStartChoice === 'function') setQuizStartChoice(startMode);
    startSelected();
  };

  const lead = $('examSetupLead');
  if (lead) lead.textContent = `${sizeWord} problems from one set. Set it up, then start.`;
  const mlDesc = $('examMlDesc');
  if (mlDesc) mlDesc.textContent = `Let the model choose your ${sizeWord.toLowerCase()} problems from how you have done so far.`;
})();
