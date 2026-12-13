// The forum button on each problem of an Entire set: its count, and the forum
// opened on that one problem.

// ── Per-problem forum button (solve-all mode) ───────────────────────────────
// One request for every problem's count instead of one query per card: pulls
// every problem-scope message's id+problem_key and groups client-side. Cheap
// (two small columns) and scales with message volume, not problem count.
async function forumCountsByProblemKey() {
  const counts = new Map();
  const client = getForumClient();
  if (!client) return counts;
  const { data, error } = await client
    .from('forum_messages_public')
    .select('id, problem_key, body, reply_to_author_name')
    .eq('scope', 'problem');
  if (error || !data) return counts;
  const lastSeenId = getForumLastSeenId();
  const ownNameLower = getForumIdentityName().trim().toLowerCase();
  data.forEach(({ id, problem_key, body, reply_to_author_name }) => {
    if (!problem_key) return;
    const entry = counts.get(problem_key) || { total: 0, unread: 0, mentioned: false };
    entry.total++;
    if (id > lastSeenId) {
      entry.unread++;
      if (forumBodyMentionsName(body, ownNameLower) || (reply_to_author_name || '').toLowerCase() === ownNameLower) entry.mentioned = true;
    }
    counts.set(problem_key, entry);
  });
  return counts;
}

// Paints each solve-all card's forum button from the map above. Unread wins:
// shows just the unread count, badge colored like the rest of the app's
// unread indicators; otherwise shows the thread's total (0 if empty), muted.
// Refreshes solve-all's per-problem buttons while that mode is open
// (started/stopped from entire-set.js's _startSolveAllCore/exitSolveAll),
// off the same shared Realtime channel as the main/FAB unread badge — see
// _ensureForumRealtime near getForumClient() above.

function startForumProblemCountsPolling() {
  if (isLockdownSession()) return; // no forum in Safe Exam Browser
  if (_forumProblemCountsActive) return;
  _forumProblemCountsActive = true;
  _ensureForumRealtime();
  forumCountsByProblemKey().then(applyForumProblemCounts); // check immediately
}
function stopForumProblemCountsPolling() {
  _forumProblemCountsActive = false;
  _maybeTeardownForumRealtime();
}

// Shared painter for both solve-all's "sa-forum-" cards and plain Random 6's
// "rq-forum-" cards — same badge/total/@ markup, just a different id prefix
// and source array, so one pass covers whichever of the two is currently
// rendered (harmless no-op on the one that isn't: the elements just won't
// exist and forEach bails per-card via the null check).
function paintForumProblemButtons(list, prefix, counts) {
  if (!list) return;
  list.forEach((p, i) => {
    const totalEl = document.getElementById(prefix + 'total-' + i);
    const badgeEl = document.getElementById(prefix + 'badge-' + i);
    const atEl    = document.getElementById(prefix + 'at-' + i);
    if (!totalEl || !badgeEl || !atEl) return;
    const fullKey = 'q' + (p._quizNum || selectedQuizNum) + '_' + p.id;
    const c = counts.get(fullKey) || { total: 0, unread: 0, mentioned: false };
    if (c.unread > 0) {
      totalEl.textContent = '';
      badgeEl.textContent = c.unread > 9 ? '9+' : String(c.unread);
      badgeEl.style.display = 'flex';
      atEl.style.display = c.mentioned ? 'flex' : 'none';
    } else {
      totalEl.textContent = c.total > 0 ? String(c.total) : '';
      badgeEl.style.display = 'none';
      atEl.style.display = 'none';
    }
  });
}

function applyForumProblemCounts(counts) {
  paintForumProblemButtons(typeof solveAllProblems !== 'undefined' ? solveAllProblems : null, 'sa-forum-', counts);
  paintForumProblemButtons(typeof quiz !== 'undefined' ? quiz : null, 'rq-forum-', counts);
  paintForumProblemButtons(typeof _reviewProblemsForCounts !== 'undefined' ? _reviewProblemsForCounts : null, 'rv-forum-', counts);
}

// Set only for the duration of a forum visit opened via a per-problem
// button (openForumForProblem) — lets closeForumScreen() know to undo the
// space-saving layout below on the way out, same pattern as forumFabHostId.
let forumProblemOnlyMode = false;

// Hides the scope-picker row and the SHOW filter bar (redundant once both
// are already locked to one problem) to free up vertical space for the
// thread itself; shows/hides the collapsed problem-context panel to match.
function setForumProblemOnlyMode(on) {
  forumProblemOnlyMode = on;
  const scopeRow = document.getElementById('forumComposerScopeRow');
  const filters  = document.getElementById('forumFilters');
  const ctx      = document.getElementById('forumProblemContext');
  if (scopeRow) scopeRow.style.display = on ? 'none' : '';
  if (filters)  filters.style.display  = on ? 'none' : '';
  if (ctx)      ctx.style.display      = on ? '' : 'none';
  const lock = document.getElementById('forumThreadLock');
  if (lock) lock.hidden = !on;
}

// The problem row: "Set 1 | P110", its topic, Hide or Show problem, ⌄.
function forumProblemContextToggleHtml(body, expanded) {
  const esc = (t) => String(t || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<span class="fm-ctx-tag" style="--tag-color: var(--q${esc(body.dataset.quizNum)})">Set ${esc(body.dataset.quizNum)} | ${esc(body.dataset.problemLabel)}</span>`
    + `<span class="fm-ctx-topic">${esc(body.dataset.topic)}</span>`
    + `<span class="fm-ctx-hint">${expanded ? 'Hide' : 'Show problem'}</span>`
    + '<svg class="fm-ctx-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
}

// Looks up the problem's own text from QUIZZES (same data solve-all cards
// already use) and (re)collapses the context panel to it.
function showForumProblemContext(quizNum, problemId) {
  const toggle = document.getElementById('forumProblemContextToggle');
  const body   = document.getElementById('forumProblemContextBody');
  if (!toggle || !body) return;
  // Active OR retired — a retired problem's thread still shows its statement.
  const problem = typeof getQuizProblem === 'function' ? getQuizProblem(quizNum, problemId) : null;
  const label = typeof problemLabel === 'function' ? problemLabel(quizNum, problemId) : problemId;
  body.innerHTML = problem ? problem.text : '';
  body.dataset.problemId = problemId;
  body.dataset.problemLabel = label;
  body.dataset.quizNum = String(quizNum);
  body.dataset.topic = problem && problem.topic ? problem.topic : '';
  body.style.display = '';
  toggle.innerHTML = forumProblemContextToggleHtml(body, true);
  toggle.dataset.expanded = 'true';
  toggle.setAttribute('aria-expanded', 'true');
  const lockText = document.getElementById('forumThreadLockText');
  if (lockText) lockText.textContent = `Set ${quizNum} | ${label}`;
  const lockChip = document.getElementById('forumThreadLockChip');
  if (lockChip) lockChip.style.setProperty('--tag-color', `var(--q${quizNum})`);
  if (typeof renderMathIn === 'function') renderMathIn(body);
}

function toggleForumProblemContext() {
  const toggle = document.getElementById('forumProblemContextToggle');
  const body   = document.getElementById('forumProblemContextBody');
  if (!toggle || !body) return;
  const wasExpanded = toggle.dataset.expanded === 'true';
  body.style.display = wasExpanded ? 'none' : '';
  toggle.dataset.expanded = wasExpanded ? 'false' : 'true';
  toggle.setAttribute('aria-expanded', String(!wasExpanded));
  toggle.innerHTML = forumProblemContextToggleHtml(body, !wasExpanded);
  if (!wasExpanded && typeof renderMathIn === 'function') renderMathIn(body);
}

// Opens the forum landed directly on one problem's thread — both the quiz
// chip and its problem sub-filter switch to it, same end state as picking
// them by hand. Reuses openForumFromFab()'s own open/animate/host-detect
// logic rather than duplicating it; the extra timeout just applies the
// filter after that flow's own reset-to-"All" settles.
function openForumForProblem(quizNum, problemId) {
  // Pre-set so the load openForumFromFab() kicks off is already for this
  // problem, instead of first fetching the whole forum. (The fallback
  // openForumScreen() path still resets to "All" — the timeout below
  // re-applies it either way.)
  forumFilter = 'q' + quizNum;
  forumFilterProblemId = problemId;
  openForumFromFab();
  setTimeout(() => {
    forumFilter = 'q' + quizNum;
    forumFilterProblemId = problemId;
    const container = document.getElementById('forumFilters');
    if (container) {
      container.querySelectorAll('.sf-chip').forEach(chip => {
        chip.classList.toggle('active', chip.dataset.filter === forumFilter);
      });
    }
    updateForumFilterProblemSelect();
    syncForumComposerScopeFromFilter();
    loadForumInitial();
    showForumProblemContext(quizNum, problemId);
    setForumProblemOnlyMode(true);
  }, 290);
}
