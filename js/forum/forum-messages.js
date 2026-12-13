// One message as a row of the list: its text with the maths and the @names, its
// topic, time and buttons, and flagging it.

// problem_key follows the "qN_ProblemId" scheme (see entire-set.js's
// mathCacheKeyFor) — e.g. "q2_P18" renders as the "Q2—P18" tag, colored
// with that quiz's existing chart color (--q1.."--q4", defined in stats.css).
function forumTagInfo(scope, problemKey) {
  if (scope !== 'problem' || !problemKey) return { label: 'Global', color: null };
  const m = /^q(\d+)_(.+)$/i.exec(problemKey);
  if (!m) return { label: problemKey, color: null };
  const quizNum = m[1];
  // "general" threads keep their GENERAL tag; real problems show their
  // CURRENT number ("P12") or "DEL" if retired — never the stored id.
  const probId  = m[2].toLowerCase() === 'general'
    ? 'General'
    : typeof problemLabel !== 'function' ? m[2].toUpperCase() : problemLabel(parseInt(quizNum, 10), m[2]);
  return { label: `Set ${quizNum} | ${probId}`, color: `var(--q${quizNum})` };
}

function formatForumTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

// Same as formatForumTime, but pads a single-digit hour with one extra
// leading space ("9:56" -> " 9:56") so the string is the same character
// count as a two-digit-hour one ("10:56"). Used only for the meta row's
// right-flushed timestamp, where the date sits directly against the
// flag/edit icon in a monospace font and needs to keep a stable width —
// everywhere else (tooltips, the mention-profile table) uses the
// unpadded formatForumTime.
function formatForumTimeAligned(iso) {
  return formatForumTime(iso).replace(/, (\d):/, ',  $1:');   // figure space: one digit wide in the tabular sans
}

// Fills `bodyEl` with `text`, one child block per real line (split on
// literal newlines the composer's textarea can produce — previously these
// collapsed into a single flowed line since nothing preserved them; each
// line is now its own block so "highlight this line" is a real, well-defined
// thing rather than the whole message). Within each line, any "@name" token
// is split out into a tappable chip. Still never uses innerHTML on anything
// derived from the message body — every piece (plain text and each
// mention's "@name" label alike) goes in via textContent on its own text
// node / span, so nothing a user types can be interpreted as markup.
// renderMathIn() runs after this, same as before, and only ever typesets
// $...$/\(...\) it finds inside existing text nodes, so splitting the body
// across multiple line/mention nodes here doesn't interfere with it.
//
// Only the line(s) that mention the *viewer's own* current display identity
// (getForumIdentityName() — the claimed nickname if this device has one,
// else the saved free-text name, same priority post-message enforces
// server-side) get the highlighted background — a message tagging someone
// else doesn't light up for everyone reading it, just the person actually
// tagged. Deliberately NOT getForumSavedName() alone: that field is only
// ever written on an unclaimed device's first send and is never updated by
// claiming, renaming, or dropping a nickname, so matching against it directly
// would keep highlighting an old identity forever after a rename/drop. If
// this browser/device has neither a nickname nor a saved name yet, nothing
// highlights (there's nothing to match against).
// bodyEl -> the taggedChipsByLine array last used to render it, so a
// window resize (which can reflow where a paragraph wraps) can redraw the
// highlight overlay(s) at their new position instead of leaving them
// stranded from a stale layout.
const forumMentionHighlightData = new WeakMap();
let forumMentionResizeObserver = null;

function ensureForumMentionResizeObserver() {
  if (forumMentionResizeObserver) return forumMentionResizeObserver;
  forumMentionResizeObserver = new ResizeObserver((entries) => {
    entries.forEach((entry) => {
      const bodyEl = entry.target;
      const data = forumMentionHighlightData.get(bodyEl);
      if (data) positionForumMentionHighlights(bodyEl, data);
    });
  });
  return forumMentionResizeObserver;
}

// opts.latexPending: true only for the optimistic row an unconfirmed send
// renders (see submitForumMessage) — splits out &...&/&&...&& shorthand
// spans into a greyed-out placeholder instead of showing the raw shorthand,
// since it hasn't gone through the server's LaTeX-assist conversion yet.
// Never true for a message that actually came back from the server: by
// then body is already the converted (or, on force_latex, deliberately
// literal) text, so there's nothing left to grey out.
function renderForumMessageBody(bodyEl, text, opts = {}) {
  bodyEl.textContent = '';
  const ownName = getForumIdentityName().trim().toLowerCase();
  const lines = text.split(/\r\n|\r|\n/);
  const taggedChipsByLine = [];

  lines.forEach((line) => {
    const lineEl = document.createElement('div');
    lineEl.className = 'forum-message-line';
    const taggedChips = opts.latexPending
      ? renderForumLineWithLatexPending(lineEl, line, ownName)
      : renderForumLineWithMentions(lineEl, line, ownName);
    bodyEl.appendChild(lineEl);
    if (taggedChips.length) taggedChipsByLine.push({ lineEl, taggedChips });
  });

  forumTrackMentionHighlights(bodyEl, taggedChipsByLine);
}

function forumTrackMentionHighlights(bodyEl, taggedChipsByLine) {
  if (!taggedChipsByLine.length) return;
  forumMentionHighlightData.set(bodyEl, taggedChipsByLine);
  ensureForumMentionResizeObserver().observe(bodyEl);
  // Wait a frame so the browser has actually wrapped the text before we
  // measure where it wrapped — doing this synchronously would read
  // pre-layout geometry.
  requestAnimationFrame(() => positionForumMentionHighlights(bodyEl, taggedChipsByLine));
}

// ── Typeset once, then from the cache ───────────────────────────────────────
// The same cache Solve-All uses (js/maths/math-cache.js): an element's typeset
// HTML is stored with the MathJax CSS rules that HTML needs, keyed by a
// hash of its source text, so the next time the same text shows it goes in
// as it is and MathJax never runs for it. Keys start with "forum:<font>:"
// or "forumq:<font>:" (the reply quote), apart from the problems'
// "q<N>_P<id>".
//
// Text with no maths never goes through MathJax at all. Every typeset call
// waits in MathJax's one queue, so a plain message used to sit hidden
// (fm-math-wait) behind every message with maths ahead of it.
function forumHasMath(text) {
  return /\$|\\[([]|\\begin\{/.test(text || '');
}

const forumRestoredCss = new Set();
let forumRestoredCssQueued = false;
function forumAddRestoredCss(css) {
  if (!css || forumRestoredCss.has(css)) return;
  forumRestoredCss.add(css);
  if (forumRestoredCssQueued) return;
  forumRestoredCssQueued = true;
  // Once per task, before the rows paint: the rules the restored bodies need.
  queueMicrotask(() => {
    forumRestoredCssQueued = false;
    if (typeof injectRestoredStyles === 'function') injectRestoredStyles([...forumRestoredCss], 'mjx-cache-forum-styles');
  });
}

// A stored body back in place: the HTML, then what JS hung on it (mention
// chips' listeners, the viewer's own-mention highlight).
function forumRestoreCachedBody(el, cached) {
  el.innerHTML = cached.html;
  forumAddRestoredCss(cached.css);
  const own = getForumIdentityName().trim().toLowerCase();
  const byLine = new Map();
  el.querySelectorAll('.forum-mention-chip').forEach((chip) => {
    const name = chip.dataset.name || chip.textContent.replace(/^@/, '');
    forumWireMentionChip(chip, name);
    const line = chip.closest('.forum-message-line');
    if (own && line && name.toLowerCase() === own) {
      if (!byLine.has(line)) byLine.set(line, []);
      byLine.get(line).push(chip);
    }
  });
  forumTrackMentionHighlights(el, [...byLine].map(([lineEl, taggedChips]) => ({ lineEl, taggedChips })));
}

// Typesets `el` (built from `text`) unless the cache has it; stores a fresh
// result. Resolves once `el` shows its final maths.
// Messages are in the interface font, and MathJax sizes maths to the letter
// height of the text around it, so a copy cached under one font came back
// the wrong size under another (a theme or Settings > Font): the font is
// part of the key, and each font builds its own copy once.
function forumMathFontKey() {
  const sans = getComputedStyle(document.body).getPropertyValue('--sans') || '';
  return (sans.split(',')[0] || '').replace(/['"\s]/g, '').toLowerCase() || 'sans';
}

function forumTypesetCached(el, text, prefix, { cache = true } = {}) {
  if (!forumHasMath(text)) return Promise.resolve();
  const canCache = cache && typeof getCachedMathHTML === 'function' && typeof storeCachedMathHTML === 'function';
  const key = prefix + forumMathFontKey() + ':' + mathCacheHashOf(text);
  const cached = canCache ? getCachedMathHTML(key, text) : null;
  if (cached) { forumRestoreCachedBody(el, cached); return Promise.resolve(); }
  return renderMathIn(el).then(async () => {
    // Broken LaTeX is never stored: it is typeset again next time.
    if (!canCache || !el.querySelector('mjx-container') || el.querySelector('mjx-merror')) return;
    // MathJax's stylesheet can lag a frame behind the typeset (see
    // finalizeFreshMathCache in js/entire-set/entire-set-cards.js): read it two frames on.
    await nextFrame(); await nextFrame();
    const copy = el.cloneNode(true);
    // The viewer's own highlight is drawn per viewer: not part of the text.
    copy.querySelectorAll('.forum-message-mention-highlight').forEach((n) => n.remove());
    const html = copy.innerHTML;
    const css = extractCssForHtml(html);
    if (css) storeCachedMathHTML(key, mathCacheHashOf(text), html, css);
  });
}

// Draws a full-width highlight bar (see .forum-message-mention-highlight)
// behind each distinct visual row that contains one of the viewer's own
// "@name" mention chips. A logical line (one entry in taggedChipsByLine)
// can wrap into several visual rows once the browser lays it out, so this
// uses Range.getClientRects() on the whole line — which returns one rect
// per wrapped row — and picks out the row(s) whose vertical span actually
// contains a tagged chip, rather than highlighting every row the line
// occupies.
function positionForumMentionHighlights(bodyEl, taggedChipsByLine) {
  // Clear stale overlays before laying out fresh ones (re-renders, resizes).
  bodyEl.querySelectorAll(':scope > .forum-message-mention-highlight').forEach((el) => el.remove());

  const bodyRect = bodyEl.getBoundingClientRect();
  const seenRows = new Set(); // dedupes when 2+ mentions land on the same visual row

  taggedChipsByLine.forEach(({ lineEl, taggedChips }) => {
    const range = document.createRange();
    range.selectNodeContents(lineEl);
    const rowRects = Array.from(range.getClientRects());
    if (!rowRects.length) return;

    taggedChips.forEach((chip) => {
      const chipRect = chip.getBoundingClientRect();
      const chipMid = chipRect.top + chipRect.height / 2;
      const rowRect = rowRects.find((r) => chipMid >= r.top && chipMid <= r.bottom) || rowRects[0];

      const top = Math.round(rowRect.top - bodyRect.top);
      const height = Math.round(rowRect.height);
      const key = top + ':' + height;
      if (seenRows.has(key)) return;
      seenRows.add(key);

      const overlay = document.createElement('div');
      overlay.className = 'forum-message-mention-highlight';
      overlay.style.top = top + 'px';
      overlay.style.height = height + 'px';
      bodyEl.appendChild(overlay);
    });
  });
}

// Renders one line's worth of text into `container`, splitting out "@name"
// mention chips. Returns the array of chip elements whose name matches
// `ownNameLower` (already lowercased; empty string never matches) — empty
// array if none — so the caller can measure exactly which visual row(s)
// those specific chips land on (see positionForumMentionHighlights).
// A chip's listeners. Also run on chips restored from the math cache
// (forumRestoreCachedBody), whose HTML came back without them.
function forumWireMentionChip(chip, name) {
  chip.addEventListener('click', () => openForumMentionProfile(name));
  chip.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openForumMentionProfile(name); }
  });
}

function renderForumLineWithMentions(container, text, ownNameLower) {
  FORUM_MENTION_RE.lastIndex = 0;
  let lastIndex = 0;
  let match;
  const taggedChips = [];

  while ((match = FORUM_MENTION_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const name = match[1];
    const chip = document.createElement('span');
    chip.className = 'forum-mention-chip';
    chip.textContent = '@' + name;
    chip.dataset.name = name;
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
    forumWireMentionChip(chip, name);
    container.appendChild(chip);
    if (ownNameLower && name.toLowerCase() === ownNameLower) taggedChips.push(chip);
    lastIndex = FORUM_MENTION_RE.lastIndex;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  return taggedChips;
}

// Same job as renderForumLineWithMentions above, but for the optimistic
// pre-confirmation row only (see renderForumMessageBody's latexPending
// branch): first splits the line on FORUM_LATEX_ASSIST_RE, rendering each
// matched &...&/&&...&& span as a greyed "pending LaTeX conversion"
// placeholder, and delegates every plain segment in between to the ordinary
// mention renderer so @mentions still work while a message is in flight.
function renderForumLineWithLatexPending(container, text, ownNameLower) {
  FORUM_LATEX_ASSIST_RE.lastIndex = 0;
  let lastIndex = 0;
  let match;
  const taggedChips = [];

  while ((match = FORUM_LATEX_ASSIST_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const segment = text.slice(lastIndex, match.index);
      taggedChips.push(...renderForumLineWithMentions(container, segment, ownNameLower));
    }
    const pending = document.createElement('span');
    pending.className = 'forum-latex-pending';
    pending.textContent = 'pending LaTeX conversion';
    pending.title = 'Converting your LaTeX shorthand…';
    container.appendChild(pending);
    lastIndex = FORUM_LATEX_ASSIST_RE.lastIndex;
  }
  if (lastIndex < text.length) {
    taggedChips.push(...renderForumLineWithMentions(container, text.slice(lastIndex), ownNameLower));
  }
  return taggedChips;
}

// Messages are plain text — always rendered via textContent (per mention
// chip / text node, see renderForumMessageBody above), never innerHTML, so
// nothing a user types can be interpreted as markup. renderMathIn() (see
// math-render.js) runs after that and only ever typesets $...$/\(...\) it
// finds inside existing text nodes — it can't turn stray HTML into markup,
// so this doesn't reopen the injection risk textContent avoids.
// ── Flagging ─────────────────────────────────────────────────────────────────
// A message can only ever be flagged once, by anyone — the server-side
// atomic claim in flag-message.ts is what actually enforces that; disabling
// the button here is just so the same person doesn't fire off duplicate
// requests while the first one is in flight.
async function flagForumMessage(messageId, btnEl) {
  if (!btnEl || btnEl.disabled) return;
  btnEl.disabled = true;
  const originalTitle = btnEl.title;
  btnEl.title = 'Flagging…';

  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/flag-message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify({
        message_id: messageId,
        device_id: getForumDeviceId(),
        device_secret: getForumDeviceSecret(),
        device_token: getDeviceToken() || undefined,
      identity_token: getIdentityToken() || undefined,
      }),
    });
    const data = await res.json().catch(() => null);
    applyDeviceToken(data);

    if (data && data.ok && data.result === 'kept') {
      btnEl.classList.add('forum-flag-btn-kept');
      btnEl.title = 'Reviewed — kept';
      return;
    }
    // Gemini didn't answer: the flag stays yellow, and the server retries
    // the review every 15 minutes (migration 021). The forum poll repaints
    // the row once a verdict lands.
    if (data && data.ok && data.result === 'pending') {
      btnEl.classList.add('forum-flag-btn-reviewing');
      btnEl.title = 'Being reviewed…';
      return;
    }
    if (data && data.ok && data.result === 'deleted') {
      // The deleted-state rendering (italic notice, red flag button) lives
      // in renderForumMessage/renderForumMessageList — refreshing the feed
      // is simpler and less error-prone than duplicating that logic here.
      loadForumInitial();
      return;
    }
    if (data && data.error === 'rate_limited') {
      btnEl.title = "You've flagged too many messages this hour — try later.";
      btnEl.disabled = false;
      return;
    }

    // 'already_reviewed' (someone else flagged it a moment ago, or it's
    // mid-review right now) or any other unexpected error — resync with
    // the server's actual current state rather than leaving a stale button.
    loadForumInitial();
  } catch (err) {
    console.error('Forum flag error:', err);
    btnEl.title = originalTitle;
    btnEl.disabled = false;
  }
}

// opts.pending: true only for the optimistic row submitForumMessage() shows
// the instant Send is tapped, before the server has confirmed anything —
// see the big comment block in submitForumMessage for the full flow. A
// pending row gets no edit/flag/reply icon (none of those make sense
// against a message that doesn't have a real id yet) and, if its body
// contains &...&/&&...&& LaTeX shorthand, greys that span out instead of
// showing the raw shorthand (see renderForumMessageBody's latexPending
// branch) — everything else renders exactly like a normal confirmed row,
// on purpose, so it reads as "already posted" rather than "sending".
function renderForumMessage(msg, opts = {}) {
  const row = document.createElement('div');
  row.className = 'forum-message';
  // Tagged so renderForumMessageList() can recognize and reuse this exact
  // node on a later refresh instead of tearing it down and re-typesetting it
  // (see renderForumMessageList for why that matters).
  row.dataset.msgId         = String(msg.id);
  row.dataset.msgBody       = msg.body;
  // Included in the reuse-check in renderForumMessageList below — a flag
  // tap changes flag_status/flag_reason but never touches body, so without
  // this the row-reuse optimization would keep showing the pre-flag state
  // forever on every viewer's screen except the one that tapped it.
  row.dataset.msgFlagStatus = msg.flag_status || '';
  row.dataset.msgFlagReason = msg.flag_reason || '';
  row.dataset.msgEditedAt   = msg.edited_at || '';
  // Included in the reuse-check in renderForumMessageList below — a rename
  // (claim-nickname.ts) changes author_name and re-seeds avatar_svg on
  // every message the identity ever posted (via forum_messages_public's
  // join, no bulk update needed there), but never touches body/flag/
  // edited_at — so without these two, an already-rendered row would keep
  // showing the poster's old name/avatar forever after they renamed.
  row.dataset.msgAuthorName = msg.author_name;
  row.dataset.msgAvatarSvg  = msg.avatar_svg || '';
  row.dataset.msgCreatedAt  = msg.created_at || '';

  // Only the sentinel device_id the Edge Function itself inserts under gets
  // the avatar — see FORUM_GEMINI_BOT_DEVICE_ID above for why author_name
  // alone isn't trustworthy for this.
  const isGeminiBot = msg.device_id === FORUM_GEMINI_BOT_DEVICE_ID;
  if (isGeminiBot) {
    row.classList.add('forum-message-bot');
    row.appendChild(forumGeminiAvatarEl());
  } else if (msg.avatar_svg) {
    row.appendChild(forumUserAvatarEl(msg.avatar_svg, msg.author_name));
  } else {
    // Reserves the same width the avatar would take, so this row's text
    // lines up with avatar rows instead of sitting further left.
    row.appendChild(forumAvatarSpacerEl());
  }

  const content = document.createElement('div');
  content.className = 'forum-message-content';

  const meta = document.createElement('div');
  meta.className = 'forum-message-meta';

  // Tapping the author's name here opens the same profile popup as tapping
  // an "@name" mention chip elsewhere in the thread (openForumMentionProfile,
  // see renderForumLineWithMentions) — same lookup, same modal, just a
  // second way to reach it.
  const author = document.createElement('span');
  author.className = 'forum-message-author';
  author.textContent = msg.author_name;
  author.style.color = forumColorForMessage(msg);
  author.setAttribute('role', 'button');
  author.setAttribute('tabindex', '0');
  author.title = `View @${msg.author_name}'s profile`;
  author.addEventListener('click', () => openForumMentionProfile(msg.author_name));
  author.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openForumMentionProfile(msg.author_name); }
  });

  const tagInfo = forumTagInfo(msg.scope, msg.problem_key);
  const tag = document.createElement('span');
  tag.className = 'forum-message-tag';
  tag.textContent = tagInfo.label;
  if (tagInfo.color) tag.style.setProperty('--tag-color', tagInfo.color);

  // Always created, whether or not this message was actually edited — kept
  // in the DOM either way (just visibility:hidden when it wasn't) so it
  // reserves the same width on every row. That's what keeps the date after
  // it landing at the same x position across the whole list instead of
  // sliding left/right depending on which rows happen to carry the tag.
  const edited = document.createElement('span');
  edited.className = 'forum-message-edited';
  edited.textContent = '(ed.)';
  if (msg.edited_at) {
    edited.title = `Edited ${formatForumTime(msg.edited_at)}`;
  } else {
    edited.classList.add('forum-message-edited-hidden');
    edited.setAttribute('aria-hidden', 'true');
  }

  const time = document.createElement('span');
  time.className = 'forum-message-time';
  time.textContent = formatForumTimeAligned(msg.created_at);

  meta.appendChild(author);
  meta.appendChild(tag);
  meta.appendChild(edited);

  // Right-flushed icon+date group: the icon (if any) sits with no gap
  // directly before the date, and the date is always the last thing in
  // the row. Exactly one icon is ever shown per human row — flag on
  // someone else's message, edit on your own — never both, so there's no
  // longer a case where a message shows two icons or none:
  //  - Someone else's message: the flag button, same as before, real for
  //    every flag_status (including 'deleted', where it doubles as a
  //    disabled red status indicator rather than an action).
  //  - Your own message (device_id match): the edit button instead of
  //    flag — self-flagging is gone entirely — but only while the
  //    message isn't 'deleted' (a removed message stays removed and
  //    can't be edited). When it *is* your own deleted message, neither
  //    icon applies, so a same-size spacer (forumEditBtnSpacerEl) keeps
  //    the date lined up with every other human row's.
  //  - Gemini's own messages: just the date, no icon and no spacer —
  //    Gemini is already visually distinct (avatar, font), so its date
  //    doesn't need to hold that column alignment.
  const tsGroup = document.createElement('span');
  tsGroup.className = 'forum-message-timestamp-group';

  if (!isGeminiBot && !opts.pending) {
    // Same device always counts, but ONLY for a message that has no owning
    // identity at all (identity_id null — an anonymous/free-text post from
    // before this device_id ever claimed a nickname). For an identity-
    // backed message, device_id is permanent and never rotates (not even
    // on Exit), so a literal match here would keep lighting up the edit
    // button on every message this physical device ever posted under any
    // identity it has SINCE dropped — exactly the live-join bug
    // 004_fix_author_identity_resolution.sql already fixed for author
    // display, and the one edit-message.ts's own ownership check was fixed
    // for server-side (see migration 013). Instead, an identity-backed
    // message is "own" iff this device currently has THAT SAME identity
    // claimed — checked by nickname here since that's all the client has,
    // but author_name is itself resolved from the identity's live nickname
    // (see the view in 004), so this can't drift the way a stale device_id
    // match could.
    const claimedNickname = getForumNickname();
    const isOwn = msg.identity_id
      ? (!!claimedNickname && msg.author_name.toLowerCase() === claimedNickname.toLowerCase())
      : msg.device_id === getForumDeviceId();
    if (isOwn) {
      if (msg.flag_status !== 'deleted') {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'forum-edit-btn';
        editBtn.textContent = '✎';
        editBtn.title = 'Edit this message';
        editBtn.setAttribute('aria-label', 'Edit this message');
        editBtn.addEventListener('click', () => openForumEditMessageModal(msg));
        tsGroup.appendChild(editBtn);
      } else {
        tsGroup.appendChild(forumEditBtnSpacerEl());
      }
    } else {
      const flagBtn = document.createElement('button');
      flagBtn.type = 'button';
      flagBtn.className = 'forum-flag-btn';
      flagBtn.textContent = '⚑ ';
      flagBtn.setAttribute('aria-label', 'Flag this message for review');
      if (msg.flag_status === 'kept') {
        flagBtn.classList.add('forum-flag-btn-kept');
        flagBtn.disabled = true;
        flagBtn.title = 'Reviewed — kept';
      } else if (msg.flag_status === 'reviewing') {
        flagBtn.classList.add('forum-flag-btn-reviewing');
        flagBtn.disabled = true;
        flagBtn.title = 'Being reviewed…';
      } else if (msg.flag_status === 'deleted') {
        flagBtn.classList.add('forum-flag-btn-deleted');
        flagBtn.disabled = true;
        flagBtn.title = 'Removed by auto-moderation';
      } else {
        flagBtn.title = 'Flag for review';
        flagBtn.addEventListener('click', () => flagForumMessage(msg.id, flagBtn));
      }
      tsGroup.appendChild(flagBtn);
    }
  }

  if (msg.flag_status !== 'deleted' && !opts.pending) {
    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'forum-reply-btn';
    replyBtn.textContent = '↩';
    replyBtn.title = 'Reply';
    replyBtn.setAttribute('aria-label', 'Reply to this message');
    replyBtn.addEventListener('click', () => startForumReply(msg));
    tsGroup.appendChild(replyBtn);
  }
  tsGroup.appendChild(time);
  meta.appendChild(tsGroup);

  const body = document.createElement('div');
  body.className = 'forum-message-body';
  if (msg.flag_status === 'deleted') {
    // Soft delete only — the real text is still sitting in forum_messages
    // (see sql/forum_flags.sql), just never rendered here. Not passed
    // through renderForumMessageBody/renderMathIn at all, so the original
    // content never touches the DOM even hidden — inspecting the page
    // shows only this notice.
    body.classList.add('forum-message-deleted-notice');
    body.textContent = msg.flag_reason
      ? `This message was removed by auto-moderation after being flagged. Reason: ${msg.flag_reason}.`
      : 'This message was removed by auto-moderation after being flagged.';
  } else {
    const bodyText = FORUM_BOT_AUTHORS.includes(msg.author_name)
      ? stripMarkdownArtifacts(msg.body)
      : msg.body;
    // Highlights only the specific line(s) mentioning the viewer's own name
    // (see renderForumMessageBody) — not the whole message bubble, and not
    // for mentions of anyone else.
    renderForumMessageBody(body, bodyText, {
      latexPending: !!opts.pending && forumHasLatexShorthand(bodyText),
    });
  }

  content.appendChild(meta);
  let quoteTypeset = null;
  if (msg.reply_to_id) {
    const quote = document.createElement('div');
    quote.className = 'forum-reply-quote';
    quote.textContent = msg.reply_to_flag_status === 'deleted'
      ? '↩ [message removed]'
      : `↩ ${msg.reply_to_author_name}: ${forumReplyQuoteSnippet(msg.reply_to_body)}`;
    quote.addEventListener('click', () => jumpForumToMessage(msg.reply_to_id));
    content.appendChild(quote);
    quoteTypeset = forumTypesetCached(quote, quote.textContent, 'forumq:');
  }
  content.appendChild(body);
  row.appendChild(content);
  // Kept so forumRevealRow/forumMorphRow can wait for the final height.
  const bodySource = msg.flag_status === 'deleted' ? '' : body.textContent;
  // An unconfirmed send (opts.pending) can still change: not cached.
  row._typeset = Promise.all([quoteTypeset, forumTypesetCached(body, bodySource, 'forum:', { cache: !opts.pending })])
    .then(() => { row._typesetDone = true; });
  // Hidden until its maths is typeset, so raw LaTeX never flashes (at most
  // 8 s, in case MathJax stalls); rows without maths show at once.
  row.classList.add('fm-math-wait');
  const reveal = () => row.classList.remove('fm-math-wait');
  row._typeset.then(reveal, reveal);
  setTimeout(reveal, 8000);

  // Fade/slide-in instead of the row just snapping into place — applies to
  // every freshly-created row (initial load, "load older", and live-poll
  // arrivals alike), not just live ones, since none of those had any
  // transition before. The class is stripped once the animation finishes so
  // later DOM reinsertion of this same reused node (renderForumMessageList
  // replaces list.innerHTML on every refresh) never risks replaying it.
  // opts.noEnter: set by forumUpgradePendingRow() — that row replaces one
  // already on screen, so replaying the entrance animation there is exactly
  // the flicker seen when a sent message gets confirmed.
  if (!opts.noEnter) {
    row.classList.add('forum-message-enter');
    row.addEventListener('animationend', () => row.classList.remove('forum-message-enter'), { once: true });
  }

  return row;
}

// Rebuilds `list`'s message rows for `data`, reusing already-rendered DOM
// nodes for messages that haven't changed instead of wiping the whole list
// and recreating every row from scratch.
//
// Why this matters: loadForumInitial() re-fetches and rebuilds the full
// visible page every time it runs — right after you send a message, and on
// every polling refresh — so without this, *every* message on screen
// (including ones typeset ages ago) would get torn down and rebuilt via
// textContent + renderMathIn(), which is async. That produced a visible
// flash of raw "$...$" text across the whole thread each time, right before
// MathJax caught up and re-typeset it. Reusing untouched rows means only
// genuinely new or edited messages ever go through that render step.
function renderForumMessageList(list, data) {
  const existing = new Map();
  Array.from(list.children).forEach(child => {
    if (child.dataset && child.dataset.msgId) existing.set(child.dataset.msgId, child);
  });

  const frag = document.createDocumentFragment();
  data.forEach(msg => {
    const id = String(msg.id);
    const prior = existing.get(id);
    // Body check catches the (unlikely) case a message got edited server-side
    // between refreshes — falls through to a fresh render+typeset for it.
    // flag_status/flag_reason are checked too: a flag tap changes those
    // without ever touching body, and this is the only place that decides
    // whether an already-rendered row gets reused as-is or rebuilt — so
    // without this check, a message flagged after it was first drawn would
    // keep showing its pre-flag state indefinitely on everyone else's screen.
    // author_name/avatar_svg are checked for the same reason, on the same
    // principle — a rename changes those two without touching body/flag/
    // edited_at at all (see the dataset comment in renderForumMessage).
    const unchanged = prior
      && prior.dataset.msgBody === msg.body
      && prior.dataset.msgFlagStatus === (msg.flag_status || '')
      && prior.dataset.msgFlagReason === (msg.flag_reason || '')
      && prior.dataset.msgEditedAt === (msg.edited_at || '')
      && prior.dataset.msgAuthorName === msg.author_name
      && prior.dataset.msgAvatarSvg === (msg.avatar_svg || '');
    frag.appendChild(unchanged ? prior : renderForumMessage(msg));
  });

  list.innerHTML = '';
  list.appendChild(frag);
  forumSyncGeminiThinking(data);
}

function setForumStatus(text, isError = false) {
  const list = document.getElementById('forumMessageList');
  if (!list) return;
  list.innerHTML = '';
  const status = document.createElement('div');
  status.className = 'forum-status' + (isError ? ' forum-status-error' : '');
  // "Loading messages…" and "Searching…" appear only if it takes a while
  // (css/forum.css), so a quick load doesn't flash them.
  if (/…$/.test(text)) status.classList.add('forum-status-wait');
  status.textContent = text;
  list.appendChild(status);
}
