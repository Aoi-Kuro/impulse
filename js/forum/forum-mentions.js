// @names: the suggestions while typing one, and the small window with a person's
// numbers after tapping one.

// ── Composer: @mention autocomplete ─────────────────────────────────────────
// Typing "@" opens a small suggestion list: "gemini" is always offered
// (pinned first, so it's reachable even in a brand-new thread with no other
// authors yet), plus the display names of people who've recently posted in
// the currently-viewed filter (most-recent-post first, de-duplicated,
// case-insensitively). Tab accepts the highlighted suggestion and completes
// it in full — that's the main ask (e.g. typing "@ge" + Tab fills in
// "@gemini "). Up/Down move the highlight, Enter also accepts, Escape or
// clicking/typing outside the @word closes it without inserting anything.
let forumMentionStart     = null; // index of "@" in the textarea value, or null when no mention is being typed
let forumMentionMatches   = [];
let forumMentionActiveIdx = 0;

// Recently-active authors in the filter currently being viewed, most recent
// first. Deliberately reuses forumMessageCache rather than a separate fetch
// — it's already the right "recently seen in this thread" data, and staying
// in sync with it for free means no extra network calls just for this.
function forumRecentMentionNames() {
  const seen = new Set();
  const names = [];
  const pool = forumMessageCache[forumCacheKey()] || [];
  for (const msg of pool) {
    if (msg.device_id === FORUM_GEMINI_BOT_DEVICE_ID) continue; // gemini is already offered, pinned first
    const key = msg.author_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(msg.author_name);
    if (names.length >= 8) break; // plenty for a short dropdown
  }
  return names;
}

// Re-evaluates whether the caret is currently inside an "@word" and, if so,
// (re)computes the match list. Called on every keystroke/caret move in the
// body textarea, same as the hover-preview's rebuild.
function updateForumMentionState() {
  const bodyInput = document.getElementById('forumBodyInput');
  if (!bodyInput) return;

  const caret = bodyInput.selectionStart;
  const text  = bodyInput.value;

  // Walk back from the caret to the start of the current whitespace-
  // delimited word. If that word starts with "@", the caret is mid-mention.
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  const word = text.slice(start, caret);

  if (!word.startsWith('@') || word.length === 0) {
    closeForumMentionSuggest();
    return;
  }

  const query = word.slice(1).toLowerCase();
  const candidates = ['gemini', ...forumRecentMentionNames()];
  const seenNames = new Set();
  const matches = candidates.filter(name => {
    const key = name.toLowerCase();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return key.startsWith(query);
  }).slice(0, 6);

  if (matches.length === 0) {
    closeForumMentionSuggest();
    return;
  }

  forumMentionStart = start;
  forumMentionMatches = matches;
  forumMentionActiveIdx = 0;
  renderForumMentionSuggest();
}

function renderForumMentionSuggest() {
  const panel = document.getElementById('forumMentionSuggest');
  if (!panel) return;
  panel.innerHTML = '';
  forumMentionMatches.forEach((name, idx) => {
    const item = document.createElement('div');
    item.className = 'forum-mention-item' + (idx === forumMentionActiveIdx ? ' active' : '');
    item.textContent = '@' + name;
    // mousedown (not click) + preventDefault so the textarea never loses
    // focus/blurs before the selection is applied.
    item.addEventListener('mousedown', (e) => { e.preventDefault(); acceptForumMention(idx); });
    panel.appendChild(item);
  });
  panel.style.display = 'block';
}

function closeForumMentionSuggest() {
  forumMentionStart = null;
  forumMentionMatches = [];
  forumMentionActiveIdx = 0;
  const panel = document.getElementById('forumMentionSuggest');
  if (panel) { panel.style.display = 'none'; panel.innerHTML = ''; }
}

// Replaces the in-progress "@partial" word with the full "@name " and moves
// the caret just past it.
function acceptForumMention(idx) {
  const bodyInput = document.getElementById('forumBodyInput');
  if (!bodyInput || forumMentionStart === null || !forumMentionMatches[idx]) return;

  const name   = forumMentionMatches[idx];
  const caret  = bodyInput.selectionStart;
  const before = bodyInput.value.slice(0, forumMentionStart);
  const after  = bodyInput.value.slice(caret);
  const inserted = '@' + name + ' ';

  bodyInput.value = before + inserted + after;
  const newPos = before.length + inserted.length;
  bodyInput.focus();
  bodyInput.setSelectionRange(newPos, newPos);

  closeForumMentionSuggest();
  rebuildForumBodyMirror();
}

function onForumBodyKeydown(e) {
  if (forumMentionStart === null) return; // suggestions aren't open — don't intercept anything
  if (e.key === 'Tab' || e.key === 'Enter') {
    e.preventDefault();
    acceptForumMention(forumMentionActiveIdx);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    forumMentionActiveIdx = (forumMentionActiveIdx + 1) % forumMentionMatches.length;
    renderForumMentionSuggest();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    forumMentionActiveIdx = (forumMentionActiveIdx - 1 + forumMentionMatches.length) % forumMentionMatches.length;
    renderForumMentionSuggest();
  } else if (e.key === 'Escape') {
    closeForumMentionSuggest();
  }
}

// ── Mention profile popup ────────────────────────────────────────────────────
// Tapping an "@name" chip (see renderForumMessageBody) shows name, first-
// message date, and total message count for that name. Backed by a single
// Postgres RPC, `get_author_stats` (see sql/get_author_stats.sql — run once
// in the Supabase SQL Editor, not something that needs the Edge Functions
// dashboard). It's a plain SQL function, not SECURITY DEFINER, so it still
// runs under the same public SELECT RLS policy forum_messages already has
// (FORUM_PROJECT_NOTES.md §2) — no secret key or server-side trust needed,
// same as the two-query version this replaced, just one round trip instead
// of two.
//
// Caveat, since there are no accounts: this looks up author_name as free
// text (case-insensitively, via `ilike` inside the function), so it can only
// report on however that name has been typed by whoever posted under it — a
// name reused by two different people looks like one person here, same
// tradeoff the rest of the forum already accepts for identity.
// Tapping an "@name" chip (see renderForumMessageBody) shows their avatar,
// first-message date, last-message date, and total message count. Backed
// by a single Postgres RPC, `get_author_stats` (see the migration file
// referenced in superbase/migrations/ — run once in the Supabase SQL
// Editor, not something that needs the Edge Functions dashboard). It's a
// plain SQL function, not SECURITY DEFINER, so it still runs under the
// same public SELECT RLS policy forum_messages already has
// (FORUM_PROJECT_NOTES.md §2) — no secret key or server-side trust needed.
//
// Caveat, since there are no accounts: this looks up author_name as free
// text (case-insensitively, via `ilike` inside the function), so it can only
// report on however that name has been typed by whoever posted under it — a
// name reused by two different people looks like one person here, same
// tradeoff the rest of the forum already accepts for identity.
function openForumMentionProfile(name) {
  const backdrop = document.getElementById('forumMentionModalBackdrop');
  const nameEl   = document.getElementById('forumMentionModalName');
  const bodyEl   = document.getElementById('forumMentionModalBody');
  const avatarEl = document.getElementById('forumMentionModalAvatar');
  if (!backdrop || !nameEl || !bodyEl || !avatarEl) return;

  nameEl.textContent = '@' + name;
  bodyEl.innerHTML = '<span class="rd-wait">Loading…</span>'; // shows only if it takes a while
  avatarEl.textContent = '';
  backdrop.classList.add('visible');
  loadForumMentionProfile(name, bodyEl, avatarEl);
}

function closeForumMentionProfile() {
  document.getElementById('forumMentionModalBackdrop')?.classList.remove('visible');
}

async function loadForumMentionProfile(name, bodyEl, avatarEl) {
  // Gemini is the bot sentinel, not a real poster (see FORUM_GEMINI_BOT_DEVICE_ID)
  // — always gets its own avatar and blurb rather than the generic
  // avatar/no-messages fallbacks below, but still runs the same
  // get_author_stats lookup as everyone else so its total message count
  // shows up too.
  const isGemini = name.toLowerCase() === 'gemini';
  if (isGemini) avatarEl.appendChild(forumGeminiAvatarEl());

  const client = getForumClient();
  if (!client) { bodyEl.textContent = "Couldn't load — try again."; return; }

  try {
    const { data, error } = await client.rpc('get_author_stats', { p_author_name: name });
    if (error) throw error;

    // The function always returns exactly one row (an aggregate over zero or
    // more matches), so "no messages" shows up as total_messages = 0 with a
    // null first_message_at, not as an empty result set.
    const row   = data && data[0];
    const count = row ? Number(row.total_messages) : 0;

    if (isGemini) {
      bodyEl.textContent = '';
      bodyEl.appendChild(document.createTextNode("Gemini is the forum's bot helper — tag it in any thread to get a reply."));
      bodyEl.appendChild(document.createElement('br'));
      bodyEl.appendChild(document.createTextNode(`Total messages: ${count}`));
      return;
    }

    if (count === 0) {
      bodyEl.textContent = `No messages found from "${name}".`;
      avatarEl.appendChild(await forumResolveAvatarEl(name));
      return;
    }

    if (row.avatar_svg) {
      avatarEl.appendChild(forumUserAvatarEl(row.avatar_svg, name));
      setCachedAvatarSvg(name, row.avatar_svg);
    } else {
      avatarEl.appendChild(await forumResolveAvatarEl(name));
    }

    const firstDate = row.first_message_at ? formatForumTime(row.first_message_at) : '—';
    const lastDate  = row.last_message_at  ? formatForumTime(row.last_message_at)  : '—';

    bodyEl.textContent = '';
    const lines = [`First message: ${firstDate}`, `Last message: ${lastDate}`, `Total messages: ${count}`];
    lines.forEach((line, i) => {
      if (i > 0) bodyEl.appendChild(document.createElement('br'));
      bodyEl.appendChild(document.createTextNode(line));
    });
  } catch (e) {
    console.error('Forum mention profile lookup error:', e);
    // For Gemini, the blurb alone is still useful even if the count fails
    // to load — don't replace it with a generic error.
    if (isGemini) {
      bodyEl.textContent = "Gemini is the forum's bot helper — tag it in any thread to get a reply.";
    } else {
      bodyEl.textContent = await dbFailureText("Couldn't load — try again.");
      avatarEl.appendChild(await forumResolveAvatarEl(name));
    }
  }
}
