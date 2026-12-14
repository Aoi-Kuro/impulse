// ─── Offline mode (Settings > Offline & Sync) ────────────────────────────
// Phase 4: "Go offline" downloads every file the app needs to keep running
// with zero connection (course data, quiz images, app shell, MathJax),
// then for 24 hours blocks every network request — same-origin app files
// AND the Supabase/host backend — so the app runs entirely off what's
// cached here, even if a real connection comes back mid-window.
//
// This file owns the download + the on/off state; sw.js is what actually
// enforces the block on every fetch(), and reads the same state back out
// (see OFFLINE_MODE_CACHE_NAME / OFFLINE_MODE_DB_NAME comments below —
// both must stay byte-for-byte in sync with sw.js's own copies). Kept
// deliberately separate from sw.js's own CACHE_NAME (the offline.html
// fallback cache) so a version bump on either one never deletes the
// other's files — see sw.js's 'activate' handler.

// Must match sw.js's OFFLINE_MODE_CACHE_NAME exactly.
const OFFLINE_MODE_CACHE_NAME = 'flux-offline-mode-v1';

// IndexedDB mirror of the "offline mode until" timestamp (ms epoch, or
// null) — same reasoning as settings.js's NOTIF_MUTE_DB_NAME: sw.js's
// fetch handler has no localStorage access, so this is the one storage
// both a page and the service worker can actually read. Must match sw.js's
// OFFLINE_MODE_DB_NAME/OFFLINE_MODE_STORE exactly.
const OFFLINE_MODE_DB_NAME = 'flux-offline-mode';
const OFFLINE_MODE_STORE = 'flags';

function writeOfflineModeUntilFlag(until) { writeOfflineFlag('until', until || null); }

// One value in the flags store sw.js reads: 'until' above, or 'app' (the
// desktop app's offline copy, below).
function writeOfflineFlag(key, value) {
  if (typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open(OFFLINE_MODE_DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(OFFLINE_MODE_STORE); };
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(OFFLINE_MODE_STORE, 'readwrite');
        tx.objectStore(OFFLINE_MODE_STORE).put(value, key);
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch (e) { db.close(); }
    };
    // req.onerror: IndexedDB unavailable/blocked — sw.js's readOfflineModeUntil()
    // just resolves null, same as offline mode never having been turned on.
  } catch (e) { /* ignore */ }
}

// ── What gets downloaded ──
// Core app shell + course data — everything needed to actually study,
// deliberately excluding the forum (Supabase-backed either way, can't work
// with zero connection regardless of caching) and the PDF/XLSX export
// vendor bundles (nice-to-have, not required to keep solving problems).
// This list is the baseline; discoverIndexHtmlAssets() below adds every
// same-origin file index.html itself references at download time, so a
// file added to index.html later is picked up even if it's missing here.
const OFFLINE_CORE_FILES = [
  'index.html',
  'css/style.css',
  'css/answer-check.css',
  'css/settings.css',
  'css/manual.css',
  'css/license.css',
  'css/stats.css',
  'css/forum.css',
  'css/figure.css',
  'css/solutions.css',
  'css/card-layouts.css',
  'css/problem-flags.css',
  'css/handout.css',
  'css/lockdown.css',
  'css/base.css',
  'css/home.css',
  'css/setup.css',
  'css/exam.css',
  'css/entire-set.css',
  'css/changelog.css',
  'css/windows.css',
  'css/themes.css',
  'vendor/tikzjax/fonts.css',
  'vendor/dompurify/purify.min.js',
  'js/exam/lockdown.js',
  'js/core/icons.js',
  'js/core/course-config.js',
  'js/core/theme-colors.js',
  'js/core/banner-manager.js',
  'js/core/themes.js',
  'js/home/splash.js',
  'js/home/easter.js',
  'js/data/changelog.js',
  'js/data/tips.js',
  'vendor/pt-answer/pt-answer.min.js',
  'js/problems/answer-check.js',
  'js/problems/common-mistakes.js',
  'js/problems/card-layout.js',
  'js/screens/stats.js',
  'js/screens/stats-export.js',
  'js/account/attempts-sync.js',
  'js/account/solve-all-sync.js',
  'js/exam/adaptive.js',
  'js/maths/math-speech.js',
  'js/maths/math-cache.js',
  'js/maths/math-render.js',
  'js/maths/figure.js',
  'js/maths/solution-render.js',
  'js/screens/solutions.js',
  'js/problems/problem-flags.js',
  'js/problems/handout.js',
  'js/core/screen-turns.js',
  'js/account/cabinet-link.js',
  'js/top-bar/top-nav.js',
  'js/home/home.js',
  'js/exam/exam-setup.js',
  'js/entire-set/entire-setup.js',
  'js/home/scenarios.js',
  'js/home/home-offers.js',
  'js/home/theme-offer.js',
  'js/home/app-offer.js',
  'js/home/ml-offer.js',
  'js/home/scenario-offer.js',
  'js/core/moved.js',
  'js/core/address.js',
  'js/screens/editor-access.js',
  'js/exam/quiz-state.js',
  'js/exam/exam-filter.js',
  'js/exam/exam-timer.js',
  'js/exam/exam.js',
  'js/exam/exam-results.js',
  'js/entire-set/entire-set.js',
  'js/entire-set/entire-set-cards.js',
  'js/entire-set/entire-set-overview.js',
  'js/core/light-dark.js',
  'js/core/screens.js',
  'js/home/set-picker.js',
  'js/core/update-check.js',
  'js/exam/exam-fullscreen.js',
  'js/top-bar/logo-tumble.js',
  'js/top-bar/logo-wordmark.js',
  'js/maths/fig-attribution.js',
  'js/maths/figure-anim.js',
  'js/maths/figure-style.js',
  'js/core/scrollbars.js',
  'js/top-bar/top-bar-scroll.js',
  'js/top-bar/top-bar-tips.js',
  'js/top-bar/top-bar-quiz-status.js',
  'js/entire-set/solve-all-celebrate.js',
  'js/screens/changelog.js',
  'js/screens/manual.js',
  'js/screens/license.js',
  'LICENSE',
  'js/screens/settings.js',
  'js/screens/settings-search.js',
  'js/core/offline-mode.js',
  'js/core/site-visits.js',
  'js/forum/forum-core.js',
  'js/forum/forum-live.js',
  'js/forum/forum-avatars.js',
  'js/forum/forum-account.js',
  'js/forum/forum-messages.js',
  'js/forum/forum-motion.js',
  'js/forum/forum-gemini.js',
  'js/forum/forum-equations.js',
  'js/forum/forum-mentions.js',
  'js/forum/forum-feed.js',
  'js/forum/forum-compose.js',
  'js/forum/forum-send.js',
  'js/forum/forum-problem-buttons.js',
  'js/forum/forum-screen.js',
  'js/forum/push-notifications.js',
  'js/account/settings-sync.js',
  'js/account/account-delete.js',
  'course/manual.json',
  'course/splashes.json',
  'course/offline-laws.json',
  'course/quizzes/quiz1.js',
  'course/quizzes/quiz2.js',
  'course/quizzes/quiz3.js',
  'course/quizzes/quiz4.js',
  'course/quizzes/quiz1-mistakes.js',
  'course/quizzes/quiz2-mistakes.js',
  'course/quizzes/quiz3-mistakes.js',
  'course/quizzes/quiz4-mistakes.js',
  'course/quizzes/handouts.js',
  'course/adaptive-model.js',
  'course/quizzes/quizzes.js',
  'course/figures/quiz1.js',
  'course/figures/quiz2.js',
  'course/figures/quiz3.js',
  'course/figures/quiz4.js',
  'course/figures/manual.js',
  'course/figures/inertia.js',
  'course/animations/quiz1.js',
  'course/animations/quiz2.js',
  'course/animations/quiz3.js',
  'course/animations/quiz4.js',
  'course/animations/manual.js',
  'favicon/favicon.svg',
  'favicon/favicon.ico',
  'favicon/favicon-96x96.png',
  'favicon/apple-touch-icon.png',
  'favicon/web-app-manifest-192x192.png',
  'favicon/web-app-manifest-512x512.png',
  'favicon/site.webmanifest',
  'vendor/fonts/fredoka-extra/FredokaExtra-400.woff',
  'vendor/fonts/fredoka-extra/FredokaExtra-500.woff',
  'vendor/fonts/fredoka-extra/FredokaExtra-600.woff',
  'vendor/fonts/fredoka-extra/FredokaExtra-700.woff',
];

// Same MathJax vendor list sw.js already precaches for offline.html — one
// copy, reused here, rather than typed out a second time (this file runs
// in the page, not the service worker, so it can't just read sw.js's own
// array directly).
const OFFLINE_MATHJAX_FILES = [
  'vendor/mathjax/mathjax-stix2.js',
  'vendor/mathjax/fonts/woff/mjx-stx-ac.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-acb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-acbi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-aci.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ar.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-b.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-bi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-brk.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-c.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-cb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-cy.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-cyb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-cybi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-cyi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-db.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ds.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-dsi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-e.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-en.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-f.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-fb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-gk.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-gkb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-gkbi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-gki.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-i.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-lb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-lbi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-li.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-lo.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-lr.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-m.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-mi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-mm.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-n.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ob.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-os.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ph.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-phb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-phbi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-phi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s10.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s11.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s12.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s3.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s4.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s5.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s6.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s7.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s8.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-s9.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-sb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-sh.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-so.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ss.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ssb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ssbi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ssi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-sy.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-syb.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-sybi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-syi.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-u.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-ud.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-v.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-vx.woff',
  'vendor/mathjax/fonts/woff/mjx-stx-zero.woff',
  // The font's on-demand glyph files (chtml.fontPath in index.html).
  'vendor/mathjax/stix2-font/chtml/dynamic/accents-other.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/accents.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/arrows.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/calligraphic.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/cyrillic.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/dingbats.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/double-struck.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/enclosed.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/fraktur.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/greek.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/latin-b.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/latin-bi.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/latin-i.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/latin.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/math.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/monospace.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/phonetics.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/sans-serif.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/script.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/shapes.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/stretchy.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/symbols-other.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/symbols.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/upright.js',
  'vendor/mathjax/stix2-font/chtml/dynamic/variants.js',
];

// Every image any quiz problem actually embeds (<img src="...">), read
// straight off the already-loaded QUIZZES data instead of a hand-typed
// list — a new quiz image just works the next time someone downloads for
// offline, with nothing here that can drift out of sync with it.
function discoverCourseImageUrls() {
  const urls = new Set();
  if (typeof QUIZZES !== 'undefined') {
    QUIZZES.forEach((q) => {
      // Retired problems too: attempt review / forum threads can still open them.
      [...(q.problems || []), ...(q.retired || [])].forEach((p) => {
        const text = p && p.text;
        if (typeof text !== 'string') return;
        const re = /<img[^>]+src=["']([^"']+)["']/gi;
        let m;
        while ((m = re.exec(text))) urls.add(m[1]);
      });
    });
  }
  // Exam handouts' original images (course/quizzes/handouts.js), shown while
  // Redrawn figures is off.
  if (typeof QUIZ_HANDOUTS !== 'undefined') {
    Object.values(QUIZ_HANDOUTS).forEach((h) => { if (h && h.image) urls.add(h.image); });
  }
  return Array.from(urls);
}

// Turns a reference found in a page into the plain relative path the cache
// stores it under (no leading slash, no query string), or null for anything
// that isn't a same-origin file (other sites, data:, #anchors, mailto:).
function _offlineLocalPath(ref) {
  if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
  const path = ref.replace(/^\.?\//, '').split(/[?#]/)[0];
  return path || null;
}

// Every same-origin file index.html references: src/href attributes, plus
// the quoted paths in its tier-2 loader list (those are only strings in an
// inline script, never attributes). Best-effort: if index.html can't be read,
// OFFLINE_CORE_FILES alone still covers what this page knows about.
async function discoverIndexHtmlAssets() {
  try {
    const res = await fetch('index.html', { cache: 'reload' });
    if (!res.ok) return [];
    const html = (await res.text()).replace(/<!--[\s\S]*?-->/g, '');
    const found = new Set();
    for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
      const p = _offlineLocalPath(m[1]);
      if (p && /\.(?:js|css|json|svg|png|ico|webp|webmanifest)$/i.test(p)) found.add(p);
    }
    for (const m of html.matchAll(/['"]((?:js|css|vendor|course)\/[^'"\s]+\.(?:js|css))['"]/g)) {
      found.add(m[1]);
    }
    return Array.from(found);
  } catch (e) {
    return [];
  }
}

// Published worked solutions (js/screens/solutions.js) live in Supabase, which the
// offline window blocks. They are downloaded once here and stored in the
// offline cache under this same-origin URL, which solutions.js reads while
// offline mode is active. Must match SOLUTIONS_OFFLINE_URL there.
const OFFLINE_SOLUTIONS_URL = 'offline-data/solutions.json';

// Resolves the published rows, [] when the project has no solutions table
// yet (404), or throws on any other failure.
async function fetchPublishedSolutionsForOffline() {
  if (typeof SOLUTIONS_REST === 'undefined' || typeof solutionsRestHeaders !== 'function') return [];
  const res = await fetch(`${SOLUTIONS_REST}?select=${SOLUTIONS_ROW_COLUMNS}&status=eq.published`, {
    headers: solutionsRestHeaders(),
    cache: 'no-store',
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`solutions: HTTP ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

// The TeX fonts (vendor/tikzjax/fonts/*.woff2, ~140 files) that the stored
// figure SVGs actually use — dvisvgm names each glyph run's font family
// (cmr10, cmmi10, ...), and fonts.css maps every family to its file. Only
// the used ones are downloaded instead of the whole ~2 MB set.
async function discoverSolutionFontUrls(rows) {
  const svgText = rows.map((r) => {
    const steps = r && r.figure && Array.isArray(r.figure.steps) ? r.figure.steps : [];
    return steps.map((s) => (s && typeof s.svg === 'string' ? s.svg : '')).join('\n');
  }).join('\n');
  if (!svgText) return [];
  const res = await fetch('vendor/tikzjax/fonts.css', { cache: 'reload' });
  if (!res.ok) throw new Error('vendor/tikzjax/fonts.css: HTTP ' + res.status);
  const css = await res.text();
  const urls = [];
  for (const m of css.matchAll(/font-family:\s*['"]?([\w-]+)['"]?;\s*src:\s*url\(['"]?([^'")]+)['"]?\)/g)) {
    const family = m[1];
    if (new RegExp('\\b' + family + '\\b').test(svgText)) urls.push('vendor/tikzjax/' + m[2]);
  }
  return urls;
}

// ── Fonts ──
// Every face a reader can switch to comes from Google Fonts: the page's own
// links, each colour theme's and each one in Settings > Font. Their
// stylesheets and the font files those name are stored in the same cache,
// under their own addresses, and sw.js answers from there
// (respondStoredFont). Only the alphabets the site shows are kept. Google
// writes the stylesheet for the browser asking, which here is the browser
// that will use it.
const OFFLINE_FONT_SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'greek', 'math', 'symbols', 'symbols2'];
const OFFLINE_FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

function offlineFontSheets() {
  const sheets = new Set([...document.querySelectorAll('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]')].map((l) => l.href));
  (window.RD_THEMES || []).forEach((t) => { if (t.fonts) sheets.add(new URL(window.rdThemeFontHref(t)).href); });
  (window.UI_FONT_OPTIONS || []).forEach((f) => { if (f.family) sheets.add(new URL(window.uiFontHref(f)).href); });
  return [...sheets];
}

// Resolves { ok, urls }: what is stored, and whether that is everything. A
// font that can't be had never stops an offline copy: the page falls back
// to another face, as before. A font file's address changes with its
// content, so one already stored is kept.
async function storeOfflineFonts(cache) {
  const urls = [], files = new Set();
  let ok = true;
  await runWithConcurrency(offlineFontSheets(), 3, async (sheet) => {
    try {
      const res = await fetch(sheet);
      if (!res.ok) { ok = false; return; }
      const css = await res.clone().text();
      await cache.put(sheet, res);
      urls.push(sheet);
      for (const m of css.matchAll(/(?:\/\*\s*([^*]*?)\s*\*\/\s*)?@font-face\s*\{[^}]*?url\(["']?([^)"']+)/g)) {
        if (!m[1] || OFFLINE_FONT_SUBSETS.includes(m[1])) files.add(m[2]);
      }
    } catch (e) { ok = false; }
  });
  await runWithConcurrency([...files], 4, async (url) => {
    try {
      if (!(await cache.match(url, { ignoreVary: true }))) {
        const res = await fetch(url);
        if (!res.ok) { ok = false; return; }
        await cache.put(url, res);
      }
      urls.push(url);
    } catch (e) { ok = false; }
  });
  return { ok, urls };
}

// { files, optional }: `optional` holds the paths found only by
// discoverIndexHtmlAssets(). One of those answering 404 is skipped instead
// of failing the download, so a stray path in index.html can never keep
// offline mode from turning on.
async function buildOfflineManifest(extra) {
  const required = new Set([
    ...OFFLINE_CORE_FILES,
    ...OFFLINE_MATHJAX_FILES,
    ...discoverCourseImageUrls(),
    ...(extra || []),
  ]);
  const optional = new Set((await discoverIndexHtmlAssets()).filter((p) => !required.has(p)));
  return { files: [...required, ...optional], optional };
}

// Runs `worker` over `items` with at most `limit` in flight at once —
// plain sequential fetch()-then-await would mean a slow connection pays
// every file's round-trip one at a time; this keeps a handful of requests
// going in parallel (browsers already do this for real navigation anyway)
// without needing a full task-queue library for what's a one-off download.
async function runWithConcurrency(items, limit, worker) {
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

// ── Download / activation state ──
// status: 'idle' | 'downloading' | 'done' | 'error'
// Single module-level object so renderSettingsOfflineTab() (js/screens/settings.js)
// always has one place to read "what's happening right now" from,
// regardless of whether this tab was the one open when a download started.
let offlineDownloadState = { status: 'idle', done: 0, total: 0, failed: [] };

function getOfflineModeUntil() {
  const v = getSetting('offline', 'until');
  return typeof v === 'number' ? v : null;
}

function isOfflineModeActive() {
  const until = getOfflineModeUntil();
  return !!until && Date.now() < until;
}

// Re-renders the Offline tab if (and only if) it's the one currently open
// — same guard renderSettingsBody() itself already needs, just called from
// outside a settings.js onchange this time.
function _refreshOfflineTabIfOpen() {
  // Also on Search, which can be showing the Go offline panel as a result.
  if (typeof settingsActiveTab !== 'undefined' && (settingsActiveTab === 'offline' || settingsActiveTab === 'search') && typeof renderSettingsBody === 'function') {
    renderSettingsBody();
  }
}

// Called at load and every 5 min (same cadence as the Go-silent 24h check
// in js/screens/settings.js) so a tab left open past the 24h mark notices on its
// own, without needing a reload — and once right when the Offline tab is
// opened, so a stale "active" state never flashes before it self-corrects.
function checkOfflineModeExpiry() {
  const until = getOfflineModeUntil();
  if (until && Date.now() >= until) endOfflineMode();
}
setInterval(checkOfflineModeExpiry, 5 * 60 * 1000);

// Turns full offline mode off — either the 24h window lapsing on its own
// or the user tapping "Go back online now". Clears the shared timestamp
// both settings.js and sw.js read, and drops the downloaded cache so a
// later Go-offline run starts clean rather than serving whatever's left
// over from a previous, possibly-stale download.
function endOfflineMode() {
  setSetting('offline', 'until', null);
  writeOfflineModeUntilFlag(null);
  if (typeof caches !== 'undefined') caches.delete(OFFLINE_MODE_CACHE_NAME).catch(() => {});
  offlineDownloadState = { status: 'idle', done: 0, total: 0, failed: [] };
  _refreshOfflineTabIfOpen();
  // This never touches navigator.onLine — the real connection didn't
  // change, only the app's own artificial block did — so the 'online'
  // event (js/account/attempts-sync.js) never fires here on its own. Without this,
  // every live-sync surface just sits waiting on its own fallback poll.
  if (typeof reconnectAllLiveSync === 'function') reconnectAllLiveSync();
}

// The actual "Go offline" download — called once handleGoOfflineClick()'s
// tap-again confirm fires. Only activates the 24h window if every single
// file succeeds; a partial download would silently leave some quiz image
// or vendor file missing for the entire 24h no-network window with no way
// to fetch it mid-way through, so a failure here means try again rather
// than "close enough".
async function startGoOffline() {
  // One download at a time. A second run alongside the first (tapping
  // twice more while it downloads) shares the same cache: the first could
  // finish and switch the 24h window on, then the second fail on the
  // shared entries and delete the cache in its error branch — the window
  // on, nothing cached, and every reload without a connection landing on
  // offline.html instead of the app.
  if (offlineDownloadState.status === 'downloading') return;
  try {
    await _runGoOffline();
  } catch (e) {
    // Anything unexpected (storage full, say) must still end the
    // "downloading" state, or the guard above would block every retry.
    offlineDownloadState = { status: 'error', done: 0, total: 0, failed: ['(' + ((e && e.message) || 'download failed') + ')'] };
    _refreshOfflineTabIfOpen();
  }
}

async function _runGoOffline() {
  if (typeof caches === 'undefined') {
    offlineDownloadState = { status: 'error', done: 0, total: 0, failed: ['(this browser has no offline storage support)'] };
    _refreshOfflineTabIfOpen();
    return;
  }

  // Push any pending quiz-attempt/Solve-All progress before the 24h block
  // starts — best-effort: a failure here just means the same unsynced data
  // sits queued locally like normal, same as it would without offline mode.
  if (typeof syncAttempts === 'function') syncAttempts();
  if (typeof _saSyncActive !== 'undefined' && _saSyncActive && typeof _saSyncRoundTrip === 'function') {
    _saSyncRoundTrip(_saSyncActive.quizNum, _saSyncActive.cumulative, false);
  }

  offlineDownloadState = { status: 'downloading', done: 0, total: 0, failed: [] };
  _refreshOfflineTabIfOpen();

  // Solutions first: the fonts their figures need join the manifest below.
  // Counted as one more "file" in the progress, and like any file, a
  // failure keeps offline mode off.
  let solutionRows = null, solutionFonts = [];
  try {
    solutionRows = await fetchPublishedSolutionsForOffline();
    solutionFonts = await discoverSolutionFontUrls(solutionRows);
  } catch (e) {
    solutionRows = null;
  }

  const { files: manifest, optional } = await buildOfflineManifest(solutionFonts);
  const total = manifest.length + 1;
  offlineDownloadState = { status: 'downloading', done: 0, total, failed: [] };
  _refreshOfflineTabIfOpen();

  const cache = await caches.open(OFFLINE_MODE_CACHE_NAME);
  if (solutionRows) {
    try {
      await cache.put(OFFLINE_SOLUTIONS_URL, new Response(JSON.stringify(solutionRows), {
        headers: { 'Content-Type': 'application/json' },
      }));
    } catch (e) {
      offlineDownloadState.failed.push('(worked solutions)');
    }
  } else {
    offlineDownloadState.failed.push('(worked solutions)');
  }
  offlineDownloadState.done++;
  _refreshOfflineTabIfOpen();

  await runWithConcurrency(manifest, 6, async (url) => {
    try {
      // cache: 'reload' bypasses the browser's own HTTP cache — a real
      // network fetch, not whatever's already sitting in memory/disk cache
      // from normal browsing, since the whole point is a guaranteed-fresh
      // copy to run offline from for the next 24h.
      const res = await fetch(url, { cache: 'reload' });
      if (res && res.ok) {
        // Cloudflare Pages redirects /index.html to "/". sw.js can't answer a
        // page load with a response that was redirected, so a plain copy of it
        // is stored.
        await cache.put(url, res.redirected
          ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers })
          : res.clone());
      } else if (!(res && res.status === 404 && optional.has(url))) {
        offlineDownloadState.failed.push(url);
      }
    } catch (e) {
      offlineDownloadState.failed.push(url);
    }
    offlineDownloadState.done++;
    _refreshOfflineTabIfOpen();
  });

  if (offlineDownloadState.failed.length === 0) await storeOfflineFonts(cache);

  if (offlineDownloadState.failed.length === 0) {
    const until = Date.now() + 24 * 60 * 60 * 1000;
    setSetting('offline', 'until', until);
    writeOfflineModeUntilFlag(until);
    offlineDownloadState = { status: 'done', done: total, total, failed: [] };
  } else {
    offlineDownloadState.status = 'error';
    // Don't leave a half-complete cache lying around to be mistaken for a
    // usable one later — endOfflineMode() would delete it anyway on the
    // next successful run, but there's no reason to hold onto broken data
    // in the meantime.
    caches.delete(OFFLINE_MODE_CACHE_NAME).catch(() => {});
  }
  _refreshOfflineTabIfOpen();
}

// ── Tap-again-to-confirm "Go offline" button ──
// Same idiom as the Study filter's "↺ Reset" (js/exam/exam-filter.js's
// _armResetConfirm/_disarmResetConfirm): a first tap arms a countdown ring
// traced on the button's own border, a second tap within the window
// actually does the (consequential, one-way-for-24h) thing.
const GO_OFFLINE_CONFIRM_MS = 4000;
let _goOfflineConfirmArmed = false;
let _goOfflineConfirmTimer = null;

function handleGoOfflineClick() {
  const btn = document.getElementById('goOfflineBtn');
  if (!btn) return;
  if (_goOfflineConfirmArmed) {
    _disarmGoOfflineConfirm(btn);
    startGoOffline();
    return;
  }
  _armGoOfflineConfirm(btn);
}

function _armGoOfflineConfirm(btn) {
  _goOfflineConfirmArmed = true;
  btn.classList.add('confirming');
  btn.title = 'Tap again to start downloading and go offline';
  const label = btn.querySelector('.settings-offline-btn-label');
  if (label) label.textContent = 'Tap again to confirm';

  // Same live-measured ring sizing as _armResetConfirm (js/exam/exam-filter.js)
  // — traces the button's own current border box rather than a hardcoded
  // size, so it still lines up correctly if this button's own CSS ever changes.
  const ring = btn.querySelector('.settings-offline-confirm-ring');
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
    rect.style.strokeDashoffset = 0;
    void rect.getBoundingClientRect(); // force reflow before transitioning
    rect.style.transition = `stroke-dashoffset ${GO_OFFLINE_CONFIRM_MS}ms linear`;
    requestAnimationFrame(() => { rect.style.strokeDashoffset = len; });
  }

  clearTimeout(_goOfflineConfirmTimer);
  _goOfflineConfirmTimer = setTimeout(() => _disarmGoOfflineConfirm(btn), GO_OFFLINE_CONFIRM_MS);
}

function _disarmGoOfflineConfirm(btn) {
  _goOfflineConfirmArmed = false;
  clearTimeout(_goOfflineConfirmTimer);
  _goOfflineConfirmTimer = null;
  btn.classList.remove('confirming');
  btn.title = 'Download everything needed and go offline for 24 hours';
  const label = btn.querySelector('.settings-offline-btn-label');
  if (label) label.textContent = '\u{1F4E5} Go offline';
}

// ── Cache & storage actions ──
// Four device-local escape hatches, rendered as ordinary settings rows
// (renderCacheStorageSection below) with a small circular danger button
// on the right in place of the usual switch — reset every setting to its
// default, nuke the quiz-progress cache, nuke the LaTeX render cache, or
// force a fresh service worker. Each is a one-way, mildly disruptive
// action, so each gets its own tap-to-confirm — but unlike
// _armGoOfflineConfirm above (module-level armed flag/timer, fine when
// there's only one such button on a screen), all four of these
// live on the same tab at once, so the armed/timer state is kept on the
// button element itself. That way arming one can never silently disarm
// or desync another.
//
// Arming swaps the icon for the literal word "Confirm" (the button grows
// into a small pill to fit it — see .settings-danger-btn.confirming in
// css/settings.css) rather than an icon-only countdown ring: a circle
// filling in is easy to miss or misread on a first tap, where "what does
// tapping this again actually do" needs to be unambiguous.
const DANGER_CONFIRM_MS = 3500;

function handleDangerBtnClick(btnId, onConfirm) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (btn._confirmArmed) {
    _disarmDangerConfirm(btn);
    onConfirm();
    return;
  }
  _armDangerConfirm(btn);
}

function _armDangerConfirm(btn) {
  btn._confirmArmed = true;
  btn.classList.add('confirming');
  btn.dataset.idleTitle = btn.title;
  btn.title = 'Tap again to confirm';

  clearTimeout(btn._confirmTimer);
  btn._confirmTimer = setTimeout(() => _disarmDangerConfirm(btn), DANGER_CONFIRM_MS);
}

function _disarmDangerConfirm(btn) {
  btn._confirmArmed = false;
  clearTimeout(btn._confirmTimer);
  btn._confirmTimer = null;
  btn.classList.remove('confirming');
  btn.title = btn.dataset.idleTitle || '';
}

// A) Reset all cache — wipes the local Random-6 attempt history
// (clearLocalAttemptsCache, js/screens/stats.js) and every locally-stored
// Solve-All progress snapshot (clearLocalSolveAllProgress,
// js/entire-set/entire-set.js). Both are already exactly this: a local *cache* of
// state a claimed forum identity syncs from the server (see stats.js's
// own file header) — so if this device is signed in, the next sync just
// pulls that data straight back down, same as it would for a brand new
// device. A reload afterward is deliberate, same reasoning as
// doResetAllSettings() in js/screens/settings.js: several in-memory arrays
// (solveAllChecked, the stats screen's own cached render, etc.) have no
// single in-place path that reliably re-syncs with an emptied store.
function performResetAllCache() {
  if (typeof clearLocalAttemptsCache === 'function') clearLocalAttemptsCache();
  if (typeof clearLocalSolveAllProgress === 'function') clearLocalSolveAllProgress();
  location.reload();
}

// B) Reset all prerendered LaTeX equations — full wipe of the persistent
// MathJax render cache (clearAllMathCache, js/maths/math-cache.js), every quiz.
// No reload needed: the cache is simply empty
// afterward, and the next Solve-All open re-typesets and re-caches fresh.
function performResetMathCache() {
  const btn = document.getElementById('resetMathCacheBtn');
  Promise.resolve(typeof clearAllMathCache === 'function' ? clearAllMathCache() : null)
    .then(() => { if (btn) btn.title = btn.dataset.idleTitle = 'Cleared \u2014 equations will re-render next time you open Entire Set'; })
    .catch(() => { if (btn) btn.title = btn.dataset.idleTitle = 'Clear failed \u2014 try again'; });
}

// C) Reinstall service worker — unregisters every SW registration for this
// scope, clears every Cache Storage bucket EXCEPT OFFLINE_MODE_CACHE_NAME
// (an active 24h Go-Offline download is a device's actual downloaded
// study material, not stale worker debris — a reinstall shouldn't cost
// someone their offline window), re-registers sw.js fresh, then reloads
// so the new worker takes control immediately rather than only from the
// next navigation.
async function performReinstallServiceWorker() {
  const btn = document.getElementById('reinstallSwBtn');
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
    }
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k !== OFFLINE_MODE_CACHE_NAME).map(k => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker.register('sw.js');
    }
  } catch (e) {
    console.error('Service worker reinstall error:', e);
  }
  location.reload();
}

// Rendered as ordinary .settings-row entries (same shape as the Display
// tab's toggle rows — renderSettingsDisplayTab above) instead of big
// standalone buttons: label+description on the left, a small circular
// danger button on the right where a toggle switch would normally sit.
// title carries the literal $\mathrm{La\TeX}$ markup for MathJax to pick
// up (see renderSettingsBody's renderMathIn call in js/screens/settings.js);
// ariaLabel is the same copy in plain text, since a screen reader has no
// use for the raw LaTeX source.
const CACHE_STORAGE_ROWS = [
  {
    id: 'resetSettingsBtn',
    icon: '↺',
    title: 'Reset all settings',
    desc: 'Puts every setting on every tab back to its default, the theme included, then reloads. With settings sync on, your other synced devices are reset too.',
    ariaLabel: 'Reset all settings',
    handler: 'doResetAllSettings',
  },
  {
    id: 'resetCacheBtn',
    icon: '\u21BB',
    title: 'Reset all cache',
    desc: 'Clears local attempt history and Entire Set progress on this device. Nothing is deleted from the server \u2014 if you\u2019re signed in, the next sync pulls it straight back down.',
    ariaLabel: 'Reset all cache',
    handler: 'performResetAllCache',
  },
  {
    id: 'resetMathCacheBtn',
    icon: '\u21BB',
    title: 'Reset prerendered $\\mathrm{La\\TeX}$ equations',
    desc: 'Clears every cached prerendered equation on this device. They re-render (and re-cache) the next time you open Entire Set.',
    ariaLabel: 'Reset prerendered LaTeX equations',
    handler: 'performResetMathCache',
  },
  {
    id: 'reinstallSwBtn',
    icon: '\u21BB',
    title: 'Reinstall service worker',
    desc: 'Unregisters and re-registers the app\u2019s service worker, then reloads. Won\u2019t interrupt an active offline-mode download.',
    ariaLabel: 'Reinstall service worker',
    handler: 'performReinstallServiceWorker',
  },
];

function renderCacheStorageSection() {
  const rows = CACHE_STORAGE_ROWS.map(r => `
    <div class="settings-row settings-row-danger" data-row-key="${r.id}">
      <div class="settings-row-label">
        <div class="settings-row-title">${r.title}</div>
        <div class="settings-row-desc">${r.desc}</div>
      </div>
      <button type="button" class="settings-danger-btn" id="${r.id}" aria-label="${r.ariaLabel}"
              title="Tap, then tap again to confirm" onclick="handleDangerBtnClick('${r.id}', ${r.handler})">
        <span class="settings-danger-confirm-label">Confirm?</span>
        <span class="settings-danger-icon">${r.icon}</span>
      </button>
    </div>
  `).join('');
  return `
    <div class="settings-cache-section">
      <div class="settings-offline-heading">Cache &amp; storage</div>
      <div class="settings-group">${rows}</div>
    </div>
  `;
}

// ── Rendering (called from renderSettingsBody() in js/screens/settings.js) ──
// Settings sync (js/account/settings-sync.js) comes first on the tab, above Go
// offline, Cache & storage and Backup.
function renderSettingsOfflineTab() {
  const syncSection = (typeof renderSettingsSyncSection === 'function') ? renderSettingsSyncSection() : '';
  return syncSection + _renderSettingsOfflineSections();
}

function _renderSettingsOfflineSections() {
  checkOfflineModeExpiry(); // catch an already-lapsed window the instant this tab opens, not just on the next 5-min tick
  const state = offlineDownloadState;
  const cacheSection = renderCacheStorageSection();
  // Defined in js/screens/settings.js (the file that owns the settings schema/
  // storage itself) — appended last here so Backup is always the final
  // section on the final tab, i.e. the last section of the Settings screen
  // as a whole, regardless of which of the four states below is showing.
  const backupSection = (typeof renderSettingsBackupSection === 'function') ? renderSettingsBackupSection() : '';

  if (state.status === 'downloading') {
    const pct = state.total ? Math.round((state.done / state.total) * 100) : 0;
    return `
      <div class="settings-offline-panel" data-row-key="goOffline">
        <div class="settings-offline-heading">\u{1F4E5} Downloading\u2026</div>
        <div class="settings-offline-desc">Fetching everything needed to study with zero connection. Don\u2019t close the app until this finishes.</div>
        <div class="settings-offline-progress-track"><div class="settings-offline-progress-fill" style="width:${pct}%"></div></div>
        <div class="settings-offline-progress-label">${state.done} / ${state.total} files (${pct}%)</div>
      </div>
    ` + cacheSection + backupSection;
  }

  if (state.status === 'error') {
    return `
      <div class="settings-offline-panel" data-row-key="goOffline">
        <div class="settings-offline-heading">\u26A0\uFE0F Download didn\u2019t finish</div>
        <div class="settings-offline-desc">${state.failed.length} of ${state.total} files couldn\u2019t be fetched: check your connection and try again. Offline mode wasn\u2019t turned on, and nothing was blocked.</div>
        <button type="button" class="settings-offline-btn" onclick="startGoOffline()">
          <span class="settings-offline-btn-label">\u21BB Try again</span>
        </button>
      </div>
    ` + cacheSection + backupSection;
  }

  if (isOfflineModeActive()) {
    const msLeft = getOfflineModeUntil() - Date.now();
    const h = Math.floor(msLeft / 3600000);
    const m = Math.floor((msLeft % 3600000) / 60000);
    return `
      <div class="settings-offline-panel" data-row-key="goOffline">
        <div class="settings-offline-heading">\u2705 Offline mode is active</div>
        <div class="settings-offline-desc">Every request to the server is blocked \u2014 including from other open tabs, and even if you\u2019re actually back online \u2014 and the app runs entirely off what was downloaded. Expires automatically in ${h}h ${m}m, or end it early below.</div>
        <button type="button" class="settings-offline-btn settings-offline-btn-secondary" onclick="endOfflineMode()">
          <span class="settings-offline-btn-label">Go back online now</span>
        </button>
      </div>
    ` + cacheSection + backupSection;
  }

  return `
    <div class="settings-offline-panel" data-row-key="goOffline">
      <div class="settings-offline-heading">Go offline</div>
      <div class="settings-offline-desc">Downloads every quiz, image, worked solution and app file needed to study with zero connection, then blocks all server requests for the next 24 hours, even if you\u2019re back online before then. Tap once, then tap again to confirm; the download starts right away. Helpful for in-travel study.</div>
      <button type="button" class="settings-offline-btn" id="goOfflineBtn" onclick="handleGoOfflineClick()" title="Download everything needed and go offline for 24 hours">
        <svg class="settings-offline-confirm-ring" viewBox="0 0 100 32" preserveAspectRatio="none"><rect x="1.5" y="1.5" rx="7"></rect></svg>
        <span class="settings-offline-btn-label">\u{1F4E5} Go offline</span>
      </button>
    </div>
  ` + cacheSection + backupSection;
}

// ── Desktop app: an offline copy, always ─────────────────────────────────
// Inside the Impulse / Lumen desktop app (window.__impulseApp, set by the app
// before this page's own scripts run), Go offline's download keeps itself
// current in the background: after every new site version, and at least
// once a day. It fills the same cache, without the 24 h block: sw.js answers
// from it only when the network can't (respondApp). Once a full copy is in,
// the app is told (offlineReady), and from then on it opens straight into
// the site, connection or not. Browsers never run any of this.
const APP_COPY_KEY = STORAGE_PREFIX + '-app-offline-copy';   // { version, at, fonts: all of them are in }
const APP_COPY_MAX_AGE = 24 * 60 * 60 * 1000;
const APP_COPY_DELAY = 15 * 1000;                             // after the page has settled
let _appCopyRunning = false;

function inDesktopApp() {
  return !!(window.__impulseApp && typeof window.__impulseApp === 'object');
}

function _appCopyTellApp() {
  try { if (typeof window.__impulseApp.offlineReady === 'function') window.__impulseApp.offlineReady(); } catch (e) { /* older app */ }
}

async function refreshAppOfflineCopy() {
  if (!inDesktopApp() || _appCopyRunning || typeof caches === 'undefined') return;
  if (!navigator.onLine || isOfflineModeActive() || offlineDownloadState.status === 'downloading') return;
  if (siteIdle()) return;   // left alone: the solutions come from the database ('site-awake' below)
  let rec = {};
  try { rec = JSON.parse(localStorage.getItem(APP_COPY_KEY) || '{}') || {}; } catch (e) { /* none yet */ }
  const version = typeof CURRENT_VERSION === 'string' ? CURRENT_VERSION : '';
  const have = await caches.match('index.html', { cacheName: OFFLINE_MODE_CACHE_NAME }).catch(() => null);
  if (have && rec.version === version && Date.now() - (rec.at || 0) < APP_COPY_MAX_AGE) {
    writeOfflineFlag('app', true);
    _appCopyTellApp();
    if (rec.fonts) return;
    // A copy from before fonts were kept, or some couldn't be had.
    _appCopyRunning = true;
    try {
      const { ok } = await storeOfflineFonts(await caches.open(OFFLINE_MODE_CACHE_NAME));
      if (ok) localStorage.setItem(APP_COPY_KEY, JSON.stringify({ ...rec, fonts: true }));
    } catch (e) { /* next time */ } finally { _appCopyRunning = false; }
    return;
  }

  _appCopyRunning = true;
  try {
    let rows = null, fonts = [];
    try {
      rows = await fetchPublishedSolutionsForOffline();
      fonts = await discoverSolutionFontUrls(rows);
    } catch (e) { rows = null; }
    const { files, optional } = await buildOfflineManifest(fonts);
    const cache = await caches.open(OFFLINE_MODE_CACHE_NAME);
    const store = async (url, res) => cache.put(url, res.redirected
      ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers })
      : res);
    // index.html last, and only once everything it loads is in: a copy is
    // either the old build whole or the new one whole.
    const rest = files.filter((f) => f !== 'index.html');
    let failed = 0;
    await runWithConcurrency(rest, 3, async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res && res.ok) await store(url, res);
        else if (!(res && res.status === 404 && optional.has(url))) failed++;
      } catch (e) { failed++; }
    });
    if (failed) return;   // tried again on the next load, or when the connection is back
    const shell = await fetch('index.html', { cache: 'no-cache' });
    if (!shell || !shell.ok) return;
    await store('index.html', shell);
    if (rows) {
      await cache.put(OFFLINE_SOLUTIONS_URL, new Response(JSON.stringify(rows), {
        headers: { 'Content-Type': 'application/json' },
      })).catch(() => {});
    }
    const fontFiles = await storeOfflineFonts(cache);
    // Files of builds gone by (fonts only when all the current ones are in).
    const keep = new Set([...files, ...fontFiles.urls, OFFLINE_SOLUTIONS_URL].map((f) => new URL(f, document.baseURI).href));
    for (const req of await cache.keys()) {
      if (!fontFiles.ok && OFFLINE_FONT_HOSTS.includes(new URL(req.url).hostname)) continue;
      if (!keep.has(new URL(req.url).href.split('?')[0]) && !keep.has(req.url)) await cache.delete(req);
    }
    localStorage.setItem(APP_COPY_KEY, JSON.stringify({ version, at: Date.now(), fonts: fontFiles.ok }));
    writeOfflineFlag('app', true);
    _appCopyTellApp();
  } catch (e) {
    console.warn('App offline copy:', e);
  } finally {
    _appCopyRunning = false;
  }
}

if (inDesktopApp()) {
  setTimeout(refreshAppOfflineCopy, APP_COPY_DELAY);
  window.addEventListener('online', () => setTimeout(refreshAppOfflineCopy, 3000));
  setInterval(refreshAppOfflineCopy, 6 * 60 * 60 * 1000);
  document.addEventListener('site-awake', () => setTimeout(refreshAppOfflineCopy, 3000));
}
