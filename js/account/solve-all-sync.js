// ─── Solve-all progress sync ────────────────────────────────────────────────
// Cross-device sync for whichever solve-all session (one quiz_num +
// cumulative-mode combo) is currently open. Mirrors js/account/attempts-sync.js's
// device_id -> identity resolution and "client owns the merge" approach,
// but the merge itself has to be different: quiz attempts are an
// append-only log (dedup by hash), while solve-all progress is a single
// mutable per-problem status map — two devices solving the same quiz
// independently need a UNION merge (whichever side solved a given problem
// "more", keep that), not a last-write-wins overwrite.
//
// Sync points, matching what was asked:
//   - Pull + union-merge + push once when solve-all opens.
//   - Whenever a Realtime Broadcast ping says this exact session changed on
//     another device (see _ensureSaRealtime below) — this is what replaced
//     the old blind 15s-while-open poll.
//   - A slow fallback tick ("poll.solve_all") as a safety net in case a
//     ping is ever missed; slower still ("poll.solve_all_live") while the
//     Realtime channel is connected, when a lost ping is all it covers.
//   - Immediately again when the tab regains focus after being away longer
//     than that interval (visibilitychange, bottom of this file) —
//     background tabs get their timers throttled hard by the browser, so
//     without this a session left open but unfocused could sit stale far
//     longer than expected; same pattern used by js/account/attempts-sync.js and
//     js/screens/stats.js.
//   - One more push on exit (best-effort, catches whatever the last
//     periodic tick missed).
//   - Reset upserts a *tombstone* (data: null), not a delete. A missing row
//     can't be told apart from "never synced," but a row with data:null
//     unambiguously means "this was reset since you last synced — clear
//     your stale local copy too," which is what makes a reset actually
//     stick on another device instead of the union-merge quietly
//     resurrecting it. It also fires immediately on click, not on the next
//     periodic push. Discovering one mid-session (see _saSyncRoundTrip's
//     handling below) exits back to the choice/order picker
//     (handleRemoteSolveAllReset, js/entire-set/entire-set.js) — same UX as pressing
//     Reset locally, rather than silently zeroing in place and leaving the
//     device sitting on a screen that now just looks like a brand-new
//     session.
//
// All of the above is cross-DEVICE sync (through the cloud). Two tabs/
// windows of the same browser get an additional, purely-local shortcut on
// top of it — see the BroadcastChannel section near the bottom of this
// file — since they don't need to wait on a network round trip to talk to
// each other at all.

const SA_SYNC_POLL_MS = 15000; // kept as the reset-guard duration below (resetSolveAllProgressOnServer) — the (much slower, now Realtime-backed) periodic tick is site-version.json's "poll.solve_all"
// The fallback tick's interval is "poll.solve_all" in site-version.json
// (js/core/site-config.js), 60 s by default: a safety net only now, since
// Realtime (see _ensureSaRealtime) handles the normal case. While the
// channel is connected it waits "poll.solve_all_live" instead, 5 min by
// default (same reasoning as js/account/attempts-sync.js's fallback poll).
let _saSyncPollTimer = null;
let _saSyncActive = null;        // { quizNum, cumulative } while a session is open
// Goes up each time a session opens or closes. A round trip remembers the
// value it started under and drops its result if the value has changed by
// the time the server answers (see _saSyncRoundTrip). Without this, a pull
// still in flight when Entire Set was closed came back to a cleared page,
// merged into nothing, and saved and pushed that empty state over the real
// progress, locally and on the server at once (greta_oto, 2026-11-22: a
// laptop woke up, the wake-up sync started, and leaving Entire Set within
// that half second erased about 100 solved problems).
let _saSessionGen = 0;
let _saLastRoundTripAt = 0;      // when _saSyncRoundTrip() last went to the server, whatever triggered it
const _saPendingReset = new Set(); // "quizNum_cum" keys mid-reset — pushes for that key are skipped
// Signature (see _saSnapshotSignature below) of the last snapshot
// successfully pushed for the currently-open session — lets
// _saSyncRoundTrip skip pushing again when nothing local has actually
// changed. This is the second of two layers that stop a self-sustaining
// push→broadcast→round-trip→push loop: _onSaBroadcast already filters out
// a device's own echo by device_id, but two *different* devices with the
// same session open at once would still ping-pong real (if redundant)
// re-pushes at each other forever without this. Reset to null whenever a
// (new) session starts, so a fresh session's first push is never skipped.
let _saLastPushedJson = null;

function _saSyncKey(quizNum, cumulative) { return `${quizNum}_${cumulative ? 'c' : 's'}`; }

// Higher = "more resolved". Used to pick a winner per-problem when merging
// two devices' independent progress on the same quiz — never lose a
// solved/revealed problem from either side.
function _saStatusRank(status) {
  if (status === 'correct')  return 3;
  if (status === 'revealed') return 2;
  if (status === 'partial' || status === 'wrong') return 1;
  return 0;
}

// Union-merge two saved solve-all snapshots ({order, checkedById, lockedIds,
// answersById}) into one. Ties (equal rank both sides) keep local's.
function mergeSolveAllSnapshots(local, server) {
  if (!server) return local;
  if (!local)  return server;

  const checkedById = { ...local.checkedById };
  const lockedSet = new Set(local.lockedIds || []);
  const answersById = { ...local.answersById };

  // A problem's answer always comes from the same side as its status.
  // Taking the status from one side and the answer from the other is how a
  // "correct" problem ended up showing another device's wrong or blank
  // answer (seen in solve_all_progress, 2026-10-17). When the server's
  // status wins and it has no answer for that problem, the losing answer
  // is dropped rather than kept: restoreSolveAllCard (js/entire-set/entire-set-cards.js)
  // then shows the problem's own answer for a correct or revealed card.
  const serverAnswers = server.answersById || {};
  const isBlank = (a) => !a || (!String(a.ans || '').trim() && !String(a.unit || '').trim());
  Object.keys(server.checkedById || {}).forEach(id => {
    if (_saStatusRank(server.checkedById[id]) > _saStatusRank(checkedById[id])) {
      checkedById[id] = server.checkedById[id];
      if (id in serverAnswers) answersById[id] = serverAnswers[id];
      else delete answersById[id];
    }
  });
  (server.lockedIds || []).forEach(id => lockedSet.add(id));
  // Same status on both sides (or the server has none): keep local's answer,
  // unless local's is missing or blank and the server's isn't.
  Object.keys(serverAnswers).forEach(id => {
    if (checkedById[id] !== server.checkedById?.[id] && id in checkedById) return;
    if (isBlank(answersById[id]) && !isBlank(serverAnswers[id])) answersById[id] = serverAnswers[id];
  });

  return {
    checkedById,
    lockedIds: [...lockedSet],
    answersById,
  };
}

function _saHeaders() {
  return {
    'Content-Type': 'application/json',
    'apikey': SUPABASE_PUBLISHABLE_KEY,
    'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
  };
}

// A stable, order-independent signature of "what actually matters" in a
// snapshot — used only to decide whether a push is worth doing, never sent
// anywhere. Two reasons a plain JSON.stringify(snapshot) can't be trusted
// for that: (1) object key order and Set-derived array order aren't
// guaranteed to come out the same way twice even when the content is
// identical, and (2) buildSolveAllSnapshot() (js/entire-set/entire-set.js) only reads
// answersById off currently-rendered DOM inputs, so which problems are
// scrolled into view — not just what's actually been solved — can shrink
// or grow that field between calls. checkedById/lockedIds don't have that
// problem (they come straight from the live Map/Set, not the DOM), so
// that's what "did anything change" is judged on; answersById still gets
// pushed as part of the real payload, just not used to trigger a push.
function _saSnapshotSignature(snap) {
  if (!snap) return '';
  const checked = Object.keys(snap.checkedById || {}).sort().map(id => id + '=' + snap.checkedById[id]).join(',');
  const locked = [...(snap.lockedIds || [])].sort().join(',');
  return checked + '||' + locked;
}

// ── Realtime wake-up ─────────────────────────────────────────────────────
// Same pattern as js/account/attempts-sync.js's _ensureAttemptsRealtime:
// solve_all_progress isn't public-readable, so a DB trigger
// (superbase/migrations/004_solve_all_realtime_broadcast.sql, tagged with
// the pushing device_id by migration 005) sends a tiny "something changed"
// ping to a channel scoped to this exact identity + quiz_num + cumulative
// combo, instead of opening the table to direct Realtime reads. Only ever
// subscribed while that exact session is open — see _ensureSaRealtime's
// call site in _saSyncRoundTrip below and the teardown in stopSolveAllSync.
let _saRealtimeChannel = null;
let _saRealtimeKey = null; // 'identityId:quizNum_c|s' — which session the current channel is for
let _saRealtimeEverConnected = false;
let _saRealtimeLive = false; // channel SUBSCRIBED right now: the fallback tick slows to "poll.solve_all_live"
let _saBroadcastDebounce = null;

function _saRealtimeTopicKey(identityId, quizNum, cumulative) {
  return `${identityId}:${_saSyncKey(quizNum, cumulative)}`;
}

function _onSaBroadcast(msg) {
  // Migration 005 tags every ping with the device_id that made the write.
  // If that's us, this is our own push echoing back — not a real signal
  // that anything new happened — so ignore it outright rather than
  // debounce-and-round-trip over it. (Older/un-migrated projects won't
  // have device_id in the payload yet; treat that as "not us" rather than
  // silently never syncing, since the content-based dedup in
  // _saSyncRoundTrip is still there as a backstop either way.)
  const pingDeviceId = msg?.payload?.device_id;
  const ownDeviceId = (typeof getForumDeviceId === 'function') ? getForumDeviceId() : null;
  if (pingDeviceId && ownDeviceId && pingDeviceId === ownDeviceId) return;

  // A genuinely different device's ping — debounce in case several land in
  // a row (e.g. a batch push), so that becomes one round trip, not several.
  if (_saBroadcastDebounce) clearTimeout(_saBroadcastDebounce);
  _saBroadcastDebounce = setTimeout(() => {
    _saBroadcastDebounce = null;
    if (_saSyncActive) _saSyncRoundTrip(_saSyncActive.quizNum, _saSyncActive.cumulative, false);
  }, 2000);
}

function _ensureSaRealtime(identityId, quizNum, cumulative) {
  if (!identityId || siteOff('realtime')) return; // "off" in site-version.json: the fallback tick carries it alone
  const key = _saRealtimeTopicKey(identityId, quizNum, cumulative);
  if (_saRealtimeChannel && _saRealtimeKey === key) return; // already on the right channel
  _teardownSaRealtime();
  _saRealtimeKey = key;
  const client = (typeof getForumClient === 'function') ? getForumClient() : null;
  if (!client) return;
  const channel = client
    .channel('solveall:' + key)
    .on('broadcast', { event: 'changed' }, _onSaBroadcast);
  _saRealtimeChannel = channel;
  channel.subscribe((status) => {
    // Closed by _teardownSaRealtime (session ended, another session or
    // Realtime turned off), not a dropped socket: nothing to show.
    if (channel !== _saRealtimeChannel) return;
    _saRealtimeLive = status === 'SUBSCRIBED';
    if (status === 'SUBSCRIBED') {
      // Reconnected after actually dropping — something could have
      // changed while we were gone, so catch up now rather than wait on
      // the next ping or the slow fallback timer. The round trip's own
      // push/pull results will settle the dot back to green.
      if (_saRealtimeEverConnected && _saSyncActive) _saSyncRoundTrip(_saSyncActive.quizNum, _saSyncActive.cumulative, false);
      _saRealtimeEverConnected = true;
      return;
    }
    // CLOSED / CHANNEL_ERROR / TIMED_OUT — the socket itself is down, not
    // just a failed push. Without this, the dot just keeps showing
    // whatever it last happened to be (usually a stale green from the
    // last successful push) while realtime pings from other devices are
    // silently not arriving — the exact "malfunction" this dot was meant
    // to surface. Reflect that honestly; SUBSCRIBED above flips it back
    // once the client reconnects on its own.
    if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      _setSolveAllSyncDot('red');
    }
  });
}

function _teardownSaRealtime() {
  if (_saRealtimeChannel) {
    const client = (typeof getForumClient === 'function') ? getForumClient() : null;
    if (client) client.removeChannel(_saRealtimeChannel);
  }
  _saRealtimeChannel = null;
  _saRealtimeKey = null;
  _saRealtimeEverConnected = false;
  _saRealtimeLive = false;
}

// Returns null on network/server failure, or { found, data } — data is null
// for both "never synced" (found:false) and "explicitly reset" (found:true).
async function pullSolveAllProgress(quizNum, cumulative) {
  const deviceId = (typeof getForumDeviceId === 'function') ? getForumDeviceId() : null;
  const deviceSecret = (typeof getForumDeviceSecret === 'function') ? getForumDeviceSecret() : null;
  const deviceToken = (typeof getDeviceToken === 'function') ? getDeviceToken() : null;
  const identityToken = (typeof getIdentityToken === 'function') ? getIdentityToken() : null;
  if (!deviceId) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/sync-solve-all`, {
      method: 'POST',
      headers: _saHeaders(),
      body: JSON.stringify({ device_id: deviceId, device_secret: deviceSecret, device_token: deviceToken || undefined, identity_token: identityToken || undefined, quiz_num: quizNum, cumulative: !!cumulative, action: 'pull' }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => null);
    if (typeof applyDeviceToken === 'function') applyDeviceToken(json);
    if (json && json.error === 'no_identity' && typeof accountDeletionCheck === 'function') accountDeletionCheck();
    if (!res.ok || !json || !json.ok) return null;
    return { found: !!json.found, data: json.data ?? null, identityId: json.identity_id ?? null };
  } catch (e) {
    console.error('Solve-all pull error:', e);
    return null;
  }
}

// Resolves to false on failure, or to the server's reply. The reply carries
// `data` (the stored row after the push) when the server merged in problems
// this snapshot didn't have (sync-solve-all.ts keeps the better status of
// each problem rather than overwriting the row).
async function pushSolveAllProgress(quizNum, cumulative, snapshot) {
  const key = _saSyncKey(quizNum, cumulative);
  if (!snapshot) return false; // no session loaded (buildSolveAllSnapshot): never push "nothing"
  if (_saPendingReset.has(key)) return false; // a reset just fired for this session — don't resurrect it
  if (siteSyncPaused()) { _setSolveAllSyncDot('paused'); return false; } // the exit push too; the next round trip after the pause sends it
  const deviceId = (typeof getForumDeviceId === 'function') ? getForumDeviceId() : null;
  const deviceSecret = (typeof getForumDeviceSecret === 'function') ? getForumDeviceSecret() : null;
  const deviceToken = (typeof getDeviceToken === 'function') ? getDeviceToken() : null;
  const identityToken = (typeof getIdentityToken === 'function') ? getIdentityToken() : null;
  if (!deviceId) { _setSolveAllSyncDot('gray'); return false; }
  if (typeof accountSignedOut === 'function' && accountSignedOut()) { _setSolveAllSyncDot('red'); return false; } // logging in again sends it
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/sync-solve-all`, {
      method: 'POST',
      headers: _saHeaders(),
      body: JSON.stringify({ device_id: deviceId, device_secret: deviceSecret, device_token: deviceToken || undefined, identity_token: identityToken || undefined, quiz_num: quizNum, cumulative: !!cumulative, action: 'push', data: snapshot }),
      signal: AbortSignal.timeout(10000), // a hung request would otherwise leave this session's dot on stale "syncing" far longer than it should — see js/account/attempts-sync.js's syncAttempts for the fuller reasoning
    });
    const json = await res.json().catch(() => null);
    if (typeof applyDeviceToken === 'function') applyDeviceToken(json);
    const ok = !!(res.ok && json && json.ok);
    _setSolveAllSyncDot(ok ? 'green' : 'red');
    return ok ? json : false;
  } catch (e) {
    console.error('Solve-all push error:', e);
    _setSolveAllSyncDot('red');
    return false;
  }
}

async function resetSolveAllProgressOnServer(quizNum, cumulative) {
  const key = _saSyncKey(quizNum, cumulative);
  _saPendingReset.add(key);
  const deviceId = (typeof getForumDeviceId === 'function') ? getForumDeviceId() : null;
  const deviceSecret = (typeof getForumDeviceSecret === 'function') ? getForumDeviceSecret() : null;
  const deviceToken = (typeof getDeviceToken === 'function') ? getDeviceToken() : null;
  const identityToken = (typeof getIdentityToken === 'function') ? getIdentityToken() : null;
  if (!deviceId) { _saPendingReset.delete(key); return false; }
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/sync-solve-all`, {
      method: 'POST',
      headers: _saHeaders(),
      body: JSON.stringify({ device_id: deviceId, device_secret: deviceSecret, device_token: deviceToken || undefined, identity_token: identityToken || undefined, quiz_num: quizNum, cumulative: !!cumulative, action: 'reset' }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => null);
    if (typeof applyDeviceToken === 'function') applyDeviceToken(json);
    return !!(res.ok && json && json.ok);
  } catch (e) {
    console.error('Solve-all reset error:', e);
    return false;
  } finally {
    // Keep the guard up a bit longer so a periodic push already in flight
    // right before the reset can't land after it and resurrect the row —
    // same reasoning as _pendingDeleteHashes in js/account/attempts-sync.js.
    setTimeout(() => _saPendingReset.delete(key), SA_SYNC_POLL_MS);
  }
}

// ── Dot on the floating score badge — reuses the exact same shared state
// machine as the Attempt log dot (_settleLiveDot, js/account/attempts-sync.js):
// green pulse (ok), gray pulse (syncing/pending), static red (error). No
// "hidden" state here even before a name is claimed — this is a small
// floating widget, not a title suffix, so it always shows something rather
// than disappearing.
function _setSolveAllSyncDot(state) {
  const dot = document.getElementById('solveAllSyncDot');
  if (!dot) return;
  if (typeof _settleLiveDot !== 'function') return;
  if (state === 'green') _settleLiveDot(dot, 'ok', 'Synced');
  else if (state === 'red') _settleLiveDot(dot, 'error', dbProblemText() || "Couldn't sync — will retry automatically");
  else if (state === 'paused') _settleLiveDot(dot, 'syncing', 'Sync is paused for now. Your progress is saved on this device.');
  else _settleLiveDot(dot, 'syncing', 'Not synced yet');
}

// ── One round trip at a time ─────────────────────────────────────────────
// Many things ask for a round trip: opening the session, a Realtime ping,
// the Realtime channel reconnecting, the tab coming back, the browser going
// back online (reconnectAllLiveSync, js/account/attempts-sync.js), going offline
// (js/core/offline-mode.js) and the fallback tick. A laptop waking up fires three
// or four of them in the same moment, and each used to run its own pull and
// push. For a set with no row yet, the pushes all tried to create it and the
// losers were logged as solve_all_progress_pkey "duplicate key" errors (three
// at once, 2026-11-22 19:50:39). Overlapping round trips are also where the
// greta_oto race lived.
//
// So a session runs at most one round trip at a time: within this tab
// through _saRoundTrips, and across this browser's tabs (same session open
// twice) through the Web Locks API. A request that arrives while one is
// running doesn't start another; it asks for one more right after it, and
// any number of such requests share that one. The follow-up is needed
// because the running round trip may have pulled before the change that
// prompted the request.
const _saRoundTrips = new Map(); // 'gen:quizNum_c|s' -> { again, initial, done }

function _saSyncRoundTrip(quizNum, cumulative, isInitial) {
  const gen = _saSessionGen;
  const slot = gen + ':' + _saSyncKey(quizNum, cumulative);
  const running = _saRoundTrips.get(slot);
  if (running) {
    running.again = true;
    if (isInitial) running.initial = true;
    return running.done;
  }
  const entry = { again: false, initial: false, done: null };
  _saRoundTrips.set(slot, entry);
  entry.done = (async () => {
    try {
      let initial = !!isInitial;
      do {
        entry.again = false;
        entry.initial = false;
        // gen is the session this was asked for: if another opened while
        // waiting for the lock, the round trip drops out at once instead of
        // running as the new session's (and as not its first one, where a
        // leftover reset tombstone would throw the student out).
        await _saWithBrowserLock(quizNum, cumulative, () => _saRoundTripOnce(quizNum, cumulative, initial, gen));
        initial = entry.initial;
      } while (entry.again && gen === _saSessionGen);
    } catch (e) {
      console.error('Solve-all sync error:', e);
    } finally {
      _saRoundTrips.delete(slot);
    }
  })();
  return entry.done;
}

// Runs fn while holding this browser's lock for the session, so two tabs of
// the same browser take turns instead of pushing at the same moment. Without
// Web Locks (older browsers) fn just runs.
function _saWithBrowserLock(quizNum, cumulative, fn) {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
  if (!locks || typeof locks.request !== 'function') return fn();
  const who = (typeof getForumNickname === 'function' && getForumNickname()) || '';
  let ran = false;
  return locks.request(`${STORAGE_PREFIX}-solve-all-sync:${who}:${_saSyncKey(quizNum, cumulative)}`, () => { ran = true; return fn(); })
    .catch((e) => { if (ran) throw e; return fn(); }); // the lock itself failed: run without it
}

// The last push when a session closes (exitSolveAll, js/entire-set/entire-set.js)
// takes its turn too, after a round trip that may still be finishing.
function pushSolveAllProgressOnExit(quizNum, cumulative, snapshot) {
  return _saWithBrowserLock(quizNum, cumulative, () => pushSolveAllProgress(quizNum, cumulative, snapshot))
    .catch((e) => { console.error('Solve-all exit push error:', e); return false; });
}

// One full round trip for a session: pull the server's current copy,
// either merge it in or wipe local (if it was explicitly reset elsewhere),
// then push the result back. Used both once on open and on every periodic
// tick — a session left open on one device needs to actually notice
// changes made on another device while both stay open, not just push its
// own state outward and wait for the next full reopen to look again.
//
// isInitial distinguishes "just opening/starting this session" from "this
// session is already up and running" — they need different reactions to
// finding a tombstone (data:null). A tombstone left over from a reset never
// gets cleared by a push (see the reset-branch comment below for why), so
// the FIRST device to open a fresh session after any reset — including the
// very device that did the resetting — will still find that same tombstone
// sitting there. If that were treated as "someone else just reset us,"
// starting any new session right after a reset would immediately bounce
// straight back out to the choice/order picker, on every device, forever.
// So: on open, a tombstone is simply "nothing to resume," same as no row at
// all — start fresh normally, and the push a few lines down naturally
// converts it into a real (if empty) row, which is what stops every
// following tick from seeing "reset" for what's now just this device's own
// brand-new progress. Only once a session is already actively running does
// a newly-appeared tombstone mean a genuine "someone else reset this out
// from under me," worth exiting for.
// Always called through _saSyncRoundTrip above, never directly. startGen is
// the session generation the round trip was requested under.
async function _saRoundTripOnce(quizNum, cumulative, isInitial, startGen) {
  const key = _saSyncKey(quizNum, cumulative);
  if (startGen === undefined) startGen = _saSessionGen;
  if (isInitial && startGen === _saSessionGen) {
    // Starting a brand-new session for this exact quiz/cumulative combo is
    // unambiguous evidence we're past whatever reset happened before it —
    // clear any lingering guard for this key rather than let it also
    // block THIS session's very first push. Without this: if a new
    // session opens within resetSolveAllProgressOnServer's guard window
    // (SA_SYNC_POLL_MS after a Reset — a near-certainty for "reset, then
    // immediately pick the same quiz again"), that first push — the one
    // that would finally overwrite the server's tombstone with a real,
    // if empty, row — gets silently dropped by pushSolveAllProgress's own
    // guard check. The tombstone would then just sit there until either a
    // Realtime ping or the next fallback tick (one "poll.solve_all" later)
    // re-pulled it — which, being a periodic/pinged re-check rather than an
    // else reset this" and discards whatever the user solved in the
    // meantime, bouncing them back to the choice/order picker. The
    // original guard exists only to stop an old in-flight push from an
    // already-ended session resurrecting the row right after a reset —
    // by the time a user has clicked back through the picker and started
    // a genuinely new session, any such stale request has long since
    // resolved one way or the other, so there's nothing left to protect
    // once we're here.
    _saPendingReset.delete(key);
  }

  // Still the session this round trip started for? Checked again after every
  // await below: the session can close, or another set can open, while the
  // server is answering, and a late answer must not be applied to (or saved
  // and pushed from) whatever is on screen by then. See _saSessionGen.
  const gen = startGen;
  const live = () => gen === _saSessionGen && !!_saSyncActive
    && _saSyncActive.quizNum === quizNum && !!_saSyncActive.cumulative === !!cumulative;
  if (!live()) return;

  const identityName = (typeof getForumNickname === 'function') ? getForumNickname() : '';
  if (!identityName) { _setSolveAllSyncDot('gray'); return; }
  // site-version.json "sync_paused": progress keeps being saved locally, and
  // the round trip after the pause is lifted merges and pushes it.
  if (siteSyncPaused()) { _setSolveAllSyncDot('paused'); return; }
  if (typeof accountSignedOut === 'function' && accountSignedOut()) { _setSolveAllSyncDot('red'); return; }
  _saLastRoundTripAt = Date.now();

  const pulled = await pullSolveAllProgress(quizNum, cumulative);
  if (!live()) return; // closed or switched while pulling: drop the answer
  if (pulled === null) {
    _setSolveAllSyncDot('red');
  } else if (pulled.found && pulled.data === null && !isInitial) {
    // Reset elsewhere since this device last synced — mirror the exact UX
    // of pressing Reset locally (handleRemoteSolveAllReset,
    // js/entire-set/entire-set.js): exit back to the choice/order picker, rather
    // than applySolveAllReset() alone, which only zeroes the numbers in
    // place and leaves this device sitting on the same screen looking
    // exactly like a brand-new session — not like something that just got
    // reset. Return here instead of falling through to the push below:
    // the session's over, not continuing with a freshly-emptied state, and
    // pushing right now would overwrite the server's tombstone (data:null)
    // with a real empty row for no benefit.
    if (typeof handleRemoteSolveAllReset === 'function') handleRemoteSolveAllReset();
    else if (typeof applySolveAllReset === 'function') applySolveAllReset(); // fallback if not loaded
    return;
  } else if (pulled.data) {
    if (typeof applySolveAllMerge === 'function') applySolveAllMerge(pulled.data);
  }
  // pulled.found && pulled.data === null && isInitial falls through here on
  // purpose — nothing to merge, straight to the push below.

  // Now that we've heard back from the server, we know identity_id — get
  // (or confirm) this session's Realtime subscription so future changes,
  // from any device, arrive as a ping instead of waiting for the next poll.
  if (pulled && pulled.identityId) _ensureSaRealtime(pulled.identityId, quizNum, cumulative);

  const snap = (typeof buildSolveAllSnapshot === 'function') ? buildSolveAllSnapshot() : null;
  if (snap) {
    const sig = _saSnapshotSignature(snap);
    if (sig !== _saLastPushedJson) {
      const pushed = await pushSolveAllProgress(quizNum, cumulative, snap);
      if (pushed && live()) {
        _saLastPushedJson = sig; // only remember it once the server actually has it
        // The server kept problems this snapshot was missing (another
        // device's, or ones a broken client dropped): show them here too.
        if (pushed.merged && pushed.data && typeof applySolveAllMerge === 'function') applySolveAllMerge(pushed.data);
      }
    }
    // else: no actual solve/lock progress beyond what the server already
    // has (most likely this round trip was itself triggered by a ping —
    // our own echo is already filtered in _onSaBroadcast, but this also
    // catches a genuinely different device's ping once both sides have
    // fully converged) — skip the write entirely, which is what stops that
    // echo from causing another one.
  }
}

async function syncSolveAllOnOpen(quizNum, cumulative) {
  _saSessionGen++;
  const gen = _saSessionGen;
  _saSyncActive = { quizNum, cumulative };
  _saLastPushedJson = null; // new session — never skip its first push
  await _saSyncRoundTrip(quizNum, cumulative, /* isInitial */ true);
  // Closed (or replaced) while that first round trip was out: the fallback
  // timer below would belong to a session that no longer exists.
  if (gen !== _saSessionGen) return;

  stopSitePoll(_saSyncPollTimer);
  _saSyncPollTimer = startSitePoll('solve_all', () => {
    if (document.hidden || !_saSyncActive) return;
    const interval = _saRealtimeLive ? 'solve_all_live' : 'solve_all';
    if (!sitePollDue(interval, _saLastRoundTripAt)) return; // a ping or tab return already did it
    _saSyncRoundTrip(_saSyncActive.quizNum, _saSyncActive.cumulative, false);
  });
}

function stopSolveAllSync() {
  _saSessionGen++; // any round trip still waiting on the server now drops its result
  _saSyncPollTimer = stopSitePoll(_saSyncPollTimer);
  _saSyncActive = null;
  _saLastPushedJson = null;
  _teardownSaRealtime();
}

// The periodic tick above already skips ticks while the tab is hidden — but
// with no listener to match, a session left open on a backgrounded tab just
// stayed silent until whatever's left of the *next* scheduled tick, and
// background tabs get their timers throttled hard by the browser (some
// browsers cap this to roughly once a minute), so that could be a long
// wait. This is what "doesn't listen for updates until I do something on
// my device" actually was: switching back to the tab (which is usually the
// first thing you do right before solving another problem) is exactly the
// visibilitychange this listener was missing — without it, nothing forced
// an immediate re-check right when you returned, so it looked like only
// your own local action could "wake" the sync back up, on a brand-new
// session with nothing solved yet as much as one with saved progress.
// Mirrors the identical pattern already used for the Attempt log poll
// (js/account/attempts-sync.js) and the Forum & Site panel poll (js/screens/stats.js). Not
// an "opening" event, so isInitial is false here — a tombstone found this
// way is a genuine externally-triggered reset, not this session's own
// fresh start.
//
// Only once the tab was away longer than the fallback interval, though:
// Realtime keeps delivering while it is hidden (and a dropped socket
// catches up on reconnect), and a round trip on every switch was one or two
// requests per tab switch. A throttled background tab misses at most that
// one interval.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && _saSyncActive && Date.now() - _saLastRoundTripAt >= sitePollMs('solve_all')) {
    _saSyncRoundTrip(_saSyncActive.quizNum, _saSyncActive.cumulative, false);
  }
});

// Realtime turned off in site-version.json: drop the session's channel. The
// next round trip reopens it once it's back on (the pause being lifted is
// caught up by reconnectAllLiveSync, js/account/attempts-sync.js).
document.addEventListener('site-config-changed', (e) => {
  if (e.detail.after.off.includes('realtime')) _teardownSaRealtime();
});

// ── Same-browser, cross-tab/window instant sync (BroadcastChannel) ─────────
// Two tabs/windows of the same browser share localStorage but not each
// other's in-memory state, so without this they'd only ever see each
// other's solve-all progress by going through the cloud round trip above —
// same as two different devices, waiting up to 15s (or for a push on
// exit). That's real cross-device latency being paid for no reason when
// it's actually the same browser sitting right there. BroadcastChannel
// talks directly between same-origin contexts with no network round trip
// at all, and — this is the part that also fixes "a background tab
// doesn't update until I switch to it" — delivers to a hidden/backgrounded
// tab's listener immediately, not gated behind the same timer-throttling a
// setInterval is subject to. This is purely an optimization layered on top
// of the cloud sync above, never a replacement for it: a different device
// still needs the cloud round trip, and this channel only ever talks to
// other contexts of this same browser.
const _saChannel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel(STORAGE_PREFIX + '-solve-all-sync') : null;

// Fire-and-forget: a message for a session this tab doesn't currently have
// open is simply ignored by the handler below (nothing to show yet — it'll
// get the real progress from the cloud next time it's actually opened).
function broadcastSolveAllChange() {
  if (!_saChannel || !_saSyncActive) return;
  const snapshot = (typeof buildSolveAllSnapshot === 'function') ? buildSolveAllSnapshot() : null;
  if (!snapshot) return;
  _saChannel.postMessage({
    type: 'progress',
    key: _saSyncKey(_saSyncActive.quizNum, _saSyncActive.cumulative),
    snapshot,
  });
}

function broadcastSolveAllReset(quizNum, cumulative) {
  if (!_saChannel) return;
  _saChannel.postMessage({ type: 'reset', key: _saSyncKey(quizNum, cumulative) });
}

if (_saChannel) {
  _saChannel.onmessage = (ev) => {
    const msg = ev.data;
    // Ignore anything for a session this tab doesn't currently have open,
    // or doesn't match exactly (a different quiz/cumulative combo).
    if (!msg || !_saSyncActive || msg.key !== _saSyncKey(_saSyncActive.quizNum, _saSyncActive.cumulative)) return;

    if (msg.type === 'reset') {
      // Same reasoning as the cloud tombstone case above — mirror the
      // local Reset UX (exit to the choice/order picker) rather than
      // quietly zeroing in place.
      if (typeof handleRemoteSolveAllReset === 'function') handleRemoteSolveAllReset();
    } else if (msg.type === 'progress' && msg.snapshot) {
      if (typeof applySolveAllMerge === 'function') applySolveAllMerge(msg.snapshot);
    }
  };
}

