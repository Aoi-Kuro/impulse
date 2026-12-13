// ── Scenarios (Home's four slots) ───────────────────────────────────────────
// A scenario is a practice exam set up once and kept on Home: the set, Draw
// from, ML guidance and its goal, the problem filter (topics, numbers or
// type, as the filter above a practice exam sets it), the mode and what
// happens at 50:00, under a short name. Tapping its card starts it; its
// pencil opens it again here.
//
// The editor (#scenarioSetup, data-view="scenario") works on a draft and
// changes nothing else until Save: unlike the practice exam setup
// (js/exam/exam-setup.js), which sets the site's own choices as you tap. Running
// a scenario sets them for that one exam only: its set, Draw from, the
// set's filter and goal are laid over the stored ones (an overlay on
// localStorage for just those keys) and its 50:00 choice over the setting
// (window.__scenarioStop), until the exam is left. Your own choices are
// never written.
//
// Kept in Settings (study.scenarios), so settings sync carries them to your
// other devices. An older list kept on its own (STORAGE_PREFIX_scenarios)
// moves there once.

(function () {
  const $ = (id) => document.getElementById(id);
  if (!$('scenarioSetup')) return;

  const KEY = STORAGE_PREFIX + '_scenarios';
  const MAX = 4;
  const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
  const size = typeof QUIZ_SIZE === 'number' && QUIZ_SIZE > 0 ? QUIZ_SIZE : 7;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TYPES = typeof FILTER_TYPE_STATUS_OPTIONS !== 'undefined' ? FILTER_TYPE_STATUS_OPTIONS : [
    { key: 'unattempted', label: 'Not attempted' }, { key: 'wrong', label: 'Attempted wrong' },
    { key: 'partial', label: 'Attempted almost correct' }, { key: 'correct', label: 'Attempted correct' },
  ];
  const ICONS = {
    ordinary: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8"></path><path d="M12 16v4"></path></svg>',
    lockdown: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>',
  };
  const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16Z"></path></svg>';
  const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>';

  // ── Storage ──
  function load() {
    let list = null;
    if (typeof getSetting === 'function') list = getSetting('study', 'scenarios');
    else {
      // js/screens/settings.js may not be loaded yet: read its stored copy.
      try {
        const raw = JSON.parse(localStorage.getItem(typeof SETTINGS_STORAGE_KEY === 'string' ? SETTINGS_STORAGE_KEY : 'flux_settings') || 'null');
        list = raw && raw.study && raw.study.scenarios;
      } catch (e) { list = null; }
    }
    if (!Array.isArray(list)) list = [];
    // The list kept on its own before scenarios synced: moved once.
    try {
      const old = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (Array.isArray(old)) {
        localStorage.removeItem(KEY);
        if (!list.length && old.length && typeof setSetting === 'function') { list = old.slice(0, MAX); setSetting('study', 'scenarios', list); }
      }
    } catch (e) { /* nothing to move */ }
    return list.filter((x) => x && x.id && x.quiz);
  }
  function store(list) {
    if (typeof setSetting === 'function') setSetting('study', 'scenarios', list.slice(0, MAX));
  }

  // ── Helpers on a scenario ──
  const quiz = (n) => (typeof QUIZZES !== 'undefined' ? QUIZZES[n - 1] : null);
  const enabledSets = () => (typeof QUIZZES !== 'undefined' ? QUIZZES.map((q, i) => (q.enabled ? i + 1 : 0)).filter(Boolean) : [1]);
  const isCumulative = (sc) => !!sc.cumulative && sc.quiz >= 2;
  const mlPossible = (sc) => typeof adaptiveAvailable === 'function' && adaptiveAvailable(sc.quiz) && !isCumulative(sc);
  const mlOn = (sc) => !!sc.ml && mlPossible(sc);
  const goals = () => (typeof ADAPTIVE_GOALS !== 'undefined' ? ADAPTIVE_GOALS : []);
  const goalOf = (sc) => goals().find((g) => g.key === sc.goal) || goals()[0] || { key: '', label: '', hint: '' };
  const topicsOf = (n) => {
    const q = quiz(n);
    return q ? [...new Set(q.problems.map((p) => p.topic))].sort() : [];
  };
  const setLabel = (sc) => (isCumulative(sc) ? `Sets #1–${sc.quiz}` : `Set #${sc.quiz}`);
  // The filter in use: none while ML picks or for several sets.
  const filterMode = (sc) => (mlOn(sc) || isCumulative(sc) ? 'none' : (sc.filter && sc.filter.mode) || 'none');

  function parseRanges(raw) {
    const set = new Set();
    String(raw || '').split(',').forEach((part) => {
      part = part.trim();
      const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        let a = +m[1], b = +m[2];
        if (a > b) [a, b] = [b, a];
        for (let k = a; k <= b && k - a < 1000; k++) set.add(k);
      } else if (/^\d+$/.test(part)) set.add(+part);
    });
    return set;
  }

  // How many of the set's problems the filter lets through.
  function poolCount(sc) {
    const q = quiz(sc.quiz);
    if (!q) return { n: 0, total: 0 };
    if (isCumulative(sc)) {
      let total = 0;
      for (let k = 1; k <= sc.quiz; k++) total += (quiz(k) ? quiz(k).problems.length : 0);
      return { n: total, total };
    }
    const total = q.problems.length;
    const f = sc.filter || {};
    const mode = filterMode(sc);
    if (mode === 'none') return { n: total, total };
    const n = q.problems.filter((p) => {
      if (mode === 'topic') return !f.topics || !f.topics.length || f.topics.includes(p.topic);
      if (mode === 'number') {
        const num = typeof problemNumber === 'function' ? problemNumber(sc.quiz, p.id) : 0;
        const inSet = parseRanges(f.ranges).has(num);
        return f.incexc === 'exclude' ? !inSet : inSet;
      }
      if (mode === 'type') {
        if (!f.types || !f.types.length || typeof _problemAttemptStatus !== 'function') return true;
        return f.types.includes(_problemAttemptStatus(p, sc.quiz));
      }
      return true;
    }).length;
    return { n, total };
  }

  function filterText(sc) {
    const f = sc.filter || {};
    switch (filterMode(sc)) {
      case 'topic': {
        const all = topicsOf(sc.quiz).length;
        const k = (f.topics || []).length;
        return k === 1 ? f.topics[0] : k && k < all ? `${k} topics` : 'All topics';
      }
      case 'number': {
        const r = String(f.ranges || '').replace(/\s+/g, '');
        return r ? `${f.incexc === 'exclude' ? 'Without ' : ''}${r}` : 'No numbers yet';
      }
      case 'type': {
        const k = (f.types || []).length;
        if (k === 1) return TYPES.find((t) => t.key === f.types[0]).label;
        return k && k < TYPES.length ? `${k} types` : 'All types';
      }
      default: return mlOn(sc) ? 'Chosen by ML' : 'None';
    }
  }

  // ── The suggested name: a plain decision tree over the choices, longest
  // rules first, kept to 24 characters. ──
  function suggestName(sc) {
    const set = isCumulative(sc) ? `Sets 1–${sc.quiz}` : `Set ${sc.quiz}`;
    const lock = sc.mode === 'lockdown';
    const f = sc.filter || {};
    const mode = filterMode(sc);
    const fit = (s) => (s.length <= 24 ? s : s.slice(0, 23).trimEnd() + '…');
    let name;
    if (mlOn(sc)) {
      const g = goalOf(sc).key;
      if (g === 'exam' && lock && sc.stop) name = `Mock exam ${set}`;
      else if (g === 'exam') name = `${set} exam ready`;
      else if (g === 'weak') name = `${set} weak spots`;
      else if (g === 'mistakes') name = `${set} fix mistakes`;
      else if (g === 'new') name = `${set} new ground`;
      else if (g === 'warmup') name = `${set} warm-up`;
      else if (g === 'challenge') name = `${set} challenge`;
      else name = `${set} ML`;
    } else if (mode === 'topic' && (f.topics || []).length === 1) {
      // The topic itself, without a long lead-in: "Newton's laws", "1D motion".
      const t = f.topics[0].replace(/^(application of|applications of|kinematics of|introduction to)\s+/i, '');
      name = t.charAt(0).toUpperCase() + t.slice(1);
    } else if (mode === 'topic' && (f.topics || []).length > 1 && f.topics.length < topicsOf(sc.quiz).length) {
      name = `${set} ${f.topics.length} topics`;
    } else if (mode === 'type' && (f.types || []).length === 1 && f.types[0] === 'wrong') {
      name = `${set} mistakes`;
    } else if (mode === 'type' && (f.types || []).length === 1 && f.types[0] === 'unattempted') {
      name = `${set} unseen`;
    } else if (mode === 'type' && (f.types || []).length === 1 && f.types[0] === 'correct') {
      name = `${set} solved again`;
    } else if (mode === 'type' && (f.types || []).length === 1 && f.types[0] === 'partial') {
      name = `${set} almost there`;
    } else if (mode === 'type' && (f.types || []).length === 2 && f.types.includes('wrong') && f.types.includes('partial')) {
      name = `${set} to fix`;
    } else if (mode === 'type' && (f.types || []).length === 2 && f.types.includes('wrong') && f.types.includes('unattempted')) {
      name = `${set} not yet right`;
    } else if (mode === 'number' && String(f.ranges || '').trim()) {
      const r = String(f.ranges).replace(/\s+/g, '');
      name = f.incexc === 'exclude' ? `${set} without ${r}` : `${set} P${r}`;
    } else if (isCumulative(sc) && lock && sc.stop) {
      name = `Mock exam ${set}`;
    } else if (isCumulative(sc)) {
      name = `${set} mix`;
    } else if (lock && sc.stop) {
      name = `${set} real exam`;
    } else if (lock) {
      name = `${set} lockdown`;
    } else if (sc.stop) {
      name = `${set} timed`;
    } else {
      name = `${set} practice`;
    }
    return fit(name);
  }

  // ── The editor ──
  let draft = null;
  let editingId = null;
  let nameTouched = false;

  function fresh() {
    const sets = enabledSets();
    const n = typeof selectedQuizNum === 'number' && sets.includes(selectedQuizNum) ? selectedQuizNum : sets[0];
    return {
      quiz: n, cumulative: false, ml: false, goal: goals()[0] ? goals()[0].key : '',
      filter: { mode: 'none', topics: [], incexc: 'include', ranges: '', types: TYPES.map((t) => t.key) },
      mode: 'ordinary',
      stop: typeof getSetting === 'function' ? getSetting('study', 'autoStopAt50Min') === true : false,
      name: '',
    };
  }

  function segButtons(items) {
    return items.map((it) => `<button type="button" role="radio" class="rd-seg-btn${it.on ? ' active' : ''}" aria-checked="${it.on}" onclick="${it.action}">${esc(it.name)}</button>`).join('');
  }

  function renderFilter() {
    const mode = filterMode(draft);
    const blocked = mlOn(draft) || isCumulative(draft);
    rdReveal($('scFilterModes'), !blocked);
    rdReveal($('scFilterBody'), !blocked);
    $('scFilterNote').textContent = mlOn(draft)
      ? 'ML guidance picks from the whole set, so the filter is off.'
      : isCumulative(draft) ? 'The filter works on one set: with several, every problem counts.' : '';
    rdReveal($('scFilterNote'), blocked);
    if (blocked) return;
    const f = draft.filter;
    rdSetHTML($('scFilterModes'), segButtons([
      { name: 'No filter', on: mode === 'none', action: "scenarioPick('filter', 'none')" },
      { name: 'Topics', on: mode === 'topic', action: "scenarioPick('filter', 'topic')" },
      { name: 'Numbers', on: mode === 'number', action: "scenarioPick('filter', 'number')" },
      { name: 'Type', on: mode === 'type', action: "scenarioPick('filter', 'type')" },
    ]));
    const body = $('scFilterBody');
    if (mode === 'topic') {
      const counts = {};
      (quiz(draft.quiz) ? quiz(draft.quiz).problems : []).forEach((p) => { counts[p.topic] = (counts[p.topic] || 0) + 1; });
      body.innerHTML = `<div class="sc-chips">${topicsOf(draft.quiz).map((t) => {
        const on = !f.topics.length || f.topics.includes(t);
        return `<button type="button" class="sc-chip${on ? ' on' : ''}" aria-pressed="${on}" data-topic="${esc(t)}" onclick="scenarioPick('topic', this.dataset.topic)">${esc(t)}<span>${counts[t] || 0}</span></button>`;
      }).join('')}</div><div class="sc-mini"><button type="button" onclick="scenarioPick('topics', true)">All</button> | <button type="button" onclick="scenarioPick('topics', false)">None</button></div>`;
    } else if (mode === 'number') {
      if (!body.querySelector('#scRanges')) {
        body.innerHTML = `<div class="sc-num-row"><div class="rd-seg exam-seg" id="scIncExc" role="radiogroup" aria-label="Include or exclude"></div>
          <input type="text" class="sc-ranges" id="scRanges" inputmode="numeric" autocomplete="off" placeholder="e.g. 5-6, 3, 15-19" aria-label="Problem numbers"></div>`;
        const input = $('scRanges');
        input.value = f.ranges || '';
        input.addEventListener('input', () => { draft.filter.ranges = input.value; renderSummary(); });
      }
      rdSetHTML($('scIncExc'), segButtons([
        { name: 'Only these', on: f.incexc !== 'exclude', action: "scenarioPick('incexc', 'include')" },
        { name: 'All but these', on: f.incexc === 'exclude', action: "scenarioPick('incexc', 'exclude')" },
      ]));
    } else if (mode === 'type') {
      body.innerHTML = `<div class="sc-chips">${TYPES.map((t) => {
        const on = f.types.includes(t.key);
        return `<button type="button" class="sc-chip sc-type-${t.key}${on ? ' on' : ''}" aria-pressed="${on}" onclick="scenarioPick('type', '${t.key}')"><i aria-hidden="true"></i>${esc(t.label)}</button>`;
      }).join('')}</div>`;
    } else {
      body.innerHTML = '';
    }
  }

  function renderSummary() {
    const sc = draft;
    const suggestion = suggestName(sc);
    const input = $('scName');
    if (!nameTouched) input.value = suggestion;
    input.placeholder = suggestion;
    $('scSuggest').hidden = !nameTouched || input.value.trim() === suggestion;
    $('scSuggest').textContent = `Use “${suggestion}”`;
    const name = input.value.trim() || suggestion;
    const pool = poolCount(sc);
    const problems = mlOn(sc) ? `${size}, ML: ${goalOf(sc).label}` : `${size}, random`;
    const modeName = sc.mode === 'lockdown' ? 'Lockdown' : 'Ordinary';
    const stopName = sc.stop ? 'Submits automatically' : 'Keeps going';
    $('scChosen').textContent = name;
    $('scSumSet').textContent = setLabel(sc);
    $('scSumProblems').textContent = problems;
    $('scSumFilter').textContent = filterMode(sc) === 'none' ? filterText(sc) : `${filterText(sc)} (${pool.n})`;
    $('scSumMode').textContent = modeName;
    $('scSumStop').textContent = stopName;
    $('scSumLine').textContent = `${setLabel(sc)} | ${problems} | ${modeName}`;
    // A filter that leaves fewer problems than an exam needs can't be saved.
    const short = pool.n < size;
    $('scSave').disabled = short;
    $('scSave').textContent = short ? `Only ${pool.n} problem${pool.n === 1 ? '' : 's'} match` : 'Save';
  }

  function render() {
    const sc = draft;
    $('scenarioTitle').textContent = editingId ? 'Edit scenario' : 'New scenario';
    $('scDelete').hidden = !editingId;
    rdSetHTML($('scSets'), (typeof QUIZZES !== 'undefined' ? QUIZZES : []).map((q, i) => {
      const on = i + 1 === sc.quiz;
      return q.enabled
        ? `<button type="button" role="radio" class="exam-set-btn${on ? ' selected' : ''}" aria-checked="${on}" onclick="scenarioPick('set', ${i + 1})">Set #${i + 1}</button>`
        : `<button type="button" role="radio" class="exam-set-btn" aria-checked="false" disabled>Set #${i + 1}</button>`;
    }).join(''));
    rdReveal($('scScopeSec'), sc.quiz >= 2);
    rdSetHTML($('scScope'), segButtons([
      { name: `Set #${sc.quiz} only`, on: !isCumulative(sc), action: "scenarioPick('scope', false)" },
      { name: `Sets #1–${sc.quiz}`, on: isCumulative(sc), action: "scenarioPick('scope', true)" },
    ]));
    rdReveal($('scMl'), mlPossible(sc));
    const sw = $('scMlSwitch');
    sw.setAttribute('aria-checked', String(mlOn(sc)));
    sw.classList.toggle('on', mlOn(sc));
    rdReveal($('scMlGoals'), mlOn(sc));
    const g = goalOf(sc);
    rdSetHTML($('scGoals'), goals().map((x) => {
      const on = x.key === g.key;
      return `<button type="button" role="radio" class="exam-goal${on ? ' active' : ''}" aria-checked="${on}" onclick="scenarioPick('goal', '${x.key}')">${esc(x.label)}</button>`;
    }).join(''));
    $('scGoalHint').textContent = g.hint;
    renderFilter();
    rdSetHTML($('scModes'), [
      { id: 'ordinary', name: 'Ordinary', desc: 'Directly in this browser.' },
      { id: 'lockdown', name: 'Lockdown', desc: 'Full lockdown like the real exam, in Safe Exam Browser.' },
    ].map((m) => {
      const on = m.id === sc.mode;
      return `<button type="button" role="radio" class="exam-mode${on ? ' selected' : ''}" aria-checked="${on}" onclick="scenarioPick('mode', '${m.id}')">
        <span class="exam-icon-box">${ICONS[m.id]}</span>
        <span class="exam-mode-text"><span class="exam-mode-name">${m.name}</span><span class="exam-mode-desc">${m.desc}</span></span>
        <span class="exam-radio" aria-hidden="true"></span>
      </button>`;
    }).join(''));
    rdSetHTML($('scStops'), segButtons([
      { name: 'Stop automatically', on: sc.stop, action: "scenarioPick('stop', true)" },
      { name: 'Keep going', on: !sc.stop, action: "scenarioPick('stop', false)" },
    ]));
    renderSummary();
  }

  window.openScenarioEditor = function (id) {
    const found = id ? load().find((x) => x.id === id) : null;
    if (!found && load().length >= MAX) return;
    editingId = found ? found.id : null;
    draft = found ? JSON.parse(JSON.stringify(found)) : fresh();
    if (!draft.filter) draft.filter = fresh().filter;
    if (!Array.isArray(draft.filter.types)) draft.filter.types = TYPES.map((t) => t.key);
    if (!Array.isArray(draft.filter.topics)) draft.filter.topics = [];
    nameTouched = !!(found && found.name && found.name !== suggestName(found));
    const input = $('scName');
    input.value = found ? found.name : '';
    if (typeof setHomeView === 'function') setHomeView('scenario');
    render();
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    const title = $('scenarioTitle');
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  };

  window.scenarioPick = function (what, value) {
    if (!draft) return;
    const f = draft.filter;
    if (what === 'set') {
      draft.quiz = value;
      f.topics = [];
      if (draft.quiz < 2) draft.cumulative = false;
      if (f.ranges) { const box = $('scRanges'); if (box) box.value = f.ranges; }
    } else if (what === 'scope') draft.cumulative = !!value;
    else if (what === 'ml') draft.ml = !mlOn(draft);
    else if (what === 'goal') draft.goal = value;
    else if (what === 'filter') { f.mode = value; $('scFilterBody').innerHTML = ''; }
    else if (what === 'topic') {
      const all = topicsOf(draft.quiz);
      const cur = new Set(f.topics.length ? f.topics : all);
      if (cur.has(value)) cur.delete(value); else cur.add(value);
      f.topics = cur.size === all.length ? [] : [...cur];
      if (cur.size === 0) f.topics = [value === all[0] ? all[1] : all[0]].filter(Boolean);
    } else if (what === 'topics') {
      const all = topicsOf(draft.quiz);
      f.topics = value ? [] : [all[0]];
    } else if (what === 'incexc') f.incexc = value;
    else if (what === 'type') {
      const cur = new Set(f.types);
      if (cur.has(value) && cur.size > 1) cur.delete(value); else cur.add(value);
      f.types = TYPES.map((t) => t.key).filter((k) => cur.has(k));
    } else if (what === 'mode') draft.mode = value;
    else if (what === 'stop') draft.stop = !!value;
    else if (what === 'suggest') { nameTouched = false; }
    else if (what === 'save') { save(); return; }
    else if (what === 'delete') { remove(); return; }
    render();
  };

  $('scName').addEventListener('input', () => {
    nameTouched = $('scName').value.trim() !== '' && $('scName').value.trim() !== suggestName(draft);
    renderSummary();
  });

  function save() {
    if (!draft || poolCount(draft).n < size) return;
    const list = load();
    const sc = {
      id: editingId || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
      name: ($('scName').value.trim() || suggestName(draft)).slice(0, 24),
      quiz: draft.quiz, cumulative: isCumulative(draft), ml: mlOn(draft), goal: draft.goal,
      filter: { mode: draft.filter.mode, topics: draft.filter.topics, incexc: draft.filter.incexc, ranges: draft.filter.ranges, types: draft.filter.types },
      mode: draft.mode, stop: draft.stop,
    };
    const i = list.findIndex((x) => x.id === sc.id);
    if (i >= 0) list[i] = sc; else list.push(sc);
    store(list);
    draft = null;
    renderSlots();
    if (typeof closeHomeSetup === 'function') closeHomeSetup();
  }

  function remove() {
    if (!editingId) return;
    store(load().filter((x) => x.id !== editingId));
    draft = null;
    renderSlots();
    if (typeof closeHomeSetup === 'function') closeHomeSetup();
  }

  // ── For the scenario offer (js/home/scenario-offer.js): a scenario like the
  // practice exams someone keeps starting. A past attempt keeps only its
  // set, Draw from and whether it was in lockdown, so the rest comes from
  // the set's choices as they stand now (its filter, or ML and its goal);
  // a filter that leaves too few problems is dropped. ──
  function likeAttempts(q, cum, locked) {
    if (!quiz(q)) return null;
    const sc = fresh();
    sc.quiz = q;
    sc.cumulative = !!cum && q >= 2;
    sc.mode = locked ? 'lockdown' : 'ordinary';
    if (!sc.cumulative) {
      const P = STORAGE_PREFIX;
      const get = (k) => { try { return localStorage.getItem(P + k + q); } catch (e) { return null; } };
      const json = (k, d) => { try { return JSON.parse(get(k)) || d; } catch (e) { return d; } };
      const mode = get('_filtermode_q') || 'none';
      if (mode === 'adaptive' && mlPossible(sc)) {
        sc.ml = true;
        if (typeof getAdaptiveGoal === 'function') sc.goal = getAdaptiveGoal(q);
      } else if (mode === 'topic') {
        sc.filter.mode = 'topic';
        sc.filter.topics = json('_topics_q', []);
      } else if (mode === 'number') {
        const f = json('_numfilter_q', {});
        sc.filter.mode = 'number';
        sc.filter.incexc = f.incexc === 'exclude' ? 'exclude' : 'include';
        sc.filter.ranges = String(f.ranges || '');
      } else if (mode === 'type') {
        const t = json('_typefilter_q', []);
        sc.filter.mode = 'type';
        if (Array.isArray(t) && t.length) sc.filter.types = t;
      }
      if (poolCount(sc).n < size) sc.filter = fresh().filter;
    }
    sc.name = suggestName(sc);
    return sc;
  }
  // Already one for that set, Draw from and mode, whatever its filter.
  const hasLike = (q, cum, locked) => load().some((x) =>
    x.quiz === q && isCumulative(x) === (!!cum && q >= 2) && (x.mode === 'lockdown') === !!locked);
  window.scenarioOffer = {
    like: likeAttempts,
    has: hasLike,
    room: () => load().length < MAX,
    // Saves it to Home; true if it was.
    save(sc) {
      const list = load();
      if (!sc || list.length >= MAX || poolCount(sc).n < size) return false;
      list.push({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        name: sc.name.slice(0, 24),
        quiz: sc.quiz, cumulative: isCumulative(sc), ml: mlOn(sc), goal: sc.goal,
        filter: { mode: sc.filter.mode, topics: sc.filter.topics, incexc: sc.filter.incexc, ranges: sc.filter.ranges, types: sc.filter.types },
        mode: sc.mode, stop: sc.stop,
      });
      store(list);
      return true;
    },
  };

  // ── Running one: the site's own choices set to the scenario's, then the
  // practice exam starts as from its setup page. ──
  // The overlay: while a scenario's exam runs, these keys read (and take
  // writes) from here instead of the browser's storage, so the stored
  // choices are untouched. Off again once the exam is left.
  let overlay = null;
  const realGet = Storage.prototype.getItem;
  const realSet = Storage.prototype.setItem;
  const realRemove = Storage.prototype.removeItem;
  const covers = (store, k) => overlay && store === window.localStorage && Object.prototype.hasOwnProperty.call(overlay, k);
  Storage.prototype.getItem = function (k) { return covers(this, k) ? overlay[k] : realGet.call(this, k); };
  Storage.prototype.setItem = function (k, v) { if (covers(this, k)) { overlay[k] = String(v); return; } realSet.call(this, k, v); };
  Storage.prototype.removeItem = function (k) { if (covers(this, k)) { overlay[k] = null; return; } realRemove.call(this, k); };

  let before = null;
  let watch = 0;
  function endScenario() {
    clearInterval(watch);
    watch = 0;
    overlay = null;
    delete window.__scenarioStop;
    // Back to the set and Draw from that were chosen before.
    if (before) {
      const b = before;
      before = null;
      if (typeof selectQuiz === 'function' && b.quiz && typeof selectedQuizNum !== 'undefined' && selectedQuizNum !== b.quiz) selectQuiz(b.quiz);
      if (typeof setHomeCumulative === 'function') setHomeCumulative(b.cumulative);
    }
  }
  const shown = (id, cls) => { const el = document.getElementById(id); return !!el && el.classList.contains(cls); };
  function gateOpen() {
    return ['gettingStartedModalBackdrop', 'forumClaimModalBackdrop', 'forumPinModalBackdrop', 'offlineRenameModalBackdrop']
      .some((id) => shown(id, 'visible'));
  }
  function examUp() {
    const choice = document.getElementById('choicePage');
    return shown('appPage', 'visible') || (!!choice && !choice.classList.contains('hidden'));
  }

  window.runScenario = function (id) {
    const sc = load().find((x) => x.id === id);
    if (!sc || !quiz(sc.quiz)) return;
    if (overlay) endScenario();
    const P = STORAGE_PREFIX;
    const keys = [P + '_last_quiz'];
    for (let k = 1; k <= sc.quiz; k++) {
      keys.push(P + '_filtermode_q' + k, P + '_topics_q' + k, P + '_numfilter_q' + k, P + '_typefilter_q' + k, P + '_adaptivegoal_q' + k);
    }
    const layer = {};
    keys.forEach((k) => { layer[k] = realGet.call(window.localStorage, k); });
    if (isCumulative(sc)) {
      // Several sets: no filter on any of them, as the editor says.
      for (let k = 1; k <= sc.quiz; k++) layer[P + '_filtermode_q' + k] = 'none';
    } else {
      const q = sc.quiz;
      const mode = mlOn(sc) ? 'adaptive' : (sc.filter && sc.filter.mode) || 'none';
      layer[P + '_filtermode_q' + q] = mode;
      if (mode === 'topic') layer[P + '_topics_q' + q] = JSON.stringify(sc.filter.topics || []);
      if (mode === 'number') layer[P + '_numfilter_q' + q] = JSON.stringify({ incexc: sc.filter.incexc || 'include', ranges: sc.filter.ranges || '' });
      if (mode === 'type') layer[P + '_typefilter_q' + q] = JSON.stringify(sc.filter.types || []);
      if (mlOn(sc)) layer[P + '_adaptivegoal_q' + q] = sc.goal;
    }
    before = {
      quiz: typeof selectedQuizNum !== 'undefined' ? selectedQuizNum : null,
      cumulative: typeof selectedCumulativeMode !== 'undefined' && selectedCumulativeMode === 'cumulative',
    };
    overlay = layer;
    window.__scenarioStop = !!sc.stop;
    if (typeof selectedMode !== 'undefined' && selectedMode !== 'quiz' && typeof toggleMode === 'function') toggleMode();
    if (typeof selectQuiz === 'function') selectQuiz(sc.quiz);
    if (typeof setHomeCumulative === 'function') setHomeCumulative(isCumulative(sc));
    if (typeof setQuizStartChoice === 'function') setQuizStartChoice(sc.mode === 'lockdown' ? 'lockdown' : 'ordinary');
    if (typeof startSelected === 'function') startSelected();
    // Over once the exam (or the lockdown card) is left, or if it never
    // started (the account step was closed).
    let started = false;
    const t0 = Date.now();
    clearInterval(watch);
    watch = setInterval(() => {
      if (examUp()) { started = true; return; }
      if (gateOpen()) return;
      if (started || Date.now() - t0 > 1500) endScenario();
    }, 400);
  };

  // ── Home: the saved ones, then Add scenario up to four ──
  function renderSlots() {
    const box = $('homeSlots');
    if (!box) return;
    const list = load().slice(0, MAX);
    const cards = list.map((sc) => {
      const bits = [setLabel(sc), mlOn(sc) ? goalOf(sc).label : filterMode(sc) !== 'none' ? filterText(sc) : null, sc.mode === 'lockdown' ? 'Lockdown' : null].filter(Boolean);
      return `<div class="home-slot home-scenario" data-quiz="${sc.quiz}">
        <button type="button" class="hs-run" onclick="runScenario('${esc(sc.id)}')" title="Start ${esc(sc.name)}">
          <span class="hs-dot" aria-hidden="true"></span>
          <span class="hs-text"><span class="hs-name">${esc(sc.name)}</span><span class="hs-sub">${esc(bits.join(' | '))}</span></span>
        </button>
        <button type="button" class="hs-edit" onclick="openScenarioEditor('${esc(sc.id)}')" aria-label="Edit ${esc(sc.name)}" title="Edit">${PENCIL}</button>
      </div>`;
    });
    for (let i = list.length; i < MAX; i++) {
      cards.push(`<button type="button" class="home-slot" onclick="openScenarioEditor()">${PLUS}Add scenario</button>`);
    }
    box.innerHTML = cards.join('');
  }
  window.renderScenarioSlots = renderSlots;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderSlots);
  else renderSlots();
  // Again once every script (settings among them) is in.
  window.addEventListener('load', renderSlots);
})();
