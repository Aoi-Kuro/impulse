// What arrives by itself: the one live connection behind the unread badge, the
// new messages while the forum is open (and the "new messages" pill), and the
// counts on the problems' forum buttons. Also the desktop app's notifications.

// ── Shared Realtime channel driving unread badge / live tick / problem counts ──
// Previously these were three independent setInterval loops (5s/3s/5s), each
// polling forum_messages_public on its own clock even when nothing had
// changed — most of that traffic was wasted. forum_messages is already
// public-readable via the anon key (that's how the polling above works), so
// instead we open ONE Realtime subscription on the underlying table and let
// its change events wake up whichever of the three is currently "active"
// (same start/stop functions and gating as before — see startForumPolling,
// startForumLivePolling, startForumProblemCountsPolling below). A slow
// fallback timer covers the rare case of a dropped/missed socket event, so
// nothing ever goes silently stale. Its interval is site-version.json's
// "poll.forum" (js/core/site-config.js), 90 s by default.
// Quiet mode: when nobody has posted for 24h, the fallback above slows to
// "poll.forum_quiet" (15 minutes by default), since Realtime still delivers
// a new message the moment it is posted and the fallback is only a safety
// net. A new message seen through a Realtime insert, the forum screen's
// refresh or the quiet check switches straight back to "poll.forum". Never
// applies while the forum screen itself is open.
const FORUM_QUIET_AFTER_MS       = 24 * 60 * 60 * 1000;
let _forumRealtimeChannel      = null;
let _forumRealtimeFallbackTimer = null;
let _forumLastFallbackAt       = 0;
let _forumNewestMessageAt      = null; // ms; null until known, which counts as active
let _forumUnreadActive         = false;
let _forumLiveActive           = false;
let _forumProblemCountsActive  = false;

function _forumNoteMessageAt(iso) {
  const t = Date.parse(iso);
  if (Number.isFinite(t) && (_forumNewestMessageAt === null || t > _forumNewestMessageAt)) _forumNewestMessageAt = t;
}

function _forumIsQuiet() {
  return !forumScreenOpen
    && _forumNewestMessageAt !== null
    && Date.now() - _forumNewestMessageAt > FORUM_QUIET_AFTER_MS;
}

// One row, one column: when the newest visible message was posted. Only for
// when pollForumUnread isn't running or couldn't tell: it normally learns the
// same thing from its own request.
async function _forumRefreshNewestMessageAt() {
  const client = getForumClient();
  if (!client) return;
  const { data, error } = await client
    .from('forum_messages_public')
    .select('created_at')
    .order('id', { ascending: false })
    .limit(1);
  if (!error && data && data[0]) _forumNoteMessageAt(data[0].created_at);
}

function _forumRealtimeWake() {
  // Each callee has its own internal guard (forumScreenOpen, etc.) so it's
  // always safe to just ask all three "are you active?" — no double logic.
  if (_forumUnreadActive) pollForumUnread();
  if (_forumLiveActive) forumLiveTick();
  if (_forumProblemCountsActive) forumCountsByProblemKey().then(applyForumProblemCounts);
  // js/screens/stats.js's panel dials (total_participants, my_total_messages) are
  // driven by RPCs, not a table Realtime can subscribe to directly — this
  // lets that panel piggyback on this already-open channel instead of
  // needing one of its own. No-op if stats.js never loaded/no listener.
  document.dispatchEvent(new Event('forum-data-changed'));
}

// Tracks whether this channel has ever reached SUBSCRIBED before, so we can
// tell "first connect" (already covered by each start*Polling's own
// immediate check) apart from "RECONNECTED after actually dropping" (laptop
// slept, wifi hiccup, tab backgrounded and throttled...) — in the second
// case something could genuinely have happened while we were gone, so we
// don't want to just sit there waiting for the next push or the 90s
// fallback; catch up immediately instead.
let _forumRealtimeEverConnected = false;
// The channel is SUBSCRIBED right now: the fallback check then only covers
// a missed push, so it waits "poll.forum_live" (5 min by default) instead
// of "poll.forum" (same reasoning as js/account/attempts-sync.js's fallback poll).
let _forumRealtimeLive = false;

// One fallback check, if its interval is up: 90s, 5 min while the Realtime
// channel is connected, or 15 min when quiet (whichever is longest).
// Runs from the timer and when the tab comes back into view; a hidden tab
// skips it. The few seconds of slack keep a timer tick that fires a little
// early from being skipped for a whole extra interval.
function _forumFallbackTick() {
  if (document.hidden) return;
  const quiet = _forumIsQuiet();
  const every = Math.max(sitePollMs(quiet ? 'forum_quiet' : 'forum'), _forumRealtimeLive ? sitePollMs('forum_live') : 0);
  if (Date.now() - _forumLastFallbackAt < every - 5000) return;
  // Catches a message whose Realtime event was missed even when no poll
  // below is active to notice it, so quiet mode can end.
  if (quiet && !_forumUnreadActive) _forumRefreshNewestMessageAt();
  _forumLastFallbackAt = Date.now();
  _forumRealtimeWake();
}

// Switching back to the tab checks only if the tab was away longer than the
// fallback interval. The channel stays subscribed while hidden, so anything
// posted meanwhile already arrived through Realtime; checking on every
// switch was one request per tab switch (HAR, 2026-10-22).
document.addEventListener('visibilitychange', () => {
  if (_forumRealtimeFallbackTimer) _forumFallbackTick();
});

function _ensureForumRealtime() {
  if (!_forumRealtimeFallbackTimer) {
    _forumLastFallbackAt = Date.now(); // each start*Polling already checks once right away
    if (_forumNewestMessageAt === null && !_forumUnreadActive) _forumRefreshNewestMessageAt();
    _forumRealtimeFallbackTimer = startSitePoll('forum', _forumFallbackTick);
  }
  if (_forumRealtimeChannel || siteOff('realtime')) return; // "off" in site-version.json: the fallback tick carries it alone
  const client = getForumClient();
  if (!client) return;
  const channel = client
    .channel('forum-messages-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'forum_messages' }, (payload) => {
      if (payload && payload.eventType === 'INSERT' && payload.new) _forumNoteMessageAt(payload.new.created_at || new Date().toISOString());
      _forumRealtimeWake();
    })
    // post-message.ts says when Gemini is done with a question, answered or
    // not, so a "thinking" row with no answer coming can end right away.
    .on('broadcast', { event: 'gemini-start' }, (msg) => forumGeminiStart(msg && msg.payload))
    .on('broadcast', { event: 'gemini-done' }, (msg) => forumGeminiServerDone(msg && msg.payload))
    .on('broadcast', { event: 'gemini-stream' }, (msg) => forumGeminiStream(msg && msg.payload));
  _forumRealtimeChannel = channel;
  channel.subscribe((status) => {
    // A channel already dropped by _forumDropRealtimeChannel reports its
    // own CLOSED late; it must not mark the current one as down.
    if (channel !== _forumRealtimeChannel) return;
    _forumRealtimeLive = status === 'SUBSCRIBED';
    if (status !== 'SUBSCRIBED') return;
    if (_forumRealtimeEverConnected) _forumRealtimeWake(); // reconnect, not first connect — catch up now
    _forumRealtimeEverConnected = true;
  });
}

// Tears the socket down once nothing needs it — no point holding a
// connection open (or paying any of its keep-alive traffic) when the badge
// isn't showing, the forum isn't open, and solve-all isn't open.
function _maybeTeardownForumRealtime() {
  if (_forumUnreadActive || _forumLiveActive || _forumProblemCountsActive) return;
  _forumRealtimeFallbackTimer = stopSitePoll(_forumRealtimeFallbackTimer);
  _forumDropRealtimeChannel();
}

function _forumDropRealtimeChannel() {
  if (_forumRealtimeChannel) {
    const client = getForumClient();
    if (client) client.removeChannel(_forumRealtimeChannel);
    _forumRealtimeChannel = null;
    _forumRealtimeLive = false;
    _forumRealtimeEverConnected = false; // next _ensureForumRealtime() starts a fresh channel/first-connect
  }
}

// Realtime switched off in site-version.json (js/core/site-config.js): keep the
// fallback tick, drop only the socket. Switched back on: reopen it if
// anything still uses it.
document.addEventListener('site-config-changed', (e) => {
  if (e.detail.after.off.includes('realtime')) _forumDropRealtimeChannel();
  else if (_forumUnreadActive || _forumLiveActive || _forumProblemCountsActive) _ensureForumRealtime();
});

// ── Local "last seen" tracking (drives the unread badge) ────────────────────
function getForumLastSeenId() {
  const raw = localStorage.getItem(FORUM_LAST_SEEN_KEY);
  const n = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(n) ? n : 0;
}
function setForumLastSeenId(id) {
  localStorage.setItem(FORUM_LAST_SEEN_KEY, String(id));
}

// Updates BOTH badge pairs at once (main-screen launch button + the
// floating button — see forum-fab-wrap in html/page/forum-button.html) since they always
// track the same underlying unread state; there's no separate "last seen"
// per entry point. `mentioned` drives the small "@" pill shown alongside
// the numeric count (not instead of it) when one of the unread messages
// tags the viewer's own current identity — see forumUnreadMentionsOwnName()
// in pollForumUnread().
function setForumUnreadBadge(count, mentioned) {
  ['forumUnreadBadge', 'forumFabUnreadBadge'].forEach((id) => {
    const badge = document.getElementById(id);
    if (!badge) return;
    if (!count || count <= 0) {
      badge.style.display = 'none';
      badge.textContent = '';
      return;
    }
    badge.textContent = count > 9 ? '9+' : String(count);
    badge.style.display = 'flex';
  });

  ['forumUnreadAtBadge', 'forumFabUnreadAtBadge'].forEach((id) => {
    const atBadge = document.getElementById(id);
    if (!atBadge) return;
    atBadge.classList.toggle('visible', !!mentioned);
  });
}

// ── Unread badge + polling ───────────────────────────────────────────────────
// Marks everything currently in the table as "seen" — called when the forum
// screen is opened, independent of whatever filter happens to be selected,
// since the badge tracks unread across the whole forum, not just one filter.
async function markForumAsRead() {
  const client = getForumClient();
  if (!client) return;
  const { data, error } = await client
    .from('forum_messages')
    .select('id')
    .order('id', { ascending: false })
    .limit(1);
  if (!error && data && data.length > 0) setForumLastSeenId(data[0].id);
  setForumUnreadBadge(0);
}

// Cap on how many unread rows are pulled just to check for an own-name
// mention. The numeric badge itself only ever displays up to "9+" anyway
// (setForumUnreadBadge), so anything past this cap can't change what's
// shown for the count — it could only miss a mention buried deep in a large
// backlog, which is an acceptable tradeoff for not fetching an unbounded
// number of message bodies on every poll.
const FORUM_UNREAD_MENTION_SCAN_LIMIT = 100;

// True if `body` contains an "@name" mention matching `ownNameLower`
// (already lowercased). Shares the exact same mention shape
// (FORUM_MENTION_RE) as the composer/renderer use, so this only counts as
// "tagged" what would actually render as a tappable @mention chip.
function forumBodyMentionsName(body, ownNameLower) {
  if (!ownNameLower) return false;
  FORUM_MENTION_RE.lastIndex = 0;
  let match;
  while ((match = FORUM_MENTION_RE.exec(body)) !== null) {
    if (match[1].toLowerCase() === ownNameLower) return true;
  }
  return false;
}

async function pollForumUnread() {
  if (forumScreenOpen || isLockdownSession()) return; // badge is irrelevant while already looking at the forum
  const client = getForumClient();
  if (!client) return;

  const lastSeenId = getForumLastSeenId();
  const ownNameLower = getForumIdentityName().trim().toLowerCase();

  // Pulls the actual rows (not just a count) so a mention can be detected —
  // see FORUM_UNREAD_MENTION_SCAN_LIMIT above for why this is capped rather
  // than an exact unbounded count like the old head-count-only query.
  // The last seen message is asked for too (gte, and one more row): with
  // nothing unread it is the newest one, and its date is what quiet mode
  // needs (_forumIsQuiet), without a second request for it.
  const { data: rows, error } = await client
    .from('forum_messages_public')
    .select('id, created_at, body, reply_to_author_name, author_name')
    .gte('id', lastSeenId)
    .order('id', { ascending: false })
    .limit(FORUM_UNREAD_MENTION_SCAN_LIMIT + 1);

  if (error) { console.error('Forum unread poll error:', error); return; }

  if (rows && rows[0]) _forumNoteMessageAt(rows[0].created_at);
  else if (_forumNewestMessageAt === null) _forumRefreshNewestMessageAt(); // the last seen message is gone
  const data = (rows || []).filter((m) => m.id > lastSeenId).slice(0, FORUM_UNREAD_MENTION_SCAN_LIMIT);

  const count = data.length;
  const mentioned = ownNameLower
    ? data.some(msg => forumBodyMentionsName(msg.body, ownNameLower) || (msg.reply_to_author_name || '').toLowerCase() === ownNameLower)
    : false;
  setForumUnreadBadge(count, mentioned);
  if (ownNameLower) notifyForumMentionsInApp(data, ownNameLower);
}

// ── Desktop app: Windows notifications ──
// WebView2 has no web push, so inside the desktop app a mention or a reply
// to you is shown as a Windows notification by the app itself, while it is
// open and not in front (the badge already says it when it is). Same
// messages the push would be sent for; Go silent keeps it quiet. The first
// check only notes where things stand: nothing older is announced.
const FORUM_APP_NOTIFIED_KEY = STORAGE_PREFIX + '-app-notified-id';
function notifyForumMentionsInApp(rows, ownNameLower) {
  const app = window.__impulseApp;
  if (!app || typeof app.notify !== 'function') return;
  const top = rows.reduce((m, r) => Math.max(m, r.id || 0), 0);
  const seen = +localStorage.getItem(FORUM_APP_NOTIFIED_KEY) || 0;
  if (top > seen) localStorage.setItem(FORUM_APP_NOTIFIED_KEY, String(top));
  if (!seen) return;
  const silent = typeof getSetting === 'function' && getSetting('notifications', 'goSilent') === true;
  if (silent || (!document.hidden && document.hasFocus())) return;
  rows
    .filter((r) => r.id > seen && (r.author_name || '').toLowerCase() !== ownNameLower)
    .sort((a, b) => a.id - b.id)
    .slice(-3)
    .forEach((r) => {
      const mention = forumBodyMentionsName(r.body, ownNameLower);
      const reply = (r.reply_to_author_name || '').toLowerCase() === ownNameLower;
      if (!mention && !reply) return;
      const who = r.author_name || 'Someone';
      app.notify(reply && !mention ? `${who} replied to you` : `${who} mentioned you`, String(r.body || '').replace(/\s+/g, ' ').trim());
    });
}

function startForumPolling() {
  if (_forumUnreadActive) return;
  _forumUnreadActive = true;
  _ensureForumRealtime();
  pollForumUnread(); // check immediately, don't wait for a change event
}
function stopForumPolling() {
  _forumUnreadActive = false;
  _maybeTeardownForumRealtime();
}

// ── Live updates while the forum screen is open ──────────────────────────────
// The list shows newest-first (top of #forumMessageList), so a genuinely new
// message needs to appear at the TOP, not the bottom. That has different
// scroll implications than a bottom-anchored chat: someone sitting at the
// top of the page (window.scrollY ~0, i.e. already reading the newest stuff)
// can just have new rows prepended — the same instinctive "feed grew"
// behavior tabs like Twitter use. Someone scrolled down into older messages
// would have everything shifted underneath them if we prepended silently, so
// instead we insert the rows (keeping the DOM/cache correct) but hold their
// visual scroll position steady via a document-scrollHeight-delta
// adjustment, and surface a small dismissible pill (#forumNewMsgsPill) they
// can tap to jump back to the top and see what arrived — never auto-
// scrolling them there. (The page itself scrolls now, not an inner
// .forum-list scroll container — see the history note atop forum.css.)
function startForumLivePolling() {
  if (_forumLiveActive) return;
  _forumLiveActive = true;
  _ensureForumRealtime();
}
function stopForumLivePolling() {
  _forumLiveActive = false;
  _maybeTeardownForumRealtime();
  forumPendingNewCount = 0;
  hideForumNewMsgsPill();
}

async function forumLiveTick() {
  if (!forumScreenOpen || forumLoadingMore || forumSearchActive) return;

  checkForumBanStatus(); // fire-and-forget, keeps the ban banner/countdown fresh

  const reqKey = forumCacheKey();
  const { data, error } = await fetchForumMessages(); // first page of the currently-active filter
  if (error || !data || data.length === 0) return;
  data.forEach((m) => _forumNoteMessageAt(m.created_at)); // keeps quiet mode's clock current
  // Filter switched while this was in flight — this page belongs to the old
  // filter, so caching/rendering it now would mix it into the new one.
  if (forumCacheKey() !== reqKey) return;

  const cacheKey = reqKey;
  const priorCache = forumMessageCache[cacheKey] || [];
  const cachedTop = priorCache[0];
  const knownTopId = cachedTop ? cachedTop.id : 0;

  // Newest-first from the server; keep only rows we haven't shown yet, then
  // re-sort newest-first so they're inserted above the fold in the right
  // order (oldest-of-the-new-batch ends up directly above the old top row).
  const freshMsgs = data.filter(m => m.id > knownTopId).sort((a, b) => b.id - a.id);

  // Separately: rows already on screen whose flag_status/flag_reason/body
  // changed since the last tick — most importantly a flag going
  // null → 'reviewing' → 'kept'/'deleted'. Previously this tick only ever
  // looked at brand-new ids and returned early when there weren't any, so an
  // in-place status change on an already-visible message sat stale until
  // some unrelated full reload (switching filters, reopening the forum)
  // happened to repaint it. Comparing against the PRIOR cache (what we last
  // knew) rather than `data` (what just arrived) is what surfaces that
  // transition live, on the very next tick after it happens server-side.
  const priorById = new Map(priorCache.map(m => [m.id, m]));
  const changedMsgs = data.filter(m => {
    const prior = priorById.get(m.id);
    if (!prior) return false; // brand new — handled by freshMsgs above
    return prior.body !== m.body
      || (prior.flag_status || '') !== (m.flag_status || '')
      || (prior.flag_reason || '') !== (m.flag_reason || '')
      // A rename (claim-nickname.ts) changes author_name and re-seeds
      // avatar_svg on every message that identity ever posted, without
      // touching body/flag_status/flag_reason at all — needs its own check
      // here for the same reason the render-side reuse check needs one (see
      // renderForumMessageList), or a renamed poster's older messages would
      // sit showing their old name/avatar on everyone else's screen until
      // some unrelated change happened to repaint them.
      || prior.author_name !== m.author_name
      || (prior.avatar_svg || '') !== (m.avatar_svg || '');
  });

  forumMessageCache[cacheKey] = data;

  if (freshMsgs.length === 0 && changedMsgs.length === 0) return;

  const list = document.getElementById('forumMessageList');
  if (!list || !list.querySelector(':scope > [data-msg-id]')) {
    // Nothing sensible to update in place (empty state, error state, etc.) —
    // just let the next full reload (filter switch, reopen) pick this up.
    return;
  }

  // Swap in updated rows for anything that changed, in place, before
  // touching scroll position for any newly-arrived messages below.
  changedMsgs.forEach(msg => {
    const row = list.querySelector(`[data-msg-id="${msg.id}"]`);
    if (row) row.replaceWith(renderForumMessage(msg));
  });

  if (freshMsgs.length === 0) { forumSyncGeminiThinking(data); return; }

  const nearTop = forumListNearTop();
  const prevScrollHeight = document.documentElement.scrollHeight;
  const prevScrollY      = window.scrollY;

  const added = [];
  freshMsgs.forEach(msg => {
    // Our own just-sent message arriving via the poll before the send
    // response does: adopt the pending row in place instead of inserting a
    // second copy beside it.
    const pendingRow = forumFindPendingRowFor(list, msg);
    if (pendingRow) { forumUpgradePendingRow(pendingRow, msg); return; }
    const row = renderForumMessage(msg, { noEnter: nearTop });
    // Gemini's answer to a question whose "thinking" row is showing turns
    // that row into the answer, in place.
    if (msg.device_id === FORUM_GEMINI_BOT_DEVICE_ID && msg.reply_to_id && forumResolveGeminiWait(row, msg)) return;
    // By id, not simply on top: a message that arrives in the same tick as
    // Gemini's answer (which took its thinking row's place) may be older.
    let before = forumListTopAnchor(list);
    while (before) {
      const id = before.dataset && before.dataset.msgId;
      if (id && !id.startsWith('pending-') && Number(id) < msg.id) break;
      before = before.nextSibling;
    }
    list.insertBefore(row, before);
    added.push(row);
  });

  if (nearTop) {
    added.forEach((row) => forumRevealRow(row));
  } else {
    // Keep whatever the reader was looking at in the same visual spot. The
    // page (not the list) is what scrolls now, so measure against the whole
    // document's height instead of the old list.scrollTop/scrollHeight.
    // The pane keeps its distance from the bottom, so what the reader is
    // looking at stays put as rows land under it.
    void prevScrollY; void prevScrollHeight;
    forumPendingNewCount += freshMsgs.length;
    showForumNewMsgsPill();
  }
  forumSyncGeminiThinking(data);
}

function showForumNewMsgsPill() {
  const pill = document.getElementById('forumNewMsgsPill');
  if (!pill) return;
  pill.textContent = forumPendingNewCount === 1
    ? '↓ 1 new message'
    : `↓ ${forumPendingNewCount} new messages`;
  pill.style.display = 'block';
}

function hideForumNewMsgsPill() {
  const pill = document.getElementById('forumNewMsgsPill');
  if (pill) pill.style.display = 'none';
}

function scrollForumToTop() {
  const scroller = document.getElementById('forumScroll');
  if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
  forumPendingNewCount = 0;
  hideForumNewMsgsPill();
}

// How close to the bottom of the page (in px) before older messages start
// loading automatically. Non-zero so the fetch kicks off a bit before the
// user actually hits the bottom — by the time they get there, the next
// page is already rendered instead of them seeing a blank gap first.
const FORUM_INFINITE_SCROLL_THRESHOLD_PX = 600;

// If the reader scrolls back to the top on their own (rather than tapping
// the pill), the pill no longer means anything — clear it the same way.
// Also drives infinite scroll: once the reader nears the bottom of the
// page, load the next page of older messages automatically instead of
// requiring a tap on "Load older messages" (loadForumOlder() already
// no-ops on its own while a fetch is in flight, once everything's loaded,
// or while search results are showing, so it's safe to call on every
// qualifying scroll tick without extra guards here).
function onForumListScroll() {
  if (!forumScreenOpen) return; // the listener below is on window, so guard against firing while browsing the quiz
  if (forumListNearTop() && forumPendingNewCount > 0) {
    forumPendingNewCount = 0;
    hideForumNewMsgsPill();
  }

  // Older messages are above: load more near the top of the pane.
  const scroller = document.getElementById('forumScroll');
  if (!scroller) return;
  const distanceToOldest = scroller.scrollHeight - scroller.clientHeight - Math.abs(scroller.scrollTop);
  if (distanceToOldest < FORUM_INFINITE_SCROLL_THRESHOLD_PX) {
    loadForumOlder();
  }
}

// Polling only makes sense while the person is on the main screen (or one
// showing the forum button) — not mid-quiz. Rather than thread start/stop
// calls through every screen-transition function elsewhere in the app,
// watch #landingScreen's own visibility (via its "hidden" class) and let
// that drive polling on its own. A backgrounded tab keeps polling "active":
// the fallback timer already skips hidden ticks, and stopping here used to
// tear the channel down and re-check on every tab switch (see
// _forumFallbackTick).
function initForumPollingWatcher() {
  const landing = document.getElementById('landingScreen');
  const wrap    = document.getElementById('forumFabWrap');
  if (!landing || isLockdownSession()) return; // no forum in Safe Exam Browser

  const sync = () => {
    const onMainScreen = !landing.classList.contains('hidden');
    // forum-fab-visible is kept accurate by syncForumFabVisibility (below)
    // for every other screen the FAB can appear on, so piggyback on it
    // instead of re-deriving "is the FAB up" from scratch here.
    const fabVisible = wrap && wrap.classList.contains('forum-fab-visible');
    if ((onMainScreen || fabVisible) && !forumScreenOpen) startForumPolling();
    else stopForumPolling();
  };

  new MutationObserver(sync).observe(landing, { attributes: true, attributeFilter: ['class'] });
  if (wrap) new MutationObserver(sync).observe(wrap, { attributes: true, attributeFilter: ['class'] });
  sync();
}
