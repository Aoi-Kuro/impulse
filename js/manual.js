// ─── User manual ────────────────────────────────────────────────────────────
// A simple docs browser: a collapsible section/subsection tree on the left,
// the selected subsection's content on the right, empty until something's
// picked. Structurally mirrors the Forum/Stats screens (openManualScreen/
// closeManualScreen follow the same landing fade-out/fade-in pattern as
// openStatsScreen/closeStatsScreen in js/stats.js) so it feels like the rest
// of the app rather than a bolted-on help widget.
//
// Content is plain HTML strings with inline ($...$) and display ($$...$$)
// LaTeX, typeset with the same renderMathIn() helper (js/math-render.js)
// the forum and quiz screens already use — nothing manual-specific there.
//
// Section/subsection data itself lives in course/manual.json (same
// fetch-based pattern splash.js uses for course/splashes.json) rather than
// inline here, so the actual copy can be edited without touching any code.
//
// What a page's `html` can use besides plain HTML:
//   {{quizSize}}, {{cumulativePrev}}, {{cumulativeCurrent}}, {{quiz1}}…
//     {{brandName}}: this course's numbers, quiz names and site name (see manualFillTokens below);
//   <a href="#" data-goto="page-id">  a link to another manual page;
//   .manual-mock  an inert copy of a real screen, built from the site's own
//     classes (css/manual.css), with .manual-n numbered dots;
//   .manual-answer-demo  a live answer field graded by the real checker;
//   .manual-fig-demo  real redrawn figures with their play buttons, from
//     <span class="manual-fig-demo-fig" data-fig="…">: a problem image's path,
//     or images/manual/<name> for the manual's own drawings
//     (tools/figures/manual.py → course/figures/manual.js);
//   plus the older live widgets below (avatar, LaTeX, splash, themes, GitHub).

let MANUAL_SECTIONS = null;

// Loaded once, eagerly, as soon as this script runs (mirrors splash.js's
// init()) — by the time the person actually opens the manual, the fetch has
// usually already resolved, so openManualScreen only has to await it on a
// genuinely first-ever-fast click.
const manualDataReady = loadManualData();

// Shown if course/manual.json can't be fetched — most commonly because the
// page is opened as a local file:// path rather than served over http(s),
// which blocks fetch(), same caveat as splash.js's FALLBACK_SPLASHES.
const MANUAL_FALLBACK_SECTIONS = [{
  id: 'unavailable',
  icon: '⚠️',
  title: 'Manual unavailable',
  subsections: [{
    id: 'unavailable-notice',
    title: 'Content could not be loaded',
    html: '<p>The manual\u2019s content could not be loaded. If you\u2019re viewing this page as a local file rather than through a server, that\u2019s the likely cause &mdash; try again once the site is served over http(s).</p>'
  }]
}];

async function loadManualData() {
  try {
    // Was 'force-cache', which serves whatever's already cached for this
    // URL with zero revalidation — meaning a browser that had ever fetched
    // an older manual.json (before a new section was added, etc.) would
    // keep serving that stale copy forever after a redeploy, with no way
    // to notice the file changed. 'no-cache' still lets the browser reuse
    // the cached body on a fast 304 Not Modified when nothing changed, but
    // it always asks the server first instead of trusting a stale cache.
    const res = await fetch('course/manual.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('bad response');
    const data = await res.json();
    MANUAL_SECTIONS = (Array.isArray(data) && data.length) ? data : MANUAL_FALLBACK_SECTIONS;
  } catch (e) {
    MANUAL_SECTIONS = MANUAL_FALLBACK_SECTIONS;
  }
  // Only defined inside Safe Exam Browser (js/lockdown-session.js).
  if (typeof lockdownManualSections === 'function') MANUAL_SECTIONS = lockdownManualSections(MANUAL_SECTIONS);
  return MANUAL_SECTIONS;
}

// ── Screen state ──────────────────────────────────────────────────────────
let manualExpandedSections = new Set();
let manualActiveSubsectionId = null;

// The manual button lives in the fixed top-right icon strip (next to the
// theme palette), so — unlike the old Stats/Forum "launch" buttons, which
// only ever lived on the landing screen — it's reachable from mid-quiz,
// mid-stats, mid-forum, mid-review, anywhere. openManualScreen() has to hide
// whichever of those screens is actually showing (not just assume it's the
// landing screen) and closeManualScreen() has to bring back that same one,
// rather than always landing on the landing screen. Same "find the visible
// host, hide it, remember it for close" approach the Forum's own floating
// button already uses (FORUM_FAB_HOSTS/forumFabHostId in js/forum.js) —
// each entry mirrors the exact show/hide convention that screen's own code
// already uses.
const MANUAL_HOSTS = [
  {
    id: 'appPage',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'statsScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'reviewScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'forumScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    // Missing until now — SETTINGS_HOSTS (js/settings.js) already lists
    // 'manualScreen' as a valid host, so Manual -> Settings worked, but the
    // reverse (Settings -> Manual) didn't: openManualScreen() found no
    // matching host, fell back to treating the (already-hidden) landing
    // screen as the host, and never actually hid Settings. Manual became
    // .visible but sat behind Settings (looked like it "didn't open"), and
    // closing Settings then revealed the landing screen underneath while
    // Manual's now-unhidden content sat stacked below it in normal page
    // flow (looked "appended to the bottom of the main page").
    id: 'settingsScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    id: 'choicePage',
    isVisible: el => !el.classList.contains('hidden'),
    hide:      el => el.classList.add('hidden'),
    show:      el => el.classList.remove('hidden', 'fading-out'),
    scrollY: 0,
  },
  {
    // js/license.js — the manual button is reachable from it too.
    id: 'licenseScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
  {
    // js/solutions.js — reachable from the Solution screen too. Without
    // this entry it stayed showing, stacked under the screen opened over it.
    id: 'solutionScreen',
    isVisible: el => el.classList.contains('visible'),
    hide:      el => el.classList.remove('visible', 'fading-out'),
    show:      el => el.classList.add('visible'),
    scrollY: 0,
  },
];

// Set for the duration of a manual visit opened on top of one of
// MANUAL_HOSTS above — null whenever the manual was opened with the
// landing screen showing underneath. closeManualScreen() reads this to
// know whether to restore that screen or fall back to the landing screen.
let manualHostId = null;

// Mirrors FORUM_FAB_HOSTS' own host.scrollY (js/forum.js) — the host being
// swapped out is a normal in-flow page, so hiding it leaves window.scrollY
// wherever it was, which would otherwise land the Manual screen (or, on
// close, the restored host) at whatever offset the *other* screen happened
// to be scrolled to. Landing itself isn't in MANUAL_HOSTS (it's the
// fallback, not a host entry), so its own return offset is tracked here
// instead of on a host object.
let manualLandingScrollY = 0;

// The header's ✕ and a second tap on the manual button both close the
// manual back to wherever it was opened from (the site logo instead routes
// through goToMainMenu() -> closeManualScreen(true)). This is what the
// manual button's onclick calls.
function toggleManualScreen() {
  // The Manual is open but covered by Settings opened on top of it (its
  // host, js/settings.js): going to the Manual means closing Settings, back
  // to it. Opening the Manual again instead stacked a second one over
  // Settings, with the first still underneath.
  if (typeof settingsIsOpen !== 'undefined' && settingsIsOpen && typeof settingsHostId !== 'undefined'
      && settingsHostId === 'manualScreen' && typeof closeSettingsScreen === 'function') {
    closeSettingsScreen();
    return;
  }
  const manual = document.getElementById('manualScreen');
  if (manual && manual.classList.contains('visible')) {
    closeManualScreen();
  } else {
    openManualScreen();
  }
}

// pageId: open straight on that page (e.g. the ⓘ beside each answer field
// opens 'quizzes-scoring'); left out, the manual opens with nothing picked.
async function openManualScreen(pageId) {
  const landing = document.getElementById('landingScreen');
  const manual  = document.getElementById('manualScreen');
  if (!landing || !manual) return;

  if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(false);

  // Landing screen showing underneath -> ordinary open. Otherwise, find
  // whichever host screen is actually visible right now and hide that one
  // instead (see MANUAL_HOSTS comment above).
  const landingShowing = !landing.classList.contains('hidden');
  const hostEntry = landingShowing ? null : MANUAL_HOSTS.find(h => {
    const el = document.getElementById(h.id);
    return el && h.isVisible(el);
  });
  const hostEl = hostEntry ? document.getElementById(hostEntry.id) : landing;
  manualHostId = hostEntry ? hostEntry.id : null;

  // Capture wherever the host page is currently scrolled to before hiding
  // it, then start the Manual screen itself at the top — same convention
  // as FORUM_FAB_HOSTS (js/forum.js) and the attempt-review sub-screen
  // (js/stats.js), just applied to Manual too.
  const scrollY = typeof captureScreenScroll === 'function' ? captureScreenScroll() : (window.scrollY || 0);
  if (hostEntry) hostEntry.scrollY = scrollY; else manualLandingScrollY = scrollY;

  hostEl.classList.add('fading-out');
  setTimeout(async () => {
    if (hostEntry) {
      hostEntry.hide(hostEl);
    } else {
      hostEl.classList.add('hidden');
      hostEl.classList.remove('fading-out');
    }
    manual.classList.add('visible');
    if (typeof scrollScreenToTop === 'function') scrollScreenToTop();
    else window.scrollTo(0, 0);
    // Fresh open every time: nothing expanded, nothing selected, right pane
    // empty — same "reset filters on open" call as openStatsScreen makes,
    // rather than carrying over whatever was left open from a previous visit.
    manualExpandedSections = new Set();
    manualActiveSubsectionId = null;

    if (!MANUAL_SECTIONS) {
      renderManualLoading();
      await manualDataReady;
    }
    const pageSection = pageId && MANUAL_SECTIONS.find(sec => sec.subsections.some(sub => sub.id === pageId));
    if (pageSection) {
      manualExpandedSections.add(pageSection.id);
      manualActiveSubsectionId = pageId;
    } else if (MANUAL_SECTIONS[0] && MANUAL_SECTIONS[0].subsections[0]) {
      // The canvas always shows a page: the first one.
      manualExpandedSections.add(MANUAL_SECTIONS[0].id);
      manualActiveSubsectionId = MANUAL_SECTIONS[0].subsections[0].id;
    }
    manualSearchQuery = '';
    const search = document.getElementById('manualSearch');
    if (search) search.value = '';
    renderManualSidebar();
    renderManualContent();
  }, 280);
}

// `forceLanding` is true only when goToMainMenu() (quiz-engine.js) closes
// the manual via the site logo/main-menu action — a distinct, more explicit
// "take me all the way home" than tapping the manual button again (see
// toggleManualScreen() above), which instead returns to wherever the manual
// was actually opened from. Same convention as closeForumScreen's own
// forceLanding param.
function closeManualScreen(forceLanding) {
  const landing = document.getElementById('landingScreen');
  const manual  = document.getElementById('manualScreen');
  if (!landing || !manual) return;

  manual.classList.add('fading-out');
  setTimeout(() => {
    manual.classList.remove('visible', 'fading-out');

    const hostId = manualHostId;
    manualHostId = null;

    if (forceLanding && typeof exitAppOrChoiceToLanding === 'function') {
      // Also unwinds solve-all state the same way leaving that
      // screen normally does, if appPage was the host underneath — not
      // just "hide manual, show landing" — see exitAppOrChoiceToLanding()
      // in quiz-engine.js.
      exitAppOrChoiceToLanding();
      if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(true);
      return;
    }

    if (hostId) {
      const host = MANUAL_HOSTS.find(h => h.id === hostId);
      const hostEl = host && document.getElementById(hostId);
      if (host && hostEl) {
        host.show(hostEl);
        if (typeof restoreScreenScroll === 'function') restoreScreenScroll(host.scrollY);
        else window.scrollTo(0, host.scrollY || 0);
        return;
      }
    }

    // Original behavior: opened from the landing screen itself.
    landing.classList.remove('hidden');
    if (typeof showNewSplash === 'function') showNewSplash();
    if (typeof setFieldLinesVisible === 'function') setFieldLinesVisible(true);
    if (typeof restoreScreenScroll === 'function') restoreScreenScroll(manualLandingScrollY);
    else window.scrollTo(0, manualLandingScrollY || 0);
  }, 280);
}

// ── Sidebar ──────────────────────────────────────────────────────────────
function renderManualLoading() {
  const sidebar = document.getElementById('manualSidebar');
  const content = document.getElementById('manualContent');
  if (sidebar) sidebar.innerHTML = `<div class="manual-loading">Loading…</div>`;
  if (content) content.innerHTML = `
    <div class="manual-placeholder">
      <div class="manual-placeholder-icon">📖</div>
      <div>Loading the manual…</div>
    </div>
  `;
}

function toggleManualSection(sectionId) {
  if (manualExpandedSections.has(sectionId)) {
    manualExpandedSections.delete(sectionId);
  } else {
    manualExpandedSections.add(sectionId);
  }
  renderManualSidebar();
}

// fromContent: opened by a link or the Previous / Next buttons inside the
// page, which can sit far down a long page, so the new page's top is
// brought into view. The sidebar keeps its own scroll position as before.
function selectManualSubsection(sectionId, subId, fromContent) {
  manualExpandedSections.add(sectionId);
  const changed = manualActiveSubsectionId !== subId;
  manualActiveSubsectionId = subId;
  renderManualSidebar();
  renderManualContent();
  if (changed && typeof rdFadeIn === 'function') rdFadeIn(document.getElementById('manualContent'));
  closeManualSheet();
  if (fromContent === 'top') { window.scrollTo(0, 0); return; }
  if (fromContent) {
    const content = document.getElementById('manualContent');
    // 72px: clear of the fixed top bar.
    const y = content ? content.getBoundingClientRect().top + window.scrollY - 72 : 0;
    if (window.scrollY > y) window.scrollTo(0, Math.max(0, y));
  }
}

// <a data-goto="page-id"> inside a page opens that page.
document.getElementById('manualContent')?.addEventListener('click', (e) => {
  const link = e.target.closest('[data-goto]');
  if (!link || !MANUAL_SECTIONS) return;
  e.preventDefault();
  const id = link.getAttribute('data-goto');
  const section = MANUAL_SECTIONS.find(s => s.subsections.some(sub => sub.id === id));
  if (section) selectManualSubsection(section.id, id, true);
});

// Each chapter's coloured tile, by its id in course/manual.json (the
// canvas's icons); an unknown chapter gets a grey dot.
const MANUAL_CHAPTER_ICONS = {
  start:        ['#ff9f0a', ['M5 21V4', 'M5 4h11l-2 4 2 4H5']],
  account:      ['#0a84ff', ['M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z', 'M20 21a8 8 0 0 0-16 0']],
  quizzes:      ['#30b158', ['M12 6a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z', 'M12 14v-4', 'M10 2h4', 'M12 2v4']],
  solutions:    ['#5e5ce6', ['M2 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H2Z', 'M22 5h-7a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h8Z']],
  forum:        ['#32ade6', ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z']],
  'stats-sync': ['#bf5af2', ['M4 20V11', 'M10 20V5', 'M16 20v-7', 'M22 20v-11']],
  stats:        ['#bf5af2', ['M4 20V11', 'M10 20V5', 'M16 20v-7', 'M22 20v-11']],
  settings:     ['#8e8e93', ['M4 7h10', 'M18 7h2', 'M16 5v4', 'M4 17h4', 'M12 17h8', 'M10 15v4']],
  appearance:   ['#ff375f', ['M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z', 'M12 3v18', 'M12 8h5', 'M12 12h6', 'M12 16h5']],
  about:        ['#636366', ['M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z', 'M12 11v6', 'M12 7.5h.01']],
};
function manualChapterTile(section) {
  const [color, paths] = MANUAL_CHAPTER_ICONS[section.id] || ['#8e8e93', ['M12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z']];
  return `<span class="man-tile" style="background:${color}" aria-hidden="true"><svg viewBox="0 0 24 24">${paths.map(d => `<path d="${d}"></path>`).join('')}</svg></span>`;
}
const MANUAL_CHEVRON = '<svg class="man-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"></path></svg>';

function manualSubButton(section, sub, cls) {
  const on = sub.id === manualActiveSubsectionId;
  return `<button type="button" class="${cls}${on ? ' active' : ''}"${on ? ' aria-current="page"' : ''}
        onclick="selectManualSubsection('${section.id}','${sub.id}','top')">${sub.title}</button>`;
}

// ── Search: pages whose title or text has every word typed ──
let manualSearchQuery = '';
function onManualSearch(q) {
  manualSearchQuery = q;
  renderManualSidebar();
}
function manualSearchHits(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || !MANUAL_SECTIONS) return null;
  const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').toLowerCase();
  const hits = [];
  MANUAL_SECTIONS.forEach(section => section.subsections.forEach(sub => {
    const title = sub.title.toLowerCase();
    const text = title + ' ' + section.title.toLowerCase() + ' ' + plain(sub.html || '');
    if (words.every(w => text.includes(w))) hits.push({ section, sub, inTitle: words.every(w => title.includes(w)) });
  }));
  return hits.sort((a, b) => b.inTitle - a.inTitle);
}

function renderManualSidebar() {
  const sidebar = document.getElementById('manualSidebar');
  if (!sidebar || !MANUAL_SECTIONS) return;

  const hits = manualSearchHits(manualSearchQuery);
  if (hits) {
    sidebar.innerHTML = hits.length
      ? `<div class="man-hits-note">${hits.length} ${hits.length === 1 ? 'page' : 'pages'}</div>` + hits.map(h => `
        <button type="button" class="man-hit${h.sub.id === manualActiveSubsectionId ? ' active' : ''}" onclick="selectManualSubsection('${h.section.id}','${h.sub.id}','top')">
          ${manualChapterTile(h.section)}<span><span class="man-hit-title">${h.sub.title}</span><span class="man-hit-ch">${h.section.title}</span></span>
        </button>`).join('')
      : `<div class="man-hits-note">Nothing matches “${manualSearchQuery.trim().replace(/</g, '&lt;')}”.</div>`;
  } else {
    sidebar.innerHTML = MANUAL_SECTIONS.map(section => {
      const expanded = manualExpandedSections.has(section.id);
      return `
      <div class="manual-section${expanded ? ' expanded' : ''}">
        <button type="button" class="manual-section-header" aria-expanded="${expanded}" onclick="toggleManualSection('${section.id}')">
          <span class="man-ch">${manualChapterTile(section)}<span class="manual-section-title">${section.title}</span></span>${MANUAL_CHEVRON}
        </button>
        <div class="manual-subsection-list">${section.subsections.map(sub => manualSubButton(section, sub, 'manual-subsection-btn')).join('')}</div>
      </div>`;
    }).join('');
  }

  // The sheet (phones and tablets): every chapter open.
  const sheetNav = document.getElementById('manualSheetNav');
  if (sheetNav) {
    sheetNav.innerHTML = MANUAL_SECTIONS.map(section => `
      <div class="man-sheet-ch">
        <span class="man-ch">${manualChapterTile(section)}<span>${section.title}</span></span>
        <div class="man-sheet-subs">${section.subsections.map(sub => manualSubButton(section, sub, 'man-sheet-sub')).join('')}</div>
      </div>`).join('');
  }
}

function openManualSheet() {
  const sheet = document.getElementById('manualSheet');
  if (!sheet) return;
  sheet.hidden = false;
  document.getElementById('manualContentsBtn')?.setAttribute('aria-expanded', 'true');
  const current = sheet.querySelector('.man-sheet-sub.active');
  if (current) current.scrollIntoView({ block: 'center' });
}
function closeManualSheet() {
  const sheet = document.getElementById('manualSheet');
  if (!sheet || sheet.hidden) return;
  sheet.hidden = true;
  document.getElementById('manualContentsBtn')?.setAttribute('aria-expanded', 'false');
}

// ── On this page: the page's headings ──
function renderManualToc(content) {
  const toc = document.getElementById('manualToc');
  const heads = [...content.querySelectorAll('.manual-content-body h3')];
  heads.forEach((h, i) => { h.id = `man-h-${i}`; });
  const chips = content.querySelector('.man-chips');
  if (!heads.length) {
    if (toc) toc.innerHTML = '';
    if (chips) chips.remove();
    return;
  }
  const link = (h, cls) => `<a href="#${h.id}" class="${cls}" onclick="return scrollToManualHeading('${h.id}')">${h.textContent}</a>`;
  if (toc) toc.innerHTML = `<span class="man-toc-title">On this page</span>` + heads.map(h => link(h, 'man-toc-link')).join('');
  if (chips) chips.innerHTML = heads.map(h => link(h, 'man-chip')).join('');
  syncManualToc();
}
function scrollToManualHeading(id) {
  const h = document.getElementById(id);
  if (h) window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 76, behavior: 'smooth' });
  return false;
}
// The heading being read: the last one above a line a third down the screen.
function syncManualToc() {
  const toc = document.getElementById('manualToc');
  if (!toc || !toc.children.length) return;
  const heads = [...document.querySelectorAll('#manualContent .manual-content-body h3')];
  let current = null;
  heads.forEach(h => { if (h.getBoundingClientRect().top < window.innerHeight / 3) current = h.id; });
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  if (atEnd && heads.length) current = heads[heads.length - 1].id;
  toc.querySelectorAll('.man-toc-link').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + current));
}
window.addEventListener('scroll', () => {
  const screen = document.getElementById('manualScreen');
  if (screen && screen.classList.contains('visible')) syncManualToc();
}, { passive: true });

// ── Content pane ─────────────────────────────────────────────────────────
function renderManualContent() {
  const content = document.getElementById('manualContent');
  if (!content || !MANUAL_SECTIONS) return;

  if (!manualActiveSubsectionId) {
    content.innerHTML = `
      <div class="manual-placeholder">
        <div class="manual-placeholder-icon">📖</div>
        <div>Pick a topic on the left to read about it here.</div>
      </div>
    `;
    return;
  }

  // Every page in reading order, for the Previous / Next buttons.
  const pages = MANUAL_SECTIONS.flatMap(section => section.subsections.map(sub => ({ section, sub })));
  const i = pages.findIndex(x => x.sub.id === manualActiveSubsectionId);
  if (i < 0) { manualActiveSubsectionId = null; renderManualContent(); return; }
  const found = pages[i];

  const pagerBtn = (x, label, cls) => x ? `
      <button type="button" class="manual-pager-btn ${cls}" onclick="selectManualSubsection('${x.section.id}','${x.sub.id}','top')">
        <small>${label}</small><span>${x.sub.title}</span>
      </button>` : '<span></span>';

  content.innerHTML = `
    <div class="manual-content-eyebrow">${found.section.title}</div>
    <h2 class="manual-content-title">${found.sub.title}</h2>
    <nav class="man-chips" aria-label="On this page"></nav>
    <div class="manual-content-body">${manualFillTokens(found.sub.html)}</div>
    <div class="manual-pager">${pagerBtn(pages[i - 1], '‹ Previous', 'prev')}${pagerBtn(pages[i + 1], 'Next ›', 'next')}</div>
  `;
  renderManualToc(content);

  // The answer demo typesets its own preview, so it starts once the page's
  // math is done and MathJax never works on the same nodes twice.
  Promise.resolve(typeof renderMathIn === 'function' ? renderMathIn(content) : null)
    .then(() => manualAnswerDemoInitAll(content));
  manualFigureDemoInitAll(content);
  manualAvatarDemoInitAll(content);
  manualLatexDemoInitAll(content);
  manualSplashDemoInitAll(content);
  manualThemeGalleryInitAll(content);
  manualGithubDemoInitAll(content);
}

// ── Live GitHub repo card (About the project / Feedback & contact pages) ──
// Pulls basic stats for the flux repo straight from the public GitHub REST
// API. Both manual pages that embed this widget share one fetch through
// _manualGithubDataPromise, so opening the manual only ever costs a single
// pair of requests against GitHub's unauthenticated (60/hr) rate limit no
// matter how many .manual-github-demo elements are on screen.
const MANUAL_GITHUB_REPO = (typeof GITHUB_REPO === 'string' && GITHUB_REPO) || 'Aoi-Kuro/impulse'; // js/course-config.js
let _manualGithubDataPromise = null;

// Small generic octicon-style glyphs (repo book, star, fork, issue-circle,
// commit) — plain geometric shapes, not GitHub's copyrighted mark, just
// enough to read as "GitHub UI" alongside the fixed GitHub color palette.
const MANUAL_GITHUB_ICONS = {
  repo:   '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 1 1 0-1.5h1.75v-2H4.5a1 1 0 0 0-.1 1.995c.03-.001.062-.001.093 0H12a.75.75 0 0 1 0 1.5H4.5A2.5 2.5 0 0 1 2 11.5v-9Zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 0 1 1-1h8Z"></path></svg>',
  star:   '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.72 4.192a.75.75 0 0 1-1.088.79L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.193L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"></path></svg>',
  fork:   '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><path d="M5 3.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm0 2.122a2.25 2.25 0 1 0-1.5 0v.878A2.25 2.25 0 0 0 5.75 8.5h1.5v2.128a2.251 2.251 0 1 0 1.5 0V8.5h1.5a2.25 2.25 0 0 0 2.25-2.25v-.878a2.25 2.25 0 1 0-1.5 0v.878a.75.75 0 0 1-.75.75h-4.5a.75.75 0 0 1-.75-.75v-.878Zm3.75 7.378a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12 3.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z"></path></svg>',
  issue:  '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><path d="M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"></path><path d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z"></path></svg>',
  commit: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"></path></svg>',
};

function manualGithubFetchRepoData() {
  if (!_manualGithubDataPromise) {
    _manualGithubDataPromise = (async () => {
      const [repoRes, commitRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${MANUAL_GITHUB_REPO}`),
        fetch(`https://api.github.com/repos/${MANUAL_GITHUB_REPO}/commits?per_page=1`)
      ]);
      if (!repoRes.ok) throw new Error('GitHub repo fetch failed');
      const repo = await repoRes.json();
      let commit = null;
      if (commitRes.ok) {
        const commits = await commitRes.json();
        if (Array.isArray(commits) && commits[0]) commit = commits[0];
      }
      return { repo, commit };
    })().catch(err => {
      _manualGithubDataPromise = null; // let a later demo instance retry
      throw err;
    });
  }
  return _manualGithubDataPromise;
}

function manualGithubDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-github-demo[data-live]').forEach(demo => {
    manualGithubDemoRender(demo);
  });
}

async function manualGithubDemoRender(demo) {
  const statsEl  = demo.querySelector('.manual-github-demo-stats');
  const commitEl = demo.querySelector('.manual-github-demo-commit');
  if (!statsEl) return;

  try {
    const { repo, commit } = await manualGithubFetchRepoData();

    statsEl.innerHTML = '';
    const stats = [
      ['star',  repo.stargazers_count, repo.stargazers_count === 1 ? 'star' : 'stars', false],
      ['fork',  repo.forks_count, repo.forks_count === 1 ? 'fork' : 'forks', false],
      ['issue', repo.open_issues_count, 'open issues', true],
    ];
    stats.forEach(([iconKey, val, label, isIssues]) => {
      const stat = document.createElement('span');
      stat.className = 'manual-github-demo-stat' + (isIssues ? ' manual-github-demo-stat-issues' : '');
      const iconSpan = document.createElement('span');
      iconSpan.className = 'manual-github-demo-stat-icon';
      iconSpan.innerHTML = MANUAL_GITHUB_ICONS[iconKey];
      stat.appendChild(iconSpan);
      stat.append(`${val} ${label}`);
      statsEl.appendChild(stat);
    });

    if (commitEl) {
      commitEl.innerHTML = '';
      if (commit && commit.commit) {
        const fullMsg = commit.commit.message || '';
        const firstLine = fullMsg.split('\n')[0];
        const msg = firstLine.length > 90 ? firstLine.slice(0, 87) + '…' : firstLine;
        const rawDate = commit.commit.author && commit.commit.author.date;
        const dateStr = rawDate
          ? new Date(rawDate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
          : '';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'manual-github-demo-commit-icon';
        iconSpan.innerHTML = MANUAL_GITHUB_ICONS.commit;
        commitEl.appendChild(iconSpan);

        const msgSpan = document.createElement('span');
        msgSpan.className = 'manual-github-demo-commit-msg';
        msgSpan.textContent = `“${msg}”`;
        commitEl.appendChild(msgSpan);

        if (dateStr) {
          const dateSpan = document.createElement('span');
          dateSpan.className = 'manual-github-demo-commit-date';
          dateSpan.textContent = `· ${dateStr}`;
          commitEl.appendChild(dateSpan);
        }
      }
    }
  } catch (e) {
    statsEl.innerHTML = '';
    const err = document.createElement('span');
    err.className = 'manual-github-demo-error';
    err.textContent = 'Couldn’t reach GitHub right now — try the link above.';
    statsEl.appendChild(err);
    if (commitEl) commitEl.innerHTML = '';
  }
}

// ── Splash badge demo (used inline on the "About the project" manual page) ──
// Not a reimplementation: it draws from the exact same pool via the exact
// same no-repeat picker the real landing-screen badge uses
// (window.pickSplashText, exposed by splash.js), it just renders into its
// own element instead of #splashText so tapping it here never touches the
// real badge sitting behind the manual overlay.
//
// The pool has a deliberately blank splash. It shows here too, as on the
// main screen (the badge hides itself when empty), which is why the whole
// .manual-splash-demo-preview box is the tap target rather than the badge.
function manualSplashDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-splash-demo-preview .mc-splash').forEach(el => {
    manualSplashDemoRender(el);
  });
}

// el: the tapped box (or anything else inside the demo).
function manualSplashDemoReroll(el) {
  const badge = el.closest('.manual-splash-demo')?.querySelector('.mc-splash');
  if (badge) manualSplashDemoRender(badge);
}

function manualSplashDemoRender(el) {
  if (typeof window.pickSplashText !== 'function') return;
  const text = window.pickSplashText();
  if (typeof text !== 'string') return;   // null: splashes.json not loaded yet
  el.textContent = text;
  // Restart the bounce animation from scratch, same trick showNewSplash()
  // itself uses on the real badge.
  el.style.animation = 'none';
  void el.offsetWidth; // force reflow
  el.style.animation = '';
}

// ── Course numbers in the copy ──
// {{quizSize}} etc. in course/manual.json become this course's own values
// (js/course-config.js, course/quizzes/quizzes.js), so the same pages fit
// every course: a PHYS 161 reader sees "Random 7", a PHYS 162 one "Random 6".
// An unknown {{name}} is left as typed.
function manualFillTokens(html) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const vals = {};
  if (typeof BRAND_NAME !== 'undefined') vals.brandName = esc(BRAND_NAME);
  if (typeof GITHUB_REPO === 'string' && GITHUB_REPO) vals.githubRepo = esc(GITHUB_REPO);
  if (typeof QUIZ_SIZE !== 'undefined') {
    vals.quizSize = QUIZ_SIZE;
    vals.cumulativePrev = QUIZ_CUMULATIVE_PREV_COUNT;
    vals.cumulativeCurrent = QUIZ_SIZE - QUIZ_CUMULATIVE_PREV_COUNT;
  }
  if (typeof QUIZZES !== 'undefined') {
    QUIZZES.forEach((q, i) => { vals['quiz' + (i + 1)] = esc(q.name || `Set #${i + 1}`); });
  }
  return html.replace(/\{\{(\w+)\}\}/g, (m, key) => (key in vals ? String(vals[key]) : m));
}

// ── Live answer field (used inline on the "Entering answers" manual page) ──
// Not a reimplementation: the field is read, previewed and graded by the
// same functions the quiz cards use (answerPreview, gradeAnswer,
// answerFeedbackHtml in js/answer-check.js), against a made-up problem
// whose accepted answer comes from the demo's data-answer / data-units.
// The preview sits in the page under the field instead of floating on
// <body> like the real one, but it is the same box (.answer-preview).
const MANUAL_ANSWER_DEMO_DEBOUNCE_MS = 250;

function manualAnswerDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-answer-demo').forEach(demo => {
    if (demo.dataset.ready) return;          // a page switched away and back mid-typeset
    demo.dataset.ready = '1';
    const input = demo.querySelector('.answer-input');
    if (!input) return;
    input.addEventListener('input', () => {
      clearTimeout(demo._manualAnswerDemoTimer);
      demo._manualAnswerDemoTimer = setTimeout(() => manualAnswerDemoRender(demo), MANUAL_ANSWER_DEMO_DEBOUNCE_MS);
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') manualAnswerDemoRender(demo); });
    manualAnswerDemoRender(demo);
  });
}

function manualAnswerDemoRender(demo) {
  const input = demo.querySelector('.answer-input');
  const preview = demo.querySelector('.answer-preview');
  const fb = demo.querySelector('.feedback');
  if (!input || !preview || !fb) return;
  if (typeof gradeAnswer !== 'function' || typeof answerPreview !== 'function') {
    fb.className = 'feedback show';
    fb.textContent = 'The answer checker hasn’t loaded yet. Reopen this page in a moment.';
    return;
  }
  let units = [];
  try { units = JSON.parse(demo.dataset.units || '[]'); } catch (e) { /* no units */ }
  const p = { answer: Number(demo.dataset.answer), units };
  const text = input.value;

  // What the real field shows under itself while you type.
  const r = answerPreview(text);
  if (window.MathJax && MathJax.typesetClear) { try { MathJax.typesetClear([preview]); } catch (e) { /* ignore */ } }
  preview.hidden = !r;
  if (r) {
    preview.classList.toggle('error', !r.ok);
    preview.textContent = r.ok ? `\\(${r.latex}\\)`
      : (typeof PTAnswer !== 'undefined' ? PTAnswer.message(r.error, ANSWER_MESSAGES) : r.error);
    if (r.ok && typeof renderMathIn === 'function') renderMathIn(preview);
  }

  // What Check answers would say.
  if (!text.trim()) {
    fb.className = 'feedback';
    fb.innerHTML = '';
    if (typeof markAnswerInput === 'function') markAnswerInput(input, null);
    return;
  }
  const res = gradeAnswer(text, p);
  fb.className = 'feedback show ' + (res.pts === 1 ? 'correct-fb' : res.pts === 0.9 ? 'partial-fb' : 'wrong-fb');
  fb.innerHTML = answerFeedbackHtml(res, p, true);
  if (typeof markAnswerInput === 'function') markAnswerInput(input, res.pts);
}

// ── Live figures (used inline on the "Figures & animations" manual page) ──
// Not a reimplementation: each placeholder becomes the problem's own redrawn
// drawing (redrawnFigure in js/figure-style.js) with the real player
// (attachFigureAnimation in js/figure-anim.js), so it plays, keeps the speed
// and shares the one-at-a-time limit exactly like a figure in a quiz. Shown
// redrawn even while Settings › Study › Redrawn figures is off: the page is
// about them. A placeholder, not an <img>, so the original isn't downloaded.
function manualFigureDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-fig-demo-fig[data-fig]').forEach(ph => {
    const svg = typeof redrawnFigure === 'function' ? redrawnFigure(ph.dataset.fig, ph.dataset.alt) : null;
    if (!svg) {
      ph.textContent = 'This figure hasn’t loaded yet. Reopen this page in a moment.';
      return;
    }
    ph.replaceWith(svg);
    if (typeof attachFigureAnimation === 'function') attachFigureAnimation(svg);
  });
}

// ── Theme gallery (used inline on the "Themes & fonts" manual page) ──
// These windows aren't an isolated
// preview — clicking one applies that color theme to the whole site via
// themes.js, same as picking it from the palette panel. Day/night mode is
// untouched; only the color theme changes. The highlighted window always
// tracks whichever theme is actually active, including if it was changed
// elsewhere (palette panel, custom builder) while this page is open.
//
// The Custom window is the one exception to "colors are static, lifted
// from style.css presets": there's no fixed preset to lift, since it's
// whatever the reader has built themselves. Its two halves carry no
// inline colors in the HTML — manualThemeGalleryApplyCustomPreview below
// fills them in from the last *saved* custom draft (same source the
// palette panel's own custom swatch reads), via themes.js's deriveTheme
// so surface/border/muted match exactly what the real site would show.
function manualThemeGalleryApplyCustomPreview(container) {
  if (!container) return;
  const halves = container.querySelectorAll('.manual-theme-window-custom-half');
  if (!halves.length || typeof getCustomDraft !== 'function' || typeof deriveTheme !== 'function') return;
  const draft = getCustomDraft();
  halves.forEach(half => {
    const mode = half.getAttribute('data-mode') === 'day' ? 'day' : 'night';
    const d = draft[mode];
    if (!d) return;
    const der = deriveTheme(d.bg, d.text, d.accent, d.accent2);
    const s = half.style;
    s.setProperty('--bg', der.bg);
    s.setProperty('--surface', der.surface);
    s.setProperty('--border', der.border);
    s.setProperty('--text', der.text);
    s.setProperty('--accent', der.accent);
    s.setProperty('--accent2', der.accent2);
  });
}

function manualThemeGalleryMarkActive(container, id) {
  if (!container) return;
  container.querySelectorAll('.manual-theme-window').forEach(win => {
    win.classList.toggle('active', win.getAttribute('data-theme-id') === id);
  });
}

function manualThemeGallerySelect(el, id) {
  if (typeof selectTheme === 'function') selectTheme(id);
  else if (typeof applyColorTheme === 'function') applyColorTheme(id, true);
  const gallery = el.closest('.manual-theme-gallery');
  manualThemeGalleryMarkActive(gallery, id);
  // Saving a custom theme elsewhere wouldn't touch this page, but re-reading
  // the draft here is cheap and keeps the preview honest if it did change.
  manualThemeGalleryApplyCustomPreview(gallery);
}

function manualThemeGalleryInitAll(container) {
  if (!container) return;
  const gallery = container.querySelector('.manual-theme-gallery');
  if (!gallery) return;
  const cur = (typeof getColorTheme === 'function') ? getColorTheme() : 'default';
  manualThemeGalleryMarkActive(gallery, cur);
  manualThemeGalleryApplyCustomPreview(gallery);
}

// ── Live avatar demo (used inline on the "Posting & identity" manual page) ──
// Purely a manual illustration, but it's not faked: it calls the exact same
// seed→SVG DiceBear endpoint the forum itself uses at claim/rename time
// (fetchForumIdenticonSvg, defined in forum.js and loaded before this file),
// so whatever renders here is exactly the avatar that nickname would
// actually get. Debounced so a fast typist doesn't fire a request per
// keystroke, and request-id-guarded so a stale, slow response can't
// clobber a newer one that resolved first.
const MANUAL_AVATAR_DEMO_DEBOUNCE_MS = 350;
let _manualAvatarDemoReqId = 0;

function manualAvatarDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-avatar-demo').forEach(demo => {
    const input = demo.querySelector('.manual-avatar-demo-input');
    if (input) manualAvatarDemoRender(demo, input.value);
  });
}

function manualAvatarDemoUpdate(input) {
  const demo = input.closest('.manual-avatar-demo');
  if (!demo) return;
  clearTimeout(demo._manualAvatarDemoTimer);
  const seed = input.value;
  demo._manualAvatarDemoTimer = setTimeout(() => manualAvatarDemoRender(demo, seed), MANUAL_AVATAR_DEMO_DEBOUNCE_MS);
}

async function manualAvatarDemoRender(demo, seed) {
  const preview = demo.querySelector('.manual-avatar-demo-preview');
  if (!preview) return;

  const trimmed = (seed || '').trim();
  if (!trimmed) {
    preview.classList.remove('is-loading');
    preview.innerHTML = '<div class="manual-avatar-demo-empty">Start typing…</div>';
    return;
  }

  const reqId = ++_manualAvatarDemoReqId;
  preview.classList.add('is-loading');

  const svg = (typeof fetchForumIdenticonSvg === 'function')
    ? await fetchForumIdenticonSvg(trimmed)
    : null;

  if (reqId !== _manualAvatarDemoReqId) return; // a newer keystroke already superseded this response
  preview.classList.remove('is-loading');
  preview.innerHTML = svg
    ? `<div class="manual-avatar-demo-box">${svg}</div>`
    : '<div class="manual-avatar-demo-empty">Couldn\u2019t reach DiceBear right now &mdash; try again in a moment.</div>';
}

// ── Live LaTeX playground (used inline on the "Writing LaTeX in messages"
// manual page) ──
// A free-typing textarea whose value is wrapped in $$ $$ and re-typeset
// below it as the reader edits, on the same renderMathIn() (js/math-render.js)
// pipeline the forum and quiz screens use — nothing here reimplements
// typesetting, it just fires it on a debounce instead of after a send.
// Debounced the same way manualAvatarDemoUpdate() debounces its DiceBear
// fetch above, and request-id-guarded the same way, so a burst of
// keystrokes only ever leaves the LAST one's output on screen even if an
// earlier MathJax pass is still mid-flight when a newer one starts.
const MANUAL_LATEX_DEMO_DEBOUNCE_MS = 150;
let _manualLatexDemoReqId = 0;

function manualLatexDemoInitAll(container) {
  if (!container) return;
  container.querySelectorAll('.manual-latex-demo').forEach(demo => {
    const input = demo.querySelector('.manual-latex-demo-input');
    if (input) manualLatexDemoRender(demo, input.value);
  });
}

function manualLatexDemoUpdate(textarea) {
  const demo = textarea.closest('.manual-latex-demo');
  if (!demo) return;
  clearTimeout(demo._manualLatexDemoTimer);
  const raw = textarea.value;
  demo._manualLatexDemoTimer = setTimeout(() => manualLatexDemoRender(demo, raw), MANUAL_LATEX_DEMO_DEBOUNCE_MS);
}

async function manualLatexDemoRender(demo, raw) {
  const preview = demo.querySelector('.manual-latex-demo-preview');
  if (!preview) return;

  const trimmed = (raw || '').trim();
  if (!trimmed) {
    preview.innerHTML = '<div class="manual-latex-demo-empty">Type something above&hellip;</div>';
    return;
  }

  // reqId isn't used to gate anything below right now (renderMathIn()
  // resolves rather than rejects even on malformed LaTeX — MathJax just
  // renders its own red error token inline), but it's kept and bumped
  // here so a future stricter error path has a request fence to check
  // against, same pattern as manualAvatarDemoRender()'s reqId above.
  const reqId = ++_manualLatexDemoReqId;
  void reqId;

  // Escaped before going into innerHTML — this is reader-typed text, not
  // trusted app content, so it's treated the same as any other
  // user-supplied string that ends up in the DOM rather than assumed safe.
  const escaped = trimmed
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  preview.innerHTML = `$$${escaped}$$`;

  if (typeof renderMathIn === 'function') await renderMathIn(preview);
}


// The chapter list is sticky, but until the page scrolls it starts under the
// title, so a fixed "screen minus top bar" height let its end hang below the
// window: its last chapters could not be reached without the page (and the
// open chapter) scrolling too. Keep its height to the space below its top.
(function () {
  const side = document.querySelector('.man-side');
  if (!side) return;
  let raf = 0;
  function fit() {
    raf = 0;
    if (!side.getClientRects().length) return;          // Manual closed, or phone
    const top = Math.max(side.getBoundingClientRect().top, parseFloat(getComputedStyle(side).top) || 0);
    side.style.setProperty('--man-side-max', Math.max(160, Math.floor(window.innerHeight - top - 18)) + 'px');
  }
  const queue = () => { if (!raf) raf = requestAnimationFrame(fit); };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  new MutationObserver(queue).observe(document.getElementById('manualScreen') || document.body, { attributes: true, attributeFilter: ['class'] });
  queue();
})();
