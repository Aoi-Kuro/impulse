// The list of messages: loading it and its older pages, the filters, the search,
// the pinned welcome message and the day lines.

// ── Fetching ──────────────────────────────────────────────────────────────
// One page of the current filter's feed, newest-first.
// beforeId: when set, fetch messages older than this id ("load more" cursor).
async function fetchForumMessages(beforeId = null) {
  const client = getForumClient();
  if (!client) return { data: [], error: 'Forum is not configured.' };

  // forum_messages_public (sql/identities_schema.sql) resolves author_name
  // live from the poster's current claimed nickname, instead of the frozen
  // text stored on forum_messages at post time — so a rename shows up on
  // every past message immediately, with no bulk update needed.
  let query = client
    .from('forum_messages_public')
    .select('id, created_at, author_name, device_id, identity_id, body, scope, problem_key, flag_status, flag_reason, edited_at, avatar_svg, reply_to_id, reply_to_author_name, reply_to_body, reply_to_flag_status')
    .order('id', { ascending: false })
    .limit(FORUM_PAGE_SIZE);

  if (forumFilter === 'global') {
    query = query.eq('scope', 'global');
  } else if (forumFilter !== 'all') {
    query = query.eq('scope', 'problem');
    if (forumFilterProblemId === 'general') {
      query = query.eq('problem_key', `${forumFilter}_general`);
    } else if (forumFilterProblemId) {
      query = query.eq('problem_key', `${forumFilter}_${forumFilterProblemId}`);
    } else {
      query = query.like('problem_key', `${forumFilter}_%`);
    }
  }

  if (beforeId !== null) query = query.lt('id', beforeId);

  const { data, error } = await query;
  if (error) console.error('Forum fetch error:', error);
  return { data: data || [], error };
}

// Escapes Postgres ILIKE's own wildcard chars (% _) and its escape char (\)
// itself, so a literal "%" or "_" typed into the search box is matched as
// a literal character instead of being treated as a wildcard by the DB.
function escapeForumSearchTerm(term) {
  return term.replace(/[\\%_]/g, (ch) => '\\' + ch);
}

// Unlike fetchForumMessages(), deliberately ignores forumFilter/
// forumFilterProblemId entirely — searches body text across every scope and
// every problem_key, per the ask ("no matter the filter"). Capped at
// FORUM_SEARCH_LIMIT with no "load more" — a simple result set, not another
// paginated feed.
async function fetchForumSearchResults(term) {
  const client = getForumClient();
  if (!client) return { data: [], error: 'Forum is not configured.' };

  const { data, error } = await client
    .from('forum_messages_public')
    .select('id, created_at, author_name, device_id, identity_id, body, scope, problem_key, flag_status, flag_reason, edited_at, avatar_svg, reply_to_id, reply_to_author_name, reply_to_body, reply_to_flag_status')
    .ilike('body', `%${escapeForumSearchTerm(term)}%`)
    .order('id', { ascending: false })
    .limit(FORUM_SEARCH_LIMIT);

  if (error) console.error('Forum search error:', error);
  return { data: data || [], error };
}

async function loadForumInitial() {
  const list        = document.getElementById('forumMessageList');
  const loadMoreBtn = document.getElementById('forumLoadMoreBtn');
  if (!list) return;

  forumOldestLoadedId = null;
  forumNoMoreOlder    = false;

  // Paint the cached page immediately if we have one, instead of a loading
  // flash — this gets replaced below once the fresh fetch resolves.
  const cacheKey = forumCacheKey();
  const cached = forumMessageCache[cacheKey];
  if (cached && cached.length > 0) {
    renderForumMessageList(list, forumVisibleData(cached));
    forumOldestLoadedId = cached[cached.length - 1].id;
    forumNoMoreOlder    = cached.length < FORUM_PAGE_SIZE;
    if (loadMoreBtn) loadMoreBtn.style.display = forumNoMoreOlder ? 'none' : 'block';
  } else {
    setForumStatus('Loading messages…');
  }

  const { data, error } = await fetchForumMessages();

  // Stale-response guard. openForumForProblem() opens the forum (one load,
  // unfiltered) and then applies the problem filter (a second, overlapping
  // load). On a slow connection — i.e. mostly phones — the first response can
  // land AFTER the second and paint the whole unfiltered forum over the
  // filtered view. A response only gets to render if the filter it was
  // fetched for is still the active one; either way it's still valid data for
  // its own cache key, so keep that.
  if (forumCacheKey() !== cacheKey) {
    if (!error && data) forumMessageCache[cacheKey] = data;
    return;
  }

  if (error) {
    // Only clobber the view with an error if we had nothing cached to show.
    if (!cached || cached.length === 0) {
      const failure = await dbFailureText("Couldn't load the forum right now — try again in a bit.");
      if (forumCacheKey() === cacheKey) setForumStatus(failure, true);
      if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    }
    return;
  }

  if (data.length === 0) {
    forumMessageCache[cacheKey] = [];
    if (!cached || cached.length === 0) {
      setForumStatus('Nothing\'s there. Be the first one: nothing ventured, nothing gained! Mention @gemini if you need help!');
      if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    }
    return;
  }

  forumMessageCache[cacheKey] = data;

  // Still shown pinned above (see renderForumPinnedBanner) → left out here
  // so it isn't rendered twice; forumOldestLoadedId/forumNoMoreOlder below
  // still use the real, unfiltered page, since pagination has to follow the
  // actual rows in the DB regardless of what's currently pinned.
  const visible = forumVisibleData(data);
  if (visible.length === 0) {
    setForumStatus('Nothing else here yet — check the pinned message above, or be the first to reply! Mention @gemini if you need help!');
  } else {
    renderForumMessageList(list, visible);
  }

  forumOldestLoadedId = data[data.length - 1].id;
  forumNoMoreOlder = data.length < FORUM_PAGE_SIZE;
  if (loadMoreBtn) loadMoreBtn.style.display = forumNoMoreOlder ? 'none' : 'block';

  // A short first page might not even fill the viewport, so there'd be no
  // scrollbar for the reader to reach the bottom of — check right away
  // rather than leaving them stuck behind a manual button forever.
  onForumListScroll();
}

async function loadForumOlder() {
  if (forumSearchActive || forumLoadingMore || forumNoMoreOlder || forumOldestLoadedId === null) return;
  forumLoadingMore = true;

  const list        = document.getElementById('forumMessageList');
  const loadMoreBtn = document.getElementById('forumLoadMoreBtn');
  if (loadMoreBtn) { loadMoreBtn.disabled = true; loadMoreBtn.textContent = 'Loading…'; }

  const reqKey = forumCacheKey();
  const { data, error } = await fetchForumMessages(forumOldestLoadedId);

  // Filter changed mid-flight: these rows belong to the previous filter.
  if (forumCacheKey() !== reqKey) {
    forumLoadingMore = false;
    if (loadMoreBtn) { loadMoreBtn.disabled = false; loadMoreBtn.textContent = 'Load older messages'; }
    return;
  }

  if (!error && data.length > 0) {
    forumVisibleData(data).forEach(msg => list.appendChild(renderForumMessage(msg)));
    forumOldestLoadedId = data[data.length - 1].id;
  }
  forumNoMoreOlder = !!error || data.length < FORUM_PAGE_SIZE;

  if (loadMoreBtn) {
    loadMoreBtn.disabled = false;
    loadMoreBtn.textContent = 'Load older messages';
    loadMoreBtn.style.display = forumNoMoreOlder ? 'none' : 'block';
  }
  forumLoadingMore = false;

  // Same reasoning as in loadForumInitial: if the page still isn't tall
  // enough to scroll after this page landed, keep pulling in older
  // messages rather than stranding the reader behind the button.
  onForumListScroll();
}

// ── Search ────────────────────────────────────────────────────────────────
// Opens/closes the search bar. Doesn't itself start a search — typing does,
// via onForumSearchInput() below — so tapping 🔍 with nothing typed yet
// just reveals an empty input, same feed still showing underneath.
function toggleForumSearch() {
  const bar = document.getElementById('forumSearchBar');
  const btn = document.getElementById('forumSearchToggleBtn');
  const input = document.getElementById('forumSearchInput');
  if (!bar || !btn || !input) return;

  const opening = bar.style.display === 'none';
  if (opening) {
    bar.style.display = 'flex';
    btn.classList.add('active');
    input.focus();
  } else {
    exitForumSearch();
  }
}

function onForumSearchInput() {
  const input = document.getElementById('forumSearchInput');
  if (!input) return;
  clearTimeout(forumSearchDebounce);
  forumSearchDebounce = setTimeout(() => runForumSearch(input.value.trim()), FORUM_SEARCH_DEBOUNCE_MS);
}

// term === '': back to the normal forumFilter-driven feed (same as closing
// search entirely, minus actually hiding the bar — lets someone clear the
// box without losing their place in the search UI).
async function runForumSearch(term) {
  if (!term) {
    forumSearchActive = false;
    hideForumNewMsgsPill();
    loadForumInitial();
    return;
  }

  forumSearchActive = true;
  // A stale "new messages" pill or "load older" button referring to the
  // filtered feed underneath would be misleading once search results are
  // what's actually on screen.
  hideForumNewMsgsPill();
  const loadMoreBtn = document.getElementById('forumLoadMoreBtn');
  if (loadMoreBtn) loadMoreBtn.style.display = 'none';

  setForumStatus('Searching…');
  const { data, error } = await fetchForumSearchResults(term);

  // The debounce means an older, slower search could resolve after a newer
  // one if results come back out of order — bail if the box no longer
  // holds the term this particular call was for.
  const input = document.getElementById('forumSearchInput');
  if (!input || input.value.trim() !== term) return;

  if (error) {
    setForumStatus(await dbFailureText("Couldn't search right now — try again in a bit."), true);
    return;
  }
  if (data.length === 0) {
    setForumStatus(`No messages match "${term}".`);
    return;
  }

  const list = document.getElementById('forumMessageList');
  if (list) renderForumMessageList(list, data);
}

// Closes the search bar and returns to the normal forumFilter-driven feed.
// Called by the bar's own ✕, by toggleForumSearch() when closing, and by
// closeForumScreen() so reopening the forum later never resumes mid-search.
function exitForumSearch(opts = {}) {
  const bar = document.getElementById('forumSearchBar');
  const btn = document.getElementById('forumSearchToggleBtn');
  const input = document.getElementById('forumSearchInput');
  if (bar) bar.style.display = 'none';
  if (btn) btn.classList.remove('active');
  if (input) input.value = '';
  clearTimeout(forumSearchDebounce);

  const wasActive = forumSearchActive;
  forumSearchActive = false;
  // closeForumScreen() passes silent:true — the screen's being hidden
  // anyway, so there's no visible list to restore right now, and
  // loadForumInitial() will run naturally the next time it's opened.
  if (wasActive && !opts.silent) loadForumInitial();
}

// ── Pinned welcome message ───────────────────────────────────────────────────
// One hardcoded message, referenced only by its row id, shown pinned at the
// very top of the forum screen (see #forumPinnedWrap in html/screens/forum.html) — above
// the composer/filters/list — on every entry point (landing's own Forum
// button, the FAB, a per-problem forum button) and every filter, since it's
// meant to be unmissable for a brand-new member no matter where they land.
// It's a perfectly ordinary 'global'-scope row in forum_messages otherwise;
// nothing server-side marks it as special, so if this ever needs to point at
// a different message instead, updating this one id is the whole change.
//
// FORUM_PINNED_MESSAGE_ID itself now comes from js/core/course-config.js
// (COURSES.<course>.pinnedMessageId) — each course's Supabase project has
// its own forum with its own welcome post at a different row id, so this
// can no longer be a single constant shared across courses.
const FORUM_PIN_DISMISSED_KEY  = STORAGE_PREFIX + '_forum_pin_dismissed';
const FORUM_PIN_FIRST_SEEN_KEY = STORAGE_PREFIX + '_forum_pin_first_seen';
const FORUM_PIN_HOURS_MS       = 24 * 60 * 60 * 1000;

// Fetched once per page load and cached here — the banner gets re-rendered
// on every forum open (openForumScreen/openForumFromFab) but there's no
// need to re-fetch the same row from Supabase each time.
let forumPinnedMessage = null;

// True once either the ✕ was tapped, or FORUM_PIN_HOURS_MS have passed since
// this device first actually saw the banner rendered — from that point on,
// the message is just an ordinary row in the normal chronological list
// again (see forumVisibleData below), same as everyone else's.
function isForumPinDismissed() {
  if (localStorage.getItem(FORUM_PIN_DISMISSED_KEY) === 'true') return true;

  const firstSeenRaw = localStorage.getItem(FORUM_PIN_FIRST_SEEN_KEY);
  if (!firstSeenRaw) return false;
  const firstSeen = parseInt(firstSeenRaw, 10);
  if (!Number.isFinite(firstSeen)) return false;

  if (Date.now() - firstSeen > FORUM_PIN_HOURS_MS) {
    // Persist the expiry itself rather than re-comparing timestamps forever
    // — keeps this a one-way trip regardless of clock skew afterwards.
    localStorage.setItem(FORUM_PIN_DISMISSED_KEY, 'true');
    return true;
  }
  return false;
}

// Bound to the banner's own ✕ (see renderForumPinnedBanner).
function dismissForumPin() {
  localStorage.setItem(FORUM_PIN_DISMISSED_KEY, 'true');
  renderForumPinnedBanner();
  // The currently-loaded list was built with this message skipped (see
  // forumVisibleData) — reload so it reappears in its ordinary spot if
  // it's part of whatever filter is currently selected.
  loadForumInitial();
}

// forum_messages_public (not the base table) so a nickname change or a flag
// on this row shows up the same way it would for any other message.
async function fetchForumPinnedMessage() {
  const client = getForumClient();
  if (!client) return null;
  const { data, error } = await client
    .from('forum_messages_public')
    .select('id, created_at, author_name, device_id, identity_id, body, scope, problem_key, flag_status, flag_reason, edited_at, avatar_svg, reply_to_id, reply_to_author_name, reply_to_body, reply_to_flag_status')
    .eq('id', FORUM_PINNED_MESSAGE_ID)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

// Filters the pinned message out of an ordinary fetched page while it's
// still shown pinned, so it never renders twice (once up top, once in its
// natural chronological spot) — only actually removes anything for the
// 'all'/'global' filters, since fetchForumMessages() already excludes
// global-scope rows from every quiz/problem filter server-side.
function forumVisibleData(data) {
  if (isForumPinDismissed()) return data;
  return data.filter(m => m.id !== FORUM_PINNED_MESSAGE_ID);
}

// (Re)paints #forumPinnedWrap. Safe to call every time the forum opens —
// no-ops instantly once dismissed/expired, and reuses the cached row rather
// than re-fetching on repeat opens within the same page load.
async function renderForumPinnedBanner() {
  const wrap = document.getElementById('forumPinnedWrap');
  if (!wrap) return;

  if (isForumPinDismissed()) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    return;
  }

  if (!forumPinnedMessage) forumPinnedMessage = await fetchForumPinnedMessage();
  if (!forumPinnedMessage) { wrap.style.display = 'none'; return; }

  // First time this device has actually had the banner rendered — starts
  // the 24h countdown from here, not from whenever the row was posted.
  if (!localStorage.getItem(FORUM_PIN_FIRST_SEEN_KEY)) {
    localStorage.setItem(FORUM_PIN_FIRST_SEEN_KEY, String(Date.now()));
  }

  const header = document.createElement('div');
  header.className = 'forum-pinned-header';
  const label = document.createElement('span');
  label.className = 'forum-pinned-label';
  label.textContent = '📌 Pinned';
  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'forum-pinned-dismiss-btn';
  dismissBtn.title = 'Dismiss pinned message';
  dismissBtn.setAttribute('aria-label', 'Dismiss pinned message');
  dismissBtn.textContent = '✕';
  dismissBtn.addEventListener('click', dismissForumPin);
  header.appendChild(label);
  header.appendChild(dismissBtn);

  // Reuses the exact same row renderer as the ordinary list (avatar, LaTeX,
  // mentions, flag button and all) so it's visually just a normal message
  // sitting in a pinned frame, not a separate one-off rendering path to
  // keep in sync. It never carries the enter-animation, since it's already
  // there the instant the forum opens rather than sliding in.
  const row = renderForumMessage(forumPinnedMessage);
  row.classList.remove('forum-message-enter');

  wrap.innerHTML = '';
  wrap.appendChild(header);
  wrap.appendChild(row);
  wrap.style.display = '';
}

// ── Filter chips ──────────────────────────────────────────────────────────
function setForumFilter(filter) {
  if (!FORUM_FILTERS.includes(filter) || filter === forumFilter) return;
  forumFilter = filter;
  forumFilterProblemId = ''; // reset sub-filter every time the top-level chip changes
  forumPendingNewCount = 0;
  hideForumNewMsgsPill();

  const container = document.getElementById('forumFilters');
  if (container) {
    container.querySelectorAll('.sf-chip').forEach(chip => {
      chip.classList.toggle('active', chip.dataset.filter === filter);
    });
  }
  updateForumFilterProblemSelect();
  syncForumComposerScopeFromFilter();
  loadForumInitial();
}

// Sub-filter select: only meaningful (and only shown) once one specific quiz
// chip (q1..q4) is active — for "All"/"Global" it's hidden entirely rather
// than just disabled, so it doesn't take up space when it wouldn't do
// anything. First option narrows to nothing extra ("All of Quiz N", the
// plain q1..q4 behavior), second is that quiz's general thread, and the
// rest are its individual problems — same source (QUIZZES) and shape as the
// composer's own quiz/problem selects above.
function updateForumFilterProblemSelect() {
  const sel = document.getElementById('forumFilterProblemSelect');
  if (!sel) return;

  const isQuizFilter = /^q\d+$/.test(forumFilter);
  if (!isQuizFilter) {
    sel.style.display = 'none';
    sel.innerHTML = '';
    return;
  }

  const quizNum = forumFilter.replace('q', '');
  const quiz = typeof QUIZZES !== 'undefined' ? QUIZZES[parseInt(quizNum, 10) - 1] : null;

  // Match this quiz's chip color (--q1.. --q4, same as the inline
  // --chip-color on the buttons in html/screens/forum.html) so the select reads as that
  // chip's own sub-option rather than a differently-themed form control.
  sel.style.setProperty('--chip-color', `var(--q${quizNum})`);

  sel.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = 'All';
  sel.appendChild(allOpt);

  const generalOpt = document.createElement('option');
  generalOpt.value = 'general';
  generalOpt.textContent = 'General';
  sel.appendChild(generalOpt);

  if (quiz && Array.isArray(quiz.problems)) {
    quiz.problems.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = problemLabel(parseInt(quizNum, 10), p.id);
      sel.appendChild(opt);
    });
  }
  // Landed on a retired problem's thread (e.g. from attempt review)? Keep it
  // selectable so the filter shows what's actually being viewed.
  _forumAppendRetiredOption(sel, quizNum, forumFilterProblemId);

  sel.value = forumFilterProblemId;
  sel.style.display = '';
}

// Mirrors the current SHOW filter (forumFilter + forumFilterProblemId) onto
// the composer's own scope selectors, one-directional: this is called from
// setForumFilter() and onForumFilterProblemChange() (the SHOW filter's own
// handlers) so changing what you're VIEWING updates what you'd post under.
// It is deliberately never called from onForumScopeQuizChange/
// onForumScopeProblemChange (the composer's own handlers just above) —
// changing what you're POSTING under never touches the SHOW filter.
//
// Mapping: "All" or "Global" (no specific quiz filtered) both post
// globally, since neither corresponds to any one quiz to post under. A
// quiz filter with no sub-filter chosen ("All of Quiz N") or with
// "General" chosen both post to that quiz's general thread — "All of
// Quiz N" has no single-problem equivalent to post under, so it falls
// back to the same general thread "General" already means. A quiz filter
// with one specific problem chosen posts to that exact problem.
function syncForumComposerScopeFromFilter() {
  const quizSel = document.getElementById('forumScopeQuizSelect');
  const probSel = document.getElementById('forumScopeProblemSelect');
  if (!quizSel || !probSel) return;

  const isQuizFilter = /^q\d+$/.test(forumFilter);

  if (!isQuizFilter) {
    forumComposerQuiz = 'global';
    forumComposerProblemId = '';
    quizSel.value = forumFilter === 'all' ? 'all' : 'global';
    probSel.style.display = 'none';
    probSel.innerHTML = '';
    return;
  }

  forumComposerQuiz = forumFilter;
  forumComposerProblemId = (forumFilterProblemId && forumFilterProblemId !== 'general') ? forumFilterProblemId : '';

  quizSel.value = forumFilter;
  populateForumComposerProblemSelect(forumFilter);
  probSel.value = !forumFilterProblemId ? '__all' : forumComposerProblemId;
  probSel.style.display = '';
}

// The reverse direction from syncForumComposerScopeFromFilter() above —
// mirrors the composer's scope onto the SHOW filter instead. Deliberately
// NOT called from onForumScopeQuizChange/onForumScopeProblemChange (picking
// a different quiz/problem to post under shouldn't change what you're
// viewing on its own); only called from submitForumMessage() right after a
// send succeeds, so the feed you're looking at lines up with wherever you
// just posted. Mirrors the same mapping as the other direction: Global
// scope -> the 'global' chip; a quiz with no specific problem -> that
// quiz's 'general' sub-filter; a quiz with one specific problem -> that
// exact problem.
function syncForumFilterFromComposerScope() {
  if (forumFilter === 'all' || (forumFilter === forumComposerQuiz && !forumFilterProblemId)) return;
  const newFilter = forumComposerQuiz === 'global' ? 'global' : forumComposerQuiz;
  const newSubFilter = forumComposerQuiz === 'global' ? '' : (forumComposerProblemId || 'general');
  if (newFilter === forumFilter && newSubFilter === forumFilterProblemId) return;

  forumFilter = newFilter;
  forumFilterProblemId = newSubFilter;
  forumPendingNewCount = 0;
  hideForumNewMsgsPill();

  const container = document.getElementById('forumFilters');
  if (container) {
    container.querySelectorAll('.sf-chip').forEach(chip => {
      chip.classList.toggle('active', chip.dataset.filter === newFilter);
    });
  }
  updateForumFilterProblemSelect();
  syncForumComposerScopeFromFilter();
}

function onForumFilterProblemChange() {
  const sel = document.getElementById('forumFilterProblemSelect');
  if (!sel) return;
  forumFilterProblemId = sel.value;
  syncForumComposerScopeFromFilter();
  loadForumInitial();
}

// ── Day lines ──
// "Today", "Yesterday" or the date above each day's first message. Added
// after any change to the list (first load, new rows, older pages), so
// no render path has to know about them.
function forumDayLabel(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function forumSyncDayLines(list) {
  // The list is newest first, shown reversed: a day's line goes after its
  // oldest row in the DOM, which puts it above that row on screen.
  const rows = [...list.children].filter((el) => el.classList.contains('forum-message'));
  const want = new Map();
  rows.forEach((row, i) => {
    const label = forumDayLabel(row.dataset.msgCreatedAt);
    const next = rows[i + 1];
    if (label && (!next || forumDayLabel(next.dataset.msgCreatedAt) !== label)) want.set(row, label);
  });
  list.querySelectorAll(':scope > .fm-day').forEach((line) => {
    const prev = line.previousElementSibling;
    if (!prev || want.get(prev) !== line.dataset.label) line.remove();
    else want.delete(prev);
  });
  want.forEach((label, row) => {
    const line = document.createElement('div');
    line.className = 'fm-day';
    line.dataset.label = label;
    line.setAttribute('role', 'separator');
    line.innerHTML = '<span></span>' + label + '<span></span>';
    row.after(line);
  });
}
(function initForumDayLines() {
  const list = document.getElementById('forumMessageList');
  if (!list) return;
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; forumSyncDayLines(list); });
  }).observe(list, { childList: true });
})();
