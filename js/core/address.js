// ── The address follows the screen ───────────────────────────────────────────
// The part after # names the screen you are on and its choices, so a copied
// address or a reload opens the same place. The address is replaced, never
// added to history: Back leaves the site as before.
//
//   (none)                          Home
//   #entire/3                       Entire set page, Set #3 picked
//   #entire/3/random                Set #3 open, a fresh shuffle
//                                   (ordered | random | ml)
//   #exam/4/all/ml-weak/lockdown/stop
//                                   Practice exam setup: Set #4, Draw from
//                                   one | all, random | ml-<goal>, ordinary |
//                                   lockdown, stop | keep at 50:00. Never a
//                                   running exam.
//   #stats  #forum  #manual  #settings  #changelog
//   #login  #account                (opened from a link, never written)
//
// Opening one: the screen opens with the link's choices, as if tapped; a part
// left out keeps the visitor's own. Entire set's order from a link is for
// that visit only ("Always use this order" stays as it is). A link that can't
// be right (no such set, a set not open, an unknown order or goal) leads to
// the 404 page.
// Left alone: a running practice exam (the plain address), an open solution
// (its own ?solution= link), the PDF check link, and Safe Exam Browser.
(function () {
  const landing = document.getElementById('landingScreen');
  if (!landing) return;

  const ORDER_OUT = { ordered: 'ordered', unordered: 'random', adaptive: 'ml' };
  const ORDER_IN = { ordered: 'ordered', random: 'unordered', ml: 'adaptive' };
  const SCREENS = ['forum', 'stats', 'manual', 'settings', 'login', 'account'];

  const isOpen = (id) => { const el = document.getElementById(id); return !!el && el.classList.contains('visible'); };
  const lockdown = () => document.documentElement.classList.contains('lockdown') ||
    (typeof isLockdownSession === 'function' && isLockdownSession());
  const checkLink = () => /\/check$/.test(location.pathname) || /^#check=/.test(location.hash) || isOpen('pdfCheckModal');
  const enabled = (n) => typeof QUIZZES !== 'undefined' && Number.isInteger(n) && n >= 1 && !!QUIZZES[n - 1] && QUIZZES[n - 1].enabled !== false;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* not kept */ } },
  };
  const filterKey = (n) => STORAGE_PREFIX + '_filtermode_q' + n;
  const goals = () => (typeof ADAPTIVE_GOALS !== 'undefined' ? ADAPTIVE_GOALS.map((g) => g.key) : []);

  // The order the open Entire set was started in (_startSolveAllCore,
  // js/entire-set/entire-set.js, decides it each time).
  let runningOrder = 'ordered';
  if (typeof _startSolveAllCore === 'function') {
    const core = _startSolveAllCore;
    window._startSolveAllCore = function (order) { runningOrder = order || 'ordered'; return core.apply(this, arguments); };
  }

  // ── Where you are, as an address part; null: leave the address alone ──
  function examPart() {
    const n = selectedQuizNum;
    const all = selectedCumulativeMode === 'cumulative' && n >= 2;
    const ml = !all && typeof adaptiveAvailable === 'function' && adaptiveAvailable(n) && store.get(filterKey(n)) === 'adaptive';
    const goal = ml && typeof getAdaptiveGoal === 'function' ? getAdaptiveGoal(n) : '';
    const mode = typeof examSetupMode === 'function' ? examSetupMode() : 'ordinary';
    const stop = typeof getSetting === 'function' && getSetting('study', 'autoStopAt50Min') === true;
    return `#exam/${n}/${all ? 'all' : 'one'}/${ml ? 'ml-' + goal : 'random'}/${mode}/${stop ? 'stop' : 'keep'}`;
  }
  function route() {
    if (lockdown() || checkLink()) return null;
    if (isOpen('manualScreen')) return '#manual';
    if (isOpen('forumScreen')) return '#forum';
    if ((typeof isSettingsScreenOpen === 'function' && isSettingsScreenOpen()) || isOpen('settingsScreen')) return '#settings';
    if (isOpen('statsScreen')) return '#stats';
    if (typeof isSolutionScreenOpen === 'function' && isSolutionScreenOpen()) return null;
    if (typeof isLicenseScreenOpen === 'function' && isLicenseScreenOpen()) return null;
    if (!landing.classList.contains('hidden')) {
      switch (landing.dataset.view) {
        case 'exam': return examPart();
        case 'entire': return `#entire/${selectedQuizNum}`;
        case 'changelog': return '#changelog';
        default: return '';   // Home, the scenario editor
      }
    }
    if (isOpen('appPage')) {
      return typeof selectedMode !== 'undefined' && selectedMode === 'solveall'
        ? `#entire/${selectedQuizNum}/${ORDER_OUT[runningOrder] || 'ordered'}`
        : '';   // a practice exam: never in an address
    }
    return '';
  }

  let syncing = false;
  function sync() {
    const want = route();
    if (want === null || want === location.hash || (want === '' && !location.hash)) return;
    try { history.replaceState(history.state, '', location.pathname + location.search + want); } catch (e) { /* ignore */ }
  }
  let timer = 0;
  const soon = () => { if (!syncing) return; clearTimeout(timer); timer = setTimeout(sync, 80); };

  function startSyncing() {
    syncing = true;
    const watch = new MutationObserver(soon);
    watch.observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
    ['appPage', 'choicePage', 'forumScreen', 'statsScreen', 'settingsScreen', 'manualScreen'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) watch.observe(el, { attributes: true, attributeFilter: ['class'] });
    });
    // Choices on a page (set, order, ML, mode) change no screen: any tap or
    // key may have changed one.
    document.addEventListener('click', soon, true);
    document.addEventListener('keyup', soon, true);
    window.addEventListener('storage', soon);
    sync();
  }

  // ── Opening one ──
  const notFound = () => { location.replace('/404.html'); };

  function openEntire(parts) {
    if (parts.length === 1) { openHomeSetup('solveall'); return; }
    const n = Number(parts[1]);
    if (!enabled(n)) { notFound(); return; }
    let order = null;
    if (parts.length > 2) {
      order = ORDER_IN[parts[2]];
      if (!order || (order === 'adaptive' && !(typeof adaptiveAvailable === 'function' && adaptiveAvailable(n)))) { notFound(); return; }
    }
    if (selectedQuizNum !== n) selectQuiz(n);
    if (!order) { openHomeSetup('solveall'); return; }
    // Straight into the set, in the link's order (js/entire-set/entire-setup.js's
    // hand-over, which skips the order question and changes no setting).
    if (selectedMode !== 'solveall' && typeof toggleMode === 'function') toggleMode();
    setHomeCumulative(false);
    window.__saOrderPick = order;
    startSelected();
  }

  function openExam(parts) {
    const [, set, scope, ml, mode, stop] = parts;
    const n = set === undefined ? selectedQuizNum : Number(set);
    if (!enabled(n)) { notFound(); return; }
    if (scope !== undefined && !(scope === 'one' || (scope === 'all' && n >= 2))) { notFound(); return; }
    const all = scope === undefined ? null : scope === 'all';
    let goal = null;
    if (ml !== undefined) {
      if (ml === 'random') goal = '';
      else if (/^ml-/.test(ml) && goals().includes(ml.slice(3)) && all !== true &&
        typeof adaptiveAvailable === 'function' && adaptiveAvailable(n)) goal = ml.slice(3);
      else { notFound(); return; }
    }
    if (mode !== undefined && mode !== 'ordinary' && mode !== 'lockdown') { notFound(); return; }
    if (stop !== undefined && stop !== 'stop' && stop !== 'keep') { notFound(); return; }
    if (selectedQuizNum !== n) selectQuiz(n);
    if (all !== null) setHomeCumulative(all);
    if (goal === '') { if (store.get(filterKey(n)) === 'adaptive') store.set(filterKey(n), 'none'); }
    else if (goal) { store.set(filterKey(n), 'adaptive'); if (typeof setAdaptiveGoal === 'function') setAdaptiveGoal(n, goal); }
    openHomeSetup('quiz');
    if (mode !== undefined) examSetupPick('mode', mode);
    if (stop !== undefined) examSetupPick('stop', stop === 'stop');
  }

  function openFromAddress() {
    const raw = location.hash.slice(1);
    if (!raw || checkLink() || lockdown()) return;
    // Already gone elsewhere while the page was loading: that tap wins.
    if (landing.classList.contains('hidden') || screensSwapping()) return;
    const parts = raw.split('/').map((s) => decodeURIComponent(s).toLowerCase());
    const name = parts[0];
    if (SCREENS.includes(name) && parts.length === 1) { window.topNavGo(name); return; }
    if (name === 'changelog' && parts.length === 1) { if (typeof openChangelogPage === 'function') openChangelogPage(); return; }
    if (name === 'entire' && parts.length <= 3) { openEntire(parts); return; }
    if (name === 'exam' && parts.length <= 6) { openExam(parts); return; }
    if (name === 'entire' || name === 'exam') notFound();
    // Anything else: not ours, Home as before.
  }

  // Once everything is in (the sets, Settings, the forum's sign-in), as
  // the top bar's own links need.
  const loaded = new Promise((res) => { if (document.readyState === 'complete') res(); else window.addEventListener('load', res, { once: true }); });
  const tier2 = new Promise((res) => { if (window.tier2Loaded) res(); else window.addEventListener('tier2-loaded', res, { once: true }); });
  Promise.all([loaded, tier2]).then(() => {
    setTimeout(() => {
      try { openFromAddress(); } catch (e) { console.error('Opening the address failed', e); }
      // Writing starts once the screen it opened has come in.
      setTimeout(startSyncing, 700);
    }, 300);
  });
})();
