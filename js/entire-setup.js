// ── Entire set setup (the redesign) ─────────────────────────────────────────
// The page the Entire set card on Home opens (#landingScreen
// data-view="entire"): Set, each with how much of it is solved; Order (In
// order, Random order, ML guidance) with "Always use this order"; and the
// "Your set" summary with Start (Continue once there is progress) and Export
// PDF. Every choice is one the site already had, set from here:
//   Set            selectQuiz (js/quiz-engine.js)
//   Order          the order Entire set opens in (_startSolveAllCore); ML
//                  guidance only for a set with a trained model
//                  (adaptiveAvailable, js/adaptive.js)
//   Always use...  Settings > Study > Lock order and its order
//                  (lockSolveAllOrder, solveAllLockedOrder)
//   Solved         the set's saved progress (STORAGE_PREFIX_sa_qN_s):
//                  correct and almost correct (0.9) answers
//   Export PDF     openPdfExport (js/pdf-export.js), for the chosen set
// Entire set always takes one set, never Sets #1–N.

(function () {
  const $ = (id) => document.getElementById(id);
  const landing = $('landingScreen');
  if (!$('entireSetup') || !landing) return;

  const ORDERS = [
    { id: 'ordered', name: 'In order', desc: 'From the first problem to the last.' },
    { id: 'unordered', name: 'Random order', desc: 'A fresh shuffle every time you open the set.' },
    { id: 'adaptive', name: 'ML guidance', desc: 'The most useful problems for you first.' },
  ];
  const ML_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4H4v16h3"></path><path d="M17 4h3v16h-3"></path><circle cx="9.5" cy="9.5" r="1.3"></circle><circle cx="14.5" cy="9.5" r="1.3"></circle><circle cx="9.5" cy="14.5" r="1.3"></circle><circle cx="14.5" cy="14.5" r="1.3"></circle></svg>';
  const PICK_KEY = STORAGE_PREFIX + '-entire-order';

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* not remembered */ } },
  };
  function study(key, fallback) {
    if (typeof getSetting === 'function') {
      const v = getSetting('study', key);
      return v === undefined ? fallback : v;
    }
    return fallback;
  }
  function mlAvailable(n) {
    return typeof adaptiveAvailable === 'function' && adaptiveAvailable(n);
  }
  function orders() {
    return ORDERS.filter((o) => o.id !== 'adaptive' || mlAvailable(selectedQuizNum));
  }
  function locked() { return study('lockSolveAllOrder', false) === true; }

  // The order picked: the locked one while "Always use this order" is on,
  // else the last one picked here.
  let order = 'ordered';
  function loadOrder() {
    const saved = locked() ? study('solveAllLockedOrder', 'ordered') : store.get(PICK_KEY);
    order = ORDERS.some((o) => o.id === saved) ? saved : 'ordered';
  }
  function currentOrder() {
    return orders().some((o) => o.id === order) ? order : 'ordered';
  }

  // How much of set n is done, from its saved progress.
  function progress(n) {
    const q = QUIZZES[n - 1];
    const total = q ? q.problems.length : 0;
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}_sa_q${n}_s`) || 'null'); } catch (e) { raw = null; }
    let by = raw && raw.checkedById;
    if (raw && !by && Array.isArray(raw.checked) && Array.isArray(raw.order)) {
      by = {};
      raw.checked.forEach(([i, st]) => { if (raw.order[i]) by[raw.order[i]] = st; });
    }
    let solved = 0, checked = 0;
    if (by && q) {
      const ids = new Set(q.problems.map((p) => p.id));
      Object.keys(by).forEach((id) => {
        if (!ids.has(id)) return;
        checked++;
        if (by[id] === 'correct' || by[id] === 'partial') solved++;
      });
    }
    return { total, solved, checked };
  }

  // Random order's sample: three different problem numbers of the set,
  // a new three every 0.4 s while the page is open.
  let sampleTimer = 0;
  function sampleNums() {
    const q = QUIZZES[selectedQuizNum - 1];
    const all = q ? q.problems.map((p) => (typeof problemNumber === 'function' ? problemNumber(selectedQuizNum, p.id) : 0)).filter(Boolean) : [];
    const picked = [];
    while (picked.length < 3 && picked.length < all.length) {
      const v = all[Math.floor(Math.random() * all.length)];
      if (!picked.includes(v)) picked.push(v);
    }
    return picked;
  }
  function paintSample() {
    const el = $('entireSample');
    if (!el) return;
    el.textContent = sampleNums().join(', ') + ' …';
  }
  function showing() {
    return !landing.classList.contains('hidden') && landing.dataset.view === 'entire' && !document.hidden;
  }
  function runSample() {
    clearInterval(sampleTimer);
    sampleTimer = 0;
    if (!showing()) return;
    paintSample();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    sampleTimer = setInterval(() => { if (showing()) paintSample(); else runSample(); }, 400);
  }

  function render() {
    const n = selectedQuizNum;
    // Set
    rdSetHTML($('entireSets'), QUIZZES.map((q, i) => {
      const k = i + 1;
      const on = k === n;
      if (!q.enabled) {
        return `<button type="button" role="radio" class="entire-set" aria-checked="false" aria-disabled="true" disabled><span class="entire-set-name">Set #${k}</span><span class="entire-set-bar"><span></span></span><span class="entire-set-done">Not open yet</span></button>`;
      }
      const pr = progress(k);
      const pct = pr.total ? (pr.solved / pr.total * 100).toFixed(1) : 0;
      const all = pr.total && pr.solved === pr.total;
      const done = pr.solved ? `${pr.solved} of ${pr.total} solved` : `${pr.total} problems`;
      return `<button type="button" role="radio" class="entire-set${on ? ' selected' : ''}" aria-checked="${on}" onclick="entireSetupPick('set', ${k})">
        <span class="entire-set-name">Set #${k}</span>
        <span class="entire-set-bar" aria-hidden="true"><span class="${all ? 'all' : ''}" style="width:${pct}%"></span></span>
        <span class="entire-set-done">${done}</span>
      </button>`;
    }).join(''));

    // Order
    const list = orders();
    const cur = currentOrder();
    const box = $('entireOrders');
    box.style.setProperty('--entire-cols', String(list.length));
    rdSetHTML(box, list.map((o) => {
      const on = o.id === cur;
      const icon = o.id === 'adaptive' ? ML_ICON
        : o.id === 'ordered' ? '<span class="entire-sample">1, 2, 3 …</span>'
        : '<span class="entire-sample" id="entireSample"></span>';
      return `<button type="button" role="radio" class="entire-order${on ? ' selected' : ''}" aria-checked="${on}" onclick="entireSetupPick('order', '${o.id}')">
        <span class="entire-order-top">
          <span class="entire-order-icon">${icon}</span>
          <span class="exam-radio" aria-hidden="true"></span>
        </span>
        <span class="entire-order-text"><span class="entire-order-name">${o.name}</span><span class="entire-order-desc">${o.desc}</span></span>
      </button>`;
    }).join(''));
    paintSample();

    // Always use this order
    const sw = $('entireLockSwitch');
    sw.setAttribute('aria-checked', String(locked()));
    sw.classList.toggle('on', locked());

    // Your set
    const pr = progress(n);
    $('entireChosen').textContent = `Set #${n}`;
    $('entireSumTotal').textContent = String(pr.total);
    $('entireSumSolved').textContent = `${pr.solved} of ${pr.total}`;
    $('entireSumOrder').textContent = (ORDERS.find((o) => o.id === cur) || ORDERS[0]).name;
    $('entireStartBtn').textContent = pr.checked ? 'Continue' : 'Start';
  }

  window.entireSetupPick = function (what, value) {
    if (what === 'set') {
      if (typeof selectQuiz === 'function') selectQuiz(value);
    } else if (what === 'order') {
      if (!orders().some((o) => o.id === value)) return;
      order = value;
      store.set(PICK_KEY, value);
      if (locked() && typeof setSetting === 'function') setSetting('study', 'solveAllLockedOrder', value);
    }
    render();
  };

  window.toggleEntireLock = function () {
    if (typeof setSetting !== 'function') return;
    const on = !locked();
    if (on) setSetting('study', 'solveAllLockedOrder', currentOrder());
    setSetting('study', 'lockSolveAllOrder', on);
    render();
  };

  // Called when the page opens (js/home.js) and when it comes back into view.
  window.renderEntireSetup = function () {
    loadOrder();
    render();
    runSample();
  };

  window.startEntireFromSetup = function () {
    if (typeof selectedMode !== 'undefined' && selectedMode !== 'solveall' && typeof toggleMode === 'function') toggleMode();
    if (typeof setHomeCumulative === 'function') setHomeCumulative(false);
    window.__saOrderPick = currentOrder();
    startSelected();
  };

  // Back on this page (from the set, or another tab): fresh progress, and
  // the sample moving again.
  new MutationObserver(() => {
    if (landing.dataset.view === 'entire' && !landing.classList.contains('hidden')) window.renderEntireSetup();
    else runSample();
  }).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  document.addEventListener('visibilitychange', runSample);
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith(STORAGE_PREFIX + '_sa_q') && showing()) render();
  });
})();
