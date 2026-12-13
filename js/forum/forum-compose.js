// The message box: its height, the topic a message goes to, and the notice that
// replaces it during a posting ban. Sending is in js/forum/forum-send.js.

// ── Posting bans (escalating from red-flagged/deleted messages) ────────────
// See superbase/edge-functions/flag-message.ts (issues the ban) and
// check-ban.ts / post-message.ts's 403 (report it back to this device).
let forumBanUntilMs = 0;
let forumBanCountdownTimer = null;

function forumBanRemainingText(untilMs) {
  let diff = Math.max(0, untilMs - Date.now());
  const h = Math.floor(diff / 3600000); diff -= h * 3600000;
  const m = Math.floor(diff / 60000);   diff -= m * 60000;
  const s = Math.floor(diff / 1000);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// ── Composer auto-height ─────────────────────────────────────────────────────
// The message box grows with its text, smoothly (the height transition in
// css/forum.css), up to a cap after which it scrolls, and glides back to one
// line when it is cleared (after Send). Every way the text changes goes
// through here: typing via 'input', and code that sets .value (send, edit,
// equation and @mention inserts) via a per-element value setter.
function forumBodyMaxHeight() {
  return Math.round(Math.min(200, window.innerHeight * 0.4));
}

function forumFitBodyInput(el, animate = true) {
  if (!el || !el.isConnected || el.offsetParent === null) { if (el) el.style.height = ''; return; }
  const start = el.getBoundingClientRect().height;
  const borderY = el.offsetHeight - el.clientHeight;
  el.style.transition = 'none';
  el.style.height = 'auto';
  const full = el.scrollHeight + borderY;
  const max = forumBodyMaxHeight();
  const target = Math.min(full, max);
  el.style.overflowY = full > max ? 'auto' : 'hidden';
  if (animate && Math.abs(target - start) > 0.5) {
    el.style.height = `${start}px`;
    void el.offsetHeight; // commit the start height so the change animates
    el.style.transition = '';
    el.style.height = `${target}px`;
  } else {
    el.style.height = `${target}px`;
    void el.offsetHeight;
    el.style.transition = '';
  }
}

function forumInitBodyAutoHeight() {
  const el = document.getElementById('forumBodyInput');
  if (!el || el._forumAutoHeight) return;
  el._forumAutoHeight = true;
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  Object.defineProperty(el, 'value', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) { desc.set.call(this, v); forumFitBodyInput(this); },
  });
  el.addEventListener('input', () => forumFitBodyInput(el));
  el.addEventListener('focus', () => forumFitBodyInput(el, false));
  window.addEventListener('resize', () => forumFitBodyInput(el, false));
  forumFitBodyInput(el, false);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', forumInitBodyAutoHeight);
else forumInitBodyAutoHeight();

function setForumComposerDisabled(disabled) {
  const sendBtn = document.getElementById('forumSendBtn');
  const eqBtn = document.getElementById('forumEqBtn');
  const bodyInput = document.getElementById('forumBodyInput');
  if (sendBtn) sendBtn.disabled = disabled;
  if (eqBtn) eqBtn.disabled = disabled;
  if (bodyInput) bodyInput.disabled = disabled;
}

// Pass null/falsy to clear the ban UI (also self-clears once the countdown
// hits zero, without needing another server round-trip).
function applyForumBanUI(bannedUntilIso) {
  const banner = document.getElementById('forumBanBanner');
  const remainingEl = document.getElementById('forumBanRemaining');
  if (!banner || !remainingEl) return;

  if (forumBanCountdownTimer) { clearInterval(forumBanCountdownTimer); forumBanCountdownTimer = null; }

  if (!bannedUntilIso) {
    forumBanUntilMs = 0;
    banner.style.display = 'none';
    setForumComposerDisabled(false);
    return;
  }

  forumBanUntilMs = new Date(bannedUntilIso).getTime();
  banner.style.display = 'flex';
  setForumComposerDisabled(true);

  const tick = () => {
    if (Date.now() >= forumBanUntilMs) { applyForumBanUI(null); return; }
    remainingEl.textContent = forumBanRemainingText(forumBanUntilMs);
  };
  tick();
  forumBanCountdownTimer = setInterval(tick, 1000);
}

// Best-effort: lets the banner appear as soon as the forum is opened (and
// keeps refreshing via forumLiveTick) rather than only reactively, after an
// attempted post gets rejected.
async function checkForumBanStatus() {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/check-ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify({ device_id: getForumDeviceId() }),
    });
    const data = await res.json().catch(() => null);
    if (data && data.ok) applyForumBanUI(data.banned_until || null);
  } catch (err) {
    console.warn('Forum: ban status check failed', err);
  }
}

// ── Composer: scope selectors ────────────────────────────────────────────────
// Quiz options are built from QUIZZES (course/quizzes/quizzes.js) so a new quiz added
// there shows up here automatically without touching this file. selectId
// defaults to the composer's own select but the edit-message modal below
// reuses this same function for its own (separate) quiz select.
function populateForumComposerQuizSelect(selectId = 'forumScopeQuizSelect') {
  const sel = document.getElementById(selectId);
  if (!sel || typeof QUIZZES === 'undefined') return;
  // The composer's is also the thread picker (what the list shows), so it
  // starts with All; posting under All goes to Global.
  const composer = selectId === 'forumScopeQuizSelect';
  sel.innerHTML = (composer ? '<option value="all">All</option>' : '') + '<option value="global">Global</option>';
  QUIZZES.forEach((quiz, idx) => {
    if (!quiz.enabled) return;
    const opt = document.createElement('option');
    opt.value = `q${idx + 1}`;
    opt.textContent = composer ? `Set #${idx + 1}` : `Set ${idx + 1} | ${quiz.name}`;
    sel.appendChild(opt);
  });
}

// Problem dropdown for a chosen quiz. First option is "General discussion"
// (no specific problem) — see buildForumScopePayload() for how that's
// encoded. selectId defaults to the composer's own select, same reasoning
// as populateForumComposerQuizSelect above.
// A retired problem isn't offered as a place to post (it's not in
// quiz.problems), but if the thread the user is already IN belongs to one —
// opened from review, replying to / editing a message in it — its option must
// still exist, or the select would silently snap to "General" and the post/edit
// would land in the wrong thread. Value stays the stored id; text is "DEL".
function _forumAppendRetiredOption(sel, quizNum, problemId) {
  if (!sel || !problemId || problemId === 'general') return;
  if (typeof isProblemRetired !== 'function' || !isProblemRetired(parseInt(quizNum, 10), problemId)) return;
  const opt = document.createElement('option');
  opt.value = problemId;
  opt.textContent = 'DEL';
  sel.appendChild(opt);
}

function populateForumComposerProblemSelect(quizValue, selectId = 'forumScopeProblemSelect') {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const quizNum = quizValue.replace('q', '');
  const quiz = typeof QUIZZES !== 'undefined' ? QUIZZES[parseInt(quizNum, 10) - 1] : null;

  sel.innerHTML = '';
  // The thread picker can also show the whole set (posting there goes to
  // the set's general thread).
  if (selectId === 'forumScopeProblemSelect') {
    const allOpt = document.createElement('option');
    allOpt.value = '__all';
    allOpt.textContent = 'All problems';
    sel.appendChild(allOpt);
  }
  const generalOpt = document.createElement('option');
  generalOpt.value = '';
  generalOpt.textContent = selectId === 'forumScopeProblemSelect' ? 'General discussion' : `General discussion (Set ${quizNum})`;
  sel.appendChild(generalOpt);

  if (quiz && Array.isArray(quiz.problems)) {
    quiz.problems.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;                                              // stored key — stable
      opt.textContent = problemLabel(parseInt(quizNum, 10), p.id);   // what the user sees — current number
      sel.appendChild(opt);
    });
  }
  // The edit modal's select tracks forumEditProblemId; the composer's tracks
  // forumComposerProblemId — both are set before this runs (see callers).
  _forumAppendRetiredOption(sel, quizNum, selectId === 'forumEditProblemSelect' ? forumEditProblemId : forumComposerProblemId);
}

function onForumScopeQuizChange() {
  const sel     = document.getElementById('forumScopeQuizSelect');
  const probSel = document.getElementById('forumScopeProblemSelect');
  if (!sel || !probSel) return;

  forumComposerQuiz = sel.value === 'all' ? 'global' : sel.value;
  forumComposerProblemId = '';

  if (forumComposerQuiz === 'global') {
    probSel.style.display = 'none';
    probSel.innerHTML = '';
  } else {
    populateForumComposerProblemSelect(forumComposerQuiz);
    probSel.value = '__all';
    probSel.style.display = '';
  }
  forumShowThread(sel.value, '');
}

function onForumScopeProblemChange() {
  const probSel = document.getElementById('forumScopeProblemSelect');
  if (!probSel) return;
  const v = probSel.value;
  forumComposerProblemId = v === '__all' ? '' : v;
  forumShowThread(forumFilter, v === '__all' ? '' : (v || 'general'));
}

// The thread picker is also what the list shows (the canvas has one
// picker, not a separate Show row): the filter follows it.
function forumShowThread(filter, problemFilter) {
  if (!FORUM_FILTERS.includes(filter)) return;
  if (filter === forumFilter && problemFilter === forumFilterProblemId) return;
  forumFilter = filter;
  forumFilterProblemId = problemFilter;
  forumPendingNewCount = 0;
  hideForumNewMsgsPill();
  const container = document.getElementById('forumFilters');
  if (container) {
    container.querySelectorAll('.sf-chip').forEach(chip => {
      chip.classList.toggle('active', chip.dataset.filter === filter);
    });
  }
  updateForumFilterProblemSelect();
  loadForumInitial();
}

// Resets the scope selector back to Global — called every time the forum
// screen opens, so a scope picked in a previous visit never carries over.
function resetForumComposerScope() {
  const sel     = document.getElementById('forumScopeQuizSelect');
  const probSel = document.getElementById('forumScopeProblemSelect');
  forumComposerQuiz = 'global';
  forumComposerProblemId = '';
  if (sel) sel.value = 'global';
  if (probSel) { probSel.style.display = 'none'; probSel.innerHTML = ''; }
  syncForumComposerScopeFromFilter();
}

function prefillForumComposerName() {
  const nameInput = document.getElementById('forumNameInput');
  if (nameInput) nameInput.value = getForumSavedName();
}

// Turns the current scope selection into the {scope, problem_key} shape the
// Edge Function expects. Picking a quiz with no specific problem selected
// posts to a per-quiz "general" thread using problem_key "qN_general" — this
// still matches the "qN_%" pattern the filter chips already search on, so it
// shows up under that quiz's chip without needing schema or filter changes.
function buildForumScopePayload() {
  if (forumComposerQuiz === 'global') return { scope: 'global', problem_key: null };
  const quizNum = forumComposerQuiz.replace('q', '');
  const problemKey = forumComposerProblemId
    ? `q${quizNum}_${forumComposerProblemId}`
    : `q${quizNum}_general`;
  return { scope: 'problem', problem_key: problemKey };
}
