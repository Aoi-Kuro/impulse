/* Solutions editor — layout stage.
   Reads problems live from /course/quizzes/quizN.js on THIS origin.
   Nothing is saved yet (drafts live in memory only); the key is only
   format-checked here — server-side verification comes with the backend. */

/* ── Day / night (same logic and storage key as the main site) ── */
function toggleTheme() {
  if (window.themeFadeTick) themeFadeTick();
  const isLight = document.body.classList.toggle('light');
  document.getElementById('themeTrack').classList.toggle('on', isLight);
  localStorage.setItem(STORAGE_PREFIX + '-theme', isLight ? 'light' : 'dark');
  if (window.__applyCustomOnModeChange) window.__applyCustomOnModeChange();
  if (window.__updateOnColorVars) window.__updateOnColorVars();
}
// 🌙 / ☀️ beside the switch, as on the site (js/quiz-engine.js).
function setThemeMode(light) {
  if (document.body.classList.contains('light') !== light) toggleTheme();
}
(function restoreMode() {
  if (localStorage.getItem(STORAGE_PREFIX + '-theme') === 'light') {
    document.body.classList.add('light');
    document.getElementById('themeTrack').classList.add('on');
  }
  if (window.__applyCustomOnModeChange) window.__applyCustomOnModeChange();
  if (window.__updateOnColorVars) window.__updateOnColorVars();
})();

(function () {
  'use strict';

  let editorName = null;          // set once the server confirms the key
  // Access level (migration 013): 0 observer, 1 proposer (publishing goes
  // to review), 2 author, 3 reviewer, 4 full. The server enforces it; the
  // editor only uses it to offer the actions that will be accepted.
  let editorLevel = 4;
  let editorId = null;
  let levelKnown = false;         // the server confirmed it (shown in the top bar)
  const LEVEL_NAMES = ['observer', 'proposer', 'author', 'reviewer', 'full'];
  function setMe(me) {
    editorName = (me && me.name) || null;
    editorLevel = me && Number.isInteger(me.level) ? me.level : 4;
    editorId = (me && me.id) ?? null;
    levelKnown = true;
    // Top bar: "Level N" beside the name (the level's name only in the tooltip).
    const lp = $('edxLevel');
    if (lp) {
      lp.textContent = 'Level ' + editorLevel;
      lp.title = 'Access level ' + editorLevel + ' (' + (LEVEL_NAMES[editorLevel] || '?') + ')';
      lp.hidden = false;
    }
    renderVersionLabel();
  }
  const P  = STORAGE_PREFIX;
  const LS = { key: P + '-editor-key', sb: P + '-editor-sidebar', split: P + '-editor-split', last: P + '-editor-last',
               drafts: P + '-editor-drafts', history: P + '-editor-history', wrap: P + '-editor-wrap',
               versions: P + '-editor-versions', mine: P + '-editor-mine-only' };
  const MAX_STEPS = 12;
  const $ = (id) => document.getElementById(id);
  const mqNarrow = window.matchMedia('(max-width: 720px)');

  // What the TikZ compiler gets in addition to the author's code.
  // c1/c2 are placeholder colors the site maps to the theme's accent 1 / 2.
  const TZ = {
    packages: { amsmath: '', amssymb: '' },
    libraries: 'arrows.meta,calc,positioning,angles,quotes,patterns,intersections,decorations.markings,decorations.pathreplacing,decorations.pathmorphing,shapes.geometric',
    preamble: [
      '\\definecolor{c1}{HTML}{FF0001}',
      '\\definecolor{c2}{HTML}{FF0002}',
      '\\definecolor{c3}{HTML}{FF0003}',
      '\\definecolor{c4}{HTML}{FF0004}',
      '\\colorlet{ctext}{black}\\colorlet{cbg}{c3}\\colorlet{csurface}{c4}',
      '\\newcount\\thestep',
      '\\newcommand{\\onstep}[2]{\\ifnum\\thestep<#1 \\else #2\\fi}',
      // same as the site-wide MathJax macros (index.html etc.)
      '\\newcommand{\\dd}[1]{\\mathrm{d}#1}',
      '\\newcommand{\\dv}[3][]{\\frac{\\mathrm{d}^{#1}#2}{\\mathrm{d}#3^{#1}}}',
      '\\newcommand{\\pdv}[3][]{\\frac{\\partial^{#1}#2}{\\partial #3^{#1}}}',
      '\\newcommand{\\vb}[1]{\\mathbf{#1}}',
      '\\newcommand{\\vu}[1]{\\hat{\\mathbf{#1}}}',
      '\\newcommand{\\abs}[1]{\\left|#1\\right|}',
      '\\newcommand{\\norm}[1]{\\left\\|#1\\right\\|}',
    ],
  };
  const PREAMBLE_SHOWN = [
    '% packages: ' + Object.keys(TZ.packages).join(', '),
    '% tikz libraries: ' + TZ.libraries.split(',').join(', '),
    ...TZ.preamble,
    '% colors — each one follows the reader\'s theme:',
    '%   (default)  = text color      ctext   same thing, by name',
    '%   c1         = accent 1        c2      accent 2',
    '%   c3 / cbg   = page background c4 / csurface = card background',
    '%   use cbg or csurface as a FILL to hide what is behind a label',
    '% \\thestep is set automatically (1..N) for each step',
    '% keep everything inside \\useasboundingbox — anything outside it is cut off',
  ].join('\n');

  // The SVG-mode counterpart of the preamble (rules: editor/svg-figure.js).
  const SVG_HELP = [
    'Only the drawing itself: no <svg …> header (a whole pasted file works too,',
    'its header is ignored).',
    '',
    'colors — each one follows the reader\'s theme:',
    '  #000 = text color     #f00 = accent 1',
    '  #00f = accent 2       #eee = card background (surface)',
    '  any other color stays fixed: Layers & colours lists them to map',
    '',
    'steps — layers are top-level groups, bottom (first) = step 1:',
    '  <g data-layer="Name"> … </g>   (Inkscape layers and plain <g> work too)',
    '  each layer appears at the next step and stays',
    '  data-steps="3" on a layer gives it 3 steps of its own,',
    '  data-step="2" on an element inside it shows it from the 2nd of those',
    '  anything outside every layer is always shown',
    '',
    'box — fitted to what is drawn; type x y width height to clip instead',
  ].join('\n');

  document.title = `${APP_NAME} | Editorial`;
  $('edPreamble').textContent = PREAMBLE_SHOWN;
  $('edSvgHelp').textContent = SVG_HELP;

  /* ───────────────────────── key gate ───────────────────────── */
  const validKey = (k) => /^\S{32}$/.test(k || '');
  const gate = $('edGate'), keyIn = $('edKeyInput'), keyErr = $('edKeyErr');
  const consent = $('edConsent'), consentRow = $('edGateConsent');

  // Continue works only with the consent ticked: until then it looks off,
  // and pressing it (or Enter) shakes the line with a note instead. The box
  // itself can only be ticked once the terms were opened with Read: before
  // that it is dim, and trying it makes Read pulse.
  const CONSENT_NOTE = 'Tick “I agree to the terms” to continue.';
  const READ_NOTE = 'Open the terms with Read first, then tick “I agree”.';
  let termsRead = false;
  function syncConsent() {
    $('edKeyGo').classList.toggle('edx-off', !consent.checked);
    consentRow.classList.toggle('unread', !termsRead);
    if (consent.checked) {
      consentRow.classList.remove('need');
      if (keyErr.textContent === CONSENT_NOTE || keyErr.textContent === READ_NOTE) keyErr.textContent = '';
    }
  }
  function nudgeConsent(note) {
    keyErr.textContent = note;
    consentRow.classList.remove('need');
    void consentRow.offsetWidth;                 // restart the shake
    consentRow.classList.add('need');
    if (!termsRead) {
      const read = $('edTermsBtn');
      read.classList.remove('pulse');
      void read.offsetWidth;
      read.classList.add('pulse');
    }
  }
  consent.addEventListener('change', syncConsent);
  consentRow.querySelector('.edx-check').addEventListener('click', (e) => {
    if (termsRead || consent.disabled && keyIn.disabled) return;
    e.preventDefault();
    nudgeConsent(READ_NOTE);
  });
  // Read / Hide: the terms slide open under the line; the first Read also
  // unlocks the box.
  $('edTermsBtn').addEventListener('click', () => {
    const open = !$('edTerms').classList.contains('open');
    $('edTerms').classList.toggle('open', open);
    $('edTermsBtn').setAttribute('aria-expanded', String(open));
    $('edTermsBtn').firstChild.textContent = open ? 'Hide' : 'Read';
    if (open && !termsRead) {
      termsRead = true;
      consent.disabled = keyIn.disabled;
      if (keyErr.textContent === READ_NOTE) keyErr.textContent = '';
      consentRow.classList.remove('need');
      syncConsent();
    }
  });
  consent.disabled = true;
  syncConsent();

  // The gate is not the check — the server is. A key is only accepted once
  // solutions-admin has confirmed it belongs to an editor, so a typo, a key
  // from the other course, or a revoked key is refused here rather than
  // letting someone in to a UI where nothing can ever be saved.
  function setGateBusy(busy) {
    $('edKeyGo').disabled = busy;
    $('edKeyGo').textContent = busy ? 'Checking…' : 'Continue';
    keyIn.disabled = busy;
    consent.disabled = busy || !termsRead;
  }
  function showGate(message) {
    gate.classList.remove('edx-leaving');
    gate.hidden = false;
    setGateBusy(false);
    keyErr.textContent = message || '';
    // No keyboard popping up behind the phone screen (editor-rd.js).
    if (!document.documentElement.classList.contains('edx-phone')) keyIn.focus();
    if (window.edxReady) window.edxReady('gate');
  }

  async function submitKey() {
    const k = keyIn.value.trim();
    if (!consent.checked) { nudgeConsent(termsRead ? CONSENT_NOTE : READ_NOTE); return; }
    if (!validKey(k)) { keyErr.textContent = 'The key must be exactly 32 characters, no spaces.'; return; }
    setGateBusy(true);
    keyErr.textContent = '';
    localStorage.setItem(LS.key, k);              // store.js reads it from here
    try {
      setMe(await SolutionStore.whoami());
    } catch (e) {
      localStorage.removeItem(LS.key);
      showGate(e && e.auth
        ? 'That key was not accepted. Check it, or ask for a new one.'
        : (e && e.message) || 'Could not check the key.');
      return;
    }
    keyIn.value = '';
    setGateBusy(false);
    boot();                                       // the editor builds under the key window…
    leaveGate();                                  // …which then lifts away (editor-rd.css)
  }
  function leaveGate() {
    const reduce = document.documentElement.classList.contains('settings-reduce-motion') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { gate.hidden = true; return; }
    gate.classList.add('edx-leaving');
    document.body.classList.add('edx-entering');
    setTimeout(() => {
      if (gate.classList.contains('edx-leaving')) gate.hidden = true;   // not if showGate came back
      gate.classList.remove('edx-leaving');
    }, 460);
    setTimeout(() => document.body.classList.remove('edx-entering'), 1000);
  }
  $('edKeyGo').addEventListener('click', submitKey);
  keyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitKey(); });
  keyIn.addEventListener('input', () => { keyErr.textContent = ''; });

  /* ───────────────────────── small floating panels ─────────────────────────
     One at a time; closes on outside tap, Escape, or a second tap on its
     button. place(pop, rect) positions it against the anchor's rect. */
  let floatPop = null, floatAnchor = null;
  function closeFloat() {
    if (!floatPop) return;
    document.removeEventListener('pointerdown', onFloatOutside, true);
    document.removeEventListener('keydown', onFloatKey, true);
    floatPop.remove();
    floatPop = floatAnchor = null;
  }
  function onFloatOutside(e) {
    if (floatPop && !floatPop.contains(e.target) && !(floatAnchor && floatAnchor.contains(e.target))) closeFloat();
  }
  function onFloatKey(e) { if (e.key === 'Escape') closeFloat(); }
  function openFloat(anchor, build, place) {
    const again = floatAnchor === anchor;
    closeFloat();
    if (again) return null;
    const pop = document.createElement('div');
    pop.className = 'ed-colorpop ed-float';
    pop.setAttribute('role', 'dialog');
    build(pop);
    document.body.appendChild(pop);
    floatPop = pop; floatAnchor = anchor;
    place(pop, anchor.getBoundingClientRect());
    setTimeout(() => {
      document.addEventListener('pointerdown', onFloatOutside, true);
      document.addEventListener('keydown', onFloatKey, true);
    }, 0);
    return pop;
  }
  const clampX = (x, pop) => Math.max(8, Math.min(x, window.innerWidth - pop.offsetWidth - 8));
  const clampY = (y, pop) => Math.max(8, Math.min(y, window.innerHeight - pop.offsetHeight - 8));
  function floatHead(pop, title) {
    const head = document.createElement('div'); head.className = 'ed-cp-head';
    const t = document.createElement('span'); t.textContent = title;
    const x = document.createElement('button'); x.className = 'ed-cp-close'; x.textContent = '✕'; x.title = 'Close';
    x.addEventListener('click', closeFloat);
    head.append(t, x);
    pop.appendChild(head);
  }

  // Tapping your own @name in the top bar: sign out (forget the key here).
  // Drafts typed in this browser stay in localStorage either way.
  function openSignOut(anchor) {
    openFloat(anchor, (pop) => {
      floatHead(pop, 'Sign out?');
      const sub = document.createElement('div'); sub.className = 'ed-cp-sub';
      sub.textContent = 'This browser forgets your access key; you will need it to come back. Unsaved drafts stay in this browser.';
      const row = document.createElement('div'); row.className = 'ed-float-actions';
      const no = document.createElement('button'); no.className = 'ed-abtn'; no.textContent = 'Cancel';
      no.addEventListener('click', closeFloat);
      const yes = document.createElement('button'); yes.className = 'ed-abtn danger'; yes.textContent = 'Sign out';
      yes.addEventListener('click', () => { localStorage.removeItem(LS.key); location.reload(); });
      row.append(no, yes);
      pop.append(sub, row);
    }, (pop, r) => {
      pop.style.left = clampX(r.left, pop) + 'px';
      pop.style.top = clampY(r.bottom + 6, pop) + 'px';
    });
  }

  // Sidebar "Editors": every active editor and their contact link, floating
  // to the right of the sidebar.
  let editorsCache = null;
  async function openEditors() {
    const anchor = $('edEditors');
    const pop = openFloat(anchor, (p) => {
      floatHead(p, 'Editors');
      const list = document.createElement('div'); list.className = 'ed-editors';
      const n = document.createElement('div'); n.className = 'ed-cp-sub'; n.textContent = 'Loading…';
      list.appendChild(n);
      p.appendChild(list);
    }, placeEditors);
    if (!pop) return;
    try {
      editorsCache = editorsCache || await SolutionStore.editors();
    } catch (e) {
      if (floatPop === pop) pop.querySelector('.ed-editors').firstChild.textContent = (e && e.message) || 'Could not load the list.';
      return;
    }
    if (floatPop !== pop) return;                   // closed while loading
    const list = pop.querySelector('.ed-editors');
    list.textContent = '';
    if (!editorsCache.length) {
      const n = document.createElement('div'); n.className = 'ed-cp-sub'; n.textContent = 'No editors to show.';
      list.appendChild(n);
    }
    editorsCache.forEach((ed) => {
      const row = document.createElement('div'); row.className = 'ed-editor-row';
      const name = document.createElement('b'); name.textContent = '@' + ed.name;
      if (ed.name === editorName) name.classList.add('me');
      row.appendChild(name);
      // http(s) only, same rule as the practice site's credit link.
      let href = null;
      try { const u = new URL(ed.link); if (u.protocol === 'http:' || u.protocol === 'https:') href = u.href; } catch (e) {}
      if (href) {
        const a = document.createElement('a');
        a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = new URL(href).host.replace(/^www\./, '');
        a.title = href;
        row.appendChild(a);
      } else {
        const none = document.createElement('span'); none.className = 'none'; none.textContent = 'no link';
        row.appendChild(none);
      }
      list.appendChild(row);
    });
    placeEditors(pop, anchor.getBoundingClientRect());   // its size changed
  }
  function placeEditors(pop, r) {
    const sb = $('edSidebar').getBoundingClientRect();
    const right = sb.width && sb.right > 0 ? sb.right : r.right;
    pop.style.left = clampX(right + 8, pop) + 'px';
    pop.style.top = clampY(r.bottom - pop.offsetHeight, pop) + 'px';
  }
  $('edEditors').addEventListener('click', openEditors);

  /* ───────────────────────── "Check all" ─────────────────────────
     A full pass over the database: re-reads every stored solution and
     compares each one's problem_hash against the problem as it stands in
     the quiz files right now.

     Why it has to read every ROW and not just the index: problem_hash
     lives on the row, and the index deliberately carries only status and
     timestamps so startup stays one small request. The rows come in ONE
     request (the same "export" the JSON backup button uses), not one per
     problem, and everything after that is compared locally. Still heavy
     (every body and figure), which is why this is a button rather than
     something that runs by itself.

     It also rebuilds serverIndex from those rows, so it doubles as the
     answer to "did my collaborator publish anything since I opened this?" */
  let checking = false;
  let rebuilding = false;                // a figure rebuild is running (Check all waits)
  let confirming = false;                // "Still correct" is saving
  // Problems with a save or publish on its way (doSave); their buttons stay
  // off until it finishes, so it can't be sent twice.
  const savingKeys = new Set();

  function closeCheckReport() {
    const box = $('edCheck');
    box.hidden = true;
    box.textContent = '';
  }

  // id: open that version of the problem (one of several), not the usual one.
  function checkRow(parent, p, why, stale, id) {
    const b = document.createElement('button');
    b.className = 'ed-check-row' + (stale ? ' stale' : '');
    const name = document.createElement('span');
    name.textContent = `Q${p.quiz} | ${p.id}`;
    const w = document.createElement('span');
    w.className = 'why';
    w.textContent = why;
    b.append(name, w);
    b.addEventListener('click', () => {
      if (id != null) openVersion(p.key, id); else select(p.key);
      if (mqNarrow.matches) setSidebar(false, false);
    });
    parent.appendChild(b);
  }

  // Always leaves the button usable again, whatever happens inside.
  async function runCheckAll() {
    if (checking || rebuilding) return;
    try {
      await runCheckAllInner();
    } catch (e) {
      const box = $('edCheck');
      box.hidden = false;
      box.textContent = '';
      const err = document.createElement('div');
      err.className = 'ed-check-empty';
      err.textContent = 'The check stopped: ' + ((e && e.message) || e);
      box.appendChild(err);
    } finally {
      checking = false;
      $('edCheckAll').textContent = 'Check all';
      $('edCheckAll').disabled = rebuilding;
      if (cur) refreshState();
    }
  }

  async function runCheckAllInner() {
    checking = true;
    const btn = $('edCheckAll');
    const box = $('edCheck');
    btn.textContent = 'Checking…';
    btn.disabled = true;
    box.hidden = false;
    box.textContent = '';
    const progress = document.createElement('div');
    progress.className = 'ed-check-empty';
    progress.textContent = 'Reading the database…';
    box.appendChild(progress);
    // A progress bar while the database is read: an estimate from how many
    // solutions there are and how long the last read took per solution
    // (eases towards 70% and waits there), then the real count while each
    // one is checked (70% to 100%).
    const READ_KEY = P + '-editor-read-ms';
    const rowsNow = Math.max(1, Object.values(serverRows || {}).reduce((n, list) => n + list.length, 0));
    let perRow = 25, base = 700;
    try { const r = JSON.parse(localStorage.getItem(READ_KEY) || 'null'); if (r && r.rows > 0 && r.ms > 0) { perRow = r.ms / r.rows; base = 0; } } catch (e) { /* defaults */ }
    const est = Math.max(800, base + perRow * rowsNow);
    const bar = document.createElement('div'); bar.className = 'edx-progress';
    const fill = document.createElement('i'); bar.appendChild(fill);
    const eta = document.createElement('div'); eta.className = 'edx-progress-eta';
    box.append(bar, eta);
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const t = (performance.now() - t0) / est;
      fill.style.width = (70 * (1 - Math.exp(-2.3 * t))).toFixed(1) + '%';
      const left = Math.max(0, Math.round((est - (performance.now() - t0)) / 1000));
      eta.textContent = left > 0 ? `About ${left} s left | ${rowsNow} solution${rowsNow === 1 ? '' : 's'}` : 'Almost there…';
      raf = requestAnimationFrame(tick);
    };
    tick();

    // rows: the one solution per problem this editor works on (its own,
    // else the default); allRows: every version, for the link previews,
    // which reviewers and full editors keep up for everyone.
    let rows, allRows;
    try {
      allRows = (await SolutionStore.exportRows()).rows;
      rows = {};
      const rank = (r) => (r.owner_id != null && r.owner_id === editorId ? 2 : r.is_default ? 1 : 0);
      allRows.forEach((r) => {
        const had = rows[r.problem_key];
        if (!had || rank(r) > rank(had) || (rank(r) === rank(had) && Date.parse(r.updated_at) > Date.parse(had.updated_at))) rows[r.problem_key] = r;
      });
    } catch (e) {
      cancelAnimationFrame(raf);
      box.textContent = '';
      const err = document.createElement('div');
      err.className = 'ed-check-empty';
      err.textContent = (e && e.auth) ? 'Your access key was not accepted.' : 'Could not reach the database.';
      box.appendChild(err);
      btn.textContent = 'Check all'; btn.disabled = false; checking = false;
      return;
    }

    // Same entries SolutionStore.index() would have given: one per problem,
    // the solution this editor works on there. (Other people's versions
    // are theirs to check; the versions strip is refreshed alongside.)
    serverIndex = {};
    Object.keys(rows).forEach((k) => { serverIndex[k] = entryOf(rows[k]); });
    SolutionStore.index().then((idx) => {
      setServerRows(idx.rows);
      if (cur) renderVersions();
    }).catch(() => {});

    const keys = Object.keys(serverIndex);
    const stale = [], orphan = [], unsaved = [], oldFigs = [], noCard = [];
    cancelAnimationFrame(raf);
    try { localStorage.setItem(READ_KEY, JSON.stringify({ ms: Math.round(performance.now() - t0), rows: Math.max(1, allRows.length) })); } catch (e) { /* ignore */ }
    progress.textContent = `Checking ${allRows.length} solution${allRows.length === 1 ? '' : 's'}…`;
    eta.textContent = '';
    fill.style.width = '70%';
    await figBuildReady;

    let doneN = 0;
    for (const key of keys) {
      fill.style.width = (70 + 30 * (++doneN) / keys.length).toFixed(1) + '%';
      if (doneN % 20 === 0) await new Promise((r) => requestAnimationFrame(r));   // let the bar move
      const p = byKey.get(key);
      if (!p) {
        // A row whose problem is no longer in the quiz files at all — e.g.
        // deleted outright rather than retired. Worth seeing, never silently.
        orphan.push({ key, status: serverIndex[key].status });
        continue;
      }
      const row = rows[key];
      // problemHashOf needs crypto.subtle (https:// or localhost); without it
      // the comparison is skipped rather than stopping the whole check.
      let hashNow = null;
      try { hashNow = await problemHashOf(p); } catch (e) { /* plain http:// */ }
      if (row.problem_hash && hashNow && row.problem_hash !== hashNow) {
        stale.push({ p, status: row.status });
      }
      if (figureBuildState(row) === 'older') oldFigs.push({ p, status: row.status });
      if (row.status === 'published' && !shareCardCurrent(serverIndex[key]) && canMakeCard(row)) noCard.push({ p, row });
      if (key === (cur && cur.key) && (!curRow || curRow.id === row.id)) {   // keep the open problem in step
        curRow = row;
        curStale = row.problem_hash ? stale.some((s) => s.p.key === key) : null;
        refreshState();
      }
    }

    // Every other published version's link preview, for reviewers and full
    // editors: missing, drawn from an older version or design, or showing
    // the wrong name since the default or the credit changed.
    if (editorLevel >= 3) {
      allRows.forEach((r) => {
        const p = byKey.get(r.problem_key);
        if (!p || r.status !== 'published' || rows[r.problem_key] === r) return;
        if (!shareCardCurrent(entryOf(r))) noCard.push({ p, row: r });
      });
    }

    // Every list by set, then problem number (P2 before P100); the rows come
    // in the order of their text.
    const byNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true });
    [stale, oldFigs, noCard].forEach((list) => list.sort((a, b) => byNumber(a.p.key, b.p.key)));
    orphan.sort((a, b) => byNumber(a.key, b.key));

    // Solutions, not problems: a problem can have several people's.
    const known = allRows.filter((r) => byKey.has(r.problem_key));
    const published = known.filter((r) => r.status === 'published');
    const publishedFor = new Set(published.map((r) => r.problem_key)).size;

    // Local-only work: typed in this browser, never saved anywhere.
    problems.forEach((p) => { if (!serverIndex[p.key] && hasContent(drafts[p.key])) unsaved.push(p); });

    renderList();                                // dots now reflect the fresh index
    if (cur) markItem(cur.key);

    // ── report ──
    box.textContent = '';
    const head = document.createElement('div');
    head.className = 'ed-check-head';
    const ht = document.createElement('span'); ht.textContent = 'Check';
    const close = document.createElement('button');
    close.className = 'ed-check-close'; close.textContent = '✕'; close.title = 'Hide';
    close.addEventListener('click', closeCheckReport);
    head.append(ht, close);
    box.appendChild(head);

    const counts = document.createElement('div');
    counts.className = 'ed-check-counts';
    const addCount = (cls, text) => {
      const s = document.createElement('span');
      s.className = 'ed-check-count ' + cls;
      s.textContent = text;
      counts.appendChild(s);
    };
    addCount('pub', `${published.length} published`);
    if (publishedFor !== published.length) addCount('draft', `for ${publishedFor} problems`);
    addCount('draft', `${known.length - published.length} draft`);
    if (stale.length) addCount('stale', `${stale.length} out of date`);
    if (oldFigs.length) addCount('stale', `${oldFigs.length} old figure${oldFigs.length === 1 ? '' : 's'}`);
    if (noCard.length) addCount('stale', `${noCard.length} without link preview`);
    if (unsaved.length) addCount('local', `${unsaved.length} unsaved here`);
    box.appendChild(counts);

    if (stale.length) {
      const g = document.createElement('div');
      g.className = 'ed-check-group';
      g.textContent = 'Problem changed since written';
      box.appendChild(g);
      stale.forEach(({ p, status }) => checkRow(box, p, status === 'published' ? 'published' : 'draft', true));
    }
    if (oldFigs.length) {
      const g = document.createElement('div');
      g.className = 'ed-check-group';
      g.textContent = 'Figure not built with the current setup';
      box.appendChild(g);
      oldFigs.forEach(({ p, status }) => checkRow(box, p, status === 'published' ? 'published' : 'draft', true));
      const rb = document.createElement('button');
      rb.className = 'ed-abtn ed-check-rebuild';
      rb.textContent = `Rebuild ${oldFigs.length} figure${oldFigs.length === 1 ? '' : 's'}`;
      rb.title = 'Recompile each figure from its saved TikZ with the current setup and save it back, keeping its status, text, captions and credit';
      const rn = document.createElement('div');
      rn.className = 'ed-check-note';
      rn.textContent = 'These figures were compiled under an earlier TikZ setup (packages, libraries, preamble or figure processing), or before setups were recorded, so readers may still see older output. Rebuild recompiles them from their saved TikZ and saves them back with the same status, text and credit.';
      rb.addEventListener('click', () => rebuildFigures(oldFigs, rb, rn));
      box.append(rb, rn);
    }
    if (noCard.length) {
      const g = document.createElement('div');
      g.className = 'ed-check-group';
      g.textContent = 'Link preview missing or out of date';
      box.appendChild(g);
      // Someone else's version names whose it is, and opens on that version.
      noCard.forEach(({ p, row }) => checkRow(box, p, (row.share ? 'out of date' : 'none')
        + (isOwnRow(row) ? '' : ` | @${row.author || 'someone'}`), true, row.id));
      const mb = document.createElement('button');
      mb.className = 'ed-abtn ed-check-rebuild';
      mb.textContent = `Make ${noCard.length} link preview${noCard.length === 1 ? '' : 's'}`;
      mb.title = 'Draw the picture a shared link to each of these solutions shows, and store it';
      const mn = document.createElement('div');
      mn.className = 'ed-check-note';
      mn.textContent = 'A shared link previews as a picture of the problem and its figure, made when the solution is published. These have none yet, one drawn from an earlier version, or one in an older card design. Their solutions are not changed.';
      mb.addEventListener('click', () => makeShareCards(noCard, mb, mn));
      box.append(mb, mn);
    }
    if (unsaved.length) {
      const g = document.createElement('div');
      g.className = 'ed-check-group';
      g.textContent = 'Only in this browser';
      box.appendChild(g);
      unsaved.forEach((p) => checkRow(box, p, 'not saved', false));
    }
    if (orphan.length) {
      const g = document.createElement('div');
      g.className = 'ed-check-group';
      g.textContent = 'No matching problem';
      box.appendChild(g);
      orphan.forEach((o) => {
        const b = document.createElement('div');
        b.className = 'ed-check-row stale';
        const n = document.createElement('span'); n.textContent = o.key;
        const w = document.createElement('span'); w.className = 'why'; w.textContent = o.status;
        b.append(n, w);
        box.appendChild(b);
      });
    }
    if (!stale.length && !unsaved.length && !orphan.length && !oldFigs.length && !noCard.length) {
      const ok = document.createElement('div');
      ok.className = 'ed-check-empty';
      ok.textContent = keys.length ? 'Everything matches its problem.' : 'No solutions stored yet.';
      box.appendChild(ok);
    }
    if (stale.length) {
      const note = document.createElement('div');
      note.className = 'ed-check-note';
      note.textContent = 'Out of date means the problem text, answer or units changed after the solution was saved. Open it, check the numbers, then save again to clear the flag.';
      box.appendChild(note);
    }

    btn.textContent = 'Check all';
    btn.disabled = false;
    checking = false;
  }

  $('edCheckAll').addEventListener('click', runCheckAll);

  // Rebuilds one stored row's figure: recompiles its saved TikZ under the
  // current setup (as a background job, so the live preview isn't held up)
  // and saves it back otherwise unchanged — same status, text, captions,
  // credit and problem_hash. Resolves 'rebuilt' or 'skipped' (already
  // current, or nothing to rebuild); throws with a readable message. Never
  // runs from an outdated editor window, and skips a figure whose step
  // count changed rather than shifting its captions onto the wrong steps.
  async function rebuildRow(p) {
    if (await editorIsOutdated()) {
      const err = new Error('a newer editor version is out; reload first (drafts are kept)');
      err.outdated = true;
      throw err;
    }
    const row = await SolutionStore.get(p.key);
    if (figureBuildState(row) !== 'older') return 'skipped';
    const src = row.figure.tikz;
    const steps = detectSteps(src);
    const stored = row.figure.steps || [];
    if (steps.n !== stored.length) {
      throw new Error(`its step count changed (${stored.length} saved, ${steps.n} now); open it, check the captions, then publish`);
    }
    const res = await compileFigure(src, steps, null, true, true);
    if (!res || res.error) throw new Error(res && res.step ? `TeX error in step ${res.step}` : 'TeX could not compile it');
    const figure = Object.assign({}, row.figure, {
      steps: res.svgs.map((svg, k) => ({ svg, caption: (stored[k] && stored[k].caption) || '' })),
      build: figBuild,
    });
    // A published one is published again, so its link preview is redrawn
    // with the rebuilt figure, as on any publish (if that fails, it is
    // listed by the next Check all).
    let share = null;
    if (row.status === 'published') {
      try { share = await drawShareCard(p, { figure, solution: row.solution }, cardByFor(row)); } catch (e) { /* see above */ }
    }
    const saved = await SolutionStore.save(p.key, {
      solution: row.solution, figure, status: row.status, problem_hash: row.problem_hash, author: row.author, share,
    }, row.updated_at, { id: row.id });
    noteRow(saved);
    if (cur && cur.key === p.key) { curRow = saved; refreshState(); }
    return 'rebuilt';
  }
  const rebuildError = (e) => (e && e.conflict) ? 'saved by someone else meanwhile' : ((e && e.message) || String(e));

  // While a rebuild runs, Check all is disabled (it would clear the report
  // holding the rebuild's progress) and so is the other rebuild button.
  function setRebuilding(on) {
    rebuilding = on;
    $('edCheckAll').disabled = on || checking;
    if (cur) refreshState();
    if (!on && rebuildWaiting.length) rebuildWaiting.shift()();
  }

  // The Check report's two jobs (figures, link previews) take turns: a
  // rebuilt figure changes the solution its preview is drawn from. A second
  // one tapped meanwhile says so and starts by itself when the first ends.
  const rebuildWaiting = [];
  async function rebuildTurn(btn, note) {
    btn.disabled = true;
    if (!rebuilding) { setRebuilding(true); return; }   // taken at once: the other may be tapped next
    const label = btn.textContent, text = note.textContent;
    btn.textContent = 'Waiting its turn…';
    note.textContent = 'The other job is still running. This one starts by itself right after it, so you can leave it.';
    await new Promise((go) => rebuildWaiting.push(go));
    setRebuilding(true);
    btn.textContent = label;
    note.textContent = text;
  }

  // "Rebuild N figures" in the Check report.
  async function rebuildFigures(list, btn, note) {
    if (checking) return;
    await rebuildTurn(btn, note);
    let rebuilt = 0;
    const failed = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const { p } = list[i];
        btn.textContent = `Rebuilding ${i + 1} / ${list.length}…`;
        try {
          if (await rebuildRow(p) === 'rebuilt') rebuilt++;
        } catch (e) {
          failed.push(`Q${p.quiz} | ${p.id}: ${rebuildError(e)}`);
          if (e && e.outdated) break;                 // every later one would fail the same way
        }
      }
    } finally {
      setRebuilding(false);
    }
    btn.textContent = failed.length ? `Rebuilt ${rebuilt} | ${failed.length} failed` : `Rebuilt ${rebuilt}`;
    note.textContent = failed.length
      ? 'Not rebuilt: ' + failed.join('; ') + '.'
      : 'Done. Readers now see the rebuilt figures.';
    renderList();
    if (cur) markItem(cur.key);
  }

  // "Rebuild figure" next to the state panel's "Figure setup" row: the same
  // rebuild for the open problem, from its stored version (unsaved changes
  // in this window stay as they are).
  $('edStBuildBtn').addEventListener('click', async () => {
    if (!cur || rebuilding || checking) return;
    const p = cur;
    const btn = $('edStBuildBtn');
    setRebuilding(true);
    btn.textContent = 'Rebuilding…';
    try {
      const r = await rebuildRow(p);
      toast(r === 'rebuilt' ? 'Figure rebuilt.' : 'Nothing to rebuild.', r === 'rebuilt' ? 'ok' : '');
    } catch (e) {
      toast('Not rebuilt: ' + rebuildError(e), 'err');
    } finally {
      btn.textContent = 'Rebuild figure';
      setRebuilding(false);
    }
  });

  // "✓ Still correct" (state panel, This solution): the problem was edited
  // after this solution was saved; the editor checked it and it still
  // holds. Saves the stored version back as it is, with the problem's
  // current hash, so it is no longer flagged (no need to type a space and
  // publish). Same status, text, figure and credit; a published one gets
  // its link preview redrawn, as on any publish. Unsaved changes in this
  // window are left alone.
  $('edStConfirmBtn').addEventListener('click', async () => {
    if (!cur || !curRow || confirming || rebuilding) return;
    const p = cur, key = p.key, row = curRow;
    const btn = $('edStConfirmBtn');
    confirming = true;
    btn.textContent = 'Saving…';
    refreshState();
    try {
      const problem_hash = await problemHashOf(p);
      let share = null;
      if (row.status === 'published') {
        try { share = await drawShareCard(p, { figure: row.figure, solution: row.solution }, cardByFor(row)); } catch (e) { /* Check all lists it */ }
      }
      const saved = await SolutionStore.save(key, {
        solution: row.solution, figure: row.figure, status: row.status, problem_hash, author: row.author, share,
      }, row.updated_at, { id: row.id });
      noteRow(saved);
      if (cur && cur.key === key) { curRow = saved; curStale = false; }
      markItem(key);
      setMsg('Marked as checked: it is no longer flagged.', 'ok');
    } catch (e) {
      setMsg(e && e.conflict ? 'Someone saved this solution meanwhile. Check state, read it again, then mark it.'
        : e && e.auth ? 'Your access key was not accepted. Tap your @name at the top to sign out and enter it again.'
          : 'Could not save: ' + ((e && e.message) || e), 'err');
    } finally {
      confirming = false;
      btn.textContent = 'Still correct';
      if (cur) refreshState();
    }
  });

  /* ───────────────────────── link previews ─────────────────────────
     A shared solution link (/s/<key>, answered by
     cloudflare/functions/s/[[key]].ts) previews as a picture of the problem
     and its figure — or the start of the solution when there is none —
     drawn here by editor/share-card.js. Publishing draws it first and sends
     it with the save, so the solution and its picture are stored together
     (doSave). Check all lists the published solutions whose picture is
     missing, was drawn from an older version, or from an older card
     design, with a button to make them all (share-card action). */
  let cardQueue = Promise.resolve();

  // `for` and updated_at are compared as instants: the server writes `for`
  // as 2026-…Z while Postgres returns updated_at as 2026-…+00:00.
  //
  // Whose name a solution's card shows: nobody on its problem's default,
  // the credited author on any other version ("Solution by @name" under
  // the brand). A card drawn before the default or the credit changed no
  // longer fits, so it counts as out of date. Cards from before bylines
  // have no `by`, which is right for a default.
  const cardByFor = (row) => (row && !row.is_default && row.author) || null;
  const shareCardCurrent = (entry) => !!(entry && entry.share && entry.share.for
    && Date.parse(entry.share.for) === Date.parse(entry.updated_at) && entry.share.design === ShareCard.DESIGN
    && (entry.share.by || null) === cardByFor(entry));
  const shareOf = (row) => (row && row.share ? { for: row.share.for, design: row.share.design, by: row.share.by || null } : null);
  // May draw this solution's card (solutions-admin's share-card rule).
  const canMakeCard = (row) => isOwnRow(row) ? editorLevel >= 2 : editorLevel >= 3;

  // The picture and link text for problem `p` with `content` ({ figure,
  // solution }, saved or about to be): { image, title, description,
  // design, by }. by: whose name it shows (cardByFor). One at a time:
  // every card is typeset by the same MathJax, in the same off-screen spot.
  function drawShareCard(p, content, by) {
    const job = cardQueue.then(async () => {
      const host = document.createElement('div');
      host.className = 'ed-card-host';
      document.body.appendChild(host);
      try {
        const label = `Q${p.quiz} ${p.pos ? 'P' + p.pos : p.id}`;
        const card = await ShareCard.build(host, {
          brand: BRAND_NAME, course: COURSE_CODE_DISPLAY, label, condition: p.text,
          steps: (content.figure && content.figure.steps) || [], solution: content.solution, by,
        });
        const image = await ShareCard.toJpeg(card);
        return Object.assign({ image, design: ShareCard.DESIGN, by: by || null },
          ShareCard.linkText({ app: APP_NAME, label, condition: p.text, by }));
      } finally {
        host.remove();
      }
    });
    cardQueue = job.catch(() => {});
    return job;
  }

  // Draws and stores the picture for `row`, a row already published.
  async function makeShareCard(p, row) {
    return storeShareCard(p, row, await drawShareCard(p, row, cardByFor(row)));
  }
  // Uploads a drawn card for `row` and records it here.
  async function storeShareCard(p, row, card) {
    const share = await SolutionStore.shareCard(p.key, Object.assign({ for: row.updated_at }, card), row.id);
    const e = (serverRows[p.key] || []).find((x) => x.id === row.id);
    if (e) e.share = shareOf({ share });
    if (serverIndex[p.key] && serverIndex[p.key].id === row.id) serverIndex[p.key].share = shareOf({ share });
    if (cur && cur.key === p.key && curRow && curRow.id === row.id && curRow.updated_at === row.updated_at) curRow.share = share;
    return share;
  }

  /* After the default moved (Make default, or an unpublish or delete that
     promoted another version): the cards that now show the wrong name are
     redrawn straight away — the old default gains "Solution by @name",
     the new one loses it. rows: the problem's full rows as they are now.
     Ones this editor may not redraw (someone else's, below level 3) wait
     for a reviewer's Check all. */
  async function refreshCards(key, rows) {
    const p = byKey.get(key);
    if (!p || SolutionStore.isMock) return;
    const due = rows.filter((r) => r.status === 'published' && r.share && !shareCardCurrent(entryOf(r)) && canMakeCard(r));
    // Drawn one after another (the queue), each uploading as soon as it is
    // drawn, alongside the next one's drawing.
    await Promise.all(due.map((r) => makeShareCard(p, r).catch((e) =>
      toast(`Q${p.quiz} | ${p.id}: a link preview could not be redrawn (${(e && e.message) || e}). Check all can make it later.`, 'err'))));
  }

  // "Make N link previews" in the Check report. Reads each row again, so
  // the picture is drawn from what is stored now.
  //
  // A pipeline, since only the drawing has to wait its turn: a card is
  // laid out in the page and typeset by its MathJax, which no worker can
  // do, so cards are drawn one at a time (drawShareCard's queue). Around
  // that, the next row is read while a card is drawn, and finished cards
  // upload in the background, CARD_UPLOADS at once, so the whole run takes
  // about as long as the drawing alone.
  const CARD_UPLOADS = 3;
  async function makeShareCards(list, btn, note) {
    if (checking) return;
    await rebuildTurn(btn, note);
    let made = 0, drawn = 0, stop = false;
    const failed = [];
    const fail = (p, e) => {
      failed.push(`Q${p.quiz} | ${p.id}: ${(e && e.message) || e}`);
      if (e && (e.auth || e.offline)) stop = true;   // every later one would fail the same way
    };
    const show = () => { btn.textContent = `Making ${Math.min(drawn + 1, list.length)} / ${list.length}… (${made} done)`; };
    // That version as stored now (read again, so the picture is drawn from
    // it and with its current name). Never rejects: an error comes back
    // as { e }, so a read started ahead can't go unhandled.
    const read = (i) => SolutionStore.get(list[i].p.key, list[i].row.id).then((row) => ({ row }), (e) => ({ e }));
    const uploads = new Set();
    try {
      let next = list.length ? read(0) : null;
      for (let i = 0; i < list.length && !stop; i++) {
        const { p } = list[i];
        const got = await next;
        next = i + 1 < list.length ? read(i + 1) : null;   // read ahead while this one is drawn
        show();
        if (got.e) { fail(p, got.e); continue; }
        const row = got.row;
        if (!row || row.status !== 'published') { drawn++; continue; }
        // Drawn meanwhile: a figure rebuilt before this job's turn came.
        if (shareCardCurrent(entryOf(row))) { drawn++; made++; continue; }
        let card;
        try { card = await drawShareCard(p, row, cardByFor(row)); }
        catch (e) { fail(p, e); drawn++; continue; }
        drawn++;
        const up = storeShareCard(p, row, card)
          .then(() => { made++; show(); }, (e) => fail(p, e))
          .finally(() => uploads.delete(up));
        uploads.add(up);
        if (uploads.size >= CARD_UPLOADS) await Promise.race(uploads);
      }
      await Promise.all(uploads);
    } finally {
      setRebuilding(false);
    }
    btn.textContent = failed.length ? `Made ${made} | ${failed.length} failed` : `Made ${made}`;
    note.textContent = failed.length ? 'Not made: ' + failed.join('; ') + '.' : 'Done. Shared links now preview these solutions.';
  }

  /* ───────────────────────── colour hint ─────────────────────────
     Shows the five figure colours as they will actually render, in every
     theme and in both night and day.

     The values are MEASURED, not hard-coded: presets live as CSS rules on
     body[data-theme=…] / body.light, and surface, border and muted are
     derived from bg and text, so the only way to get the real numbers is
     to ask the browser. Each theme is applied to <body> and read back in
     one synchronous pass, then the original is restored before the browser
     paints — so nothing flickers and the list can never drift out of step
     with css/style.css. */
  // svg: what an SVG figure writes for it (none = not available there).
  const FIG_COLORS = [
    { key: 'text',    label: 'text',      note: 'default | ctext', svg: '#000' },
    { key: 'accent',  label: 'c1',        note: 'accent 1',        svg: '#f00' },
    { key: 'accent2', label: 'c2',        note: 'accent 2',        svg: '#00f' },
    { key: 'bg',      label: 'c3',        note: 'cbg',             svg: null },
    { key: 'surface', label: 'c4',        note: 'csurface',        svg: '#eee' },
  ];
  // The list for the figure kind on screen, labelled the way that kind writes them.
  const figColorsFor = (kind) => kind === 'svg'
    ? FIG_COLORS.filter((c) => c.svg).map((c) => Object.assign({}, c, {
        label: c.svg, note: { text: 'text', accent: 'accent 1', accent2: 'accent 2', surface: 'surface' }[c.key] }))
    : FIG_COLORS;

  function measureThemes() {
    // Read once in a tiny hidden page by editor-rd.js (edxThemeCache): the
    // reading below restyles this whole page twelve times (about 2 s).
    if (window.edxThemeCache) return window.edxThemeCache;
    const body = document.body;
    // The redesign's themes are data-rd-theme on <html> (css/themes.css).
    if (window.RD_THEMES && window.applyRdTheme) {
      const root = document.documentElement;
      const prevRd = root.getAttribute('data-rd-theme') || 'default';
      const prevLightRd = body.classList.contains('light');
      const readRd = () => {
        const cs = getComputedStyle(body);
        const v = (n) => cs.getPropertyValue(n).trim();
        return { bg: v('--bg'), surface: v('--surface'), text: v('--text'),
                 accent: v('--accent'), accent2: v('--accent2'), border: v('--border') };
      };
      const outRd = window.RD_THEMES.map((t) => {
        const entry = { id: t.id, name: t.name };
        window.applyRdTheme(t.id);
        ['night', 'day'].forEach((mode) => { body.classList.toggle('light', mode === 'day'); entry[mode] = readRd(); });
        return entry;
      });
      window.applyRdTheme(prevRd);
      body.classList.toggle('light', prevLightRd);
      if (typeof updateOnColorVars === 'function') updateOnColorVars();
      return outRd;
    }
    const prevTheme = body.getAttribute('data-theme');
    const prevLight = body.classList.contains('light');
    const read = () => {
      const cs = getComputedStyle(body);
      const v = (n) => cs.getPropertyValue(n).trim();
      return { bg: v('--bg'), surface: v('--surface'), text: v('--text'),
               accent: v('--accent'), accent2: v('--accent2'), border: v('--border') };
    };

    const list = (typeof THEMES !== 'undefined' ? THEMES : [{ id: 'default', name: 'Default' }])
      .map((t) => ({ id: t.id, name: t.name }));
    list.push({ id: 'custom', name: 'Custom' });

    const out = [];
    list.forEach((t) => {
      const entry = { id: t.id, name: t.name };
      ['night', 'day'].forEach((mode) => {
        body.classList.toggle('light', mode === 'day');
        if (t.id === 'custom') {
          // Custom lives in inline style vars, applied per mode.
          body.removeAttribute('data-theme');
          if (typeof applyCustomForCurrentMode === 'function') applyCustomForCurrentMode();
        } else {
          if (typeof clearCustomVars === 'function') clearCustomVars();
          if (t.id === 'default') body.removeAttribute('data-theme');
          else body.setAttribute('data-theme', t.id);
        }
        entry[mode] = read();
      });
      out.push(entry);
    });

    // put everything back exactly as it was
    if (typeof clearCustomVars === 'function') clearCustomVars();
    body.classList.toggle('light', prevLight);
    if (prevTheme) body.setAttribute('data-theme', prevTheme);
    else body.removeAttribute('data-theme');
    if (!prevTheme && typeof getColorTheme === 'function' && getColorTheme() === 'custom'
        && typeof applyCustomForCurrentMode === 'function') applyCustomForCurrentMode();
    if (typeof updateOnColorVars === 'function') updateOnColorVars();
    return out;
  }

  /** The figure colours of one theme, as small squares. */
  function swatchRow(c, list) {
    const row = document.createElement('div');
    row.className = 'ed-cp-chips';
    // Same order as the list, so a column lines up across every theme.
    list.forEach((f) => {
      const sq = document.createElement('i');
      sq.style.background = c[f.key];
      sq.title = `${f.label} | ${c[f.key]}`;
      row.appendChild(sq);
    });
    return row;
  }

  let colorPop = null, colorPopAnchor = null;
  function closeColorPop() {
    if (!colorPop) return;
    document.removeEventListener('pointerdown', onColorPopOutside, true);
    document.removeEventListener('keydown', onColorPopKey, true);
    colorPop.remove();
    colorPop = colorPopAnchor = null;
  }
  function onColorPopOutside(e) {
    if (colorPop && !colorPop.contains(e.target) && !(colorPopAnchor && colorPopAnchor.contains(e.target))) closeColorPop();
  }
  function onColorPopKey(e) { if (e.key === 'Escape') closeColorPop(); }

  function openColorPop(anchor, kind) {
    if (colorPop) { closeColorPop(); return; }
    const data = measureThemes();
    const list = figColorsFor(kind);

    const pop = document.createElement('div');
    pop.className = 'ed-colorpop';

    const head = document.createElement('div');
    head.className = 'ed-cp-head';
    const ht = document.createElement('span'); ht.textContent = 'Figure colours in every theme';
    const close = document.createElement('button');
    close.className = 'ed-cp-close'; close.textContent = '✕'; close.title = 'Close';
    close.addEventListener('click', closeColorPop);
    head.append(ht, close);
    pop.appendChild(head);

    const sub = document.createElement('div');
    sub.className = 'ed-cp-sub';
    sub.append(document.createTextNode('A figure follows the reader\u2019s theme, so draw only with these. '));
    const code = document.createElement('code'); code.textContent = kind === 'svg' ? '#eee' : 'c3 / c4';
    sub.append(code, document.createTextNode(kind === 'svg' ? ' is the card background — useful as a fill under a label.'
      : ' are the backgrounds — useful as a fill under a label.'));
    pop.appendChild(sub);

    const cols = document.createElement('div');
    cols.className = 'ed-cp-cols';
    ['', '🌙 Night', '☀️ Day'].forEach((t) => {
      const c = document.createElement('div'); c.textContent = t; cols.appendChild(c);
    });
    pop.appendChild(cols);

    // The square order, named once at the top instead of on every row.
    const names = document.createElement('div');
    names.className = 'ed-cp-names';
    const spacer = document.createElement('div');
    names.appendChild(spacer);
    ['night', 'day'].forEach(() => {
      const strip = document.createElement('div');
      strip.className = 'ed-cp-chips labels';
      list.forEach((c) => {
        const l = document.createElement('span');
        l.textContent = c.label;
        strip.appendChild(l);
      });
      names.appendChild(strip);
    });
    pop.appendChild(names);

    data.forEach((t) => {
      const row = document.createElement('div');
      row.className = 'ed-cp-row';
      const name = document.createElement('div');
      name.className = 'ed-cp-name';
      const b = document.createElement('b'); b.textContent = t.name;
      name.appendChild(b);
      row.appendChild(name);
      ['night', 'day'].forEach((mode) => {
        const cell = document.createElement('div');
        cell.className = 'ed-cp-cell';
        cell.appendChild(swatchRow(t[mode], list));
        row.appendChild(cell);
      });
      pop.appendChild(row);
    });

    const legend = document.createElement('div');
    legend.className = 'ed-cp-legend';
    list.forEach((c) => {
      const s = document.createElement('span');
      const i = document.createElement('i');
      // the legend chips show the CURRENT theme, which is what the preview
      // on the right of the editor is using
      i.style.background = `var(--${c.key === 'text' ? 'text' : c.key})`;
      const t = document.createElement('span');
      t.textContent = `${c.label} | ${c.note}`;
      s.append(i, t);
      legend.appendChild(s);
    });
    pop.appendChild(legend);

    document.body.appendChild(pop);
    colorPop = pop; colorPopAnchor = anchor;

    // anchored under the button, nudged back inside the viewport
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    let left = Math.min(r.left, window.innerWidth - w - 8);
    pop.style.left = Math.max(8, left) + 'px';
    pop.style.top = Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8) + 'px';

    setTimeout(() => {
      document.addEventListener('pointerdown', onColorPopOutside, true);
      document.addEventListener('keydown', onColorPopKey, true);
    }, 0);
  }

  $('edColorHint').addEventListener('click', () => openColorPop($('edColorHint'), 'tikz'));
  $('edColorHintSvg').addEventListener('click', () => openColorPop($('edColorHintSvg'), 'svg'));

  /* ───────────────────────── sidebar ───────────────────────── */
  function setSidebar(open, persist) {
    document.body.classList.toggle('sb-closed', !open);
    if (persist) localStorage.setItem(LS.sb, open ? '1' : '0');
  }
  (function initSidebar() {
    const saved = localStorage.getItem(LS.sb);
    setSidebar(saved === null ? !mqNarrow.matches : saved === '1', false);
  })();
  $('sbToggle').addEventListener('click', () => setSidebar(document.body.classList.contains('sb-closed'), true));
  $('edScrim').addEventListener('click', () => setSidebar(false, true));

  /* ───────────────────────── split divider ───────────────────────── */
  const split = $('edSplit'), divider = $('edDivider');
  const isVertical = () => getComputedStyle(split).flexDirection === 'column';
  const clampPct = (v) => Math.min(80, Math.max(20, v));
  function setSplit(pct, persist) {
    pct = clampPct(pct);
    split.style.setProperty('--split', pct + '%');
    divider.setAttribute('aria-valuenow', String(Math.round(pct)));
    if (persist) localStorage.setItem(LS.split, String(pct));
    return pct;
  }
  (function initSplit() {
    const v = parseFloat(localStorage.getItem(LS.split));
    if (!isNaN(v)) setSplit(v, false);
  })();
  divider.addEventListener('pointerdown', (e) => {
    divider.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
    document.body.classList.toggle('vert', isVertical());
    e.preventDefault();
  });
  divider.addEventListener('pointermove', (e) => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    const r = split.getBoundingClientRect();
    const pct = isVertical() ? ((e.clientY - r.top) / r.height) * 100 : ((e.clientX - r.left) / r.width) * 100;
    setSplit(pct, false);
  });
  const endDrag = (e) => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    divider.releasePointerCapture(e.pointerId);
    document.body.classList.remove('dragging', 'vert');
    const v = parseFloat(split.style.getPropertyValue('--split'));
    if (!isNaN(v)) localStorage.setItem(LS.split, String(v));
  };
  divider.addEventListener('pointerup', endDrag);
  divider.addEventListener('pointercancel', endDrag);
  divider.addEventListener('dblclick', () => setSplit(50, true));
  divider.addEventListener('keydown', (e) => {
    const cur = parseFloat(split.style.getPropertyValue('--split')) || 50;
    const back = isVertical() ? 'ArrowUp' : 'ArrowLeft', fwd = isVertical() ? 'ArrowDown' : 'ArrowRight';
    if (e.key === back) { setSplit(cur - 2, true); e.preventDefault(); }
    else if (e.key === fwd) { setSplit(cur + 2, true); e.preventDefault(); }
  });

  /* ───────────────────────── problems (fetched live) ───────────────────────── */
  const BASE = location.origin;          // each course's editor reads its own site
  let problems = [];
  const byKey = new Map();

  async function loadQuiz(n) {
    try {
      const res = await fetch(`${BASE}/course/quizzes/quiz${n}.js?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const src = await res.text();
      const out = new Function(src + `;return {
        problems: typeof Quiz_${n}_Problems !== 'undefined' ? Quiz_${n}_Problems : [],
        retired:  typeof Quiz_${n}_Retired  !== 'undefined' ? Quiz_${n}_Retired  : [],
        gaps:     typeof Quiz_${n}_Gaps     !== 'undefined' ? Quiz_${n}_Gaps     : []
      };`)();
      return { n, problems: out.problems, retired: out.retired, gaps: out.gaps };
    } catch (e) { return null; }         // missing file, fallback HTML page, syntax error
  }

  async function loadAllProblems() {
    const quizzes = (await Promise.all([1, 2, 3, 4].map(loadQuiz))).filter((q) => q && q.problems.length);
    const mk = (q, p, pos, retired) => ({
      key: `q${q.n}_${p.id}`, quiz: q.n, pos, retired, id: p.id, topic: p.topic || '',
      text: p.text || '', answer: p.answer, units: p.units,
    });
    // Displayed numbers skip the quiz's gaps, as problemNumber() in quizzes.js does.
    const numbers = (q) => {
      const gaps = new Set(q.gaps);
      let n = 0;
      return q.problems.map(() => { do n++; while (gaps.has(n)); return n; });
    };
    return quizzes.flatMap((q) => [
      ...numbers(q).map((n, i) => mk(q, q.problems[i], n, false)),
      ...q.retired.map((p) => mk(q, p, null, true)),
    ]);
  }

  /* ───────────────────────── drafts (this browser only, for now) ───────────────────────── */
  let drafts = {};
  try { drafts = JSON.parse(localStorage.getItem(LS.drafts) || '{}') || {}; } catch (e) { drafts = {}; }
  let saveTimer = null;
  function persistDrafts() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushDrafts, 500);
  }
  let draftQuotaWarnedAt = 0;
  function flushDrafts() {
    clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.setItem(LS.drafts, JSON.stringify(drafts)); }
    catch (e) {
      // Storage full: drafts in this browser stop updating. Say so (at most
      // once a minute) rather than losing typed work without a word.
      if (Date.now() - draftQuotaWarnedAt > 60000) {
        draftQuotaWarnedAt = Date.now();
        toast('This browser’s storage is full, so drafts are not being kept here. Save to the database to keep your work.', 'err');
      }
    }
  }
  // The write above is debounced; without this, a reload or tab close within
  // half a second of typing would drop the last keystrokes.
  window.addEventListener('pagehide', flushDrafts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushDrafts(); });
  /* A draft: { kind, tikz, svgSrc, svgBox, captions, solution, scale }.
     kind is how the figure is written ('tikz' | 'svg'); each kind keeps its
     own text. Only the selected kind is compiled and shown to readers, but
     both texts are saved, so switching devices or loading from the database
     never loses the other one. Drafts from before SVG figures have no
     kind/svgSrc and read as TikZ. */
  const emptyDraft = () => ({ kind: 'tikz', tikz: '', svgSrc: '', svgBox: '', captions: [], solution: '', scale: 1 });
  const figKind = (d) => (d && d.kind === 'svg' ? 'svg' : 'tikz');
  const figSrc = (d) => (d ? (figKind(d) === 'svg' ? d.svgSrc : d.tikz) || '' : '');
  // What a figure's SVGs were made from: equal keys = the stored SVGs still fit.
  const figKey = (d) => {
    if (!figSrc(d).trim()) return '';
    return figKind(d) === 'svg' ? `svg\u0000${d.svgSrc}\u0000${svgfBoxString(d.svgBox)}` : `tikz\u0000${d.tikz}`;
  };
  const rowFigKey = (f) => figKey(f ? { kind: f.kind, tikz: f.tikz, svgSrc: f.svgSrc, svgBox: f.svgBox } : null);
  // Steps of the figure in a draft: { n, hasSteps, labels? } (labels name SVG layers).
  const detectFig = (d) => (figKind(d) === 'svg' ? svgfOutline(d.svgSrc || '') : detectSteps(d.tikz || ''));
  // Both figure texts, as saved: equal = nothing to save on the figure side.
  const figSources = (d) => JSON.stringify(d ? [figKey(d), d.tikz || '', d.svgSrc || '', svgfBoxString(d.svgBox)] : ['', '', '', '']);
  const anyFigSrc = (d) => !!(d && ((d.tikz || '').trim() || (d.svgSrc || '').trim()));
  const hasContent = (d) => !!(d && (anyFigSrc(d) || d.solution.trim() || (d.captions || []).some((c) => c && c.trim())));

  // What the server has: problem_key -> { status, updated_at } of the
  // solution this editor works on for that problem (its own, else the
  // default). Filled at boot by SolutionStore.index(), kept in step with
  // every save/remove.
  let serverIndex = {};

  /* Every solution of every problem (migration 013: one per author), as
     index entries: problem_key -> [entry], for the versions strip above
     the fields. */
  let serverRows = {};

  /* Which version each problem's window holds, and the unsaved text of
     the others, so the version tabs can be swapped freely without losing
     anything. Kept in this browser across reloads:
       shown  problem_key -> row id in the window (drafts[key]), or 'new'
              for "My version" (your own, not saved yet); absent = the
              server's pick, until it has loaded (your own, else the default).
       stash  "problem_key~id" -> the draft of a version you switched away
              from with unsaved changes; given back when you switch to it.
     Saved with the reload in mind: drafts[key] must always be known to
     belong to one version, or a reload could open another version with
     this text in it, and a save would put it there. */
  let versionState = { shown: {}, stash: {} };
  try {
    const v = JSON.parse(localStorage.getItem(LS.versions) || 'null');
    if (v && v.shown && v.stash) versionState = v;
  } catch (e) { /* unreadable: start clean */ }
  const persistVersions = () => {
    try { localStorage.setItem(LS.versions, JSON.stringify(versionState)); } catch (e) { /* full: memory only */ }
  };
  const chosenVersion = {
    get: (key) => versionState.shown[key],
    set: (key, v) => { if (v === undefined || v === null) delete versionState.shown[key]; else versionState.shown[key] = v; persistVersions(); },
    delete: (key) => { delete versionState.shown[key]; persistVersions(); },
  };
  const stashKey = (key, v) => `${key}~${v}`;
  const hasStash = (key, v) => !!versionState.stash[stashKey(key, v)];
  // Puts the window's unsaved changes aside for the version they belong to
  // (none: forgets an older copy, the stored version is what comes back).
  function stashWindow(key) {
    const v = curRow ? curRow.id : chosenVersion.get(key);
    if (v === undefined || v === null) return;
    if (isDirty(key)) versionState.stash[stashKey(key, v)] = drafts[key];
    else delete versionState.stash[stashKey(key, v)];
    persistVersions();
  }
  // The kept changes of version v, taken out of the stash; null when none.
  function takeStash(key, v) {
    const d = versionState.stash[stashKey(key, v)] || null;
    if (d) { delete versionState.stash[stashKey(key, v)]; persistVersions(); }
    return d;
  }
  const entryOf = (row) => ({
    id: row.id, problem_key: row.problem_key, status: row.status, is_default: !!row.is_default,
    owner_id: row.owner_id ?? null, owner: row.owner || null, author: row.author || null,
    saved_by: row.saved_by || null, created_at: row.created_at, updated_at: row.updated_at,
    share: shareOf(row),
    review: row.review ? { state: row.review.state, note: row.review.note || null, edit: !!row.review.edit,
      submitted_at: row.review.submitted_at || null, reviewed_by: row.review.reviewed_by || null } : null,
  });
  function setServerRows(rows) {
    serverRows = {};
    (rows || []).forEach((r) => { (serverRows[r.problem_key] ||= []).push(r); });
  }
  // The default first, then oldest first (the site's tab order).
  const versionOrder = (a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0)
    || Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id || 0) - (b.id || 0);
  // The sidebar dot of a problem stands for the solution this editor works
  // on there, as the server's own pick: your own, else the default, else
  // the most recently saved. Other people's versions don't colour it.
  function pickEntry(key) {
    const list = serverRows[key] || [];
    const pick = list.find((x) => x.owner_id != null && x.owner_id === editorId) || list.find((x) => x.is_default)
      || list.slice().sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
    if (pick) serverIndex[key] = pick; else delete serverIndex[key];
  }
  // A row was saved (or its credit/default changed): its entry, and the
  // problem's dot, follow.
  function noteRow(row) {
    if (!row || !row.problem_key) return;
    const key = row.problem_key;
    const list = (serverRows[key] ||= []);
    const e = entryOf(row);
    const i = list.findIndex((x) => x.id === e.id);
    if (i >= 0) list[i] = e; else list.push(e);
    // Only one default: a row that became it means the others aren't.
    if (e.is_default) list.forEach((x) => { if (x.id !== e.id) x.is_default = false; });
    list.sort(versionOrder);
    pickEntry(key);
  }
  // A row is gone: the problem's dot falls back to what is left.
  function dropRow(key, id) {
    const list = (serverRows[key] || []).filter((x) => x.id !== id);
    if (list.length) serverRows[key] = list; else delete serverRows[key];
    pickEntry(key);
  }
  // Reads every version of one problem again: an unpublish or delete can
  // move the default to another solution (migration 013's triggers),
  // which no single saved row tells.
  async function refreshVersions(key) {
    try {
      const rows = await SolutionStore.list(key);
      if (SolutionStore.isMock) return;
      serverRows[key] = rows.map(entryOf).sort(versionOrder);
      if (!rows.length) delete serverRows[key];
      pickEntry(key);
      if (curRow && cur && cur.key === key) {
        const now = rows.find((r) => r.id === curRow.id);
        if (now) curRow.is_default = !!now.is_default;
      }
      markItem(key);
      if (cur && cur.key === key) { refreshState(); renderVersions(); }
      refreshCards(key, rows);
    } catch (e) { /* the strip just stays as it was */ }
  }
  const isOwnRow = (row) => !row || (row.owner_id != null && row.owner_id === editorId);
  // What the server will accept for the solution open now (solutions-admin.ts).
  const canEditRow = (row) => isOwnRow(row) ? editorLevel >= 1 : editorLevel >= 3;
  // The window shows a version this editor can't change (someone else's
  // below level 3, or anything at level 0): its fields are read-only, so
  // nothing can be typed that could never be saved. Text can still be
  // selected and copied.
  const fieldsLocked = () => !!cur && !canEditRow(curRow);
  function applyFieldLock() {
    const lock = fieldsLocked();
    [tikzEl, svgEl, svgBoxEl, solEl].forEach((el) => { el.readOnly = lock; });
    scaleEl.disabled = lock;
    document.querySelectorAll('#edCaps input, .ed-lc input.ed-input').forEach((el) => { el.readOnly = lock; });
    document.querySelectorAll('.ed-segbtn').forEach((b) => { b.disabled = lock; });
    document.body.classList.toggle('ed-locked', lock);
  }
  // Which row a call about the open problem means.
  const curTarget = () => ({ id: curRow ? curRow.id : undefined, isNew: !curRow && !!cur && chosenVersion.get(cur.key) === 'new' });
  // The full row for the problem on screen (null = nothing stored yet), plus
  // the compiled SVGs of the figure currently in the preview.
  let curRow = null;
  let curStale = null;         // true when the problem changed after the row was saved
  let curSvgs = [];
  let curSvgKey = '';          // figKey() of what those SVGs were made from
  let cur = null;
  const draft = () => (drafts[cur.key] ||= emptyDraft());

  /* ───────────────────────── sidebar list ───────────────────────── */
  // Quizzes whose problem list is expanded. Memory only on purpose: every
  // page load starts with just the quiz headers, and an expanded quiz stays
  // expanded until the page is reloaded.
  const openQuizzes = new Set();
  function setQuizOpen(quiz, open) {
    if (open) openQuizzes.add(quiz); else openQuizzes.delete(quiz);
    const box = $('edList');
    const h = box.querySelector(`.ed-group[data-quiz="${quiz}"]`);
    if (h) h.setAttribute('aria-expanded', String(open));
    box.querySelectorAll(`.ed-item[data-quiz="${quiz}"]`).forEach((el) => { el.hidden = !open; });
  }
  // Marks the header of the quiz holding the open problem, so it can be
  // found while that quiz is collapsed.
  function markActiveGroup() {
    document.querySelectorAll('#edList .ed-group').forEach((h) => {
      h.classList.toggle('has-active', !!cur && +h.dataset.quiz === cur.quiz);
    });
  }

  // Filters, memory only like the expanded quizzes, and one at a time: the
  // funnel hides problems with nothing on them (no dot); "Others" shows only
  // problems with someone else's solution, whether or not you have one there
  // too. Quizzes left with none go too.
  let onlyTouched = false;
  let onlyOthers = false;
  function setListFilter(touched, others) {
    onlyTouched = touched;
    onlyOthers = others;
    $('edFilter').setAttribute('aria-pressed', String(touched));
    $('edOthers').setAttribute('aria-pressed', String(others));
    $('edList').classList.toggle('only-touched', touched);
    $('edList').classList.toggle('only-others', others);
  }
  $('edFilter').addEventListener('click', () => setListFilter(!onlyTouched, false));
  $('edOthers').addEventListener('click', () => setListFilter(false, !onlyOthers));
  // A saved solution by someone else; yours there don't matter.
  const othersOnly = (key) => (serverRows[key] || []).some((e) => !isOwnRow(e));

  /* "Mine": the dots, the filter above and Alt+N count only YOUR
     solutions (and what you typed in your own version), so a problem that
     has only someone else's still counts as open work — for writing
     alternatives. Off, a dot stands for the version you work on there:
     yours, else the default. Kept in this browser. */
  let mineOnly = localStorage.getItem(LS.mine) === '1';
  // The entry a problem's dot stands for: yours only, or the usual pick.
  const dotEntry = (key) => (mineOnly
    ? (serverRows[key] || []).find((e) => e.owner_id != null && e.owner_id === editorId) || null
    : serverIndex[key] || null);
  // Whether the window's text (drafts[key]) belongs to your own version.
  function windowIsMine(key) {
    const v = chosenVersion.get(key);
    if (v === 'new') return true;
    const e = v === undefined ? serverIndex[key] : (serverRows[key] || []).find((x) => x.id === v);
    return !e || isOwnRow(e);
  }
  const localCounts = (key) => !mineOnly || windowIsMine(key);
  function setMineOnly(on) {
    mineOnly = on;
    localStorage.setItem(LS.mine, on ? '1' : '0');
    $('edMine').setAttribute('aria-pressed', String(on));
    renderList();
    if (cur) markItem(cur.key);
  }
  $('edMine').setAttribute('aria-pressed', String(mineOnly));
  $('edMine').addEventListener('click', () => setMineOnly(!mineOnly));
  // A quiz header is "empty" when none of its problems has a dot. Re-run
  // whenever a dot can appear or vanish (list render, markItem).
  function markEmptyGroups() {
    const box = $('edList');
    box.querySelectorAll('.ed-group').forEach((h) => {
      const any = box.querySelector(`.ed-item.has[data-quiz="${h.dataset.quiz}"]`);
      h.classList.toggle('empty', !any);
      h.classList.toggle('no-others', !box.querySelector(`.ed-item.others[data-quiz="${h.dataset.quiz}"]`));
    });
  }

  function renderList() {
    const box = $('edList');
    box.textContent = '';
    const counts = {};
    problems.forEach((p) => { counts[p.quiz] = (counts[p.quiz] || 0) + 1; });
    let lastQ = 0;
    const frag = document.createDocumentFragment();
    problems.forEach((p) => {
      if (p.quiz !== lastQ) {
        lastQ = p.quiz;
        const quiz = p.quiz;
        const h = document.createElement('button');
        h.className = 'ed-group' + (cur && cur.quiz === quiz ? ' has-active' : '');
        h.dataset.quiz = String(quiz);
        h.setAttribute('aria-expanded', String(openQuizzes.has(quiz)));
        const a = document.createElement('span');
        const caret = document.createElement('i'); caret.className = 'ed-group-caret'; caret.textContent = '▸';
        a.append(caret, document.createTextNode(`Q${quiz}`));
        const b = document.createElement('span'); b.textContent = String(counts[quiz]);
        h.append(a, b);
        h.addEventListener('click', () => setQuizOpen(quiz, !openQuizzes.has(quiz)));
        frag.appendChild(h);
      }
      const btn = document.createElement('button');
      btn.className = 'ed-item' + (p.retired ? ' retired' : '') + itemClasses(p.key);
      btn.dataset.key = p.key;
      btn.dataset.quiz = String(p.quiz);
      btn.hidden = !openQuizzes.has(p.quiz);
      // Shown position first (what the quiz page calls it), permanent key on
      // the right; the quiz itself is in the group header.
      const l = document.createElement('span'); l.textContent = p.retired ? 'DEL' : `#${p.pos}`;
      const dot = document.createElement('i'); dot.className = 'dot';
      // Tooltip follows the colour: green = published, amber = saved draft,
      // grey = typed here only. (It used to say "Has a draft" on all three.)
      const st = dotEntry(p.key);
      const whose = mineOnly ? 'Yours: ' : '';
      dot.title = st ? whose + (st.status === 'published' ? 'Published' : st.status === 'review' ? 'Waiting for review' : 'Saved as draft')
                     : whose + 'Unsaved — only in this browser';
      const r = document.createElement('span'); r.className = 'pid'; r.textContent = p.id;
      btn.append(l, dot, r);
      btn.addEventListener('click', () => { select(p.key); if (mqNarrow.matches) setSidebar(false, false); });
      frag.appendChild(btn);
    });
    box.appendChild(frag);
    markEmptyGroups();
  }
  // "has" = there is something to show a dot for; colour = server status;
  // "dirty" = the window differs from what the server has.
  // With "Mine" on, only your own solution and your own version's text count.
  function itemClasses(key) {
    const srv = dotEntry(key);
    const local = localCounts(key) && hasContent(drafts[key]);
    let c = (srv || local) ? ' has' : '';
    if (srv) c += srv.status === 'published' ? ' st-pub' : ' st-draft';
    if (isDirty(key) && localCounts(key)) c += ' dirty';
    if (othersOnly(key)) c += ' others';
    return c;
  }
  function markItem(key) {
    key = key || (cur && cur.key);
    if (!key) return;
    const it = $('edList').querySelector(`.ed-item[data-key="${CSS.escape(key)}"]`);
    if (!it) return;
    const p = byKey.get(key);
    it.className = 'ed-item' + (p && p.retired ? ' retired' : '') + itemClasses(key) + (cur && cur.key === key ? ' active' : '');
    markEmptyGroups();
  }

  /* ───────────────────────── problem panel (hidable) ───────────────────────── */
  // Starts closed, and closes again whenever another problem is opened
  // (see select()), so the page opens on the figure and solution fields.
  function setProbOpen(open) {
    document.body.classList.toggle('prob-closed', !open);
    $('edProbToggle').setAttribute('aria-expanded', String(open));
  }
  setProbOpen(false);
  $('edProbToggle').addEventListener('click', () => setProbOpen(document.body.classList.contains('prob-closed')));

  /* ───────────────────────── figure fields (hidable) ─────────────────────────
     For problems that need no figure: hides the TikZ box, the captions and
     the figure preview. A view setting only — nothing is saved or erased.
     Every problem opens with them hidden unless it already has a figure
     (see loadIntoFields); the button opens them to start one. */
  function setFigOpen(open) {
    document.body.classList.toggle('fig-closed', !open);
    $('edFigToggle').textContent = open ? 'Hide figure' : 'Show figure';
    $('edFigToggle').setAttribute('aria-pressed', String(!open));
    // A figure that compiled while hidden couldn't be measured; crop it now.
    const steps = open && $('edStage').querySelector('.fig-steps');
    if (steps) figCropToContent(steps);
  }
  setFigOpen(true);
  $('edFigToggle').addEventListener('click', () => setFigOpen(document.body.classList.contains('fig-closed')));

  /* Full preview: the solution on screen, saved or not, on the practice
     site's real Solution screen, so it looks exactly as readers will see it,
     credited to the signed-in editor and dated now. The site is loaded as
     /?solutionPreview=1 in an overlay over the editor (an iframe, rebuilt on
     each open); once it starts it asks for the solution
     ('solution-preview-request') and gets it back by postMessage — nothing
     is written to storage, so a large figure can't fill localStorage (which
     the drafts share) and two editor tabs can't swap each other's preview.
     The site's own "Close preview" button or Escape end it. */
  let previewData = null;                // what the open overlay shows
  // Earlier versions handed the preview over in localStorage and never
  // removed it; clear what may be left so it stops taking up space.
  try { localStorage.removeItem(P + '-solution-preview'); } catch (e) { /* ignore */ }
  function openFullPreview() {
    if (!cur) return;
    const pl = payloadOf(cur.key);
    if (pl.figure.steps.some((s) => !s.svg)) {
      toast('The figure is still compiling. Try again in a moment.', 'err');
      return;
    }
    const me = editorName && (editorsCache || []).find((ed) => ed.name === editorName);
    const data = {
      problem_key: cur.key,
      solution: pl.solution || '',
      figure: pl.figure,
      author: editorName,
      author_link: (me && me.link) || null,
      updated_at: new Date().toISOString(),
    };
    previewData = data;
    showPreviewOverlay();
  }

  function showPreviewOverlay() {
    closePreviewOverlay();
    const ov = document.createElement('div');
    ov.className = 'ed-preview';
    ov.id = 'edPreview';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Full preview');
    // The overlay fades in with "Loading preview…" while the site starts up
    // inside the frame (landing screen, then the switch to the Solution
    // screen). The frame stays invisible until BOTH the fade-in has finished
    // and the site says the solution is drawn ('solution-preview-ready'),
    // then fades in itself — so nothing flickers past or appears
    // mid-animation. A fallback reveals it after 10 s regardless.
    const wait = document.createElement('div');
    wait.className = 'ed-preview-wait';
    wait.textContent = 'Loading preview…';
    const frame = document.createElement('iframe');
    frame.className = 'ed-preview-frame';
    frame.title = `Full preview | ${cur.key}`;
    frame.src = '/?solutionPreview=1';
    ov.append(wait, frame);
    document.body.appendChild(ov);
    previewState = { faded: false, ready: false };
    // Two frames so the starting opacity is painted before the transition.
    requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('shown')));
    previewFadeTimer = setTimeout(() => { previewState.faded = true; maybeRevealPreview(); }, PREVIEW_FADE_MS);
    previewRevealTimer = setTimeout(() => { previewState.faded = previewState.ready = true; maybeRevealPreview(); }, 10000);
  }
  const PREVIEW_FADE_MS = 260;          // keep in step with .ed-preview's transition
  let previewState = { faded: false, ready: false };
  let previewFadeTimer = null, previewRevealTimer = null;
  function maybeRevealPreview() {
    const ov = $('edPreview');
    if (!ov || ov.classList.contains('ready') || !previewState.faded || !previewState.ready) return;
    clearTimeout(previewRevealTimer);
    ov.classList.add('ready');
    // Keyboard focus inside the preview, so Escape reaches the site there.
    const frame = ov.querySelector('iframe');
    try { frame.contentWindow.focus(); } catch (e) { /* ignore */ }
  }
  function revealPreviewOverlay() {
    previewState.ready = true;
    maybeRevealPreview();
  }
  function closePreviewOverlay() {
    clearTimeout(previewFadeTimer);
    clearTimeout(previewRevealTimer);
    const ov = $('edPreview');
    if (!ov) return;
    previewData = null;
    ov.id = '';                          // a new preview can open while this one fades out
    ov.classList.remove('shown');
    ov.style.pointerEvents = 'none';
    setTimeout(() => ov.remove(), PREVIEW_FADE_MS);
  }
  $('edFullPreview').addEventListener('click', openFullPreview);
  // The site inside asks to close (its Close button, Escape or logo).
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin || !e.data) return;
    if (e.data.type === 'solution-preview-request') {
      // Only the frame of the overlay that is open now gets the solution.
      const frame = $('edPreview') && $('edPreview').querySelector('iframe');
      if (frame && e.source === frame.contentWindow && previewData) {
        e.source.postMessage({ type: 'solution-preview-data', data: previewData }, window.location.origin);
      }
    } else if (e.data.type === 'solution-preview-ready') revealPreviewOverlay();
    else if (e.data.type === 'solution-preview-close') closePreviewOverlay();
    else if (e.data.type === 'solution-preview-failed') {
      closePreviewOverlay();
      toast('Could not open the preview.', 'err');
    }
  });
  // Escape while focus is in the editor page (not inside the preview).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('edPreview')) { e.stopPropagation(); closePreviewOverlay(); }
  }, true);

  function showProblem(p) {
    $('edProbKey').textContent = `Q${p.quiz} | ${p.id}`;
    // Problem text is the site's own trusted content (HTML + $math$), rendered exactly like on the site.
    $('edProbText').innerHTML = p.text;
    const ans = Array.isArray(p.answer) ? p.answer.join(' ; ') : (p.answer == null ? '—' : String(p.answer));
    const units = Array.isArray(p.units) && p.units.length ? ' ' + p.units.join(' | ') : '';
    const a = $('edProbAns');
    a.textContent = 'Accepted answer: ';
    const b = document.createElement('b'); b.textContent = ans + units;
    a.appendChild(b);
    renderMathIn($('edProbText'));
  }

  /* ───────────────────────── captions + step viewer ───────────────────────── */
  const tikzEl = $('edTikz'), solEl = $('edSol'), capsEl = $('edCaps');
  // The TikZ box can fold blocks (editor/highlight.js): its full text, folds put back.
  const tikzText = () => (tikzEl._edHl && tikzEl._edHl.text ? tikzEl._edHl.text() : tikzEl.value);
  const svgEl = $('edSvg'), svgBoxEl = $('edSvgBox');

  // Highest N in \onstep{N}, ignoring TeX comments; 1 when there are no steps.
  function detectSteps(src) {
    const clean = src.replace(/(^|[^\\])%.*$/gm, '$1');
    let n = 0;
    for (const m of clean.matchAll(/\\onstep\s*\{\s*(\d+)\s*\}/g)) n = Math.max(n, +m[1]);
    return { n: Math.min(Math.max(n, 1), MAX_STEPS), hasSteps: n > 0 };
  }

  let stepState = { n: 1, hasSteps: false }, viewStep = 1;

  function renderCaptions() {
    const d = draft();
    capsEl.textContent = '';
    // SVG figures name each step after its layer ("2 | Forces").
    capsEl.classList.toggle('named', !!stepState.labels);
    for (let i = 0; i < stepState.n; i++) {
      const row = document.createElement('label'); row.className = 'ed-cap';
      const tag = document.createElement('span');
      tag.textContent = stepState.labels ? stepState.labels[i] : stepState.hasSteps ? `Step ${i + 1}` : 'Caption';
      tag.title = tag.textContent;
      const inp = document.createElement('input');
      inp.className = 'ed-input'; inp.type = 'text'; inp.spellcheck = false;
      inp.placeholder = 'optional | $…$ allowed';
      inp.value = d.captions[i] || '';
      inp.readOnly = fieldsLocked();
      inp.addEventListener('input', () => { if (fieldsLocked()) { inp.value = d.captions[i] || ''; return; } d.captions[i] = inp.value; persistDrafts(); markItem(); refreshState(); renderCaption(); });
      row.append(tag, inp);
      capsEl.appendChild(row);
    }
  }

  function renderCaption() {
    const el = $('edCapShow');
    const t = cur ? (draft().captions[viewStep - 1] || '') : '';
    if (!t.trim()) { if (window.MathJax && MathJax.typesetClear) { try { MathJax.typesetClear([el]); } catch (e) {} } el.textContent = ''; return; }
    renderSolutionInto(el, figureCaptionText(t, viewStep === stepState.n));
  }

  function renderViewer() {
    const { n } = stepState;
    viewStep = Math.min(Math.max(viewStep, 1), n);
    $('edStepBadge').textContent = stepState.hasSteps ? `${n} step${n > 1 ? 's' : ''}` : 'static';
    $('edViewer').style.display = n > 1 ? '' : 'none';
    $('edPrev').disabled = viewStep <= 1;
    $('edNext').disabled = viewStep >= n;
    $('edStepNo').textContent = `Step ${viewStep} / ${n}`;
    // Kept between steps so the active dot slides wide (a redraw has no animation).
    const dots = $('edDots');
    if (dots.children.length !== n) { dots.textContent = ''; for (let i = 1; i <= n; i++) dots.appendChild(document.createElement('i')); }
    [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i + 1 === viewStep));
    $('edStage').querySelectorAll('.fig-step').forEach((el, i) => el.classList.toggle('on', i === viewStep - 1));
    renderCaption();
  }

  $('edPrev').addEventListener('click', () => { viewStep--; renderViewer(); });
  $('edNext').addEventListener('click', () => { viewStep++; renderViewer(); });
  document.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft'  && !$('edPrev').disabled) $('edPrev').click();
    if (e.key === 'ArrowRight' && !$('edNext').disabled) $('edNext').click();
  });

  /* ───────────────────────── TikZ compile (TikZJax, in the browser) ───────────────────────── */
  const stage = $('edStage'), statusEl = $('edStatus'), warnEl = $('edWarn');
  const logWrap = $('edLogWrap'), logEl = $('edLog');
  const svgCache = new Map();            // "k|tikz" -> normalized svg string
  let compileChain = Promise.resolve();  // TeX runs one at a time

  /* ── Figure build stamp + persistent compile cache ──
     figBuild identifies everything that shapes a compiled TikZ figure apart
     from its own source, and is worked out automatically from:
       • the packages, libraries and preamble in TZ (top of this file);
       • the SVG clean-up code: figNormalizeSvg and the helpers it uses
         (_figCanonColor, FIG_COLOR_ATTRS) in js/figure.js;
       • TikZJax's own scripts (TIKZJAX_FILES), read back as loaded;
       • FIG_BUILD_VERSION, bumped by hand only for what none of the above
         can see — TikZJax's TeX data (core.dump.gz, tex.wasm.gz, tex_files).
     It is used twice, the same way js/math-cache.js uses MATH_CACHE_SCHEMA:
       • in every persistent cache key below, so any of those changes simply
         misses the cache and recompiles — a fix to the clean-up code takes
         effect without anyone remembering to bump a number;
       • saved on each TikZ figure as figure.build, so figures published
         under another setup can be found ("Check all", the state panel)
         and rebuilt — readers only ever get the stored SVGs.
     If the TikZJax scripts can't be read, figBuild stays null ("unknown"):
     nothing is stamped or flagged and the persistent cache is skipped, so a
     guess is never recorded as the current setup.
     Note: js/figure.js is minified for deployment, so a local copy of the
     editor and the deployed one have different stamps. */
  const FIG_BUILD_VERSION = 1;
  const TIKZJAX_FILES = ['/vendor/tikzjax/tikzjax.js', '/vendor/tikzjax/run-tex.js'];
  let figBuild = null;                   // 16 hex chars once known
  const figBuildReady = Promise.all(TIKZJAX_FILES.map((url) =>
    fetch(url).then((r) => (r.ok ? r.text() : null)).catch(() => null)))
    .then((texts) => {
      if (texts.some((t) => !t)) return null;
      const normalizer = [
        typeof figNormalizeSvg === 'function' ? String(figNormalizeSvg) : '',
        typeof _figCanonColor === 'function' ? String(_figCanonColor) : '',
        typeof FIG_COLOR_ATTRS !== 'undefined' ? JSON.stringify(FIG_COLOR_ATTRS) : '',
      ];
      figBuild = hashText(JSON.stringify([FIG_BUILD_VERSION, TZ.packages, TZ.libraries, TZ.preamble,
        normalizer, texts.map(hashText)])).slice(0, 16);
      if (cur) refreshState();           // the "Figure setup" row waits for it
      return figBuild;
    })
    .catch(() => null);

  // Fast, dependency-free 106-bit text hash (two cyrb53 runs). Used for the
  // build stamp and cache keys instead of crypto.subtle, which only exists
  // on https:// and localhost: on a plain http:// address (a phone testing
  // over the local network) it is missing, and depending on it stopped
  // every figure from compiling.
  function hashText(str) {
    const run = (seed) => {
      let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
    };
    return run(1) + run(2);
  }

  // Compiled steps survive reloads in IndexedDB: reopening a problem, a
  // reload, or the manual's examples show the figure without running TeX.
  // Keyed by a hash of (build, step, steps flag, source); the newest
  // TIKZ_CACHE_MAX entries are kept. Any failure just means "not cached".
  const TIKZ_DB = P + '-tikz-cache', TIKZ_STORE = 'svgs', TIKZ_CACHE_MAX = 300;
  let tikzDbPromise = null;
  function tikzDb() {
    if (!tikzDbPromise) {
      tikzDbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(TIKZ_DB, 1);
          req.onupgradeneeded = () => req.result.createObjectStore(TIKZ_STORE).createIndex('at', 'at');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    }
    return tikzDbPromise;
  }
  // null while the build is unknown: the persistent cache is then skipped.
  async function tikzCacheId(k, hasSteps, src) {
    const build = await figBuildReady;
    return build ? hashText(`${build}|${k}|${hasSteps ? 1 : 0}|${src}`) : null;
  }
  async function tikzCacheGet(id) {
    const db = await tikzDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const st = db.transaction(TIKZ_STORE, 'readwrite').objectStore(TIKZ_STORE);
        const r = st.get(id);
        r.onsuccess = () => {
          const hit = r.result;
          if (hit) st.put({ svg: hit.svg, at: Date.now() }, id);   // most recently used
          resolve(hit ? hit.svg : null);
        };
        r.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  async function tikzCachePut(id, svg) {
    const db = await tikzDb();
    if (!db) return;
    try {
      const st = db.transaction(TIKZ_STORE, 'readwrite').objectStore(TIKZ_STORE);
      st.put({ svg, at: Date.now() }, id);
      const count = st.count();
      count.onsuccess = () => {
        let extra = count.result - TIKZ_CACHE_MAX;
        if (extra <= 0) return;
        const cur = st.index('at').openCursor();             // oldest first
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c || extra-- <= 0) return;
          c.delete();
          c.continue();
        };
      };
    } catch (e) { /* quota or private mode: just not cached */ }
  }
  let compileGen = 0;                    // bumped on every edit; stale runs stop early

  function setStatus(text, cls) { statusEl.textContent = text; statusEl.className = 'ed-status ' + (cls || ''); }
  function showWarn(html, isErr) {
    warnEl.hidden = !html;
    warnEl.className = 'ed-warn' + (isErr ? ' err' : '');
    warnEl.textContent = '';
    if (html) warnEl.append(...html);
  }
  function showLog(lines) {
    logWrap.hidden = !lines || !lines.length;
    logEl.textContent = (lines || []).join('\n');
  }

  function tikzScript(src, k) {
    const s = document.createElement('script');
    s.type = 'text/tikz';
    s.dataset.disableCache = 'true';
    s.dataset.showConsole = 'true';
    s.dataset.texPackages = JSON.stringify(TZ.packages);
    s.dataset.tikzLibraries = TZ.libraries;
    s.dataset.addToPreamble = TZ.preamble.join('') + `\\thestep=${k}`;
    s.textContent = src;
    return s;
  }

  // Compiles ONE step. Resolves {svg} or {error, log}. Never rejects.
  function compileOne(src, k) {
    return new Promise((resolve) => {
      // The script MUST already be inside the holder when the holder is
      // attached. Appending the holder first and the script second gives
      // TikZJax's MutationObserver two records that both match the same
      // script, so it processes it twice, loses track of the live loader,
      // and ends up firing its finished event on a detached SVG — the
      // compile then hangs forever. One append, one record, one run.
      const holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:1px;height:1px;overflow:hidden';
      const logs = [];
      const origLog = console.log;
      let done = false, timer = null;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        console.log = origLog;
        document.removeEventListener('tikzjax-load-finished', onOk);
        mo.disconnect();
        holder.remove();
        result.log = logs;
        resolve(result);
      };
      const onOk = (e) => {
        const svg = e.srcElement || e.target;
        if (svg && holder.contains(svg)) finish({ svg: svg.outerHTML });
      };
      // TikZJax replaces the <script> with an <img> when TeX fails
      const mo = new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) {
          if (n.nodeName === 'IMG') { finish({ error: true }); return; }
        }
      });
      console.log = function (...a) { logs.push(a.map(String).join(' ')); };
      document.addEventListener('tikzjax-load-finished', onOk);
      mo.observe(holder, { childList: true, subtree: true });
      timer = setTimeout(() => finish({ error: true, timeout: true }), 90000);
      holder.appendChild(tikzScript(src, k));
      document.body.appendChild(holder);
    });
  }

  // The line of the TikZ box a TeX error points at (1-based), or null.
  // TikZJax hands TeX one file: packages, libraries and our preamble
  // (TZ.preamble joined, then \thestep=k), "\begin{document}", a line
  // break, then the TikZ box unchanged — so TeX's "l.N" is line N minus the
  // line breaks in the preamble, minus one. Inside a multi-line argument
  // (\onstep{N}{…}) TeX reports the line the argument CLOSES on, often just
  // "}"; then the tokens TeX shows in its context lines are looked for
  // further up, so the button lands on the line that actually broke.
  function texErrorLine(logs, src) {
    const text = (logs || []).join('\n').split('\n');
    const i = text.findIndex((l) => l.startsWith('!'));
    if (i < 0) return null;
    let j = -1, n = 0;
    for (let x = i + 1; x < Math.min(text.length, i + 16); x++) {
      const m = /^l\.(\d+)/.exec(text[x]);
      if (m) { j = x; n = +m[1]; break; }
    }
    if (j < 0) return null;
    const lines = src.split('\n');
    const line = n - TZ.preamble.join('').split('\n').length;
    if (line < 1 || line > lines.length) return null;                  // in the preamble / past the end
    if (/^[\s{}]*$/.test(lines[line - 1])) {
      // Context lines come in pairs: the first ends where TeX stopped, the
      // indented second one holds the rest. TeX prints an argument's tokens
      // flattened onto one line, so the end of each first line is tried as
      // its last few tokens, longest first, down to the very last token —
      // the longest piece found on a single source line (looking upwards)
      // wins.
      const clues = text.slice(i + 1, j).filter((l) => l.trim() && !/^\s/.test(l)).reverse();
      for (const c of clues) {
        const toks = c.replace(/^<[^>]*>\s*/, '').replace(/^\.\.\./, '').trim().split(/\s+/).filter(Boolean);
        for (let k = Math.min(toks.length, 6); k >= 1; k--) {
          const piece = toks.slice(-k).join(' ');
          if (piece.length < 3 && !piece.startsWith('\\')) continue;    // too short to mean anything
          for (let x = line - 1; x >= 0 && x >= line - 120; x--) {
            if (lines[x].replace(/\s+/g, ' ').includes(piece)) return x + 1;
          }
        }
      }
    }
    return line;
  }

  // Pulls the first "! ..." error and its source line out of a TeX log.
  function texErrorSummary(logs) {
    const text = logs.join('\n').split('\n');
    const i = text.findIndex((l) => l.startsWith('!'));
    if (i < 0) return null;
    const msg = text[i].replace(/^!\s*/, '');
    const ctx = text.slice(i + 1, i + 6).find((l) => /^l\.\d+/.test(l));
    return { msg, ctx: ctx ? ctx.trim() : '' };
  }

  function clearStage(msg) {
    stage.className = 'ed-stage fig';
    stage.textContent = '';
    const sp = document.createElement('span'); sp.className = 'ed-empty'; sp.textContent = msg;
    stage.appendChild(sp);
  }

  function mountSteps(svgs) {
    stage.className = 'ed-stage fig has-fig';
    stage.textContent = '';
    const wrap = document.createElement('div'); wrap.className = 'fig-steps fig-sized';
    svgs.forEach((svg, i) => {
      const d = document.createElement('div'); d.className = 'fig-step';
      d.innerHTML = figSanitizeSvg(svg);
      wrap.appendChild(d);
    });
    stage.appendChild(wrap);
    figCropToContent(wrap);   // same crop the practice site applies
    applyScale();
    renderViewer();
  }

  // Display scale (figure.scale): only changes how big the stored SVGs are
  // drawn, so it never needs a recompile.
  const scaleEl = $('edScale');
  const draftScale = (d) => figScaleOf({ scale: d && d.scale });
  function applyScale() {
    if (cur) stage.style.setProperty('--fig-scale', String(draftScale(draft())));
  }
  // Sets this problem's scale; tidy: also rewrite the field ("0.8" -> "0.80").
  function setDraftScale(v, tidy) {
    if (!cur || !isFinite(v) || v <= 0) return;
    draft().scale = figScaleOf({ scale: v });
    if (tidy) scaleEl.value = draftScale(draft()).toFixed(2);
    persistDrafts(); markItem(); refreshState(); applyScale();
  }
  scaleEl.addEventListener('input', () => {
    if (!cur || fieldsLocked()) return;
    const v = parseFloat(scaleEl.value);
    if (!isFinite(v) || v <= 0) return;           // mid-typing ("0.", "")
    setDraftScale(v, false);
  });
  scaleEl.addEventListener('change', () => {       // tidy the field on blur/enter
    if (cur) scaleEl.value = draftScale(draft()).toFixed(2);
  });

  // gen null: never superseded by edits; quiet: leave the status line alone
  // (both for compiling a history version for the compare window).
  // Every TeX run goes through compileChain, one at a time. A job must
  // never leave the chain rejected — every later job would then never run
  // and all compiles would hang — so the chain only ever continues from a
  // settled promise, and each job turns its own exceptions into an error.
  function enqueueCompile(job) {
    const run = compileChain.then(job);
    compileChain = run.catch(() => {});
    return run;
  }
  function rememberSvg(key, svg) {
    svgCache.set(key, svg);
    if (svgCache.size > 60) svgCache.delete(svgCache.keys().next().value);
  }
  // One step: memory, then IndexedDB, then TeX. Resolves {svg, log} or
  // {error, log, timeout}, or {superseded} when beforeTex() returns false.
  async function buildStep(src, steps, k, beforeTex) {
    const key = `${k}|${steps.hasSteps ? 1 : 0}|${src}`;
    if (svgCache.has(key)) return { svg: svgCache.get(key) };
    const cacheId = await tikzCacheId(k, steps.hasSteps, src);
    const saved = cacheId ? await tikzCacheGet(cacheId) : null;
    if (saved) { rememberSvg(key, saved); return { svg: saved }; }
    if (beforeTex && beforeTex() === false) return { superseded: true };
    const r = await compileOne(src, k);
    if (r.error) return { error: true, log: r.log, timeout: r.timeout };
    let norm;
    try { norm = figNormalizeSvg(r.svg, `f${k}-`); }
    catch (e) { return { error: true, log: [String(e.message || e)] }; }
    rememberSvg(key, norm);
    if (cacheId) tikzCachePut(cacheId, norm);
    return { svg: norm, log: r.log };
  }

  // Resolves {svgs, ms, log}, {error, step, log, timeout}, or null when a
  // newer edit superseded it (gen). background (Rebuild): each step takes
  // its own place in the queue, so a preview compile asked for meanwhile
  // runs after the current step instead of after the whole figure.
  function compileFigure(src, steps, gen, quiet, background) {
    const superseded = () => gen !== null && gen !== compileGen;
    const fail = (k, e) => ({ error: true, step: k, log: [String((e && e.message) || e)] });
    if (background) {
      return (async () => {
        const t0 = performance.now();
        const out = [];
        let lastLog = [];
        for (let k = 1; k <= steps.n; k++) {
          let r;
          try { r = await enqueueCompile(() => buildStep(src, steps, k)); } catch (e) { return fail(k, e); }
          if (r.error) return { error: true, step: k, log: r.log, timeout: r.timeout };
          out.push(r.svg);
          if (r.log) lastLog = r.log;
        }
        return { svgs: out, ms: performance.now() - t0, log: lastLog };
      })();
    }
    return enqueueCompile(async () => {
      const t0 = performance.now();
      const out = [];
      let lastLog = [];
      for (let k = 1; k <= steps.n; k++) {
        if (superseded()) return null;                                   // superseded by a newer edit
        let r;
        try {
          r = await buildStep(src, steps, k, () => {
            if (superseded()) return false;                              // superseded while reading the cache
            if (steps.n > 1 && !quiet) setStatus(`compiling ${k}/${steps.n}…`, 'busy');
            return true;
          });
        } catch (e) { return fail(k, e); }
        if (r.superseded) return null;
        if (r.error) return { error: true, step: k, log: r.log, timeout: r.timeout };
        out.push(r.svg);
        if (r.log) lastLog = r.log;
      }
      return { svgs: out, ms: performance.now() - t0, log: lastLog };
    }).catch((e) => fail(0, e));
  }

  // The manual's live TikZ examples (editor/manual.js) compile through this
  // same queue, preamble and cache; quiet, so the status line is untouched.
  window.edCompileTikz = (src) => compileFigure(src, detectSteps(src), null, true);

  let compileTimer = null;
  function scheduleCompile() {
    clearTimeout(compileTimer);
    const gen = ++compileGen;
    if (cur && figKind(draft()) === 'svg') { scheduleSvgBuild(gen); return; }
    const src = tikzText();
    if (!src.trim()) { curSvgs = []; curSvgKey = ''; clearStage('No figure'); showWarn(null); showLog(null); setStatus('', ''); renderViewer(); refreshState(); return; }
    setStatus('typing…', '');
    compileTimer = setTimeout(async () => {
      if (gen !== compileGen) return;
      setStatus('compiling…', 'busy');
      const steps = stepState;
      const res = await compileFigure(src, steps, gen);
      if (!res || gen !== compileGen) return;
      if (res.error) {
        const sum = texErrorSummary(res.log || []);
        setStatus('error', 'err');
        const nodes = [];
        const b = document.createElement('b');
        b.textContent = res.timeout ? 'Compile timed out. ' : (steps.hasSteps ? `Step ${res.step}: ` : '');
        nodes.push(b);
        if (sum) {
          nodes.push(document.createTextNode(sum.msg));
          if (sum.ctx) { const c = document.createElement('div'); const code = document.createElement('code'); code.textContent = sum.ctx; c.appendChild(code); nodes.push(c); }
        } else if (!res.timeout) {
          nodes.push(document.createTextNode('TeX could not compile this figure.'));
        }
        // "Go to line N": scrolls the TikZ box there and flashes the line.
        const errLine = texErrorLine(res.log, src);
        if (errLine) {
          const go = document.createElement('button');
          go.type = 'button';
          go.className = 'ed-link ed-goto';
          go.textContent = `Go to line ${errLine}`;
          go.addEventListener('click', () => {
            setFigOpen(true);
            if (tikzEl._edHl && tikzEl._edHl.gotoLine) tikzEl._edHl.gotoLine(errLine);
          });
          const row = document.createElement('div');
          row.appendChild(go);
          nodes.push(row);
        }
        showWarn(nodes, true);
        showLog(res.log || []);
        // keep the last good figure on screen
        return;
      }
      showLog(null);
      curSvgs = res.svgs; curSvgKey = figKey({ kind: 'tikz', tikz: src });
      mountSteps(res.svgs);
      refreshState();
      setStatus(`ok | ${res.svgs.length} step${res.svgs.length > 1 ? 's' : ''} | ${(res.ms / 1000).toFixed(1)} s`, 'ok');
      const boxes = new Set(res.svgs.map(figViewBox));
      if (boxes.size > 1) {
        const b = document.createElement('b'); b.textContent = 'The figure changes size between steps. ';
        const t = document.createTextNode('Add a fixed box at the start, e.g. ');
        const code = document.createElement('code'); code.textContent = '\\useasboundingbox (0,0) rectangle (8,5);';
        showWarn([b, t, code, document.createTextNode(' (use the same numbers in every step).')], false);
      } else showWarn(null);
    }, 700);
  }

  /* SVG figures: no compiler, just editor/svg-figure.js — parsed, cleaned,
     split into steps by layer and boxed, in a few milliseconds. */
  function scheduleSvgBuild(gen) {
    const d = draft();
    const src = d.svgSrc || '';
    showLog(null);
    if (!src.trim()) { curSvgs = []; curSvgKey = ''; clearStage('No figure'); showWarn(null); setStatus('', ''); renderViewer(); refreshState(); return; }
    setStatus('typing…', '');
    compileTimer = setTimeout(async () => {
      if (gen !== compileGen) return;
      const key = figKey(d);
      let res;
      try { res = await svgfBuild(src, { box: d.svgBox }); }
      catch (e) { res = { error: String((e && e.message) || e) }; }
      if (gen !== compileGen) return;
      if (res.error) {
        setStatus('error', 'err');
        const b = document.createElement('b'); b.textContent = 'This SVG could not be read: ';
        showWarn([b, document.createTextNode(res.error)], true);
        return;
      }
      if (res.empty) {
        curSvgs = []; curSvgKey = '';
        clearStage('Nothing is drawn yet');
        setStatus('nothing drawn', 'err');
        showWarn(null); renderViewer(); refreshState();
        return;
      }
      curSvgs = res.svgs; curSvgKey = key;
      mountSteps(res.svgs);
      refreshState();
      const n = res.svgs.length;
      setStatus(`ok | ${n} step${n > 1 ? 's' : ''}${n > 1 ? ' | by layer' : ''}`, 'ok');
      showSvgWarnings(src, res.notes);
    }, 250);
  }

  // Notes from the build, plus colours that won't follow the reader's theme.
  function showSvgWarnings(src, notes) {
    const nodes = [];
    const fixed = svgfFixedColors(src);
    if (fixed.length) {
      const b = document.createElement('b');
      b.textContent = `${fixed.length} colour${fixed.length > 1 ? 's don’t' : ' doesn’t'} follow the theme: `;
      nodes.push(b);
      fixed.slice(0, 8).forEach((c) => {
        const chip = document.createElement('span'); chip.className = 'ed-colchip';
        const i = document.createElement('i'); i.style.background = c.css;
        chip.append(i, document.createTextNode(c.key));
        nodes.push(chip);
      });
      const go = document.createElement('button'); go.type = 'button'; go.className = 'ed-link'; go.textContent = 'Map them…';
      go.addEventListener('click', openLayers);
      nodes.push(go);
    }
    (notes || []).forEach((t) => { const div = document.createElement('div'); div.textContent = t; nodes.push(div); });
    showWarn(nodes.length ? nodes : null, false);
  }

  /* ───────────────────────── Layers & colours (SVG figures) ─────────────────────────
     A window over the editor showing the figure's structure: every layer
     and every element in it, the step each one appears at, and the colours
     that don't follow the theme yet. Each change is made to the SVG TEXT
     (svgfOp* in editor/svg-figure.js) through the browser's own edit
     command, so Ctrl+Z in the text box undoes it; the window then simply
     re-reads the text. Hovering a row highlights that element in the
     window's preview; the step buttons show the figure up to a step. */
  let lcBack = null;           // the open window's backdrop, or null
  let lcStep = 0;              // preview shows up to this step (0 = everything)
  let lcHover = null;          // panel indexes highlighted in the preview
  let lcGen = 0;               // stale preview builds stop early

  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const mkBtn = (cls, text, onClick) => {
    const b = mk('button', cls, text); b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  const mkSelect = (key, options, onChange) => {
    const s = mk('select', 'ed-lc-select');
    s.dataset.k = key;
    options.forEach(([v, t]) => s.append(new Option(t, v)));
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };

  // Replaces the whole SVG text as ONE undoable edit (falls back to a plain
  // assignment where execCommand is unavailable). Fires the input event,
  // which saves the draft and rebuilds the figure.
  function svgSetSource(text) {
    if (svgEl.value === text) return;
    if (fieldsLocked()) { toast('This version is read-only for you.', 'err'); return; }
    const back = document.activeElement;
    let ok = false;
    try {
      svgEl.focus({ preventScroll: true });
      svgEl.select();
      ok = document.execCommand('insertText', false, text);
    } catch (e) { ok = false; }
    if (!ok || svgEl.value !== text) { svgEl.value = text; svgEl.dispatchEvent(new Event('input')); }
    if (back && back !== svgEl && document.contains(back)) back.focus({ preventScroll: true });
  }

  // Undo / redo inside the window (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, and the
  // buttons at the bottom): the source before each change. Starts empty
  // every time the window opens; the text box keeps its own Ctrl+Z too.
  let lcUndo = [], lcRedo = [];
  function lcApply(op) {
    const src = svgEl.value;
    let out;
    try { out = op(src); }
    catch (e) { toast('Could not change the SVG: ' + ((e && e.message) || e), 'err'); return; }
    if (typeof out !== 'string' || out === src) { lcRender(); return; }
    lcUndo.push(src); lcRedo = [];
    svgSetSource(out);
    lcRender();
  }
  function lcHistory(back) {
    const from = back ? lcUndo : lcRedo, to = back ? lcRedo : lcUndo;
    if (!from.length) { toast(back ? 'Nothing to undo.' : 'Nothing to redo.'); return; }
    to.push(svgEl.value);
    svgSetSource(from.pop());
    lcRender();
  }

  function lcKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLayers(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = (e.key || '').toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    const t = e.target;
    // While typing (a layer name, a caption) the field's own undo applies.
    if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text'))) return;
    e.preventDefault(); e.stopPropagation();
    lcHistory(k === 'z' && !e.shiftKey);
  }
  function closeLayers() {
    if (!lcBack) return;
    lcBack.remove();
    lcBack = null; lcHover = null;
    lcGen++;
    document.removeEventListener('keydown', lcKey, true);
  }
  function openLayers() {
    if (!cur || figKind(draft()) !== 'svg' || lcBack) return;
    closeFloat(); closeColorPop();
    lcStep = 0; lcHover = null; lcUndo = []; lcRedo = [];
    const back = mk('div', 'ed-lc-back');
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeLayers(); });
    const box = mk('div', 'ed-lc');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'edLcTitle');
    back.appendChild(box);
    document.body.appendChild(back);
    lcBack = back;
    document.addEventListener('keydown', lcKey, true);
    lcRender();
    const x = box.querySelector('.ed-cp-close');
    if (x) x.focus({ preventScroll: true });
  }
  $('edLayersBtn').addEventListener('click', openLayers);

  // Highlight these elements in the preview while the pointer (or focus) is on node.
  function lcHoverable(node, idxs) {
    const on = () => { lcHover = idxs; lcPaint(); };
    const off = () => { lcHover = null; lcPaint(); };
    node.addEventListener('pointerenter', on);
    node.addEventListener('pointerleave', off);
    node.addEventListener('focusin', on);
    node.addEventListener('focusout', off);
  }

  function lcPaint() {
    if (!lcBack) return;
    const prev = lcBack.querySelector('.ed-lc-prev');
    if (prev) {
      const hl = !!(lcHover && lcHover.length);
      prev.classList.toggle('hl', hl);
      prev.querySelectorAll('[data-ed-i]').forEach((el) => el.classList.toggle('lc-on', hl && lcHover.includes(+el.getAttribute('data-ed-i'))));
      prev.querySelectorAll('[data-ed-gs]').forEach((el) => {
        el.style.visibility = lcStep && +el.getAttribute('data-ed-gs') > lcStep ? 'hidden' : '';
      });
    }
    lcBack.querySelectorAll('.ed-lc-stepbtn').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.step === lcStep)));
  }

  async function lcPreview(src, prev) {
    const gen = ++lcGen;
    let res = null;
    try { res = await svgfBuild(src, { box: draft().svgBox, preview: true }); } catch (e) { res = null; }
    if (gen !== lcGen || !lcBack || !prev.isConnected) return;
    prev.textContent = '';
    if (!res || res.empty || !res.svgs.length) { prev.append(mk('span', 'ed-empty', 'Nothing is drawn yet')); return; }
    prev.innerHTML = figSanitizeSvg(res.svgs[0]);
    figCropToContent(prev);
    lcPaint();
  }

  function lcRender() {
    if (!lcBack) return;
    const box = lcBack.firstChild;
    const src = svgEl.value;
    const m = svgfModel(src);
    if (lcStep > m.n) lcStep = 0;
    lcHover = null;
    const oldMain = box.querySelector('.ed-lc-main');
    const scroll = oldMain ? oldMain.scrollTop : 0;
    const act = document.activeElement;
    const focusKey = act && box.contains(act) ? act.dataset.k : null;
    const prevOld = box.querySelector('.ed-lc-prev');
    box.textContent = '';

    const head = mk('div', 'ed-lc-head');
    const title = mk('span', 'ed-lc-title', 'Layers & colours'); title.id = 'edLcTitle';
    const x = mkBtn('ed-cp-close', '✕', closeLayers); x.title = 'Close (Esc)';
    head.append(title, mk('span', 'ed-badge', `${m.n} step${m.n > 1 ? 's' : ''}`), x);

    const side = mk('div', 'ed-lc-side');
    // The old preview stays up until the new one is built, so it doesn't flash.
    const prev = prevOld || mk('div', 'ed-lc-prev fig');
    prev.className = 'ed-lc-prev fig';
    side.append(prev, lcStepStrip(m), lcCaptions());
    const main = mk('div', 'ed-lc-main');
    main.append(lcColors(m), lcLayers(m));
    const body = mk('div', 'ed-lc-body');
    body.append(side, main);
    const foot = mk('div', 'ed-lc-foot');
    const undo = mkBtn('ed-lc-ibtn', 'Undo', () => lcHistory(true));
    undo.disabled = !lcUndo.length; undo.title = 'Ctrl+Z'; undo.dataset.k = 'undo';
    const redo = mkBtn('ed-lc-ibtn', 'Redo', () => lcHistory(false));
    redo.disabled = !lcRedo.length; redo.title = 'Ctrl+Shift+Z'; redo.dataset.k = 'redo';
    foot.append(mk('span', null, 'Every change is written into the SVG text.'), undo, redo);
    box.append(head, body, foot);
    main.scrollTop = scroll;
    if (focusKey) {
      const f = box.querySelector(`[data-k="${CSS.escape(focusKey)}"]`);
      if (f) f.focus({ preventScroll: true });
    }
    lcPreview(src, prev);
  }

  function lcSetStep(k) {
    lcStep = k;
    lcPaint();
    const old = lcBack && lcBack.querySelector('.ed-lc-caps');
    if (old) old.replaceWith(lcCaptions());
  }

  /* Captions, under the preview: every step's (All), or the chosen step's
     with its rendering. The same draft captions as the Captions fields in
     the editor, which follow along. */
  function lcCaptions() {
    const d = draft();
    d.captions = d.captions || [];
    const st = detectFig(d);
    const n = st.n;
    const idxs = n === 1 ? [0] : lcStep ? [lcStep - 1] : Array.from({ length: n }, (_, i) => i);
    const w = mk('div', 'ed-lc-caps');
    w.append(mk('h4', null, n === 1 ? 'Caption' : lcStep ? `Caption | step ${lcStep}` : 'Captions'));
    idxs.forEach((i) => {
      const row = mk('label', 'ed-lc-cap');
      if (n > 1) row.append(mk('span', 'ed-lc-muted', st.labels ? st.labels[i] : `Step ${i + 1}`));
      const inp = mk('input', 'ed-input');
      inp.type = 'text'; inp.spellcheck = false; inp.placeholder = 'optional | $…$ allowed';
      inp.value = d.captions[i] || ''; inp.dataset.k = 'cap:' + i;
      row.append(inp);
      w.append(row);
      const view = idxs.length === 1 ? mk('div', 'sol-text ed-lc-capview') : null;
      if (view) w.append(view);
      let timer = null;
      const show = () => {
        if (!view || !view.isConnected) return;
        if (inp.value.trim()) renderSolutionInto(view, figureCaptionText(inp.value, i === n - 1)); else view.textContent = '';
      };
      inp.readOnly = fieldsLocked();
      inp.addEventListener('input', () => {
        if (fieldsLocked()) { inp.value = d.captions[i] || ''; return; }
        d.captions[i] = inp.value;
        persistDrafts(); markItem(); refreshState(); histMaybeAuto();
        const main = capsEl.querySelectorAll('input')[i];
        if (main) main.value = inp.value;
        renderCaption();
        clearTimeout(timer); timer = setTimeout(show, 200);
      });
      if (view) setTimeout(show, 0);             // typeset once it is in the page
    });
    if (n > 1 && !lcStep) w.append(mk('div', 'ed-lc-hint', 'Pick a step above to see its caption rendered.'));
    return w;
  }

  function lcStepStrip(m) {
    const w = mk('div', 'ed-lc-steps');
    if (m.n <= 1) {
      w.append(mk('span', 'ed-lc-hint', 'One step. Put elements in two or more layers to build the figure up step by step.'));
      return w;
    }
    w.append(mk('span', 'ed-lc-hint', 'Show up to step'));
    const all = mkBtn('ed-lc-stepbtn', 'All', () => lcSetStep(0));
    all.dataset.step = '0';
    w.append(all);
    for (let k = 1; k <= m.n; k++) {
      const b = mkBtn('ed-lc-stepbtn', String(k), () => lcSetStep(k));
      b.dataset.step = String(k);
      b.title = m.labels[k - 1] || '';
      w.append(b);
    }
    if (m.over) w.append(mk('div', 'ed-lc-hint warn', `More than ${MAX_STEPS} steps: the rest show at step ${MAX_STEPS}.`));
    return w;
  }

  function lcColors(m) {
    const sec = mk('section', 'ed-lc-sec');
    sec.append(mk('h4', null, 'Colours'));
    const { fixed, theme, mapped } = m.colors;
    if (theme.length) {
      const row = mk('div', 'ed-lc-chips');
      theme.forEach((t) => {
        const chip = mk('span', 'ed-colchip');
        const i = mk('i'); i.style.background = t.css;
        chip.append(i, document.createTextNode(`${t.label} ×${t.count}`));
        row.append(chip);
      });
      sec.append(row);
    }
    if (!fixed.length && !mapped.length) {
      sec.append(mk('div', 'ed-lc-hint ok', theme.length ? 'Every colour follows the theme.' : 'No colours set: everything is drawn in the text colour.'));
      return sec;
    }
    sec.append(fixed.length
      ? mk('div', 'ed-lc-hint', 'Fixed colours stay the same in every theme. Pick what each should become (it can be changed again later):')
      : mk('div', 'ed-lc-hint ok', 'Every colour follows the theme. Mapped colours can still be changed, or set back with Keep fixed:'));
    const opts = [['', 'Keep fixed'], ...SVGF_THEME.map((t) => [t.id, `${t.label} (${t.write})`])];
    // Mapped colours stay listed by their original value, set to what they
    // became, so a wrong pick is one more pick (or Keep fixed) away.
    [...fixed.map((c) => Object.assign({ theme: '' }, c)), ...mapped].forEach((c) => {
      const row = mk('div', 'ed-lc-color' + (c.theme ? ' mapped' : ''));
      const sw = mk('i', 'ed-lc-sw'); sw.style.background = c.css;
      row.append(sw, mk('span', 'ed-lc-colname', c.key), mk('span', 'ed-lc-muted', `×${c.count}`));
      if (c.theme) {
        const t = SVGF_THEME.find((x) => x.id === c.theme);
        const to = mk('i', 'ed-lc-sw'); to.style.background = t ? t.css : 'var(--bg)';
        row.append(mk('span', 'ed-lc-muted', '→'), to);
      }
      const sel = mkSelect('c:' + c.key + (c.theme ? ':m' : ''), opts, (v) => { if (v !== c.theme) lcApply((s) => svgfOpColor(s, c.key, v)); });
      sel.value = c.theme;
      row.append(sel);
      sec.append(row);
    });
    return sec;
  }

  function lcLayers(m) {
    const sec = mk('section', 'ed-lc-sec');
    const h = mk('h4', null, 'Layers');
    h.append(mk('small', null, ' | first = step 1, each adds to the one before'));
    sec.append(h);
    const total = m.layers.reduce((a, L) => a + (L.hidden ? 0 : L.n), 0);
    const targets = [['loose', 'Always shown'], ...m.layers.map((L) => [String(L.j), L.name]), ['new', '+ New layer']];

    if (m.loose.length || !m.layers.length) {
      const card = mk('div', 'ed-lc-layer loose');
      const hd = mk('div', 'ed-lc-lhead');
      hd.append(mk('b', 'ed-lc-lname', 'Always shown'),
        mk('span', 'ed-lc-muted', m.layers.length ? 'outside every layer | in every step' : 'no layers yet: add one, then move elements into it'));
      lcHoverable(hd, m.loose.map((it) => it.i));
      card.append(hd);
      m.loose.forEach((it) => card.append(lcItem(it, null, targets)));
      if (!m.loose.length) card.append(mk('div', 'ed-lc-empty', 'Nothing drawn yet.'));
      sec.append(card);
    }
    m.layers.forEach((L) => sec.append(lcLayer(L, m, targets, total)));
    const add = mkBtn('ed-abtn ed-lc-add', '+ New layer', () => lcApply(svgfOpNewLayer));
    add.dataset.k = 'add';
    sec.append(add);
    return sec;
  }

  function lcLayer(L, m, targets, total) {
    const card = mk('div', 'ed-lc-layer' + (L.hidden ? ' off' : ''));
    const hd = mk('div', 'ed-lc-lhead');
    const eye = mkBtn('ed-lc-ibtn', L.hidden ? 'Show' : 'Hide', () => lcApply((s) => svgfOpLayerHidden(s, L.j, !L.hidden)));
    eye.title = L.hidden ? 'This layer is left out of the figure. Bring it back.' : 'Leave this layer out of the figure';
    eye.dataset.k = 'h:' + L.j;
    const name = mk('input', 'ed-input ed-lc-name');
    name.value = L.name; name.spellcheck = false; name.dataset.k = 'n:' + L.j;
    name.setAttribute('aria-label', 'Layer name');
    name.addEventListener('change', () => lcApply((s) => svgfOpLayerRename(s, L.j, name.value)));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
    const badge = mk('span', 'ed-badge', L.hidden ? 'hidden' : L.n > 1 ? `steps ${L.start}–${L.start + L.n - 1}` : `step ${L.start}`);
    const stp = mk('span', 'ed-lc-stepper');
    const minus = mkBtn('ed-lc-ibtn', '−', () => lcApply((s) => svgfOpLayerSteps(s, L.j, L.n - 1)));
    minus.disabled = L.n <= 1; minus.title = 'One step fewer'; minus.dataset.k = 'sm:' + L.j;
    const plus = mkBtn('ed-lc-ibtn', '+', () => lcApply((s) => svgfOpLayerSteps(s, L.j, L.n + 1)));
    plus.disabled = L.n >= MAX_STEPS || (!L.hidden && total >= MAX_STEPS);
    plus.title = 'Split this layer into one more step, then pick when each element appears';
    plus.dataset.k = 'sp:' + L.j;
    stp.append(mk('span', 'ed-lc-muted', 'steps'), minus, mk('b', null, String(L.n)), plus);
    const up = mkBtn('ed-lc-ibtn', '↑', () => lcApply((s) => svgfOpLayerMove(s, L.j, -1)));
    up.disabled = L.j === 0; up.title = 'Earlier (also drawn underneath)'; up.dataset.k = 'u:' + L.j;
    const down = mkBtn('ed-lc-ibtn', '↓', () => lcApply((s) => svgfOpLayerMove(s, L.j, 1)));
    down.disabled = L.j === m.layers.length - 1; down.title = 'Later (also drawn on top)'; down.dataset.k = 'd:' + L.j;
    const del = mkBtn('ed-lc-ibtn danger', '✕', () => lcApply((s) => svgfOpLayerDelete(s, L.j)));
    del.title = L.items.length ? 'Delete this layer and everything in it (Ctrl+Z brings it back)' : 'Delete this empty layer';
    del.dataset.k = 'dl:' + L.j;
    hd.append(eye, name, badge, stp, up, down, del);
    lcHoverable(hd, L.items.map((it) => it.i));
    card.append(hd);
    L.items.forEach((it) => card.append(lcItem(it, L, targets)));
    if (!L.items.length) card.append(mk('div', 'ed-lc-empty', 'Empty: move elements here with “Move to”.'));
    return card;
  }

  function lcItem(it, L, targets) {
    const row = mk('div', 'ed-lc-item');
    const sws = mk('span', 'ed-lc-sws');
    it.swatches.forEach((c) => { const i = mk('i'); i.style.background = c; sws.append(i); });
    const what = mk('span', 'ed-lc-what');
    what.append(mk('b', null, it.tag));
    if (it.label) what.append(document.createTextNode(' ' + it.label));
    row.append(sws, what);
    if (L && L.n > 1) {
      const opts = [];
      for (let r = 1; r <= L.n; r++) opts.push([String(r), `step ${L.start + r - 1}`]);
      const s = mkSelect('s:' + it.i, opts, (v) => lcApply((src) => svgfOpItemStep(src, it.i, +v)));
      s.value = String(it.step);
      s.title = 'The step it appears at';
      row.append(s);
    }
    const here = L ? String(L.j) : 'loose';
    const mv = mkSelect('m:' + it.i, [['', 'Move to…'], ...targets.filter(([v]) => v !== here)], (v) => {
      if (v) lcApply((src) => svgfOpMove(src, it.i, v === 'loose' || v === 'new' ? v : +v));
    });
    mv.title = 'Move to another layer';
    const rm = mkBtn('ed-lc-ibtn danger', '✕', () => lcApply((src) => svgfOpDeleteItem(src, it.i)));
    rm.title = 'Delete this element (Ctrl+Z brings it back)'; rm.dataset.k = 'x:' + it.i;
    row.append(mv, rm);
    lcHoverable(row, [it.i]);
    return row;
  }

  /* ───────────────────────── solution preview ───────────────────────── */
  const solView = $('edSolView');
  let solTimer = null;
  function renderSolPreview() {
    const t = solEl.value;
    if (!t.trim()) {
      if (window.MathJax && MathJax.typesetClear) { try { MathJax.typesetClear([solView]); } catch (e) {} }
      solView.className = 'ed-solview sol-text';
      solView.textContent = '';
      const sp = document.createElement('span'); sp.className = 'ed-empty'; sp.textContent = 'Nothing to show yet';
      solView.appendChild(sp);
      return;
    }
    solView.className = 'ed-solview sol-text has';
    renderSolutionInto(solView, t);
  }

  /* ───────────────────────── inputs ───────────────────────── */
  // After the figure source changed (either kind): steps, captions, recompile.
  function figSourceChanged() {
    persistDrafts(); markItem(); refreshState(); histMaybeAuto();
    const next = detectFig(draft());
    const changed = next.n !== stepState.n || next.hasSteps !== stepState.hasSteps
      || JSON.stringify(next.labels || null) !== JSON.stringify(stepState.labels || null);
    stepState = next;
    if (changed) renderCaptions();
    renderViewer();
    scheduleCompile();
  }
  tikzEl.addEventListener('input', () => {
    if (!cur || fieldsLocked()) return;
    const t = tikzText();
    if (t === draft().tikz) return;      // folding / unfolding: same text
    draft().tikz = t;
    figSourceChanged();
  });
  svgEl.addEventListener('input', () => {
    if (!cur) return;
    if (fieldsLocked()) { svgEl.value = draft().svgSrc || ''; return; }
    draft().svgSrc = svgEl.value;
    figSourceChanged();
  });
  svgBoxEl.addEventListener('input', () => {
    if (!cur) return;
    if (fieldsLocked()) { svgBoxEl.value = draft().svgBox || ''; return; }
    draft().svgBox = svgBoxEl.value;
    figSourceChanged();
  });

  /* ── TikZ / SVG switch ──
     A view of which text is the figure. Both texts stay in the draft, so
     switching back and forth loses nothing; only the selected kind is
     saved (and a saved figure reopens in its kind). */
  function showFigKind(kind) {
    document.querySelectorAll('.ed-segbtn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
    $('edTikzPart').hidden = kind !== 'tikz';
    $('edSvgPart').hidden = kind !== 'svg';
  }
  function setFigKind(kind) {
    if (!cur || fieldsLocked()) return;
    const d = draft();
    if (figKind(d) === kind) return;
    d.kind = kind;
    showFigKind(kind);
    curSvgs = []; curSvgKey = '';
    showWarn(null); showLog(null);
    viewStep = 1;
    stepState = { n: -1 };                      // force the captions to redraw
    figSourceChanged();
  }
  document.querySelectorAll('.ed-segbtn').forEach((b) => b.addEventListener('click', () => setFigKind(b.dataset.kind)));
  solEl.addEventListener('input', () => {
    if (!cur) return;
    if (fieldsLocked()) { solEl.value = draft().solution; return; }
    draft().solution = solEl.value; persistDrafts(); markItem(); refreshState(); histMaybeAuto();
    clearTimeout(solTimer); solTimer = setTimeout(renderSolPreview, 200);
  });

  /* ───────────────────────── state panel ───────────────────────── */
  const stPill = $('edStatePill'), stMsg = $('edStMsg'), stNote = $('edStNote');

  // Same as the problem panel: closed by default and on every problem change.
  function setStateOpen(open) {
    document.body.classList.toggle('state-closed', !open);
    $('edStateToggle').setAttribute('aria-expanded', String(open));
  }
  setStateOpen(false);
  $('edStateToggle').addEventListener('click', () => setStateOpen(document.body.classList.contains('state-closed')));

  // Hash of the problem the solution was written against (text + accepted
  // answer), stored with the row so a solution can be flagged stale if the
  // problem is edited later. Same idea as js/math-cache.js's hashing.
  async function problemHashOf(p) {
    const src = `${p.text}\u0000${JSON.stringify(p.answer)}\u0000${JSON.stringify(p.units || [])}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  }

  // What would be sent to the server for the problem on screen.
  function payloadOf(key) {
    const d = drafts[key] || emptyDraft();
    const has = !!figSrc(d).trim();
    const n = has ? detectFig(d).n : 0;
    const steps = [];
    // Freshly compiled SVGs when the figure in the window is what was
    // compiled; otherwise the ones already stored (so re-saving a problem
    // whose figure was never touched doesn't need a recompile).
    const k = figKey(d);
    const stored = ((rowFigure(key) || {}).steps || []).map((s) => s.svg);
    const fresh = (key === (cur && cur.key) && k && curSvgKey === k) ? curSvgs : null;
    const svgs = fresh || ((rowFigure(key) && rowFigKey(rowFigure(key)) === k) ? stored : []);
    for (let i = 0; i < n; i++) {
      steps.push({ svg: svgs[i] || '', caption: ((d.captions || [])[i] || '').trim() });
    }
    // TikZ figures keep the shape rows always had (no kind field). The other
    // kind's text rides along when there is any; readers only use steps.
    const figure = { tikz: d.tikz || '', steps };
    if (figKind(d) === 'svg') figure.kind = 'svg';
    if (figKind(d) === 'svg' || (d.svgSrc || '').trim()) figure.svgSrc = d.svgSrc || '';
    if (svgfBoxString(d.svgBox)) figure.svgBox = svgfBoxString(d.svgBox);
    const scale = draftScale(d);
    if (has && scale !== 1) figure.scale = scale;
    // Build stamp (see figBuild): the current one only when these SVGs were
    // compiled under the current setup; reused stored SVGs keep theirs.
    if (has && figKind(d) !== 'svg' && steps.length) {
      const build = fresh ? figBuild : ((rowFigure(key) || {}).build || null);
      if (build) figure.build = build;
    }
    return { solution: d.solution, figure };
  }
  function rowFigure(key) {
    const r = (key === (cur && cur.key)) ? curRow : null;
    return r ? r.figure : null;
  }
  const sameAsRow = (key) => {
    const row = (key === (cur && cur.key)) ? curRow : null;
    if (!row) return false;
    const p = payloadOf(key);
    return p.solution === row.solution &&
           figSources(drafts[key]) === figSources(row.figure ? draftFromRow(row) : null) &&
           figScaleOf(p.figure) === figScaleOf(row.figure) &&
           // A stored figure may lack `steps` altogether (a row saved
           // outside the editor with figure: {}), which means none.
           JSON.stringify(p.figure.steps.map((s) => s.caption)) === JSON.stringify(((row.figure && row.figure.steps) || []).map((s) => s.caption));
  };
  function isDirty(key) {
    if (key !== (cur && cur.key)) return false;      // only the open problem is compared
    if (!curRow) return hasContent(drafts[key]);
    return !sameAsRow(key);
  }

  const fmtWhen = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? '—' : d.toLocaleString();
  };
  function setMsg(text, cls) {
    stMsg.textContent = text || ''; stMsg.className = 'ed-state-msg ' + (cls || '');
    // An outcome (done | failed) while the state panel is folded away would
    // go unseen there, e.g. "Already credited…" after Change credit in the
    // problem bar: it shows as a toast too.
    if (text && (cls === 'ok' || cls === 'err') && document.body.classList.contains('state-closed')) toast(text, cls);
  }
  function hideNote() { stNote.hidden = true; stNote.textContent = ''; }

  /* A confirmation that replaces the buttons' job: text + Confirm/Cancel.
     opts.more: further actions [{ label, run }] next to Confirm.
     opts.compare: () => the stored row (or a promise of it) this would
       replace; adds "Preview", which opens both versions side by side with
       the same actions at the bottom. */
  function askConfirm(text, confirmLabel, onYes, opts = {}) {
    stNote.hidden = false;
    stNote.textContent = '';
    const p = document.createElement('div'); p.textContent = text;
    const row = document.createElement('div'); row.className = 'ed-state-actions';
    const acts = [{ label: confirmLabel, run: onYes }, ...(opts.more || [])];
    acts.forEach((a) => {
      const b = mkBtn('ed-abtn danger', a.label, () => { hideNote(); a.run(); });
      row.append(b);
    });
    if (opts.compare) row.append(mkBtn('ed-abtn', 'Preview', () => openCompare(opts.compare, acts)));
    row.append(mkBtn('ed-abtn', 'Cancel', hideNote));
    stNote.append(p, row);
  }

  /* ───────────────────────── compare two versions ─────────────────────────
     This window (left) against a stored version (right): whose it is and
     when it was saved, then the figure with every step and its caption,
     then the solution, each section marked same / different. Opened from a
     confirmation's Preview; its actions are repeated at the bottom. */
  let cmpBack = null;
  function cmpKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCompare(); } }
  function closeCompare() {
    if (!cmpBack) return;
    cmpBack.remove(); cmpBack = null;
    document.removeEventListener('keydown', cmpKey, true);
  }

  // A version reduced to what the window shows and compares. steps: its
  // figure's SVGs with captions, or a promise of them (null = could not be
  // built) — history versions keep only source, so theirs is built on demand.
  function cmpVersion(d, steps) {
    const kind = figKind(d);
    const other = kind === 'svg' ? (d.tikz || '').trim() && 'TikZ' : (d.svgSrc || '').trim() && 'SVG';
    const n = figSrc(d).trim() ? detectFig(d).n : 0;
    const caps = Array.from({ length: n }, (_, i) => ((d.captions || [])[i] || '').trim());
    return {
      kind, other, n, steps, scale: draftScale(d), solution: d.solution || '',
      figSame: figSources(d) + JSON.stringify(caps) + draftScale(d),
    };
  }

  // The SVG steps of a draft that was never compiled (a history version).
  async function stepsForDraft(d) {
    if (!figSrc(d).trim()) return [];
    const caps = d.captions || [];
    let svgs = null;
    try {
      if (figKind(d) === 'svg') {
        const r = await svgfBuild(d.svgSrc, { box: d.svgBox });
        svgs = r.empty ? null : r.svgs;
      } else {
        const r = await compileFigure(d.tikz, detectSteps(d.tikz), null, true);
        svgs = r && !r.error ? r.svgs : null;
      }
    } catch (e) { svgs = null; }
    return svgs && svgs.map((svg, i) => ({ svg, caption: caps[i] || '' }));
  }

  // A stored row (or nothing stored) against this window.
  async function openCompare(getTheirs, acts) {
    if (!cur) return;
    const key = cur.key;
    let theirs;
    try { theirs = await getTheirs(); } catch (e) { toast('Could not read the saved version.', 'err'); return; }
    if (!cur || cur.key !== key) return;
    showCompare(theirs ? {
      d: draftFromRow(theirs),
      steps: (theirs.figure && theirs.figure.steps) || [],
      title: `${savedBy(theirs) ? '@' + savedBy(theirs) : 'Unknown editor'} | ${theirs.status === 'published' ? 'published' : 'draft'}`,
      sub: `saved ${fmtWhen(theirs.updated_at)} | ${fmtAgo(Date.parse(theirs.updated_at))}`,
    } : null, acts);
  }

  /* other: { d, steps, title, sub } — the right-hand version — or null for
     "nothing stored". acts: [{ label, run }] for the bottom of the window. */
  function showCompare(other, acts) {
    if (!cur) return;
    closeCompare();
    const key = cur.key;
    const mine = cmpVersion(drafts[key] || emptyDraft(), payloadOf(key).figure.steps);
    const their = other ? cmpVersion(other.d, other.steps) : null;

    const head = (title, sub) => {
      const c = mk('div', 'ed-cmp-head');
      c.append(mk('b', null, title), mk('span', null, sub));
      return c;
    };
    const section = (label, same) => {
      const s = mk('div', 'ed-cmp-sec');
      s.append(mk('span', null, label));
      if (same != null) s.append(mk('span', 'ed-cmp-diff ' + (same ? 'same' : 'differs'), same ? 'same' : 'different'));
      return s;
    };
    // Fills a figure cell; measuring and typesetting need it in the page,
    // which it is by the time a built figure arrives (and see the end).
    const fillFig = (cell, v, steps, live) => {
      cell.textContent = '';
      const n = Array.isArray(steps) ? steps.length : v.n;
      cell.append(mk('div', 'ed-cmp-meta', !v.n ? 'No figure'
        : `${v.kind === 'svg' ? 'SVG' : 'TikZ'} figure | ${n} step${n > 1 ? 's' : ''}${v.scale !== 1 ? ` | scale ${v.scale.toFixed(2)}` : ''}`));
      if (v.other) cell.append(mk('div', 'ed-cmp-meta', `Also kept, not shown: ${v.other} text`));
      if (!v.n) return;
      if (steps === undefined) { cell.append(mk('div', 'ed-cmp-meta', v.kind === 'svg' ? 'Building the figure…' : 'Compiling the figure (TeX)…')); return; }
      if (!steps) { cell.append(mk('div', 'ed-cmp-meta', 'This figure could not be built.')); return; }
      const box = mk('div', 'fig ed-cmp-fig');
      box.style.setProperty('--fig-scale', String(v.scale));
      const caps = [];
      steps.forEach((s, i) => {
        const st = mk('div', 'ed-cmp-step');
        if (n > 1) st.append(mk('div', 'ed-cmp-stepno', `Step ${i + 1}`));
        const holder = mk('div', 'fig-sized');
        if (s.svg) holder.innerHTML = figSanitizeSvg(s.svg);
        else holder.append(mk('span', 'ed-cmp-meta', 'not compiled yet'));
        st.append(holder);
        if ((s.caption || '').trim()) { const c = mk('div', 'sol-text ed-cmp-cap'); st.append(c); caps.push([c, figureCaptionText(s.caption, i === n - 1)]); }
        box.append(st);
      });
      cell.append(box);
      const finish = () => { figCropToContent(box); caps.forEach(([el, t]) => renderSolutionInto(el, t)); };
      if (live) finish(); else later.push(finish);
    };
    const later = [];                                   // run once the window is in the page
    const figCell = (v) => {
      const cell = mk('div', 'ed-cmp-cell');
      if (!v) { cell.append(mk('span', 'ed-cmp-meta', '—')); return cell; }
      if (v.steps && typeof v.steps.then === 'function') {
        fillFig(cell, v, undefined, false);
        v.steps.then((steps) => { if (cell.isConnected) fillFig(cell, v, steps, true); });
      } else fillFig(cell, v, v.steps || [], false);
      return cell;
    };
    const solCell = (v) => {
      const cell = mk('div', 'ed-cmp-cell');
      if (!v || !v.solution.trim()) { cell.append(mk('span', 'ed-cmp-meta', v ? 'No solution text' : '—')); return cell; }
      const t = mk('div', 'sol-text ed-cmp-sol');
      cell.append(t); later.push(() => renderSolutionInto(t, v.solution));
      return cell;
    };

    const back = mk('div', 'ed-lc-back');
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeCompare(); });
    const box = mk('div', 'ed-lc ed-cmp');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'edCmpTitle');
    const top = mk('div', 'ed-lc-head');
    const title = mk('span', 'ed-lc-title', `Compare versions | Q${cur.quiz} | ${cur.id}`); title.id = 'edCmpTitle';
    const x = mkBtn('ed-cp-close', '✕', closeCompare); x.title = 'Close (Esc)';
    top.append(title, x);

    const grid = mk('div', 'ed-cmp-grid');
    grid.append(
      head(`Yours${editorName ? ` | @${editorName}` : ''}`, 'this window | not saved'),
      other ? head(other.title, other.sub) : head('Database', 'nothing stored for this problem'),
      section('Figure', their ? mine.figSame === their.figSame : null), figCell(mine), figCell(their),
      section('Solution', their ? mine.solution === their.solution : null), solCell(mine), solCell(their),
    );

    const foot = mk('div', 'ed-cmp-foot');
    acts.forEach((a) => foot.append(mkBtn('ed-abtn danger', a.label, () => { closeCompare(); hideNote(); a.run(); })));
    foot.append(mkBtn('ed-abtn', 'Close', closeCompare));

    box.append(top, grid, foot);
    back.append(box);
    document.body.append(back);
    cmpBack = back;
    document.addEventListener('keydown', cmpKey, true);
    later.forEach((f) => f());
    x.focus({ preventScroll: true });
  }

  /* Saving over a stored version that isn't simply your own draft: the
     published one (replaced, or taken off the site by a draft save), or
     another editor's draft. Null when no confirmation is needed. */
  function overwriteWarning(status) {
    if (!curRow || !isDirty(cur.key)) return null;
    // A level 1 editor's publish only submits it: nothing readers see changes.
    if (status === 'published' && editorLevel === 1 && isOwnRow(curRow)) return null;
    const by = savedBy(curRow);
    const mineRow = !by || by === editorName;
    const who = !by ? 'an unknown editor' : by === editorName ? 'you' : '@' + by;
    const when = fmtWhen(curRow.updated_at);
    if (curRow.status === 'published') {
      return status === 'published'
        ? { text: `This replaces the published version that readers see now (by ${who}, saved ${when}).`, label: 'Replace published' }
        : { text: `This takes the published version (by ${who}, saved ${when}) off the site and saves yours as a draft.`, label: 'Unpublish and save' };
    }
    if (!mineRow) return { text: `This overwrites ${who}'s draft (saved ${when}).`, label: 'Overwrite' };
    return null;
  }

  // Save draft (button and Ctrl+S): straight through, or ask first.
  function requestSaveDraft() {
    const ow = overwriteWarning('draft');
    if (!ow) return doSave('draft');
    setStateOpen(true);
    askConfirm(ow.text, ow.label, () => doSave('draft'), { compare: () => curRow });
    return Promise.resolve(false);
  }

  // Who saved a row last. `author` is who the site credits (chosen when
  // publishing, see pickAuthor); rows from before saved_by existed (no such
  // field at all) only have author, which then meant both.
  const savedBy = (row) => (row ? ('saved_by' in row ? row.saved_by : row.author) : null) || null;

  /* ── "Who wrote this solution?" ──
     Asked on every publish, because one editor may polish another's
     solution. The signed-in editor is preselected (Enter publishes), the
     row's current credit comes next, then every other active editor.
     Resolves '' for yourself, another editor's name, or null if cancelled. */
  let authBack = null;
  function pickAuthor() {
    return new Promise(async (resolve) => {
      if (authBack) authBack.remove();
      let list = editorsCache;
      if (!list) { try { list = editorsCache = await SolutionStore.editors(); } catch (e) { list = []; } }
      const credit = curRow && curRow.author;
      const opts = [{ v: '', name: editorName, note: 'you' }];
      if (credit && credit !== editorName) opts.push({ v: credit, name: credit, note: curRow.status === 'published' ? 'latest publish' : 'credited so far' });
      (list || []).forEach((ed) => { if (ed.name !== editorName && ed.name !== credit) opts.push({ v: ed.name, name: ed.name, note: '' }); });

      const back = mk('div', 'ed-lc-back');
      const box = mk('div', 'ed-lc ed-auth');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'edAuthTitle');
      const head = mk('div', 'ed-lc-head');
      const title = mk('span', 'ed-lc-title', 'Who wrote this solution?'); title.id = 'edAuthTitle';
      head.append(title);
      const body = mk('div', 'ed-auth-body');
      body.append(mk('div', 'ed-lc-hint', 'Shown on the site as “Solution by @name”.'));
      const group = mk('div', 'ed-auth-list'); group.setAttribute('role', 'radiogroup');
      opts.forEach((o, i) => {
        const lab = mk('label', 'ed-auth-opt');
        const r = mk('input'); r.type = 'radio'; r.name = 'edAuth'; r.value = o.v; r.checked = i === 0;
        const nm = mk('b', null, o.name ? '@' + o.name : 'You');
        lab.append(r, nm);
        if (o.note && o.name) lab.append(mk('span', 'ed-lc-muted', o.note));
        group.append(lab);
      });
      body.append(group, mk('div', 'ed-lc-muted ed-auth-keys', 'Enter publishes | ↑↓ choose | Esc cancels'));
      const foot = mk('div', 'ed-cmp-foot');
      const done = (v) => {
        document.removeEventListener('keydown', onKey, true);
        back.remove(); if (authBack === back) authBack = null;
        resolve(v);
      };
      const chosen = () => { const r = group.querySelector('input:checked'); return r ? r.value : ''; };
      const cancel = mkBtn('ed-abtn', 'Cancel', () => done(null));
      foot.append(mkBtn('ed-abtn primary', 'Publish', () => done(chosen())), cancel);
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter' && document.activeElement !== cancel) { e.preventDefault(); e.stopPropagation(); done(chosen()); }
      };
      back.addEventListener('pointerdown', (e) => { if (e.target === back) done(null); });
      box.append(head, body, foot);
      back.append(box);
      document.body.append(back);
      authBack = back;
      document.addEventListener('keydown', onKey, true);
      group.querySelector('input:checked').focus({ preventScroll: true });   // arrows move the choice
    });
  }

  // Publish after asking who wrote it; false when cancelled or failed. Only
  // full editors choose the credit (the server ignores it from anyone
  // else), so the others publish straight away.
  async function publishPicked() {
    if (editorLevel < 4) return doSave('published');
    const who = await pickAuthor();
    if (who === null) { setMsg('Publishing cancelled.', ''); return false; }
    return doSave('published', undefined, who || undefined);
  }

  // The figure in a saved row, for "Current state". Published: the one
  // readers see (the selected kind, if it has steps). Draft: which texts
  // are stored, since both kinds are kept.
  function savedFigLabel(row, shown) {
    const f = (row && row.figure) || {};
    const isSvg = f.kind === 'svg';
    if (shown) {
      const has = (f.steps || []).some((s) => s && s.svg);
      return !has ? 'no figure' : isSvg ? 'SVG' : 'TikZ';
    }
    const t = !!(f.tikz || '').trim(), s = !!(f.svgSrc || '').trim();
    return t && s ? 'TikZ + SVG' : s ? 'SVG' : t ? 'TikZ' : 'no figure';
  }

  // 'current' / 'older' for a stored row's TikZ figure, null when it has
  // none (no figure, or one drawn as SVG, which TikZ settings don't affect)
  // or the current stamp isn't computed yet. A figure saved before build
  // stamps existed has none, so it counts as older until rebuilt once.
  function figureBuildState(row) {
    const f = row && row.figure;
    if (!figBuild || !f || f.kind === 'svg' || !(f.tikz || '').trim() || !(f.steps || []).length) return null;
    return f.build && f.build === figBuild ? 'current' : 'older';
  }

  function refreshState() {
    const key = cur && cur.key;
    if (!key) return;
    applyFieldLock();
    const status = curRow ? curRow.status : null;
    const dirty = isDirty(key);
    const missingSvg = payloadOf(key).figure.steps.some((s) => !s.svg);

    stPill.className = 'ed-pill ' + (status === 'published' ? 'pub' : status === 'draft' || status === 'review' ? 'draft' : dirty ? 'dirty' : 'none');
    stPill.textContent = status === 'published' ? 'published' : status === 'draft' ? 'draft' : status === 'review' ? 'in review' : dirty ? 'unsaved' : 'empty';

    $('edStCurrent').textContent = (status === 'published' ? `Published (${savedFigLabel(curRow, true)})`
      : status === 'draft' ? `Draft (${savedFigLabel(curRow, false)})`
      : status === 'review' ? `Waiting for review (${savedFigLabel(curRow, false)})`
      : chosenVersion.get(key) === 'new' ? 'Your own version, not saved yet'
      : 'Nothing saved for this problem yet')
      + (curRow && (serverRows[key] || []).length > 1 ? (curRow.is_default ? ' | the default' : ' | not the default') : '');
    $('edStSync').textContent = dirty ? (curRow ? 'Unsaved changes in this window' : 'Not saved yet')
      : curRow ? 'Matches the database' : 'Empty';
    $('edStWhen').textContent = curRow ? fmtWhen(curRow.updated_at) : '—';
    // Who saved it, and who the site credits when that is someone else.
    const by = curRow && savedBy(curRow);
    $('edStAuthor').textContent = !curRow ? '—'
      : (by ? '@' + by : '—') + (curRow.author && curRow.author !== by ? ` | credited to @${curRow.author}` : '');
    $('edStStale').textContent = curRow ? (curRow.problem_hash && curStale === true ? 'the problem changed since this was written' : 'no') : '—';
    $('edStStale').className = (curRow && curStale === true) ? 'ed-stale' : '';
    const build = figureBuildState(curRow);
    $('edStBuild').textContent = build === 'current' ? 'current'
      : build === 'older' ? 'not built with the current setup' : '—';
    $('edStBuild').className = build === 'older' ? 'ed-stale' : '';
    $('edStBuildBtn').hidden = build !== 'older';
    $('edStBuildBtn').disabled = rebuilding || checking;
    // "Still correct": the problem changed after this was saved, and this
    // editor may save the row as it is (a level 1 author's published one
    // would go to review instead, so not there).
    $('edStConfirmBtn').hidden = !(curRow && curStale === true && canEditRow(curRow)
      && (editorLevel >= 2 || curRow.status === 'draft'));
    $('edStConfirmBtn').disabled = confirming || rebuilding;
    // Export holds only what this level may edit; level 0 may edit nothing.
    $('edBtnExport').hidden = editorLevel < 1;

    // Review of this solution (migration 013), for its author and reviewers.
    const review = curRow && curRow.review;
    $('edStReviewRow').hidden = !review;
    $('edStReview').textContent = reviewText(review);
    $('edStReview').className = review && review.state === 'rejected' ? 'ed-stale' : '';

    const empty = !hasContent(drafts[key]);
    const saving = savingKeys.has(key);
    // What this editor may do with the solution open (solutions-admin.ts
    // checks it again): their own from level 1, anyone's from level 3, and
    // only level 4 publishes, unpublishes or deletes someone else's.
    const own = isOwnRow(curRow);
    const canEdit = canEditRow(curRow);
    const full = editorLevel >= 4;
    const proposer = own && editorLevel === 1;
    const othersAt3 = !own && editorLevel === 3;
    $('edBtnPublish').disabled = empty || missingSvg || saving || !canEdit
      || (othersAt3 && status !== 'published')                                 // can't publish someone's draft
      || (status === 'published' && !dirty && !full);                         // "Change credit…" is level 4's
    // Published and unchanged: nothing to publish, but the credit can still change.
    $('edBtnPublish').textContent = status === 'published'
      ? (dirty ? (proposer ? 'Submit changes for review' : 'Publish changes') : 'Change credit…')
      : proposer ? 'Submit for review' : 'Publish';
    // Level 3 on someone's published solution: a save keeps it published, so
    // "Save draft" would be misleading — Publish changes does that save.
    $('edBtnSave').disabled = empty || !dirty || saving || !canEdit || (othersAt3 && status === 'published');
    $('edBtnUnpublish').disabled = status !== 'published' || saving || !(own ? editorLevel >= 1 : full);
    $('edBtnReload').disabled = !curRow;
    // Something stored you may delete (any tab), or an unsaved window to empty.
    $('edBtnClear').disabled = !(clearChoices(key).length || (!curRow && !empty));
    $('edBtnDefault').hidden = !(full && curRow && status === 'published' && !curRow.is_default);
    const reviewer = editorLevel >= 3 && review && review.state === 'waiting';
    $('edBtnApprove').hidden = $('edBtnReject').hidden = !reviewer;
    $('edBtnLoadEdit').hidden = !(review && review.edit && (own || editorLevel >= 3));
    if (missingSvg && !empty) setMsg(figKind(drafts[key]) === 'svg'
      ? 'The figure has nothing to show yet, so it can’t be published.'
      : 'Waiting for the figure to compile before it can be published.', '');
    else if (stMsg.className.indexOf('ok') === -1 && stMsg.className.indexOf('err') === -1) setMsg('');
    // Says why the buttons are off, unless something more urgent is showing.
    if (!canEdit && (curRow || editorLevel === 0) && !stMsg.textContent) {
      setMsg(editorLevel === 0 ? 'Your access is read-only.'
        : `This is @${curRow.owner || curRow.author || 'someone'}'s solution: you can read it, not change it.`
          + (editorLevel >= 1 && !(serverRows[key] || []).some((e) => isOwnRow(e)) ? ' “+ My version” above starts your own.' : ''), '');
    }
  }

  // expected: the stored version this save may replace (default: the one
  // this window last saw); "Overwrite with mine" passes the newer one.
  // author: who to credit when publishing (default: you).
  //
  // Publishing draws the link-preview picture from the same content first
  // and sends both in one save, so a solution goes live together with its
  // picture. If only the picture fails, it is published without one (and
  // says so); Check all can make it later.
  //
  // Everything the save needs is taken from this problem before the first
  // wait, so opening another problem meanwhile never changes what is sent
  // or stops it: the save finishes, the list and history are updated, and
  // the outcome shows in the state panel if this problem is still open,
  // otherwise as a toast.
  async function doSave(status, expected, author) {
    const p = cur;
    const key = p.key;
    if (savingKeys.has(key)) return false;
    const content = payloadOf(key);
    const exp = expected !== undefined ? expected : (curRow ? curRow.updated_at : null);
    const target = curTarget();
    const here = () => !!cur && cur.key === key;
    const name = `Q${p.quiz} | ${p.id}`;
    const tell = (text, cls) => { if (here()) setMsg(text, cls); else if (cls) toast(`${name}: ${text}`, cls); };

    if (await editorIsOutdated()) {
      if (here()) setStateOpen(true);
      tell('A newer version of the editor is out. Tap the red version label at the top to reload (your drafts are kept), then save again.', 'err');
      return false;
    }
    savingKeys.add(key);
    if (here()) refreshState();
    try {
      const problem_hash = await problemHashOf(p);
      let share = null, cardError = null;
      // A level 1 editor's publish only submits it, and its preview is the
      // reviewer's to draw (solutions-admin wouldn't store it): no card.
      if (status === 'published' && !canMakeCard(curRow)) {
        tell('Submitting…', '');
      } else if (status === 'published') {
        tell('Publishing… drawing the link preview', '');
        // Whose name the card shows, as it will be once saved: nobody if
        // this is (or, as the first published one, becomes) the default;
        // otherwise who it is credited to — the one picked (level 4), else
        // the row's credit, else you. If that guess is off (someone
        // published meanwhile), the next refreshCards / Check all fixes it.
        const othersPublished = (serverRows[key] || []).some((e) => e.status === 'published' && (!curRow || e.id !== curRow.id));
        const willBeDefault = (curRow && curRow.is_default) || !othersPublished;
        const credit = (editorLevel >= 4 && author) || (curRow && curRow.author) || editorName;
        try { share = await drawShareCard(p, content, willBeDefault ? null : credit); } catch (e) { cardError = (e && e.message) || String(e); }
        tell('Publishing…', '');
      } else {
        tell('Saving…', '');
      }
      const row = await SolutionStore.save(key, Object.assign({}, content, { status, problem_hash, author, share }), exp, target);
      noteRow(row);
      histSnapshot(key, row.submitted ? 'Submitted for review' : status === 'published' ? 'Published' : 'Saved as draft');
      savingKeys.delete(key);
      // A submitted edit leaves the stored row as it was: the window keeps
      // the edit (it shows as unsaved changes until it is approved).
      if (here()) { curRow = row; curStale = false; chosenVersion.set(key, row.id); }
      markItem(key);
      if (here()) { refreshState(); renderVersions(); }
      refreshVersions(key);
      if (row.submitted) tell(row.status === 'published'
        ? 'Submitted for review. Readers keep seeing the published version until a reviewer approves your changes.'
        : 'Submitted for review. It goes on the site once a reviewer approves it.', 'ok');
      else if (status !== 'published') tell('Draft saved.', 'ok');
      else if (shareCardCurrent(row)) tell('Published, with its link preview.', 'ok');
      else tell('Published, but without a link preview: ' + (cardError || row.shareError
        || 'the server did not store it (is solutions-admin up to date?)') + '. Check all can make it later.', 'err');
      return true;
    } catch (e) {
      savingKeys.delete(key);
      if (!here()) {
        // Opened another problem meanwhile: say what happened; the choices
        // below need this problem open.
        tell(e && e.conflict ? 'not saved, someone else saved it meanwhile. Open it to choose whose version to keep.'
          : 'not saved: ' + ((e && e.message) || e), 'err');
        return false;
      }
      if (e && e.exists && e.current) {
        // "My version" on a problem where you already have one (another
        // tab made it): that one is yours to edit; the window keeps its text.
        chosenVersion.set(key, e.current.id);
        curRow = e.current;
        noteRow(e.current);
        refreshState(); renderVersions();
        setMsg('You already have a solution on this problem, so this window now edits that one. Save again to replace it with what is here.', 'err');
      } else if (e && e.conflict) {
        const them = e.current || null;
        const who = them && savedBy(them) ? '@' + savedBy(them) : 'Someone else';
        setMsg('', 'err');
        setStateOpen(true);
        askConfirm(`${who} saved this problem${them ? ` (${fmtWhen(them.updated_at)})` : ''} while you were editing it. Loading their version erases what is in your window; overwriting replaces theirs with yours.`,
          'Load theirs', () => doReload(), {
            compare: () => them || SolutionStore.get(key, target.id),
            more: [{ label: 'Overwrite with mine', run: () => doSave(status, them ? them.updated_at : null, author) }],
          });
      } else if (e && e.auth) {
        setMsg('Your access key was not accepted. Tap your @name at the top to sign out and enter it again.', 'err');
      } else {
        setMsg('Could not save: ' + (e && e.message ? e.message : e), 'err');
      }
      refreshState();
      return false;
    }
  }

  // The editable fields for a stored row.
  function draftFromRow(row) {
    const f = row.figure || {};
    return {
      kind: f.kind === 'svg' ? 'svg' : 'tikz',
      tikz: f.tikz || '',
      svgSrc: f.svgSrc || '',
      svgBox: f.svgBox || '',
      captions: (f.steps || []).map((s) => s.caption || ''),
      solution: row.solution || '',
      scale: figScaleOf(row.figure),
    };
  }

  // The open problem's row as stored now: the version in this window (by
  // id), else the server's pick. A version deleted meanwhile reads as null.
  async function fetchCurRow(key) {
    const id = curRow ? curRow.id : (typeof chosenVersion.get(key) === 'number' ? chosenVersion.get(key) : undefined);
    if (!id && chosenVersion.get(key) === 'new') return null;
    try {
      return await SolutionStore.get(key, id);
    } catch (e) {
      if (e && e.gone) { dropRow(key, id); chosenVersion.delete(key); return null; }
      throw e;
    }
  }

  async function doReload() {
    const key = cur.key;
    setMsg('Loading…', '');
    try {
      const row = await fetchCurRow(key);
      if (cur.key !== key) return;
      curRow = row;
      curStale = row && row.problem_hash ? (row.problem_hash !== await problemHashOf(cur)) : null;
      if (row) {
        histSnapshot(key, 'Before loading from the database');
        drafts[key] = draftFromRow(row);
        noteRow(row);
      } else {
        delete serverIndex[key];
      }
      persistDrafts();
      loadIntoFields();
      markItem(key);
      refreshState();
      renderVersions();
      setMsg(row ? 'Loaded from the database.' : 'Nothing is stored for this problem.', 'ok');
    } catch (e) {
      setMsg('Could not load: ' + (e && e.message ? e.message : e), 'err');
    }
  }

  /* "Check state": reads this problem's row again and updates the state
     panel and the sidebar dot. The fields are never touched — a newer
     version shows up as "Unsaved changes in this window", and Load from
     database takes it. */
  async function checkState() {
    const key = cur.key;
    const before = curRow;
    setMsg('Checking…', '');
    try {
      const row = await fetchCurRow(key);
      if (cur.key !== key) return;
      curRow = row;
      curStale = row && row.problem_hash ? (row.problem_hash !== await problemHashOf(cur)) : null;
      if (cur.key !== key) return;
      if (row) noteRow(row);
      else delete serverIndex[key];
      markItem(key);
      refreshState();
      renderVersions();
      const by = row && savedBy(row) ? ` by @${savedBy(row)}` : '';
      setMsg(!row ? (before ? 'Checked: it was deleted from the database.' : 'Checked: nothing is stored for this problem.')
        : before && before.updated_at === row.updated_at ? 'Checked: nothing changed in the database.'
        : `Checked: the database has a newer version (saved${by}, ${fmtWhen(row.updated_at)}).`, 'ok');
    } catch (e) {
      setMsg(e && e.auth ? 'Your access key was not accepted. Tap your @name at the top to sign out and enter it again.'
        : 'Could not check: ' + (e && e.message ? e.message : e), 'err');
    }
  }
  $('edBtnCheck').addEventListener('click', () => { if (cur) checkState(); });

  $('edBtnPublish').addEventListener('click', () => {
    if (curRow && curRow.status === 'published' && !isDirty(cur.key)) changeCredit();
    else requestPublish();
  });

  // "Change credit…": the published version as it is, credited to someone
  // else. Same question as publishing; nothing is saved if the answer is
  // who is already credited. Only the credit is sent (set-credit), never
  // this window's text — and if the row changed since it was loaded, the
  // server refuses, so a newer version is never replaced by this copy.
  async function changeCredit() {
    const key = cur.key;
    const who = await pickAuthor();
    if (who === null || !cur || cur.key !== key) return;
    const name = who || editorName;
    if (name && name === curRow.author) { setMsg(`Already credited to @${name}.`, 'ok'); return; }
    setMsg('Saving…', '');
    try {
      const row = await SolutionStore.setCredit(key, who || null, curRow.updated_at, curRow.id);
      noteRow(row);
      // A version other than the default names its author on its card.
      refreshCards(key, [row]);
      if (cur.key !== key) return;
      curRow = row;
      markItem(key);
      refreshState();
      setMsg(name ? `Credit changed to @${name}.` : 'Credit changed.', 'ok');
    } catch (e) {
      if (e && e.conflict) {
        const them = e.current || null;
        const by = them && savedBy(them) ? '@' + savedBy(them) : 'Someone else';
        setMsg('', 'err');
        setStateOpen(true);
        askConfirm(`${by} changed this solution${them ? ` (${fmtWhen(them.updated_at)})` : ''} after you opened it, so the credit was not changed. Load their version, check it, then change the credit.`,
          'Load theirs', () => doReload(), { compare: () => them || SolutionStore.get(key, curRow && curRow.id) });
      } else if (e && e.auth) {
        setMsg('Your access key was not accepted. Tap your @name at the top to sign out and enter it again.', 'err');
      } else {
        setMsg('Could not change the credit: ' + (e && e.message ? e.message : e), 'err');
      }
    }
  }
  $('edBtnSave').addEventListener('click', () => requestSaveDraft());
  $('edBtnUnpublish').addEventListener('click', () => {
    askConfirm('Unpublishing hides this solution on the site immediately. The text stays here as a draft.',
      'Unpublish', () => doSave('draft'));
  });
  $('edBtnReload').addEventListener('click', () => {
    askConfirm('This loads the latest version from the database and erases everything in this window for this problem.',
      'Load and erase', () => doReload(), { compare: () => SolutionStore.get(cur.key, curRow && curRow.id) });
  });
  /* "Clear this problem…": which of the problem's stored solutions to
     delete, whichever tab is open. Your own is always offered (even at
     level 0: it is yours to take down); full editors are offered everyone
     else's too, one button each. A solution goes from the database with
     its link preview, its pending review and the changes kept for it in
     this browser. With nothing stored that you may delete, it only empties
     the window (an unsaved "My version"). */
  const whose = (e) => (isOwnRow(e) ? 'your' : `@${e.owner || e.author || 'someone'}'s`);
  function clearChoices(key) {
    const list = serverRows[key] || [];
    const mine = list.filter((e) => isOwnRow(e));
    const others = editorLevel >= 4 ? list.filter((e) => !isOwnRow(e)) : [];
    return [...mine, ...others];
  }

  async function deleteVersion(key, e) {
    setMsg('Deleting…', '');
    try {
      await SolutionStore.remove(key, e.id);
    } catch (err) {
      setMsg('Could not delete: ' + ((err && err.message) || err), 'err');
      return;
    }
    const open = !!(cur && cur.key === key && curRow && curRow.id === e.id);
    dropRow(key, e.id);
    takeStash(key, e.id);
    versionRowCache.delete(e.id);
    if (open) {
      // The window held it: it opens what is left, the usual way (your
      // own, else the default), or empty when nothing is.
      histSnapshot(key, 'Before delete');
      delete drafts[key];
      persistDrafts();
      chosenVersion.delete(key);
      curRow = null; curStale = null; curSvgs = []; curSvgKey = '';
      await select(key, false);
    } else {
      markItem(key);
      if (cur && cur.key === key) { refreshState(); renderVersions(); }
    }
    if (cur && cur.key === key) setMsg(`Deleted ${whose(e)} solution.`, 'ok');
    // The default may have moved to another version (and its card with it).
    refreshVersions(key);
  }

  function emptyWindow(key) {
    histSnapshot(key, 'Before emptying');
    delete drafts[key];
    takeStash(key, 'new');
    chosenVersion.delete(key);
    persistDrafts();
    curRow = null; curStale = null; curSvgs = []; curSvgKey = '';
    select(key, false).then(() => setMsg('Emptied. Nothing was stored for it.', 'ok'));
  }

  $('edBtnClear').addEventListener('click', () => {
    if (!cur) return;
    const key = cur.key;
    const choices = clearChoices(key);
    if (!choices.length) {
      if (!curRow && hasContent(drafts[key])) {
        askConfirm('Nothing is stored for this version, so this only empties the fields (they stay in History).', 'Empty', () => emptyWindow(key));
      }
      return;
    }
    const acts = choices.map((e) => ({
      label: isOwnRow(e) ? 'Delete mine' : `Delete ${whose(e)}`,
      run: () => deleteVersion(key, e),
    }));
    const one = choices.length === 1;
    const what = 'its text, figure, link preview and any pending review';
    askConfirm(one
      ? `This deletes ${whose(choices[0])} solution to this problem from the database: ${what}. It cannot be undone.`
      : `Which solution should be deleted? It goes from the database with ${what}. It cannot be undone.`,
      acts[0].label, acts[0].run, { more: acts.slice(1) });
  });
  /* "Export all as JSON": first a window asking whose solutions go in the
     file (Yours | Others' | All), each with its count. Only what this
     level may edit can be chosen (canEditRow): your own from level 1,
     everyone's from level 3. Pending reviews (level 4 gets them) travel
     with the rows they belong to. */
  const expModal = $('edxExport'), expOpts = $('edxExpOpts'), expGo = $('edxExpGo'), expNote = $('edxExpNote');
  let expData = null, expPick = null, expLastFocus = null;
  const EXP_KINDS = [
    { id: 'mine', label: 'Yours', sub: 'Solutions you wrote', need: 1, has: (r) => isOwnRow(r) },
    { id: 'others', label: 'Others’', sub: 'Other editors’ solutions', need: 3, has: (r) => !isOwnRow(r) },
    { id: 'all', label: 'All', sub: 'Every solution in the database', need: 3, has: () => true },
  ];
  function renderExportOpts() {
    expOpts.textContent = '';
    EXP_KINDS.forEach((k, i) => {
      const allowed = editorLevel >= k.need;
      const n = expData ? expData.rows.filter(k.has).length : null;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'edx-exp-opt';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(expPick === k.id));
      b.disabled = !allowed;
      b.style.animationDelay = (i * 40) + 'ms';
      const txt = document.createElement('span');
      const t = document.createElement('b'); t.textContent = k.label;
      const sub = document.createElement('small');
      sub.textContent = allowed ? k.sub : `${k.sub} | from level ${k.need}`;
      txt.append(t, sub);
      const count = document.createElement('span');
      count.className = 'edx-exp-n' + (n == null ? ' wait' : '');
      count.textContent = !allowed ? '' : n == null ? '…' : String(n);
      b.append(document.createElement('i'), txt, count);
      b.addEventListener('click', () => { expPick = k.id; syncExport(); });
      expOpts.append(b);
    });
    syncExport();
  }
  function syncExport() {
    expOpts.querySelectorAll('.edx-exp-opt').forEach((b, i) => b.setAttribute('aria-checked', String(EXP_KINDS[i].id === expPick)));
    const k = EXP_KINDS.find((x) => x.id === expPick);
    const n = expData && k ? expData.rows.filter(k.has).length : 0;
    expGo.disabled = !expData || !k || !n;
    expGo.textContent = expData && k ? (n ? `Export ${n}` : 'Nothing to export') : 'Export';
  }
  async function openExport() {
    if (editorLevel < 1) return;
    expLastFocus = document.activeElement;
    expData = null;
    expPick = editorLevel >= 3 ? 'all' : 'mine';
    expNote.textContent = '';
    expModal.classList.remove('closing');
    expModal.hidden = false;
    renderExportOpts();
    expGo.focus();
    try {
      expData = await SolutionStore.exportRows();
      if (expModal.hidden) return;
      renderExportOpts();
      expOpts.querySelectorAll('.edx-exp-n:not(.wait)').forEach((el) => el.classList.add('in'));
    } catch (e) {
      expNote.textContent = e && e.auth ? 'Your access key was not accepted.' : 'Could not read the database: ' + ((e && e.message) || e);
    }
  }
  function closeExport() {
    if (expModal.hidden || expModal.classList.contains('closing')) return;
    expModal.classList.add('closing');
    setTimeout(() => {
      expModal.hidden = true; expModal.classList.remove('closing');
      if (expLastFocus && expLastFocus.focus) expLastFocus.focus();
    }, 180);
  }
  expGo.addEventListener('click', () => {
    const k = EXP_KINDS.find((x) => x.id === expPick);
    if (!expData || !k || editorLevel < k.need) return;
    const rows = expData.rows.filter(k.has);
    const ids = new Set(rows.map((r) => r.id));
    const out = { rows };
    if (expData.reviews) out.reviews = expData.reviews.filter((r) => ids.has(r.solution_id));
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${STORAGE_PREFIX}-solutions-${k.id}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    closeExport();
    setMsg(`Exported ${rows.length} solution${rows.length === 1 ? '' : 's'}.`, 'ok');
  });
  $('edxExpClose').addEventListener('click', closeExport);
  expModal.addEventListener('click', (e) => { if (e.target === expModal) closeExport(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !expModal.hidden) { e.stopPropagation(); closeExport(); } }, true);
  $('edBtnExport').addEventListener('click', openExport);

  // Puts the current draft into the fields and refreshes both previews.
  function loadIntoFields() {
    const d = draft();
    if (lcBack) closeLayers();
    tikzEl.disabled = svgEl.disabled = svgBoxEl.disabled = solEl.disabled = scaleEl.disabled = false;
    tikzEl.value = d.tikz || '';
    svgEl.value = d.svgSrc || '';
    svgBoxEl.value = d.svgBox || '';
    showFigKind(figKind(d));
    scaleEl.value = draftScale(d).toFixed(2);
    applyScale();
    // Per problem: figure fields open only when there is a figure. Runs
    // again after an automatic load from the database, which then opens them.
    setFigOpen(anyFigSrc(d));
    solEl.value = d.solution;
    viewStep = 1;
    stepState = detectFig(d);
    renderCaptions();
    renderSolPreview();
    showWarn(null); showLog(null);
    curSvgs = []; curSvgKey = '';
    if (figSrc(d).trim()) { renderViewer(); scheduleCompile(); }
    else { clearTimeout(compileTimer); compileGen++; clearStage('No figure'); setStatus('', ''); renderViewer(); }
    applyFieldLock();
  }

  // reveal: expand the problem's quiz in the sidebar. Off only for the
  // problem restored at page load, so the list starts collapsed.
  // The open problem is in the address (#q1/P133i), so a reload, a
  // bookmark or a link sent to another editor opens it. Replaced, not
  // pushed: Back still leaves the editor.
  const hashKey = () => {
    const m = /^#q(\d+)\/(.+)$/i.exec(location.hash);
    if (!m) return null;
    try { return `q${m[1]}_${decodeURIComponent(m[2])}`; } catch (e) { return null; }
  };
  window.addEventListener('hashchange', () => {
    const k = hashKey();
    if (k && byKey.has(k) && (!cur || cur.key !== k)) select(k);
  });

  async function select(key, reveal = true) {
    const p = byKey.get(key);
    if (!p) return;
    cur = p;
    const hash = `#q${p.quiz}/${encodeURIComponent(p.id)}`;
    if (location.hash !== hash) history.replaceState(history.state, '', hash);
    if (reveal && !openQuizzes.has(p.quiz)) setQuizOpen(p.quiz, true);
    markActiveGroup();
    document.querySelectorAll('.ed-item.active').forEach((el) => el.classList.remove('active'));
    const item = $('edList').querySelector(`.ed-item[data-key="${CSS.escape(key)}"]`);
    if (item) { item.classList.add('active'); item.scrollIntoView({ block: 'nearest' }); }

    showProblem(p);
    setProbOpen(false); setStateOpen(false);
    curRow = null; curStale = null;
    hideNote(); setMsg(savingKeys.has(key) ? 'Still saving…' : '');
    loadIntoFields();
    refreshState();
    renderVersions();
    localStorage.setItem(LS.last, key);

    // The row itself is only fetched for the problem being opened.
    if (serverIndex[key] || typeof chosenVersion.get(key) === 'number') {
      try {
        const row = await fetchCurRow(key);
        if (cur.key !== key) return;
        curRow = row;
        curStale = row && row.problem_hash ? (row.problem_hash !== await problemHashOf(cur)) : null;
        if (cur.key !== key) return;
        // Stored in the database but nothing in this browser (another
        // device, cleared storage, the other editor's work): fill the fields
        // from the row instead of showing it as empty. Checked after the
        // fetch, so anything typed while it was loading is never replaced.
        if (row && !hasContent(drafts[key])) {
          drafts[key] = takeStash(key, row.id) || draftFromRow(row);
          persistDrafts();
          loadIntoFields();
          markItem(key);
        }
        // From now on the window is known to hold this version.
        if (row && chosenVersion.get(key) === undefined) chosenVersion.set(key, row.id);
        if (row) noteRow(row);
        refreshState();
        renderVersions();
      } catch (e) {
        setMsg(e && e.auth ? 'Your access key was not accepted. Tap your @name at the top to sign out and enter it again.'
                           : 'Could not read this problem from the database.', 'err');
      }
    }
  }

  /* ───────────────────────── versions of one problem ─────────────────────────
     A problem may have one solution per author (migration 013); the site
     shows them as tabs, the default first. The strip above the fields
     lists them — the one in this window highlighted — and, when you have
     none there yet, "+ My version" to write your own next to theirs. Shown
     only when there is a choice to make. */
  function renderVersions() {
    const box = $('edVersions');
    if (!box || !cur) return;
    const key = cur.key;
    const list = (serverRows[key] || []).slice().sort(versionOrder);
    const choice = chosenVersion.get(key);
    const mineThere = list.some((e) => isOwnRow(e));
    const offerNew = editorLevel >= 1 && !mineThere && list.length > 0 && !SolutionStore.isMock;
    box.textContent = '';
    box.hidden = !(list.length > 1 || offerNew || choice === 'new');
    if (box.hidden) return;
    box.append(mk('span', 'ed-versions-label', 'Versions'));
    const shown = curRow ? curRow.id : choice === 'new' ? 'new' : null;
    // • = unsaved changes kept for that version (the one open shows its
    // own state in the pill above).
    const kept = (v) => v !== shown && hasStash(key, v);
    list.forEach((e) => {
      const who = e.owner || e.author || 'unknown';
      const st = e.status === 'published' ? '' : e.status === 'review' ? ' | in review' : ' | draft';
      const b = mkBtn('ed-version' + (e.is_default ? ' is-default' : ''),
        `${isOwnRow(e) ? 'You' : '@' + who}${e.is_default ? ' ★' : ''}${st}${kept(e.id) ? ' •' : ''}`, () => switchVersion(e.id));
      b.title = (e.is_default ? 'The default: readers see this one first. ' : '') + `By @${who}`
        + (e.author && e.author !== who ? `, credited to @${e.author}` : '')
        + (kept(e.id) ? ' | has unsaved changes, kept here' : '');
      b.setAttribute('aria-pressed', String(shown === e.id));
      box.append(b);
    });
    if (offerNew || choice === 'new') {
      const b = mkBtn('ed-version ed-version-new', '+ My version' + (kept('new') ? ' •' : ''), () => switchVersion('new'));
      b.title = 'Write your own solution to this problem; readers see it as another tab next to the others'
        + (kept('new') ? ' | has unsaved changes, kept here' : '');
      b.setAttribute('aria-pressed', String(shown === 'new'));
      box.append(b);
    }
  }

  // Opens version `id` of problem `key` from elsewhere (Reviews, Check
  // all). Another problem's window keeps what it holds for its own version,
  // as a tab switch would, before this one is opened there.
  function openVersion(key, id) {
    if (cur && cur.key === key) { switchVersion(id); return; }
    const was = chosenVersion.get(key) ?? (serverIndex[key] && serverIndex[key].id);
    if (was !== undefined && was !== null && was !== id && hasContent(drafts[key])) {
      versionState.stash[stashKey(key, was)] = drafts[key];
      delete drafts[key];
      persistDrafts(); persistVersions();
    }
    chosenVersion.set(key, id);
    select(key);
  }

  // Rows of other versions already read, so switching back is instant.
  // Used only while the index still says the row hasn't changed.
  const versionRowCache = new Map();
  let switchToken = 0;

  // Opens another version of the open problem in this window (or 'new':
  // your own, empty until you write it). Nothing is asked and nothing is
  // lost: unsaved changes in the window are kept for the version they
  // belong to (stashWindow) and come back when you switch to it again.
  async function switchVersion(target) {
    if (!cur) return;
    const key = cur.key;
    if (target === (curRow ? curRow.id : chosenVersion.get(key))) return;
    const token = ++switchToken;

    let row = null;
    if (target !== 'new') {
      const entry = (serverRows[key] || []).find((e) => e.id === target);
      const cached = versionRowCache.get(target);
      if (cached && entry && cached.updated_at === entry.updated_at) {
        row = cached;
      } else {
        setMsg('Loading…', '');
        try {
          row = await SolutionStore.get(key, target);
        } catch (e) {
          if (token !== switchToken) return;
          if (e && e.gone) { dropRow(key, target); takeStash(key, target); renderVersions(); }
          setMsg('Could not load that version: ' + ((e && e.message) || e), 'err');
          return;
        }
        // Read while something else was opened meanwhile: drop it.
        if (token !== switchToken || !cur || cur.key !== key) return;
        if (!row) { dropRow(key, target); renderVersions(); setMsg('That version no longer exists.', 'err'); return; }
      }
    }

    // Only now, with the other version in hand, does the window change.
    if (curRow) versionRowCache.set(curRow.id, curRow);
    stashWindow(key);
    chosenVersion.set(key, target);
    curRow = row;
    curStale = null;
    drafts[key] = takeStash(key, target) || (row ? draftFromRow(row) : emptyDraft());
    if (row) { noteRow(row); versionRowCache.set(row.id, row); }
    persistDrafts();
    loadIntoFields();
    markItem(key);
    refreshState();
    renderVersions();
    setMsg(target === 'new' && !hasContent(drafts[key])
      ? 'Your own version. Write it and publish: readers will see it as another tab next to the others.' : '', target === 'new' ? 'ok' : '');
    if (row && row.problem_hash) {
      const stale = row.problem_hash !== await problemHashOf(cur);
      if (token === switchToken && curRow === row) { curStale = stale; refreshState(); }
    }
  }

  // "Make default" (full editors): readers see this solution first.
  $('edBtnDefault').addEventListener('click', async () => {
    if (!cur || !curRow) return;
    const key = cur.key, id = curRow.id;
    setMsg('Saving…', '');
    try {
      const rows = await SolutionStore.setDefault(id);
      rows.forEach((r) => noteRow(r));
      // The new default loses its "Solution by @name", the old one gains it.
      refreshCards(key, rows);
      if (!cur || cur.key !== key) return;
      const mine = rows.find((r) => r.id === id);
      if (mine) curRow = mine;
      markItem(key);
      refreshState();
      renderVersions();
      setMsg('This is now the default: readers see it first.', 'ok');
    } catch (e) {
      setMsg('Could not change the default: ' + ((e && e.message) || e), 'err');
    }
  });

  /* ───────────────────────── reviews ─────────────────────────
     Level 1 editors' publishes and edits wait for a reviewer (level 3+).
     The state panel shows a solution's review; reviewers approve or
     reject it there, and "Reviews" in the sidebar lists everything
     waiting. A pending edit isn't in the stored row, so "Load submitted
     edit" puts it into the window to read (and, for its author, to keep
     working on). */
  function reviewText(r) {
    if (!r) return '';
    if (r.state === 'rejected') return `rejected${r.reviewed_by ? ' by @' + r.reviewed_by : ''}${r.note ? ': ' + r.note : ''}`;
    return r.edit ? 'changes waiting for review (readers still see the published version)' : 'waiting for review';
  }

  async function refreshReviewCount() {
    try {
      const list = await SolutionStore.reviews();
      const n = list.filter((r) => r.review && r.review.state === 'waiting').length;
      const rb = $('edReviews');
      rb.textContent = 'Reviews';
      if (n) { const b = document.createElement('span'); b.className = 'edx-badge'; b.textContent = n; rb.append(b); }
      return list;
    } catch (e) { return []; }
  }

  $('edReviews').addEventListener('click', async () => {
    const anchor = $('edReviews');
    const pop = openFloat(anchor, (p) => {
      floatHead(p, 'Waiting for review');
      const list = mk('div', 'ed-editors');
      list.append(mk('div', 'ed-cp-sub', 'Loading…'));
      p.append(list);
    }, placeEditors);
    if (!pop) return;
    const items = await refreshReviewCount();
    if (floatPop !== pop) return;
    const list = pop.querySelector('.ed-editors');
    list.textContent = '';
    const waiting = items.filter((r) => r.review && r.review.state === 'waiting');
    if (!waiting.length) list.append(mk('div', 'ed-cp-sub', 'Nothing is waiting.'));
    waiting.forEach((r) => {
      const p = byKey.get(r.problem_key);
      const label = p ? `Q${p.quiz} | ${p.pos ? '#' + p.pos : p.id}` : r.problem_key;
      const row = mkBtn('ed-review-item', `${label} | @${r.owner || '?'} | ${r.review.edit ? 'changes' : 'new solution'}`, () => {
        closeFloat();
        setStateOpen(true);
        openVersion(r.problem_key, r.id);
      });
      list.append(row);
    });
  });

  // Reject: the note for the author, asked in the state panel like the
  // other confirmations. Ctrl+Enter rejects, Esc cancels.
  function askRejectNote(onYes) {
    stNote.hidden = false;
    stNote.textContent = '';
    const p = mk('div', null, 'Why is it rejected? The author sees this note (optional).');
    const ta = mk('textarea', 'ed-input ed-note-input');
    ta.rows = 3; ta.maxLength = 2000; ta.spellcheck = true;
    ta.placeholder = 'e.g. the units in eq. (2) are missing';
    const row = mk('div', 'ed-state-actions');
    const go = () => { const v = ta.value.trim(); hideNote(); onYes(v); };
    row.append(mkBtn('ed-abtn danger', 'Reject', go), mkBtn('ed-abtn', 'Cancel', hideNote));
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); }
      else if (e.key === 'Escape') { e.preventDefault(); hideNote(); }
    });
    stNote.append(p, ta, row);
    setStateOpen(true);
    ta.focus();
  }

  async function decideReview(approve, note = null) {
    if (!cur || !curRow) return;
    const key = cur.key, id = curRow.id;
    if (!approve && note === null) { askRejectNote((v) => decideReview(false, v)); return; }
    setMsg(approve ? 'Approving…' : 'Rejecting…', '');
    // What this reviewer read: if the author resubmitted or saved since,
    // the server decides nothing and sends the new version back.
    const seen = { submitted_at: curRow.review && curRow.review.submitted_at, updated_at: curRow.updated_at };
    const p = cur;
    try {
      const row = approve ? await SolutionStore.approve(id, seen) : await SolutionStore.reject(id, note, seen);
      noteRow(row);
      if (!cur || cur.key !== key) return;
      curRow = row;
      // An approved edit is now the stored text: show what readers see.
      if (approve) { histSnapshot(key, 'Before loading the approved version'); drafts[key] = draftFromRow(row); persistDrafts(); loadIntoFields(); }
      markItem(key);
      refreshState();
      renderVersions();
      refreshReviewCount();
      setMsg(approve ? 'Approved: it is on the site now.' : 'Rejected. The author sees your note.', 'ok');
      // Its author may not draw link previews below level 2, so the
      // reviewer's editor draws the approved version's one now.
      if (approve && row.status === 'published') {
        makeShareCard(p, row).catch(() => toast('Approved, but its link preview could not be made. Check all can make it later.', 'err'));
      }
    } catch (e) {
      if (e && e.changed && e.current) {
        if (cur && cur.key === key) { curRow = e.current; noteRow(e.current); refreshState(); renderVersions(); }
        setMsg('Nothing was decided: the author changed it after you opened it. Read the new version (Load submitted edit for changes), then decide.', 'err');
        return;
      }
      setMsg('Could not ' + (approve ? 'approve' : 'reject') + ': ' + ((e && e.message) || e), 'err');
    }
  }
  $('edBtnApprove').addEventListener('click', () => decideReview(true));
  $('edBtnReject').addEventListener('click', () => decideReview(false));

  $('edBtnLoadEdit').addEventListener('click', async () => {
    if (!cur || !curRow) return;
    const key = cur.key;
    try {
      const row = await SolutionStore.get(key, curRow.id);
      const r = row && row.review;
      if (!cur || cur.key !== key || !r || typeof r.solution !== 'string') { setMsg('There is no submitted edit to load.', 'err'); return; }
      // The decision will be about this submission, the newest one.
      curRow = row;
      histSnapshot(key, 'Before loading the submitted edit');
      drafts[key] = draftFromRow({ solution: r.solution, figure: r.figure });
      persistDrafts();
      loadIntoFields();
      markItem(key);
      refreshState();
      setMsg('The submitted edit is in the window. It is not saved; readers still see the published version.', 'ok');
    } catch (e) {
      setMsg('Could not load the edit: ' + ((e && e.message) || e), 'err');
    }
  });

  /* ───────────────────────── toast ─────────────────────────
     Feedback for actions taken while the state panel is closed (Ctrl+S,
     restoring a version). */
  let toastTimer = null;
  function toast(text, cls) {
    let t = $('edToast');
    if (!t) {
      t = document.createElement('div'); t.id = 'edToast'; t.className = 'ed-toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.className = 'ed-toast visible ' + (cls || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'ed-toast ' + (cls || ''); }, 2200);
  }

  /* ───────────────────────── pre-publish checks ─────────────────────────
     Things that are easy to miss and look broken to a student. Warnings
     only: "Publish anyway" is always offered. */
  function texIssues(text, where) {
    const out = [];
    const t = String(text || '').replace(/\\\\/g, '').replace(/\\\$/g, '');   // ignore \\ and \$
    const dd = (t.match(/\$\$/g) || []).length;
    if (dd % 2) out.push(`Unclosed $$ in ${where}.`);
    const single = (t.replace(/\$\$/g, '').match(/\$/g) || []).length;
    if (single % 2) out.push(`Unclosed $ in ${where}.`);
    const cnt = (re) => (t.match(re) || []).length;
    if (cnt(/\\\[/g) !== cnt(/\\\]/g)) out.push(`\\[ and \\] don't pair up in ${where}.`);
    if (cnt(/\\\(/g) !== cnt(/\\\)/g)) out.push(`\\( and \\) don't pair up in ${where}.`);
    const b = t.replace(/\\[{}]/g, '');                  // \{ \} are literal braces
    if ((b.match(/\{/g) || []).length !== (b.match(/\}/g) || []).length) {
      out.push(`{ and } don't pair up in ${where}.`);
    }
    const begins = {}, ends = {};
    t.replace(/\\begin\{([^}]+)\}/g, (m, e) => { begins[e] = (begins[e] || 0) + 1; return m; });
    t.replace(/\\end\{([^}]+)\}/g, (m, e) => { ends[e] = (ends[e] || 0) + 1; return m; });
    new Set([...Object.keys(begins), ...Object.keys(ends)]).forEach((e) => {
      if ((begins[e] || 0) !== (ends[e] || 0)) out.push(`\\begin{${e}} without a matching \\end{${e}} in ${where}.`);
    });
    return out;
  }
  function prePublishIssues(key) {
    const d = drafts[key] || emptyDraft();
    const issues = [];
    const n = figSrc(d).trim() ? detectFig(d).n : 0;
    if (n && figKind(d) === 'svg') {
      const fixed = svgfFixedColors(d.svgSrc);
      if (fixed.length) issues.push(`${fixed.length} colour${fixed.length > 1 ? 's' : ''} in the figure won’t follow the reader’s theme (${fixed.slice(0, 4).map((c) => c.key).join(', ')}${fixed.length > 4 ? ', …' : ''}). Map them in Layers & colours.`);
      if ((d.svgBox || '').trim() && !svgfBoxString(d.svgBox)) issues.push('The crop box is not four numbers, so the box is found automatically.');
    }
    if (!d.solution.trim()) issues.push('The solution text is empty.');
    issues.push(...texIssues(d.solution, 'the solution'));
    (d.captions || []).forEach((c, i) => {
      if (!c || !c.trim()) return;
      if (i >= n) issues.push(`Caption ${i + 1} has no figure step and will be dropped.`);
      else issues.push(...texIssues(c, n > 1 ? `caption ${i + 1}` : 'the caption'));
    });
    if (n > 1) {
      const filled = (d.captions || []).slice(0, n).filter((c) => c && c.trim()).length;
      if (filled && filled < n) issues.push(`Only ${filled} of ${n} steps have a caption.`);
    }
    if (curRow && key === cur.key && curStale === true) {
      issues.push('The problem changed after this solution was last saved; check that the numbers still match.');
    }
    return issues;
  }
  // Publish, but show the checks first when there is anything to flag.
  async function requestPublish() {
    const key = cur.key;
    if (payloadOf(key).figure.steps.some((s) => !s.svg)) {
      toast('The figure is still compiling. Try again in a moment.', 'err');
      return false;
    }
    const issues = prePublishIssues(key);
    const ow = overwriteWarning('published');
    if (!issues.length && !ow) return publishPicked();
    setStateOpen(true);
    const text = [ow && ow.text, issues.length && 'Before publishing, check:\n• ' + issues.join('\n• ')].filter(Boolean).join('\n\n');
    askConfirm(text, ow ? ow.label : 'Publish anyway', () => publishPicked(), ow ? { compare: () => curRow } : {});
    return false;
  }

  /* ───────────────────────── Ctrl+S ─────────────────────────
     Saves the open problem as it stands: a published solution is
     re-published (a draft save would take it off the site), anything else
     is saved as a draft. */
  document.addEventListener('keydown', async (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.key !== 's' && e.key !== 'S')) return;
    e.preventDefault();                               // never the browser's "save page"
    if (!cur || !gate.hidden) return;
    const key = cur.key;
    if (!hasContent(drafts[key]) && !curRow) { toast('Nothing to save yet.'); return; }
    if (!isDirty(key)) { toast('Already saved.'); return; }
    const published = curRow && curRow.status === 'published';
    // A confirmation waiting in the state panel is not a failure.
    const asked = () => !stNote.hidden;
    if (published) {
      const ok = await requestPublish();
      if (ok) toast('Published changes.', 'ok');
      else if (asked()) toast('Confirm in the state panel.');
      return;
    }
    toast('Saving…');
    const ok = await requestSaveDraft();
    if (ok) toast('Draft saved.', 'ok');
    else if (asked()) toast('Confirm in the state panel.');
    else { toast('Could not save. See the state panel.', 'err'); setStateOpen(true); }
  });

  /* ───────────────────────── local version history ─────────────────────────
     Earlier versions of each problem, kept ONLY in this browser
     (localStorage) — nothing is added to the database. Figures are kept as
     source (TikZ or SVG text), not compiled SVG, so a restored version
     recompiles; that keeps the store small.

     A version is kept: on every save/publish, before anything replaces the
     fields (load from database, delete, restoring another version), and
     every HIST_AUTO_MS while typing. Identical consecutive versions are
     kept once. */
  const HIST_PER_PROBLEM = 30;
  const HIST_TOTAL = 400;
  const HIST_AUTO_MS = 10 * 60 * 1000;
  let histAll = null;
  function histLoad() {
    if (histAll) return histAll;
    try { histAll = JSON.parse(localStorage.getItem(LS.history) || '{}') || {}; } catch (e) { histAll = {}; }
    return histAll;
  }
  function histPersist() {
    for (let tries = 0; tries < 6; tries++) {
      try { localStorage.setItem(LS.history, JSON.stringify(histAll)); return; }
      catch (e) {
        // Quota: drop the oldest fifth of all versions and retry.
        const all = [];
        Object.keys(histAll).forEach((k) => histAll[k].forEach((v) => all.push([v.at, k, v])));
        if (!all.length) return;
        all.sort((a, b) => a[0] - b[0]);
        all.slice(0, Math.max(1, Math.ceil(all.length / 5))).forEach(([, k, v]) => {
          histAll[k] = histAll[k].filter((x) => x !== v);
          if (!histAll[k].length) delete histAll[k];
        });
      }
    }
  }
  const histBody = (d) => ({
    kind: figKind(d), tikz: d.tikz || '', svgSrc: d.svgSrc || '', svgBox: d.svgBox || '',
    captions: (d.captions || []).slice(), solution: d.solution || '', scale: draftScale(d),
  });
  const histSame = (a, b) => JSON.stringify(histBody(a)) === JSON.stringify(histBody(b));
  function histSnapshot(key, label) {
    const d = drafts[key];
    if (!hasContent(d)) return;
    const all = histLoad();
    const list = all[key] || (all[key] = []);
    if (list.length && histSame(list[0], d)) return;  // nothing new since the last one
    list.unshift(Object.assign({ at: Date.now(), label }, histBody(d)));
    if (list.length > HIST_PER_PROBLEM) list.length = HIST_PER_PROBLEM;
    // Overall cap, oldest first.
    let total = 0; Object.keys(all).forEach((k) => { total += all[k].length; });
    while (total > HIST_TOTAL) {
      let oldK = null, oldAt = Infinity;
      Object.keys(all).forEach((k) => { const v = all[k][all[k].length - 1]; if (v && v.at < oldAt) { oldAt = v.at; oldK = k; } });
      if (!oldK) break;
      all[oldK].pop(); if (!all[oldK].length) delete all[oldK];
      total--;
    }
    histPersist();
  }
  let histAutoTimer = null;
  function histMaybeAuto() {
    if (!cur) return;
    const key = cur.key;
    clearTimeout(histAutoTimer);
    // Checked a few seconds after typing pauses, not on every keystroke.
    histAutoTimer = setTimeout(() => {
      const list = histLoad()[key] || [];
      if (!list.length || Date.now() - list[0].at >= HIST_AUTO_MS) histSnapshot(key, 'While editing');
    }, 3000);
  }

  function fmtAgo(ms) {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(ms).toLocaleString();
  }
  function histRestore(key, v) {
    histSnapshot(key, 'Before restoring');
    drafts[key] = histBody(v);
    persistDrafts();
    loadIntoFields();
    markItem(key);
    refreshState();
    closeFloat();
    toast(`Restored the version from ${fmtAgo(v.at)}. Save to keep it.`, 'ok');
  }
  // A kept version next to the window. Its figure was kept as source, so it
  // is built here (SVG at once, TikZ through the normal TeX queue).
  function previewHistory(key, v) {
    closeFloat();
    const d = histBody(v);
    showCompare({
      d, steps: stepsForDraft(d),
      title: `Local history | ${v.label}`,
      sub: `kept ${new Date(v.at).toLocaleString()} | ${fmtAgo(v.at)} | this browser only`,
    }, histSame(v, draft()) ? [] : [{ label: 'Restore', run: () => histRestore(key, v) }]);
  }

  function openHistory() {
    if (!cur) return;
    const key = cur.key;
    const anchor = $('edBtnHistory');
    openFloat(anchor, (pop) => {
      floatHead(pop, 'Local history');
      const sub = document.createElement('div'); sub.className = 'ed-cp-sub';
      sub.textContent = 'Kept in this browser only. Restoring replaces the fields (the current text is kept here first); save afterwards to keep it.';
      pop.appendChild(sub);
      const list = histLoad()[key] || [];
      const box = document.createElement('div'); box.className = 'ed-hist';
      if (!list.length) {
        const n = document.createElement('div'); n.className = 'ed-cp-sub';
        n.textContent = 'No versions yet. One is kept on every save, before anything replaces the fields, and every 10 minutes while you type.';
        box.appendChild(n);
      }
      const now = draft();
      list.forEach((v) => {
        const row = document.createElement('div'); row.className = 'ed-hist-row';
        const info = document.createElement('div'); info.className = 'ed-hist-info';
        const top = document.createElement('div');
        const lbl = document.createElement('b'); lbl.textContent = v.label;
        const when = document.createElement('span'); when.textContent = ' | ' + fmtAgo(v.at); when.title = new Date(v.at).toLocaleString();
        top.append(lbl, when);
        // Just what kind of figure it had; Preview shows the rest.
        const steps = figSrc(v).trim() ? detectFig(v).n : 0;
        info.append(top);
        if (steps) {
          const peek = document.createElement('div'); peek.className = 'ed-hist-peek';
          peek.textContent = `${figKind(v) === 'svg' ? 'SVG' : 'TikZ'} figure | ${steps} step${steps > 1 ? 's' : ''}`;
          info.append(peek);
        }
        const same = histSame(v, now);
        const pv = mkBtn('ed-abtn', 'Preview', () => previewHistory(key, v));
        pv.title = 'This version next to what is in the window';
        const btn = document.createElement('button'); btn.className = 'ed-abtn';
        if (same) { btn.textContent = 'Current'; btn.disabled = true; }
        else { btn.textContent = 'Restore'; btn.addEventListener('click', () => histRestore(key, v)); }
        row.append(info, pv, btn);
        box.appendChild(row);
      });
      pop.appendChild(box);
    }, (pop, r) => {
      pop.style.left = clampX(r.left, pop) + 'px';
      pop.style.top = clampY(r.bottom + 6, pop) + 'px';
    });
  }
  $('edBtnHistory').addEventListener('click', openHistory);

  /* ───────────────────────── snippets (TikZ + solution) ─────────────────────────
     VS Code-style completion in both text boxes.
       TikZ box     — a word at the start of a line, with or without the
                      backslash (2+ letters): figure building blocks.
       Solution box — a backslash command anywhere (\fr, \vec, \alp…):
                      LaTeX that MathJax understands.
     ↑/↓ choose, Tab or Enter insert, Esc closes, Ctrl+Space lists all.

     Tab stops, as in VS Code: ${1:text} ${2:text} … are visited in order
     with Tab (Shift+Tab goes back), each one selected so typing replaces
     it; $0 is where the cursor ends up (end of the snippet if absent).
     Clicking elsewhere or Esc leaves the snippet. Extra lines get the
     current line's indentation. Defaults inside ${n:…} can't contain "}". */
  const TIKZ_SNIPPETS = [
    { p: 'tikzpicture', d: 'Picture with a bounding box', b: '\\begin{tikzpicture}\n  \\useasboundingbox (0,0) rectangle (${1:8},${2:5});\n  $0\n\\end{tikzpicture}' },
    { p: 'bbox', d: 'Bounding box (the visible area)', b: '\\useasboundingbox (${1:0,0}) rectangle (${2:8,5});' },
    { p: 'draw', d: 'Line between two points', b: '\\draw (${1:0,0}) -- (${2:2,0});' },
    { p: 'arrow', d: 'Arrow with a label (force, velocity…)', b: '\\draw[-{Stealth[length=2.5mm]}, thick, ${1:c1}] (${2:0,0}) -- ++(${3:1.5,0}) node[${4:right}] {$${5:\\vec F}$};' },
    { p: 'dashed', d: 'Dashed line', b: '\\draw[dashed] (${1:0,0}) -- (${2:2,0});' },
    { p: 'node', d: 'Text / math label', b: '\\node at (${1:0,0}) {$${2:m}$};' },
    { p: 'coordinate', d: 'Named point', b: '\\coordinate (${1:A}) at (${2:0,0});' },
    { p: 'circle', d: 'Circle', b: '\\draw (${1:0,0}) circle (${2:0.5});' },
    { p: 'dot', d: 'Filled point', b: '\\fill (${1:0,0}) circle (1.5pt);' },
    { p: 'rectangle', d: 'Rectangle', b: '\\draw (${1:0,0}) rectangle (${2:2,1});' },
    { p: 'block', d: 'Block of mass m', b: '\\draw[fill=csurface] (${1:0,0}) rectangle ++(${2:1,0.6}) node[midway] {$${3:m}$};' },
    { p: 'axes', d: 'x and y axes', b: '\\draw[->] (0,0) -- (${1:5},0) node[right] {$${2:x}$};\n\\draw[->] (0,0) -- (0,${3:4}) node[above] {$${4:y}$};' },
    { p: 'incline', d: 'Inclined plane with angle', b: '\\coordinate (A) at (0,0);\n\\coordinate (B) at (${1:4},0);\n\\coordinate (C) at ($(B)+(0,${2:3})$);\n\\draw (A) -- (B) -- (C) -- cycle;\n\\pic[draw, "$${3:\\theta}$", angle radius=7mm, angle eccentricity=1.45] {angle = B--A--C};' },
    { p: 'angle', d: 'Angle mark between named points', b: '\\pic[draw, "$${1:\\theta}$", angle radius=6mm, angle eccentricity=1.45] {angle = ${2:B--A--C}};' },
    { p: 'ground', d: 'Hatched ground', b: '\\draw (0,0) -- (${1:5},0) coordinate (g);\n\\fill[pattern=north east lines] (0,-0.2) rectangle (g);' },
    { p: 'wall', d: 'Hatched wall', b: '\\draw (0,0) -- (0,${1:3}) coordinate (w);\n\\fill[pattern=north east lines] (-0.2,0) rectangle (w);' },
    { p: 'spring', d: 'Spring (coil)', b: '\\draw[decorate, decoration={coil, aspect=0.4, segment length=2mm, amplitude=2mm}] (${1:0,0}) -- (${2:2,0});' },
    { p: 'brace', d: 'Brace with a label', b: '\\draw[decorate, decoration={brace, amplitude=5pt}] (${1:0,0}) -- (${2:2,0}) node[midway, above=5pt] {$${3:d}$};' },
    { p: 'dimension', d: 'Length marker ↔ with label', b: '\\draw[<->] (${1:0,-0.4}) -- (${2:2,-0.4}) node[midway, below] {$${3:L}$};' },
    { p: 'onstep', d: 'Show from step N on', b: '\\onstep{${1:2}}{$0}' },
    { p: 'foreach', d: 'Loop', b: '\\foreach \\x in {${1:0,1,2}} {\n  $0\n}' },
    { p: 'section', d: 'Foldable section: % ===== Name … % ===', b: '% ===== ${1:Name}\n$0\n% ===' },
    { p: 'scope', d: 'Scope (shift / scale a group)', b: '\\begin{scope}[${1:xshift=2cm}]\n  $0\n\\end{scope}' },
  ];

  // Plain symbols: the command itself, nothing to fill in.
  const sym = (p, d) => ({ p, d, b: '\\' + p });
  const SOLUTION_SNIPPETS = [
    // math modes / structure
    { p: 'display', d: 'Display math block $$ … $$', b: '$$\n${1:}\n$$' },
    { p: 'inline', d: 'Inline math $ … $', b: '$${1:x}$' },
    { p: 'equation', d: 'Display equation (same as $$ … $$)', b: '\\begin{equation}\n  ${1:}\n\\end{equation}' },
    { p: 'align', d: 'Aligned equations, no $$ needed', b: '\\begin{align}\n  ${1:a} &= ${2:b} \\\\\n  &= ${3:c}\n\\end{align}' },
    { p: 'aligned', d: 'Aligned equations (inside $$)', b: '$$\n\\begin{aligned}\n  ${1:a} &= ${2:b} \\\\\n  &= ${3:c}\n\\end{aligned}\n$$' },
    { p: 'cases', d: 'Piecewise / cases', b: '\\begin{cases}\n  ${1:a}, & ${2:x > 0} \\\\\n  ${3:b}, & ${4:x \\le 0}\n\\end{cases}' },
    { p: 'boxed', d: 'Boxed final answer', b: '\\boxed{${1:answer}}' },
    // fractions, roots, calculus
    { p: 'frac', d: 'Fraction', b: '\\frac{${1:a}}{${2:b}}' },
    { p: 'dfrac', d: 'Full-size fraction', b: '\\dfrac{${1:a}}{${2:b}}' },
    { p: 'sqrt', d: 'Square root', b: '\\sqrt{${1:x}}' },
    { p: 'nroot', d: 'n-th root', b: '\\sqrt[${1:3}]{${2:x}}' },
    { p: 'dd', d: 'Differential: \\dd{x} → upright d x', b: '\\dd{${1:x}}' },
    { p: 'dv', d: 'Derivative dx/dt', b: '\\dv{${1:x}}{${2:t}}' },
    { p: 'dvn', d: 'n-th derivative d²x/dt²', b: '\\dv[${1:2}]{${2:x}}{${3:t}}' },
    { p: 'pdv', d: 'Partial derivative ∂f/∂x', b: '\\pdv{${1:f}}{${2:x}}' },
    { p: 'pdvn', d: 'n-th partial derivative ∂²f/∂x²', b: '\\pdv[${1:2}]{${2:f}}{${3:x}}' },
    { p: 'int', d: 'Definite integral', b: '\\int_{${1:a}}^{${2:b}} ${3:f(x)}\\,\\dd{${4:x}}' },
    { p: 'oint', d: 'Closed-loop integral', b: '\\oint ${1:\\vec E} \\cdot \\dd{${2:\\vec A}}' },
    { p: 'sum', d: 'Sum', b: '\\sum_{${1:i=1}}^{${2:n}} ' },
    { p: 'lim', d: 'Limit', b: '\\lim_{${1:x \\to 0}} ' },
    // accents
    { p: 'vec', d: 'Vector arrow', b: '\\vec{${1:F}}' },
    { p: 'vb', d: 'Bold vector F', b: '\\vb{${1:F}}' },
    { p: 'vu', d: 'Unit vector r̂ (bold)', b: '\\vu{${1:r}}' },
    { p: 'hat', d: 'Hat accent', b: '\\hat{${1:x}}' },
    { p: 'dot', d: 'Time derivative (dot)', b: '\\dot{${1:x}}' },
    { p: 'ddot', d: 'Second time derivative', b: '\\ddot{${1:x}}' },
    { p: 'bar', d: 'Average / bar', b: '\\bar{${1:v}}' },
    // brackets
    { p: 'lr', d: 'Auto-sized ( … )', b: '\\left(${1:x}\\right)' },
    { p: 'lrb', d: 'Auto-sized [ … ]', b: '\\left[${1:x}\\right]' },
    { p: 'abs', d: 'Absolute value | … |', b: '\\abs{${1:x}}' },
    { p: 'norm', d: 'Norm ‖ … ‖', b: '\\norm{${1:v}}' },
    { p: 'pmatrix', d: 'Column vector', b: '\\begin{pmatrix} ${1:a} \\\\ ${2:b} \\\\ ${3:c} \\end{pmatrix}' },
    { p: 'underbrace', d: 'Brace with a label underneath', b: '\\underbrace{${1:x}}_{${2:\\text{label}}}' },
    { p: 'overset', d: 'Symbol above a sign', b: '\\overset{${1:!}}{${2:=}}' },
    // text and units
    { p: 'text', d: 'Words inside math', b: '\\text{${1:text}}' },
    { p: 'mathrm', d: 'Upright letters (d, e, units)', b: '\\mathrm{${1:d}}' },
    { p: 'unit', d: 'Unit after a number: 5 m/s', b: '\\,\\text{${1:m/s}}' },
    { p: 'sci', d: 'Scientific notation × 10ⁿ', b: '\\times 10^{${1:3}}' },
    { p: 'deg', d: 'Degrees °', b: '^\\circ' },
    // relations and operators
    sym('cdot', 'Dot product ·'), sym('times', 'Cross product ×'), sym('approx', '≈'), sym('propto', '∝'),
    sym('pm', '±'), sym('infty', '∞'), sym('to', '→ (limit, mapping)'), sym('Rightarrow', '⇒ implies'),
    sym('le', '≤'), sym('ge', '≥'), sym('ne', '≠'), sym('ll', '≪'), sym('gg', '≫'), sym('sim', '∼ order of'),
    sym('nabla', '∇'), sym('partial', '∂'), sym('perp', '⊥'), sym('parallel', '∥'),
    // greek
    sym('alpha', 'α'), sym('beta', 'β'), sym('gamma', 'γ'), sym('delta', 'δ'), sym('epsilon', 'ε'),
    sym('varepsilon', 'ε (curly)'), sym('theta', 'θ'), sym('lambda', 'λ'), sym('mu', 'μ'), sym('nu', 'ν'),
    sym('pi', 'π'), sym('rho', 'ρ'), sym('sigma', 'σ'), sym('tau', 'τ'), sym('phi', 'φ'), sym('varphi', 'φ (curly)'),
    sym('omega', 'ω'), sym('Gamma', 'Γ'), sym('Delta', 'Δ'), sym('Theta', 'Θ'), sym('Lambda', 'Λ'),
    sym('Sigma', 'Σ'), sym('Phi', 'Φ'), sym('Omega', 'Ω'),
  ];

  // Pixel position of a caret index inside a textarea (mirror-div trick).
  function caretXY(ta, pos) {
    const cs = getComputedStyle(ta);
    const div = document.createElement('div');
    ['boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize',
     'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
     'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'whiteSpace', 'wordWrap', 'overflowWrap']
      .forEach((k) => { div.style[k] = cs[k]; });
    div.style.position = 'absolute'; div.style.visibility = 'hidden'; div.style.top = '0'; div.style.left = '-9999px';
    div.style.overflow = 'hidden';
    div.textContent = ta.value.slice(0, pos);
    const span = document.createElement('span'); span.textContent = ta.value.slice(pos, pos + 1) || '.';
    div.appendChild(span);
    document.body.appendChild(div);
    const r = ta.getBoundingClientRect();
    const x = r.left + parseFloat(cs.borderLeftWidth) + span.offsetLeft - ta.scrollLeft;
    const y = r.top + parseFloat(cs.borderTopWidth) + span.offsetTop - ta.scrollTop;
    const h = span.offsetHeight;
    div.remove();
    return { x, y, h };
  }

  // Body -> { text, stops: [{ s, e }] } with stops in visiting order
  // (${1} ${2} … then $0, or the end of the text).
  function expandSnippet(body, indent) {
    body = body.replace(/\n/g, '\n' + indent);
    const found = [];
    let text = '', last = 0;
    body.replace(/\$\{(\d+):([^}]*)\}|\$(\d+)/g, (m, n1, def, n2, at) => {
      text += body.slice(last, at);
      const n = +(n1 != null ? n1 : n2);
      const val = n1 != null ? def : '';
      found.push({ n, s: text.length, e: text.length + val.length });
      text += val;
      last = at + m.length;
      return m;
    });
    text += body.slice(last);
    // A number used twice is visited once (the first copy).
    const seen = new Set();
    const stops = found.filter((f) => f.n > 0 && !seen.has(f.n) && seen.add(f.n)).sort((a, b) => a.n - b.n);
    const zero = found.find((f) => f.n === 0);
    stops.push(zero ? { s: zero.s, e: zero.s } : { s: text.length, e: text.length });
    return { text, stops: stops.map(({ s, e }) => ({ s, e })) };
  }

  /** Attaches completion + tab stops to a textarea.
      mode 'line': word at the start of a line, backslash optional, 2+ letters.
      mode 'cmd' : a \command anywhere, 1+ letters after the backslash. */
  const INDENT = '  ';      // what Tab inserts in the code boxes (matches the snippets' indent)
  function attachSnippets(ta, list, mode) {
    let pop = null;          // { start, end, items, index, el }
    let stops = null;        // { list: [{s,e}], i, len }
    let inserting = false;

    function close() { if (pop && pop.el) pop.el.remove(); pop = null; }
    function endStops() { stops = null; }

    function word(force) {
      const v = ta.value, pos = ta.selectionStart;
      if (pos !== ta.selectionEnd) return null;
      const lineStart = v.lastIndexOf('\n', pos - 1) + 1;
      const before = v.slice(lineStart, pos);
      if (mode === 'line') {
        const m = before.match(/^(\s*)(\\?[A-Za-z]*)$/);
        return m ? { start: lineStart + m[1].length, end: pos, q: m[2].replace(/^\\/, '') } : null;
      }
      // \command not preceded by another backslash (\\ is a line break)
      const m = before.match(/(^|[^\\])\\([A-Za-z]*)$/);
      if (m) return { start: pos - m[2].length - 1, end: pos, q: m[2] };
      return force ? { start: pos, end: pos, q: '' } : null;
    }
    function matches(q) {
      const lq = q.toLowerCase();
      const starts = list.filter((s) => s.p.toLowerCase().startsWith(lq));
      // Exact-case first, so \D lists Delta before delta.
      starts.sort((a, b) => (b.p.startsWith(q) ? 1 : 0) - (a.p.startsWith(q) ? 1 : 0));
      const inner = lq ? list.filter((s) => !s.p.toLowerCase().startsWith(lq) && s.p.toLowerCase().includes(lq)) : [];
      return starts.concat(inner);
    }
    function update(force) {
      const w = word(force);
      const min = mode === 'line' ? 2 : 1;
      if (!w || (!force && w.q.length < min)) { close(); return; }
      const items = matches(w.q);
      if (!items.length) { close(); return; }
      const keep = pop && pop.items[pop.index] ? items.indexOf(pop.items[pop.index]) : -1;
      pop = Object.assign(pop || {}, { start: w.start, end: w.end, items, index: Math.max(0, keep) });
      render();
    }
    function render() {
      if (!pop) return;
      let el = pop.el;
      if (!el) {
        el = pop.el = document.createElement('div');
        el.className = 'ed-snip';
        el.setAttribute('role', 'listbox');
        document.body.appendChild(el);
      }
      el.textContent = '';
      pop.items.forEach((s, i) => {
        const it = document.createElement('div');
        it.className = 'ed-snip-item' + (i === pop.index ? ' on' : '');
        it.setAttribute('role', 'option');
        const a = document.createElement('b'); a.textContent = mode === 'cmd' ? '\\' + s.p : s.p;
        const b = document.createElement('span'); b.textContent = s.d;
        it.append(a, b);
        // mousedown, not click: keeps focus (and the caret) in the textarea
        it.addEventListener('mousedown', (e) => { e.preventDefault(); accept(i); });
        it.addEventListener('mousemove', () => { if (pop && pop.index !== i) { pop.index = i; render(); } });
        el.appendChild(it);
      });
      const c = caretXY(ta, pop.start);
      const w = el.offsetWidth, h = el.offsetHeight;
      let top = c.y + c.h + 2;
      if (top + h > window.innerHeight - 8) top = Math.max(8, c.y - h - 2);
      el.style.left = Math.max(8, Math.min(c.x, window.innerWidth - w - 8)) + 'px';
      el.style.top = top + 'px';
      const on = el.children[pop.index];
      if (on) on.scrollIntoView({ block: 'nearest' });
    }
    function accept(i) {
      if (!pop || ta.readOnly) { close(); return; }
      const s = pop.items[i == null ? pop.index : i];
      const { start, end } = pop;
      close();
      if (!s) return;
      const v = ta.value;
      const lineStart = v.lastIndexOf('\n', start - 1) + 1;
      const indent = v.slice(lineStart, start).match(/^\s*/)[0];
      const { text, stops: rel } = expandSnippet(s.b, indent);
      ta.focus();
      ta.setSelectionRange(start, end);
      // execCommand keeps Ctrl+Z working and fires the input event that
      // updates the draft; setRangeText is the fallback where it's missing.
      inserting = true;
      let ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      if (!ok) { ta.setRangeText(text, start, end, 'end'); ta.dispatchEvent(new Event('input')); }
      inserting = false;
      const abs = rel.map((r) => ({ s: start + r.s, e: start + r.e }));
      // Only the end stop: nothing to visit, just place the caret.
      if (abs.length === 1) { ta.setSelectionRange(abs[0].s, abs[0].e); endStops(); return; }
      stops = { list: abs, i: 0, len: ta.value.length };
      ta.setSelectionRange(abs[0].s, abs[0].e);
    }
    // Tab / Shift+Tab, as in a code editor: Tab inserts INDENT at the caret;
    // with several lines selected (or with Shift) it indents / outdents each
    // whole line and keeps them selected. Goes through execCommand like
    // insert() so Ctrl+Z undoes it in one step.
    function indent(out) {
      if (ta.readOnly) return;
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const multi = v.slice(s, e).includes('\n');
      inserting = true;
      if (!out && !multi) { replaceRange(s, e, INDENT); inserting = false; return; }
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      // A selection ending at the very start of a line doesn't include it.
      let le = v.indexOf('\n', multi && v[e - 1] === '\n' ? e - 1 : e);
      if (le < 0) le = v.length;
      let first = 0, total = 0;
      const lines = v.slice(ls, le).split('\n').map((l, i) => {
        let d = 0;
        if (out) { const m = l.match(/^(\t| {1,2})/); if (m) { d = -m[0].length; l = l.slice(m[0].length); } }
        else if (l.length) { d = INDENT.length; l = INDENT + l; }
        if (i === 0) first = d;
        total += d;
        return l;
      });
      if (total) replaceRange(ls, le, lines.join('\n'));
      inserting = false;
      const ns = Math.max(ls, s + first);
      ta.setSelectionRange(ns, s === e ? ns : Math.max(ns, e + total));
    }
    function replaceRange(start, end, text) {
      ta.setSelectionRange(start, end);
      let ok = false;
      try { ok = document.execCommand(text ? 'insertText' : 'delete', false, text); } catch (err) { ok = false; }
      if (!ok) { ta.setRangeText(text, start, end, 'end'); ta.dispatchEvent(new Event('input')); }
    }
    // Enter, as in a code editor: the new line keeps this line's indentation.
    // On a line that is only indentation (nothing after the caret), Enter
    // steps one level back instead, until none is left; then it makes a new
    // line again. Not wrapped in `inserting`, so tab stops follow the edit.
    function newline() {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      let le = v.indexOf('\n', e);
      if (le < 0) le = v.length;
      const before = v.slice(ls, s);
      const lead = before.match(/^[ \t]*/)[0];
      if (s === e && lead && before === lead && !v.slice(e, le).trim()) {
        const cut = lead.endsWith('\t') ? 1 : (lead.length % INDENT.length || INDENT.length);
        replaceRange(s - cut, s, '');
        return;
      }
      replaceRange(s, e, '\n' + lead);
    }
    function goStop(dir) {
      const n = stops.i + dir;
      if (n < 0) return;
      stops.i = n;
      const st = stops.list[n];
      ta.setSelectionRange(st.s, st.e);
      if (n === stops.list.length - 1) endStops();     // reached the end
    }

    ta.addEventListener('input', (e) => {
      if (inserting) return;
      // A fold or unfold (editor/highlight.js) is not typing.
      if (ta._edFolding) { close(); endStops(); return; }
      // Keep tab stops in place while the current one is being typed into.
      if (stops) {
        const delta = ta.value.length - stops.len;
        stops.len = ta.value.length;
        const cur = stops.list[stops.i];
        const caret = ta.selectionStart;
        if (caret < cur.s || caret > cur.e + delta) endStops();
        else {
          cur.e += delta;
          for (let j = stops.i + 1; j < stops.list.length; j++) { stops.list[j].s += delta; stops.list[j].e += delta; }
        }
      }
      if (e.inputType === 'insertText' || e.inputType === 'deleteContentBackward') update(false);
      else close();
    });
    ta.addEventListener('keydown', (e) => {
      // Read-only (a version you can't change): no snippets, Tab or Enter
      // handling; the browser's own keys still select and copy.
      if (ta.readOnly) return;
      if ((e.ctrlKey || e.metaKey) && e.key === ' ') { e.preventDefault(); update(true); return; }
      // Alt+arrows / Alt+N switch problems (keyboard navigation): leave the
      // list and any tab stops to that instead of moving inside them.
      if (e.altKey) { close(); endStops(); return; }
      if (pop) {
        const n = pop.items.length;
        if (e.key === 'ArrowDown') { e.preventDefault(); pop.index = (pop.index + 1) % n; render(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); pop.index = (pop.index - 1 + n) % n; render(); return; }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); accept(); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (/^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) close();
      }
      if (stops) {
        if (e.key === 'Tab') { e.preventDefault(); goStop(e.shiftKey ? -1 : 1); return; }
        if (e.key === 'Escape') { e.preventDefault(); endStops(); }
      }
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); indent(e.shiftKey); }
      // Shift+Enter stays a plain line break, without indentation.
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing) { e.preventDefault(); newline(); }
    });
    ta.addEventListener('blur', () => { close(); endStops(); });
    ta.addEventListener('scroll', close);
    ta.addEventListener('mousedown', () => { close(); endStops(); });
    window.addEventListener('resize', close);
  }
  // SVG box: the same start-of-line completion, for the usual shapes.
  // Colours are the theme ones (#000 text, #f00 / #00f accents, #eee surface).
  const SVG_SNIPPETS = [
    { p: 'layer', d: 'Layer: appears at the next step', b: '<g data-layer="${1:Name}">\n  $0\n</g>' },
    { p: 'layersteps', d: 'Layer with steps of its own (data-step="2" on an element inside)', b: '<g data-layer="${1:Name}" data-steps="${2:2}">\n  $0\n</g>' },
    { p: 'line', d: 'Line', b: '<line x1="${1:0}" y1="${2:0}" x2="${3:100}" y2="${4:0}" stroke="${5:#000}" stroke-width="${6:2}"/>' },
    { p: 'arrow', d: 'Arrow (uses an arrowhead marker)', b: '<line x1="${1:0}" y1="${2:0}" x2="${3:100}" y2="${4:0}" stroke="${5:#f00}" stroke-width="2" marker-end="url(#${6:head-red})"/>' },
    { p: 'arrowhead', d: 'Arrowhead marker (one per colour)', b: '<defs>\n  <marker id="${1:head-red}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">\n    <path d="M0 0 10 5 0 10z" fill="${2:#f00}"/>\n  </marker>\n</defs>' },
    { p: 'dashed', d: 'Dashed line', b: '<line x1="${1:0}" y1="${2:0}" x2="${3:100}" y2="${4:0}" stroke="${5:#000}" stroke-width="1.5" stroke-dasharray="6 4"/>' },
    { p: 'rect', d: 'Rectangle (block)', b: '<rect x="${1:0}" y="${2:0}" width="${3:60}" height="${4:40}" fill="${5:#eee}" stroke="#000" stroke-width="2"/>' },
    { p: 'circle', d: 'Circle', b: '<circle cx="${1:0}" cy="${2:0}" r="${3:20}" fill="none" stroke="${4:#000}" stroke-width="2"/>' },
    { p: 'dot', d: 'Filled point', b: '<circle cx="${1:0}" cy="${2:0}" r="3" fill="${3:#000}"/>' },
    { p: 'polygon', d: 'Polygon (incline, triangle…)', b: '<polygon points="${1:0,100 160,100 160,20}" fill="${2:#eee}" stroke="#000" stroke-width="2"/>' },
    { p: 'path', d: 'Path', b: '<path d="M${1:0 0} L${2:100 0}" fill="none" stroke="${3:#000}" stroke-width="2"/>' },
    { p: 'text', d: 'Text label', b: '<text x="${1:0}" y="${2:0}" font-size="${3:16}" font-style="italic" fill="${4:#000}">${5:F}</text>' },
  ];

  attachSnippets(tikzEl, TIKZ_SNIPPETS, 'line');
  attachSnippets(svgEl, SVG_SNIPPETS, 'line');
  attachSnippets(solEl, SOLUTION_SNIPPETS, 'cmd');

  /* Figure settings on the clipboard. Copying the whole figure from the
     TikZ box (\begin{tikzpicture} … \end{tikzpicture} selected) or the SVG
     box (all of it) puts its scale (when it isn't 1) and its filled step
     captions on comment lines before it:
       % scale: 0.80                <!-- scale: 0.80 -->
       % caption 2: Weight $mg$     <!-- caption 2: Weight $mg$ -->
     ("--" in an SVG comment is written -&#45;, which a comment can't hold.)
     Pasting text that starts with such lines, into either box, leaves them
     out and sets them on this problem: the scale, and — if any caption
     line came — all the captions (a step with no line gets none). The code
     itself never holds these lines. */
  const HEAD_LINE = /^[ \t]*(?:%[ \t]*(scale|caption[ \t]+\d+):[ \t]?(.*?)|<!--[ \t]*(scale|caption[ \t]+\d+):[ \t]?(.*?)[ \t]*-->)[ \t]*$/;
  // The settings lines at the start of text, or null when there are none.
  function readFigHead(text) {
    const head = { scale: null, captions: null };
    let at = 0;
    while (at < text.length) {
      const nl = text.indexOf('\n', at), end = nl < 0 ? text.length : nl;
      const m = HEAD_LINE.exec(text.slice(at, end).replace(/\r$/, ''));
      if (!m) break;
      const key = (m[1] || m[3]).replace(/\s+/g, ' '), val = m[1] ? m[2] : m[4].replace(/&#45;/g, '-');
      if (key === 'scale') {
        if (!/^\d*\.?\d+$/.test(val.trim()) || !(parseFloat(val) > 0)) break;
        head.scale = parseFloat(val);
      } else {
        const i = parseInt(key.slice(8), 10);
        if (!(i >= 1 && i <= 200)) break;
        (head.captions = head.captions || [])[i - 1] = val;
      }
      at = nl < 0 ? text.length : nl + 1;
    }
    return at ? Object.assign(head, { rest: text.slice(at) }) : null;
  }
  const copyWithHead = (kind) => (text) => {
    if (!cur || readFigHead(text)) return text;
    const whole = kind === 'svg'
      ? !!text.trim() && text.trim() === svgEl.value.trim()
      : /\\begin\s*\{tikzpicture\}/.test(text) && /\\end\s*\{tikzpicture\}/.test(text);
    if (!whole) return text;
    const d = draft(), sc = draftScale(d), lines = [];
    if (sc !== 1) lines.push(['scale', sc.toFixed(2)]);
    for (let i = 0; i < stepState.n; i++) {
      const c = ((d.captions || [])[i] || '').trim();
      if (c) lines.push([`caption ${i + 1}`, c]);
    }
    if (!lines.length) return text;
    return lines.map(([k, v]) => (kind === 'svg'
      ? `<!-- ${k}: ${v.replace(/--/g, '-&#45;').replace(/-$/, '&#45;')} -->`
      : `% ${k}: ${v}`)).join('\n') + '\n' + text;
  };
  [tikzEl, svgEl].forEach((ta) => ta.addEventListener('paste', (e) => {
    if (!cur || ta.disabled || ta.readOnly || !e.clipboardData) return;
    const head = readFigHead(e.clipboardData.getData('text/plain'));
    if (!head) return;
    e.preventDefault();
    if (head.rest) {
      // Through execCommand, like typing: Ctrl+Z works, the input event saves it.
      let ok = false;
      try { ok = document.execCommand('insertText', false, head.rest); } catch (err) { ok = false; }
      if (!ok) { ta.setRangeText(head.rest, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
    }
    const done = [];
    if (head.scale != null) {
      const before = draftScale(draft());
      setDraftScale(head.scale, true);
      if (draftScale(draft()) !== before) done.push(`scale ${draftScale(draft()).toFixed(2)}`);
    }
    if (head.captions) {
      const d = draft();
      d.captions = Array.from(head.captions, (c) => c || '');
      persistDrafts(); markItem(); refreshState(); renderCaptions(); renderCaption();
      const n = d.captions.filter((c) => c.trim()).length;
      done.push(`${n} caption${n === 1 ? '' : 's'}`);
    }
    if (done.length) {
      const msg = done.join(' and ');
      toast(`${msg[0].toUpperCase()}${msg.slice(1)} taken from the pasted figure.`, 'ok');
    }
  }));

  // Syntax colours (editor/highlight.js).
  // Code boxes get VS Code-style line numbers.
  edHighlight(tikzEl, 'tikz', { lineNumbers: true, fold: true, copyText: copyWithHead('tikz') });
  edHighlight(svgEl, 'svg', { lineNumbers: true, copyText: copyWithHead('svg') });

  // "↩ Wrap" (TikZ and SVG boxes): wrap long lines instead of scrolling
  // sideways. One choice for both boxes and every problem, remembered in
  // this browser; line numbers stay on each line's first row.
  let codeWrap = true;
  try { codeWrap = localStorage.getItem(LS.wrap) !== '0'; } catch (e) { /* ignore */ }
  function applyCodeWrap() {
    [tikzEl, svgEl].forEach((ta) => { if (ta._edHl && ta._edHl.setWrap) ta._edHl.setWrap(codeWrap); });
    ['edWrapTikz', 'edWrapSvg'].forEach((id) => { const b = $(id); if (b) b.setAttribute('aria-pressed', String(codeWrap)); });
  }
  ['edWrapTikz', 'edWrapSvg'].forEach((id) => {
    const b = $(id);
    if (!b) return;
    b.addEventListener('click', () => {
      codeWrap = !codeWrap;
      try { localStorage.setItem(LS.wrap, codeWrap ? '1' : '0'); } catch (e) { /* ignore */ }
      applyCodeWrap();
    });
  });
  applyCodeWrap();

  // "Fold all" (TikZ box): folds every block inside the picture (% =====
  // sections, \onstep, scopes, \foreach bodies), inner ones too; while
  // anything is folded it is
  // "Unfold all". The arrows in the gutter fold one block at a time.
  const foldBtn = $('edFoldTikz');
  let tikzFolded = false;
  tikzEl.addEventListener('edfold', (e) => {
    tikzFolded = e.detail.folded > 0;
    foldBtn.hidden = !tikzFolded && !e.detail.foldable;
    foldBtn.textContent = tikzFolded ? '⊞ Unfold all' : '⊟ Fold all';
  });
  foldBtn.addEventListener('click', () => {
    if (tikzFolded) tikzEl._edHl.unfoldAll(); else tikzEl._edHl.foldAll();
  });
  edHighlight(solEl, 'latex');


  /* ───────────────────────── site version ─────────────────────────
     Pale "13.3.0 | 1.0.1 | L4" in the top bar: site, editor, and this key's
     access level (see setMe). site-version.json
     holds two numbers: "version", the main site's (the one CURRENT_VERSION in
     js/quiz-engine.js is compared with), and "editor", bumped for a release
     that changes only the editor — so editors can get an update without
     every student being asked to reload. The editor shares the site's code
     (figure.js, solution-render.js, course-config.js, ...), so a new site
     version outdates it too.

     The versions this page is running are the ones site-version.json said
     when it loaded (the editor has no copy of CURRENT_VERSION, so there is
     no extra place to bump). Re-checked every 5 minutes and when the tab
     comes back; once either number moves on, that part of the label turns
     red — "(outdated)!" — and tapping it reloads.

     Reloading is safe: drafts and history live in localStorage, which a
     reload never touches (they are flushed first, see flushDrafts). Only the
     service worker's file cache is cleared, the same way the main site does,
     so one reload is enough to get the new files. */
  const VERSION_URL = '/site-version.json';   // not version.json: see VERSION_MANIFEST_URL in js/quiz-engine.js
  const VERSION_CHECK_MS = 5 * 60 * 1000;
  let versionsAtLoad = null;             // { site, editor } as first read
  let editorOutdated = false;            // either number moved on since this window loaded
  async function fetchSiteVersions() {
    try {
      const r = await fetch(VERSION_URL + '?_=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return null;
      const d = await r.json();
      const pick = (v) => (typeof v === 'string' && v.trim()) || null;
      const site = d && pick(d.version);
      return site ? { site, editor: pick(d.editor) } : null;
    } catch (e) { return null; }
  }
  let versionsNow = null;                // the latest read, for redrawing the label
  async function checkSiteVersion() {
    const v = await fetchSiteVersions();
    if (!v) return editorOutdated;                    // offline / server hiccup: keep what is shown
    if (!versionsAtLoad) versionsAtLoad = v;
    versionsNow = v;
    return renderVersionLabel();
  }
  // "13.3.0 | 1.0.1 | L4": the site's version, the editor's, and this key's
  // access level (once the server has confirmed it). A number that moved on
  // since this window loaded turns red, "(outdated)!", and tapping reloads.
  function renderVersionLabel() {
    const el = $('edVer');
    if (!versionsAtLoad || !versionsNow) return editorOutdated;
    const parts = [
      { name: 'Site', loaded: versionsAtLoad.site, now: versionsNow.site },
      { name: 'Editor', loaded: versionsAtLoad.editor, now: versionsNow.editor },
    ].filter((p) => p.loaded || p.now);
    parts.forEach((p) => { p.outdated = p.now !== p.loaded; });
    const outdated = parts.some((p) => p.outdated);
    editorOutdated = outdated;
    el.hidden = false;
    el.classList.toggle('outdated', outdated);
    el.textContent = '';
    parts.forEach((p, i) => {
      if (i) el.append(' | ');
      const span = document.createElement('span');
      span.className = 'ed-ver-part' + (p.outdated ? ' outdated' : '');
      span.textContent = (p.loaded || '?') + (p.outdated ? ' (outdated)!' : '');
      el.append(span);
    });
    const what = parts.map((p) => `${p.name.toLowerCase()} ${p.loaded || '?'}`).join(', ')
      + (levelKnown ? `, access level ${editorLevel} (${LEVEL_NAMES[editorLevel] || '?'})` : '');
    const out = parts.filter((p) => p.outdated).map((p) => `${p.name.toLowerCase()} ${p.now || '(none)'}`);
    el.title = outdated ? `New ${out.join(' and ')} ${out.length > 1 ? 'are' : 'is'} out. Tap to reload; drafts are kept.` : what.charAt(0).toUpperCase() + what.slice(1);
    el.disabled = !outdated;
    // The site's "New version available" window (#update-banner), until
    // dismissed for these versions.
    const banner = $('update-banner');
    if (banner) {
      const fresh = parts.filter((p) => p.outdated).map((p) => (parts.length > 1 ? p.name + ' ' : '') + (p.now || '?')).join(' | ');
      $('banner-new-version').textContent = fresh;
      banner.classList.toggle('visible', outdated && banner.dataset.dismissed !== fresh);
    }
    return outdated;
  }
  // Re-checked right before anything is written (saves, rebuilds): a window
  // left open across a deploy still runs the old code — old preamble, old
  // figure processing, old build stamp — and must not publish with it. A
  // failed check (offline) does not block; the last known answer stands.
  async function editorIsOutdated() {
    await checkSiteVersion();
    return editorOutdated;
  }
  // Same message the main site sends (sw.js 'purge-update-cache'); resolves
  // regardless, so a missing or silent service worker never blocks reload.
  function purgeSwCache() {
    return new Promise((resolve) => {
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { resolve(); return; }
      const ch = new MessageChannel();
      const t = setTimeout(resolve, 2000);
      ch.port1.onmessage = () => { clearTimeout(t); resolve(); };
      try { navigator.serviceWorker.controller.postMessage({ type: 'purge-update-cache' }, [ch.port2]); }
      catch (e) { clearTimeout(t); resolve(); }
    });
  }
  $('edVer').addEventListener('click', async () => {
    if (!$('edVer').classList.contains('outdated')) return;
    flushDrafts();
    $('edVer').textContent = 'Updating…';
    await purgeSwCache();
    location.reload();
  });
  checkSiteVersion();
  setInterval(() => { if (!document.hidden) checkSiteVersion(); }, VERSION_CHECK_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSiteVersion(); });

  /* ───────────────────────── site identicon ─────────────────────────
     The forum identicon of whoever is signed in on the main site in this
     browser, shown after the @name. Read-only use of the main site's own
     storage (same origin, js/forum.js): the claimed nickname, and its avatar
     cache, keyed by lowercased nickname. A cache miss is fetched from
     DiceBear with the same URL and seed the site uses (claim-nickname.ts)
     and written back into that cache, as forum.js itself would.
     Nothing shows if no nickname is claimed here. */
  const SITE_NICK_KEY = P + '_forum_nickname';
  const SITE_AVATAR_CACHE_KEY = P + '_forum_avatar_cache';
  const DICEBEAR_IDENTICON = 'https://api.dicebear.com/10.x/identicon/svg?seed=';
  function readAvatarCache() {
    try { const c = JSON.parse(localStorage.getItem(SITE_AVATAR_CACHE_KEY)); return c && typeof c === 'object' ? c : {}; }
    catch (e) { return {}; }
  }
  async function siteIdenticonSvg(nick) {
    const hit = readAvatarCache()[nick.toLowerCase()];
    if (hit && hit.svg) return hit.svg;
    try {
      const r = await fetch(DICEBEAR_IDENTICON + encodeURIComponent(nick));
      if (!r.ok) return null;
      const svg = await r.text();
      const c = readAvatarCache();
      c[nick.toLowerCase()] = { svg, at: Date.now() };
      try { localStorage.setItem(SITE_AVATAR_CACHE_KEY, JSON.stringify(c)); } catch (e) { /* best-effort */ }
      return svg;
    } catch (e) { return null; }
  }
  async function showSiteIdenticon() {
    const el = $('edFace');
    if (!el) return;
    let nick = null;
    try { nick = (localStorage.getItem(SITE_NICK_KEY) || '').trim() || null; } catch (e) {}
    if (!nick) { el.hidden = true; el.textContent = ''; return; }
    const svg = await siteIdenticonSvg(nick);
    if (!svg) { el.hidden = true; return; }
    // Shown as an <img>, not inlined: an SVG loaded as an image can't run
    // script or fetch anything, so this third-party markup needs no
    // sanitizing — and DiceBear's <use href="#row-…"> squares (which
    // DOMPurify always strips) render as they should.
    const img = document.createElement('img');
    img.alt = '';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    el.textContent = '';
    el.appendChild(img);
    el.title = `Signed in on the site as @${nick}`;
    el.hidden = false;
  }
  // Claiming, renaming or dropping the nickname in another tab updates this.
  window.addEventListener('storage', (e) => {
    if (e.key === SITE_NICK_KEY || e.key === null) showSiteIdenticon();
  });

  /* ───────────────────────── keyboard navigation ─────────────────────────
     Alt+↑ / Alt+↓  previous / next problem, in sidebar order. With a
                    "has work" filter on, only the problems it shows.
     Alt+N          next problem with no work at all (no dot), wrapping
                    around; retired problems are skipped.
     Work from inside the text boxes too (e.code, so a Mac's Option+N
     doesn't type "˜"), and never fire while the key gate is up. */
  const untouched = (p) => !dotEntry(p.key) && !(localCounts(p.key) && hasContent(drafts[p.key]));
  function stepProblem(dir) {
    const pool = onlyTouched ? problems.filter((p) => !untouched(p) || p === cur)
      : onlyOthers ? problems.filter((p) => othersOnly(p.key) || p === cur)
      : problems;
    const i = pool.indexOf(cur);
    const next = pool[i + dir];
    if (next) select(next.key);
    else toast(dir > 0 ? 'Last problem.' : 'First problem.');
  }
  function nextEmpty() {
    const start = problems.indexOf(cur);
    for (let k = 1; k <= problems.length; k++) {
      const p = problems[(start + k) % problems.length];
      if (!p.retired && untouched(p) && p !== cur) { select(p.key); return; }
    }
    toast('Every problem has some work.', 'ok');
  }
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || !cur || !gate.hidden || !problems.length) return;
    if (e.code === 'ArrowDown' && !e.shiftKey) { e.preventDefault(); stepProblem(1); }
    else if (e.code === 'ArrowUp' && !e.shiftKey) { e.preventDefault(); stepProblem(-1); }
    else if (e.code === 'KeyN' && !e.shiftKey) { e.preventDefault(); nextEmpty(); }
  });

  /* ───────────────────────── boot ───────────────────────── */
  let booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    if (editorName === null) {
      // Reload path: the key is already stored, so confirm it still works
      // before showing the editor at all.
      try {
        setMe(await SolutionStore.whoami());
      } catch (e) {
        booted = false;
        if (e && e.auth) localStorage.removeItem(LS.key);   // revoked / wrong key
        showGate(e && e.auth
          ? 'That key was not accepted. Check it, or ask for a new one.'
          : (e && e.message) || 'Could not reach the server.');
        return;
      }
    }
    $('edWho').textContent = '';
    // The name doubles as the sign-out button.
    const who = document.createElement('button');
    who.className = 'ed-who-name'; who.title = 'Sign out';
    who.textContent = editorName ? '@' + editorName : 'editor';
    who.addEventListener('click', () => openSignOut(who));
    // No picture beside the name in the redesign (showSiteIdenticon stays
    // for a later use; it does nothing without #edFace).
    $('edWho').append(who);
    try {
      const idx = await SolutionStore.index();
      serverIndex = idx.index;
      setServerRows(idx.rows);
    } catch (e) { serverIndex = {}; setServerRows([]); }
    // The review queue, for reviewers (level 3+).
    $('edReviews').hidden = editorLevel < 3 || SolutionStore.isMock;
    if (!$('edReviews').hidden) refreshReviewCount();
    // For the "Who wrote this solution?" list, so publishing never waits on it.
    SolutionStore.editors().then((l) => { editorsCache = editorsCache || l; }).catch(() => {});
    if (SolutionStore.isMock) {
      const w = $('edWho');
      const m = document.createElement('span'); m.className = 'ed-mock'; m.textContent = ' | offline stand-in';
      w.appendChild(m);
    }
    problems = await loadAllProblems();
    window.edxProblems = problems;     // the side menu's search reads the problem text (editor-rd.js)
    if (!problems.length) {
      $('edList').textContent = '';
      const n = document.createElement('div'); n.className = 'ed-note';
      n.textContent = 'Could not load the problem files. ';
      const retry = document.createElement('button'); retry.className = 'ed-link'; retry.textContent = 'Retry';
      retry.addEventListener('click', () => { booted = false; $('edList').textContent = 'Loading problems…'; boot(); });
      n.appendChild(retry); $('edList').appendChild(n);
      if (window.edxReady) window.edxReady('app');
      return;
    }
    problems.forEach((p) => byKey.set(p.key, p));
    renderList();
    const last = localStorage.getItem(LS.last), linked = hashKey();
    select(byKey.has(linked) ? linked : byKey.has(last) ? last : problems[0].key, !!byKey.has(linked));
    if (window.edxReady) window.edxReady('app');
  }

  renderViewer();
  if (validKey(localStorage.getItem(LS.key))) boot();
  else showGate('');
})();
