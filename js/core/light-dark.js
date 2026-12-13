// Light or dark: which one the page starts in, and switching between them. The
// themes themselves are in js/core/themes.js.

// ─── Theme toggle ─────────────────────────────────────────────────────────────
// The mode the page is switching to while a crossfade (runThemeChange in
// js/core/themes.js) hasn't applied it yet — the change runs a frame later, so
// a quick second tap must flip from where the first one is heading, not
// from the still-unchanged <body>.
let _pendingLightMode = null;
function _currentLightMode() {
  return _pendingLightMode !== null ? _pendingLightMode : document.body.classList.contains('light');
}

function toggleTheme() {
  const isLight = !_currentLightMode();
  _pendingLightMode = isLight;
  const apply = () => {
    if (_pendingLightMode === isLight) _pendingLightMode = null;
    if (window.themeFadeTick) themeFadeTick();
    document.body.classList.toggle('light', isLight);
    document.getElementById('themeTrack').classList.toggle('on', isLight);
    localStorage.setItem(STORAGE_PREFIX + '-theme', isLight ? 'light' : 'dark');
    // Day/night also flips --accent/--correct/--partial/--wrong: pick the
    // text colours on them again.
    if (window.__updateOnColorVars) window.__updateOnColorVars();
    if (window.__onModeChanged) window.__onModeChanged();
    if (typeof settingsSyncNoteLocalChanges === 'function') settingsSyncNoteLocalChanges(); // js/account/settings-sync.js
  };
  if (window.runThemeChange) runThemeChange(apply); else apply();
}

// The 🌙 and ☀️ beside the switch: each picks its own mode (no-op if it's
// already on) rather than flipping, so the icon you tap is what you get.
function setThemeMode(light) {
  if (_currentLightMode() !== light) toggleTheme();
}

// Restore saved preference. Follow device (display.followDeviceTheme, on by
// default, js/screens/settings.js) or nothing saved yet: the device's mode from the
// first paint, so a light phone never flashes dark first.
function _deviceModeAtStart() {
  let follow = true;
  try {
    const saved = JSON.parse(localStorage.getItem('flux_settings') || 'null');
    if (saved && saved.display && saved.display.followDeviceTheme === false && localStorage.getItem('flux_follow_device')) follow = false;
  } catch (e) { /* default: follow */ }
  const stored = localStorage.getItem(STORAGE_PREFIX + '-theme');
  if ((follow || !stored) && window.matchMedia) return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  return stored === 'light' ? 'light' : 'dark';
}
(function () {
  if (_deviceModeAtStart() === 'light') {
    document.body.classList.add('light');
    document.getElementById('themeTrack').classList.add('on');
  }
  if (window.__updateOnColorVars) window.__updateOnColorVars();
})();
