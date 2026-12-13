/* ═══════════════════════════════════════════════════════════════════
   themes.js  ·  Which colour theme the page shows
   The themes are in tools/themes/build_themes.py, which writes their
   colours (css/themes.css) and the list of them (window.RD_THEMES,
   html/shared/theme-list.html). window.applyRdTheme, in the page's
   <head>, puts one on <html> before the first paint. This file saves the
   choice, fades between themes and keeps text on coloured fills readable.
   ─────────────────────────────────────────────────────────────────── */

const THEME_KEY = STORAGE_PREFIX + '-color-theme';
const DEFAULT_COLOR_THEME = 'default'; // the course's own: Impulse or Lumen

// The saved theme. An id this site doesn't have (Nord, Sakura, custom: the
// themes before the redesign) means the course's own.
function getColorTheme(){
  const v = localStorage.getItem(THEME_KEY);
  return window.RD_THEMES.some(t => t.id === v) ? v : DEFAULT_COLOR_THEME;
}

// Day/night and colour-theme switches as one crossfade of the whole page
// (View Transitions: the browser snapshots the page before and after and
// fades between the two pictures) instead of every element running its
// own colour transition. On Solve-All's 150 problems the per-element way
// meant starting thousands of transitions at once and took seconds.
// html.theme-vt switches those per-element transitions off for the swap
// (css/style.css). Browsers without View Transitions, and reduced motion,
// just run the change: the old per-element fade, or instant.
let _themeVtSeq = 0;
function runThemeChange(change){
  const root = document.documentElement;
  const reduce = root.classList.contains('settings-reduce-motion') ||
    (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!document.startViewTransition || reduce || document.visibilityState !== 'visible') { change(); return; }
  const seq = ++_themeVtSeq;
  root.classList.add('theme-vt');
  let vt;
  try { vt = document.startViewTransition(change); }
  catch (e) { root.classList.remove('theme-vt'); change(); return; }
  // A second switch mid-fade skips this one (its change still runs; only
  // `ready` rejects, which is expected); only the latest clears the class.
  vt.ready.catch(() => {});
  vt.finished.finally(() => { if (seq === _themeVtSeq) root.classList.remove('theme-vt'); });
}
window.runThemeChange = runThemeChange;

let _fadeTimer = null;
function themeFadeTick(){
  // The page-wide crossfade already masks the font-family jump.
  if (document.documentElement.classList.contains('theme-vt')) return;
  document.body.classList.add('theme-swap');
  clearTimeout(_fadeTimer);
  _fadeTimer = setTimeout(()=>document.body.classList.remove('theme-swap'), 180);
}

/* ── Auto-contrast for text sitting on solid theme-colored fills ──
   The check-answer button, the correct/partial/wrong score boxes and a
   few others put text on a colour that differs per theme and mode.
   Rather than hard-code a text color for each, read the *live* computed
   fill color and pick black or white by perceived brightness (YIQ) —
   recomputed every time a theme or day/night change could have altered
   the underlying color. */
function _onColorFor(varName){
  const [r,g,b] = cssVarRgb(varName, document.body);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 140 ? '#0d1117' : '#ffffff';
}
function updateOnColorVars(){
  // All reads first, then only the writes that change something. Each
  // write on <body> invalidates every element's style (the variables
  // inherit), so interleaving read/write/read forced a full restyle per
  // colour: ~3s on Solve-All's 150 problems for one day/night flip.
  const next = {
    '--on-accent':  _onColorFor('--accent'),
    '--on-correct': _onColorFor('--correct'),
    '--on-partial': _onColorFor('--partial'),
    '--on-wrong':   _onColorFor('--wrong'),
  };
  const s = document.body.style;
  for (const k in next) {
    if (s.getPropertyValue(k) !== next[k]) s.setProperty(k, next[k]);
  }
}
window.__updateOnColorVars = updateOnColorVars;

function applyColorTheme(id, persist, skipFade){
  if (!skipFade) themeFadeTick();
  id = window.applyRdTheme(id); // data-rd-theme on <html> (css/themes.css)
  try { localStorage.setItem('flux_rd_theme', id); } catch (e) {} // the <head> script's copy
  if (persist) localStorage.setItem(THEME_KEY, id);
  // Settings' Theme tiles, if drawn (after saving: they read the choice).
  if (typeof refreshDesignThemeTiles === 'function') refreshDesignThemeTiles();
  updateOnColorVars();
  if (persist) {
    if (typeof settingsSyncNoteLocalChanges === 'function') settingsSyncNoteLocalChanges(); // js/account/settings-sync.js
    else noteUnsyncedSettingEdit('theme.color'); // the editor
  }
}

// A setting changed on a page without js/account/settings-sync.js (the editor):
// writes down when, so the next page that syncs dates it right instead of
// guessing (settingsSyncNoteLocalChanges, opts.auto). `code` is its sync
// code: 'theme.color', 'theme.mode'.
function noteUnsyncedSettingEdit(code) {
  try {
    const key = STORAGE_PREFIX + '-settings-sync-edits';
    const edits = JSON.parse(localStorage.getItem(key) || '{}') || {};
    edits[code] = Date.now();
    localStorage.setItem(key, JSON.stringify(edits));
  } catch (e) { /* storage blocked: the change just won't override others */ }
}

// Restore saved color theme immediately (avoid flash of default)
applyColorTheme(getColorTheme(), false, true);
