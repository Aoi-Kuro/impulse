/* Editor manual — the Manual button of /editor.
   The practice site's manual (js/screens/manual.js, css/manual.css and its
   #manualScreen redesign rules): ‹ Editor manual, then the chapters (search,
   a coloured tile each, folding open to their pages), the page (chapter
   above its title, sections, Previous | Next) and On this page. Content
   lives in editor/manual.json, so the copy can be edited without touching
   code. Unlike the site's, this one scrolls inside its own layer
   (#edManual), so headings and On this page follow that layer.

   Pages can embed live examples that run on the editor's own engines, so
   an example always looks exactly like the editor and the site show it:
     .edm-demo[data-demo="tikz"]  TikZ → TikZJax, through the editor's own
                                  compile queue and preamble (window.edCompileTikz)
     .edm-demo[data-demo="svg"]   SVG body → svgfBuild (editor/svg-figure.js)
     .edm-demo[data-demo="sol"]   solution text → renderSolutionInto
   Each holds a <textarea> with the starting code, optionally a
   <p class="edm-note"> shown underneath, and for TikZ data-caps='[…]'
   (one caption per step). Links <a data-goto="page-id"> open another page.
   .edm-mock blocks are inert drawings of the editor, built from its own
   classes where they exist, with .edm-n numbered dots. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const screen = $('edManual'), sidebar = $('edmSidebar'), content = $('edmContent'), btn = $('edManualBtn');
  const toc = $('edmToc'), search = $('edmSearch');
  if (!screen || !sidebar || !content || !btn) return;

  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const svgEl = (cls, paths) => {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    paths.forEach((d) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); });
    return s;
  };

  // Shown if editor/manual.json can't be fetched.
  const FALLBACK = [{
    id: 'unavailable', title: 'Manual unavailable',
    subsections: [{ id: 'unavailable-notice', title: 'Content could not be loaded',
      html: '<p>The manual could not be loaded. Check the connection and open it again.</p>' }],
  }];
  let sections = null;
  const ready = fetch('/editor/manual.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('bad response'))))
    .then((d) => { sections = Array.isArray(d) && d.length ? d : FALLBACK; })
    .catch(() => { sections = FALLBACK; });

  // Kept while the page is loaded (memory only), so flipping between the
  // manual and a problem returns to the page you were reading.
  const expanded = new Set();
  let active = null;
  let query = '';

  /* ── open / close ── */
  const isOpen = () => !screen.hidden;
  async function open() {
    screen.hidden = false;
    screen.classList.remove('fading-out');
    btn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('man-open');
    if (!sections) {
      sidebar.textContent = '';
      sidebar.append(mk('div', 'manual-loading', 'Loading…'));
      await ready;
    }
    renderSidebar();
    renderContent();
  }
  function close() {
    btn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('man-open');
    screen.classList.add('fading-out');
    setTimeout(() => { screen.hidden = true; screen.classList.remove('fading-out'); }, 200);
  }
  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  $('edManualClose')?.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen() || document.querySelector('.ed-lc-back')) return;
    const t = e.target;
    if (t === search && search.value) { search.value = ''; query = ''; renderSidebar(); return; }
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && screen.contains(t)) { t.blur(); return; }
    close();
  });

  /* ── chapters ── */
  // Each chapter's coloured tile, by its id in editor/manual.json, drawn
  // like the site's chapter tiles; an unknown chapter gets a grey dot.
  const ICONS = {
    start: ['#ff9f0a', ['M5 21V4', 'M5 4h11l-2 4 2 4H5']],
    tikz:  ['#0a84ff', ['M4 4v16h16Z', 'M8 12v4h4Z']],
    svg:   ['#ff375f', ['M9 3a6 6 0 1 1 0 12 6 6 0 0 1 0-12Z', 'M12 12h9v9h-9Z']],
    text:  ['#30b158', ['M4 20h4L19 9l-4-4L4 16Z', 'M13 7l4 4']],
    save:  ['#5e5ce6', ['M12 15V4', 'M7 9l5-5 5 5', 'M4 15v5h16v-5']],
    tools: ['#8e8e93', ['M4 7h10', 'M18 7h2', 'M16 5v4', 'M4 17h4', 'M12 17h8', 'M10 15v4']],
  };
  function tile(s) {
    const [color, paths] = ICONS[s.id] || ['#8e8e93', ['M12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z']];
    const t = mk('span', 'man-tile');
    t.style.background = color;
    t.setAttribute('aria-hidden', 'true');
    t.append(svgEl(null, paths));
    return t;
  }
  function subBtn(sub, cls) {
    const on = sub.id === active;
    const b = mk('button', cls + (on ? ' active' : ''), sub.title);
    b.type = 'button';
    if (on) b.setAttribute('aria-current', 'page');
    b.addEventListener('click', () => select(sub.id));
    return b;
  }

  // Search: pages whose title or text has every word typed.
  const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').toLowerCase();
  function hits(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const out = [];
    sections.forEach((s) => s.subsections.forEach((sub) => {
      const title = sub.title.toLowerCase();
      const text = title + ' ' + s.title.toLowerCase() + ' ' + plain(sub.html || '');
      if (words.every((w) => text.includes(w))) out.push({ s, sub, inTitle: words.every((w) => title.includes(w)) });
    }));
    return out.sort((a, b) => b.inTitle - a.inTitle);
  }
  search?.addEventListener('input', () => { query = search.value; renderSidebar(); });
  search?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = hits(query);
    if (first && first.length) { e.preventDefault(); select(first[0].sub.id); }
  });

  function renderSidebar() {
    if (!sections) return;
    sidebar.textContent = '';
    const found = hits(query);
    if (found) {
      if (!found.length) {
        sidebar.append(mk('div', 'man-hits-note', `Nothing matches “${query.trim()}”.`));
        return;
      }
      sidebar.append(mk('div', 'man-hits-note', `${found.length} ${found.length === 1 ? 'page' : 'pages'}`));
      found.forEach((h) => {
        const b = mk('button', 'man-hit' + (h.sub.id === active ? ' active' : ''));
        b.type = 'button';
        const txt = mk('span');
        txt.append(mk('span', 'man-hit-title', h.sub.title), mk('span', 'man-hit-ch', h.s.title));
        b.append(tile(h.s), txt);
        b.addEventListener('click', () => select(h.sub.id));
        sidebar.append(b);
      });
      return;
    }
    sections.forEach((s) => {
      const open = expanded.has(s.id);
      const box = mk('div', 'manual-section' + (open ? ' expanded' : ''));
      const head = mk('button', 'manual-section-header');
      head.type = 'button';
      head.setAttribute('aria-expanded', String(open));
      const ch = mk('span', 'man-ch');
      ch.append(tile(s), mk('span', 'manual-section-title', s.title));
      head.append(ch, svgEl('man-chev', ['m9 6 6 6-6 6']));
      head.addEventListener('click', () => {
        if (expanded.has(s.id)) expanded.delete(s.id); else expanded.add(s.id);
        renderSidebar();
      });
      const list = mk('div', 'manual-subsection-list');
      s.subsections.forEach((sub) => list.append(subBtn(sub, 'manual-subsection-btn')));
      box.append(head, list);
      sidebar.append(box);
    });
  }

  // Every page in reading order, for Previous / Next.
  const flat = () => sections.flatMap((s) => s.subsections.map((sub) => ({ s, sub })));

  function select(id) {
    const hit = flat().find((x) => x.sub.id === id);
    if (!hit) return;
    const changed = active !== id;
    active = id;
    expanded.add(hit.s.id);
    renderSidebar();
    renderContent();
    if (changed && typeof rdFadeIn === 'function') rdFadeIn(content);
    screen.scrollTop = 0;
  }

  /* ── On this page: the page's headings ── */
  function renderToc() {
    if (!toc) return;
    toc.textContent = '';
    const heads = [...content.querySelectorAll('.manual-content-body h3')];
    if (!heads.length) return;
    toc.append(mk('span', 'man-toc-title', 'On this page'));
    heads.forEach((h, i) => {
      h.id = 'edm-h-' + i;
      const a = mk('a', 'man-toc-link', h.textContent);
      a.href = '#' + h.id;
      a.addEventListener('click', (e) => { e.preventDefault(); h.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      toc.append(a);
    });
    syncToc();
  }
  // The heading being read: the last one above a line a third down the layer.
  function syncToc() {
    if (!toc || !toc.children.length) return;
    const heads = [...content.querySelectorAll('.manual-content-body h3')];
    const box = screen.getBoundingClientRect();
    let current = null;
    heads.forEach((h) => { if (h.getBoundingClientRect().top < box.top + box.height / 3) current = h.id; });
    if (screen.scrollTop + screen.clientHeight >= screen.scrollHeight - 4 && heads.length) current = heads[heads.length - 1].id;
    toc.querySelectorAll('.man-toc-link').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + current));
  }
  screen.addEventListener('scroll', syncToc, { passive: true });

  /* ── the page ── */
  function renderContent() {
    demoGen++;
    const pages = flat();
    const i = pages.findIndex((x) => x.sub.id === active);
    content.textContent = '';
    if (i < 0) {
      active = null;
      if (toc) toc.textContent = '';
      const ph = mk('div', 'manual-placeholder');
      ph.append(mk('div', 'manual-placeholder-icon', '📖'), mk('div', null, 'Pick a topic on the left to read about it here.'));
      content.append(ph);
      return;
    }
    const { s, sub } = pages[i];
    const body = mk('div', 'manual-content-body');
    body.innerHTML = sub.html;            // our own content from editor/manual.json
    // Pictures of the editor carry this course's own cube, name and code.
    const cube = document.querySelector('.edx-logo svg');
    body.querySelectorAll('[data-fill="cube"]').forEach((el) => { if (cube) el.replaceChildren(cube.cloneNode(true)); });
    body.querySelectorAll('[data-fill="brand"]').forEach((el) => { el.textContent = $('edxBrand')?.textContent || el.textContent; });
    body.querySelectorAll('[data-fill="course"]').forEach((el) => { el.textContent = $('edxCourse')?.textContent || el.textContent; });
    content.append(mk('div', 'manual-content-eyebrow', s.title), mk('h2', 'manual-content-title', sub.title), body);

    const pager = mk('div', 'manual-pager');
    const link = (x, label, cls) => {
      if (!x) return mk('span');
      const b = mk('button', 'manual-pager-btn ' + cls);
      b.type = 'button';
      b.append(mk('small', null, label), mk('span', null, x.sub.title));
      b.addEventListener('click', () => select(x.sub.id));
      return b;
    };
    pager.append(link(pages[i - 1], '‹ Previous', 'prev'), link(pages[i + 1], 'Next ›', 'next'));
    content.append(pager);
    renderToc();

    // Examples start once the page is typeset, so MathJax never works on
    // nodes they move or re-render themselves.
    const gen = demoGen;
    Promise.resolve(typeof renderMathIn === 'function' ? renderMathIn(body) : null).then(() => {
      if (gen === demoGen) body.querySelectorAll('.edm-demo').forEach(initDemo);
    });
  }

  content.addEventListener('click', (e) => {
    const a = e.target.closest('[data-goto]');
    if (!a) return;
    e.preventDefault();
    select(a.getAttribute('data-goto'));
  });

  /* ── live examples ── */
  let demoGen = 0;                       // bumped per page render: late results from a left page are dropped

  // The figure part: a stage, ‹ step › and the step's caption.
  function figOut(demo) {
    const out = mk('div', 'edm-out');
    const stage = mk('div', 'edm-stage fig');
    const nav = mk('div', 'edm-nav');
    const prev = mk('button', 'edm-navbtn', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Previous step');
    const next = mk('button', 'edm-navbtn', '›'); next.type = 'button'; next.setAttribute('aria-label', 'Next step');
    const no = mk('span', 'edm-stepno');
    nav.append(prev, no, next);
    const cap = mk('div', 'edm-cap sol-text');
    out.append(stage, nav, cap);
    demo._k = 1;
    prev.addEventListener('click', () => { demo._k--; showStep(demo); });
    next.addEventListener('click', () => { demo._k++; showStep(demo); });
    return out;
  }
  function empty(stage, text, err) {
    stage.textContent = '';
    stage.append(mk('span', 'edm-empty' + (err ? ' err' : ''), text));
  }
  function mountFig(demo, svgs, labels) {
    const stage = demo.querySelector('.edm-stage');
    stage.textContent = '';
    const wrap = mk('div', 'fig-steps fig-sized');
    svgs.forEach((svg) => { const d = mk('div', 'fig-step'); d.innerHTML = figSanitizeSvg(svg); wrap.append(d); });
    stage.append(wrap);
    figCropToContent(wrap);               // same crop as the editor preview and the site
    demo._n = svgs.length;
    demo._labels = labels || null;
    demo._k = Math.min(Math.max(demo._k || 1, 1), demo._n);
    showStep(demo);
  }
  function showStep(demo) {
    const n = demo._n || 0, k = demo._k = Math.min(Math.max(demo._k, 1), Math.max(n, 1));
    demo.querySelectorAll('.fig-step').forEach((el, i) => el.classList.toggle('on', i === k - 1));
    const nav = demo.querySelector('.edm-nav');
    nav.hidden = n <= 1;
    const [prev, no, next] = nav.children;
    prev.disabled = k <= 1; next.disabled = k >= n;
    no.textContent = `Step ${k} / ${n}` + (demo._labels && demo._labels[k - 1] ? ` | ${demo._labels[k - 1]}` : '');
    const cap = demo.querySelector('.edm-cap');
    const t = (demo._caps || [])[k - 1] || '';
    if (t && typeof renderSolutionInto === 'function') renderSolutionInto(cap, t); else cap.textContent = '';
  }

  function initDemo(demo) {
    const kind = demo.getAttribute('data-demo');
    const ta = demo.querySelector('textarea');
    if (!ta || demo._ready) return;
    demo._ready = true;
    ta.classList.add('edm-src');
    ta.spellcheck = false;
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('autocomplete', 'off');
    try { demo._caps = JSON.parse(demo.getAttribute('data-caps') || '[]'); } catch (e) { demo._caps = []; }
    const start = ta.value;
    const note = demo.querySelector('.edm-note');

    const bar = mk('div', 'edm-bar');
    const label = { tikz: 'TikZ', svg: 'SVG', sol: 'Solution' }[kind] || kind;
    bar.append(mk('span', 'edm-bar-label', label + (kind === 'tikz' ? ' | Ctrl+Enter compiles' : ' | live')));
    const status = mk('span', 'edm-status');
    bar.append(status);
    const reset = mk('button', 'edm-btn', 'Reset'); reset.type = 'button';
    reset.title = 'Back to the original example';
    bar.append(reset);
    let run = null;
    if (kind === 'tikz') { run = mk('button', 'edm-btn primary', '▶ Compile'); run.type = 'button'; bar.append(run); }

    const src = mk('div', 'edm-in');
    demo.insertBefore(bar, demo.firstChild);
    ta.replaceWith(src);
    src.append(ta);
    // Same colours as the editor's own boxes (editor/highlight.js).
    if (typeof edHighlight === 'function') edHighlight(ta, kind === 'sol' ? 'latex' : kind);
    const out = kind === 'sol' ? mk('div', 'edm-out edm-solout sol-text') : figOut(demo);
    src.after(out);
    if (note) demo.append(note);
    const setStatus = (t, cls) => { status.textContent = t; status.className = 'edm-status ' + (cls || ''); };

    let timer = null;
    const gen = demoGen;
    const alive = () => gen === demoGen && demo.isConnected;

    if (kind === 'sol') {
      const draw = () => {
        if (!alive()) return;
        if (!ta.value.trim()) { out.textContent = ''; out.append(mk('span', 'edm-empty', 'Nothing to show yet')); return; }
        renderSolutionInto(out, ta.value);
      };
      ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 200); });
      reset.addEventListener('click', () => { ta.value = start; draw(); });
      draw();
      return;
    }

    if (kind === 'svg') {
      const stage = out.querySelector('.edm-stage');
      const warn = mk('div', 'edm-warn');
      out.append(warn);
      const build = async () => {
        if (!alive()) return;
        if (!ta.value.trim()) { demo._n = 0; showStep(demo); empty(stage, 'No figure'); warn.textContent = ''; setStatus(''); return; }
        let res;
        try { res = await svgfBuild(ta.value, {}); } catch (e) { res = { error: String((e && e.message) || e) }; }
        if (!alive()) return;
        warn.textContent = '';
        if (res.error) { setStatus('error', 'err'); empty(stage, 'This SVG could not be read: ' + res.error, true); return; }
        if (res.empty) { demo._n = 0; showStep(demo); empty(stage, 'Nothing is drawn yet'); setStatus('nothing drawn', 'err'); return; }
        mountFig(demo, res.svgs, res.n > 1 ? res.labels : null);
        setStatus(`ok | ${res.svgs.length} step${res.svgs.length > 1 ? 's' : ''}`, 'ok');
        const fixed = typeof svgfFixedColors === 'function' ? svgfFixedColors(ta.value) : [];
        if (fixed.length) {
          warn.append(mk('b', null, `${fixed.length} colour${fixed.length > 1 ? 's don’t' : ' doesn’t'} follow the theme: `));
          fixed.slice(0, 6).forEach((c) => {
            const chip = mk('span', 'ed-colchip');
            const i = mk('i'); i.style.background = c.css;
            chip.append(i, document.createTextNode(c.key));
            warn.append(chip);
          });
        }
        (res.notes || []).forEach((t) => warn.append(mk('div', null, t)));
      };
      ta.addEventListener('input', () => { setStatus('typing…'); clearTimeout(timer); timer = setTimeout(build, 250); });
      reset.addEventListener('click', () => { ta.value = start; demo._k = 1; build(); });
      build();
      return;
    }

    // TikZ: compiled on demand (it takes a few seconds), once on open.
    const stage = out.querySelector('.edm-stage');
    const warn = mk('div', 'edm-warn');
    out.append(warn);
    let busy = false, again = false;
    const compile = async () => {
      if (!alive()) return;
      if (typeof window.edCompileTikz !== 'function') { empty(stage, 'Live compiling is not available here.', true); return; }
      if (busy) { again = true; return; }
      busy = true; run.disabled = true;
      setStatus('compiling…', 'busy');
      const t0 = performance.now();
      let res = null;
      try { res = await window.edCompileTikz(ta.value); } catch (e) { res = null; }
      busy = false; run.disabled = false;
      if (!alive()) return;
      if (again) { again = false; compile(); return; }
      warn.textContent = '';
      if (!res || res.error) {
        setStatus('error', 'err');
        const lines = ((res && res.log) || []).join('\n').split('\n');
        const i = lines.findIndex((l) => l.startsWith('!'));
        warn.append(mk('b', null, res && res.timeout ? 'Compile timed out.' : (i >= 0 ? lines[i].replace(/^!\s*/, '') : 'TeX could not compile this figure.')));
        const ctx = i >= 0 && lines.slice(i + 1, i + 6).find((l) => /^l\.\d+/.test(l));
        if (ctx) { const c = mk('div'); c.append(mk('code', null, ctx.trim())); warn.append(c); }
        return;
      }
      mountFig(demo, res.svgs);
      setStatus(`ok | ${res.svgs.length} step${res.svgs.length > 1 ? 's' : ''} | ${((performance.now() - t0) / 1000).toFixed(1)} s`, 'ok');
    };
    run.addEventListener('click', compile);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); compile(); }
    });
    ta.addEventListener('input', () => setStatus('edited | Compile to update'));
    reset.addEventListener('click', () => { ta.value = start; demo._k = 1; compile(); });
    empty(stage, 'Compiling…');
    compile();
  }
})();
