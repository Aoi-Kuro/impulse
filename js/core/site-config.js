// ─── Remote settings from site-version.json ──────────────────────────────────
// Every open tab fetches site-version.json every few minutes while it is
// visible (checkForUpdate, js/core/update-check.js). Next to "version" and
// "editor" the file can carry the optional settings below, which reach every
// open tab within one check, without a release. Anything missing, misspelled
// or out of range falls back to its default; builds from before this file
// ignore all of it. Once a key has shipped, never rename it or change what it means:
// tabs on older builds keep reading the old name (renaming version.json is
// what left tabs stuck on old code for days, see js/core/update-check.js).
// minify.py checks the file before every build and lists what it will do.
// The file keeps every key as a do-nothing placeholder ("min_version": "",
// "poll": {}, "off": [], "sync_paused": false, "purge_id": ""), so the
// options are visible where they're set; an empty value means the default.
//
//   "min_version": "12.4.6"
//       Tabs on an older version reload as soon as they are outside a timed
//       quiz, instead of after the usual 48 h; a timed quiz is interrupted
//       only once it has run 3 h. Either way after a 5-minute countdown
//       banner ("marked critical"). Missing: no minimum. Handled in
//       js/core/update-check.js (maybeForceUpdateOutsideQuiz).
//   "poll": { "attempts": 120, ... }
//       Background intervals in seconds (SITE_POLL below). A missing name
//       keeps its default; a value outside the limits is clamped to them,
//       except zero or a negative number, which is ignored: read as "off"
//       or a typo, clamping it would poll at the fastest rate allowed.
//   "off": ["realtime", "forum_posting"]
//       realtime       no live connections; everything relies on its poll
//       forum_posting  the forum is read-only: no new messages, replies or edits
//   "sync_paused": true
//       Attempts, Solve-All progress and settings stay in each browser and are neither
//       sent nor fetched until this is removed; deleting an attempt and
//       resetting Solve-All still go through. Removing it syncs at once.
//   "purge_id": "2026-10-23"
//       Each browser refills its offline cache once per new value (sw.js
//       refills at most once an hour, so a fresh install skips it).
//
// The last settings seen are kept in localStorage, so a page load starts
// with them instead of the defaults until its first check comes back.

// name:          [default, min, max] in seconds. minify.py reads this table.
// The *_live intervals apply while that sync's Realtime channel is connected;
// the plain ones while it is down or "off". A live interval is checked on the
// plain one's ticks, so it is never shorter than the plain one in practice.
const SITE_POLL = {
  attempts:    [45, 15, 3600],       // attempts sync fallback (js/account/attempts-sync.js)
  attempts_live:  [300, 45, 3600],   // attempts sync fallback while Realtime is connected (js/account/attempts-sync.js)
  solve_all:   [60, 15, 3600],       // Solve-All sync fallback (js/account/solve-all-sync.js)
  solve_all_live: [300, 60, 3600],   // Solve-All sync fallback while Realtime is connected (js/account/solve-all-sync.js)
  settings:    [900, 60, 86400],     // settings sync fallback (js/account/settings-sync.js)
  stats:       [45, 15, 3600],       // Forum & Site panel refresh (js/screens/stats.js)
  forum:       [90, 15, 3600],       // forum fallback check (js/forum/forum-live.js)
  forum_live:  [300, 60, 3600],      // forum fallback check while Realtime is connected (js/forum/forum-live.js)
  forum_quiet: [900, 60, 21600],     // forum fallback check once nobody has posted for 24 h
  solutions:   [1800, 60, 86400],    // how long one solutions index fetch is reused (js/screens/solutions.js)
  update:      [900, 60, 1800],      // site-version.json check (js/core/update-check.js)
  db_status:   [300, 60, 3600],      // database recheck while it is paused or down (js/core/db-status.js)
  idle:        [600, 60, 86400],     // without any input for this long, polling stops until the next one (js/core/site-config.js)
};
const SITE_OFF_NAMES = ['realtime', 'forum_posting'];
const SITE_CONFIG_KEY = STORAGE_PREFIX + '-site-config';
const SITE_PURGE_ID_KEY = STORAGE_PREFIX + '-purge-id';

function _cleanSiteConfig(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const poll = {};
  const rawPoll = (src.poll && typeof src.poll === 'object') ? src.poll : {};
  Object.keys(SITE_POLL).forEach((name) => {
    const v = Number(rawPoll[name]);
    if (rawPoll[name] == null || !Number.isFinite(v) || v <= 0) return;
    const [, min, max] = SITE_POLL[name];
    poll[name] = Math.min(max, Math.max(min, v));
  });
  return {
    poll,
    off: Array.isArray(src.off) ? SITE_OFF_NAMES.filter((n) => src.off.includes(n)) : [],
    sync_paused: src.sync_paused === true,
    purge_id: typeof src.purge_id === 'string' ? src.purge_id.trim().slice(0, 100) : '',
  };
}

let _siteConfig = _cleanSiteConfig((() => {
  try { return JSON.parse(localStorage.getItem(SITE_CONFIG_KEY) || 'null'); } catch (_) { return null; }
})());

function sitePollMs(name) {
  const v = _siteConfig.poll[name];
  return (v != null ? v : SITE_POLL[name][0]) * 1000;
}
// While the database is paused (js/core/db-status.js) the site behaves as if
// "sync_paused" and "off": ["realtime"] were set, whatever the file says.
let _dbPaused = false;
function _withDbPause(config) {
  if (!_dbPaused) return config;
  const off = config.off.includes('realtime') ? config.off : [...config.off, 'realtime'];
  return { ...config, sync_paused: true, off };
}
function siteOff(name) { return _withDbPause(_siteConfig).off.includes(name); }
function siteSyncPaused() { return _withDbPause(_siteConfig).sync_paused; }

// setInterval whose period is the "poll" setting `name`. A changed setting
// re-arms it straight away, so a slower interval doesn't wait out the old one.
// The callers' ticks skip themselves when something else (coming back to
// the tab, a Realtime ping) already did the work less than an interval ago
// (sitePollDue below); otherwise that tick repeats it seconds later.
const _sitePollTimers = new Set();
function _armSitePoll(t) {
  clearInterval(t.id);
  t.ms = sitePollMs(t.name);
  t.id = setInterval(() => { if (!_sitePollRests(t)) t.fn(); }, t.ms);
}

// ── A window left alone stops polling ──
// With no input for "poll.idle" (10 min) the polls above skip their ticks, so
// a window open all day asks the database nothing by itself. Realtime stays
// connected and what it brings still shows. The first move, key or tap after
// that runs every poll that is due and dispatches 'site-awake', for the work
// that isn't a site poll (js/screens/solutions.js, js/account/offline-account.js,
// js/core/offline-mode.js). "update" goes on: site-version.json is a plain file
// of the site, not the database, and it is how a forced update reaches a
// window nobody touches.
let _siteLastInput = Date.now();
function siteIdle() { return Date.now() - _siteLastInput >= sitePollMs('idle'); }
function _sitePollRests(t) { return t.name !== 'update' && siteIdle(); }
// byInput: false on coming back to the tab, where each poll's own
// visibilitychange listener already catches up.
function _siteInput(byInput) {
  const wasIdle = siteIdle();
  _siteLastInput = Date.now();
  if (!wasIdle) return;
  if (byInput) [..._sitePollTimers].forEach((t) => { if (t.name !== 'update') t.fn(); });
  document.dispatchEvent(new CustomEvent('site-awake'));
}
['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((type) => {
  window.addEventListener(type, () => _siteInput(true), { passive: true, capture: true });
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) _siteInput(false); });
function startSitePoll(name, fn) {
  const t = { name, fn, ms: 0, id: null };
  _sitePollTimers.add(t);
  _armSitePoll(t);
  return t;
}
// True once `lastAt` is an interval old. A few seconds of slack keep a timer
// tick that fires a little early from being skipped for a whole extra interval.
function sitePollDue(name, lastAt) {
  return Date.now() - lastAt >= sitePollMs(name) - 5000;
}

// Returns null, so callers can write `timer = stopSitePoll(timer)`.
function stopSitePoll(t) {
  if (t) { clearInterval(t.id); _sitePollTimers.delete(t); }
  return null;
}

// Called with the parsed site-version.json on every successful check.
// Dispatches 'site-config-changed' ({ before, after }) on the document when
// anything differs, for the files that have to react (Realtime, sync pause).
function applySiteConfig(manifest) {
  const next = _cleanSiteConfig(manifest);
  const before = _withDbPause(_siteConfig);
  if (next.purge_id) _applySitePurgeId(next.purge_id);
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  _siteConfig = next;
  try { localStorage.setItem(SITE_CONFIG_KEY, JSON.stringify(next)); } catch (_) {}
  _sitePollTimers.forEach((t) => { if (sitePollMs(t.name) !== t.ms) _armSitePoll(t); });
  document.dispatchEvent(new CustomEvent('site-config-changed', { detail: { before, after: _withDbPause(next) } }));
}

// A pause starting or ending reaches the same listeners as a change in the file.
function setSiteDbPaused(paused) {
  const before = _withDbPause(_siteConfig);
  _dbPaused = paused;
  document.dispatchEvent(new CustomEvent('site-config-changed', { detail: { before, after: _withDbPause(_siteConfig) } }));
}

// Once per browser per value: the id is stored before the worker is asked,
// so other tabs seeing the same value don't ask again. Without localStorage
// there's no record, so nothing is asked (it would repeat every check).
function _applySitePurgeId(id) {
  try {
    if (localStorage.getItem(SITE_PURGE_ID_KEY) === id) return;
    localStorage.setItem(SITE_PURGE_ID_KEY, id);
  } catch (_) { return; }
  const worker = ('serviceWorker' in navigator) ? navigator.serviceWorker.controller : null;
  if (worker) worker.postMessage({ type: 'purge-update-cache' });
}
