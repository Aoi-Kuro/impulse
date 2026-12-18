// Sending a message: replying to one, showing it in the list at once, posting it,
// and editing it later.

// ── Composer: submit ─────────────────────────────────────────────────────────
// If this device already has a claimed nickname, that's used automatically
// (the free-text name field is hidden in that state — see
// refreshForumIdentityUI). Otherwise the typed name is auto-claimed for this
// device on first send: if it's free, it becomes this device's nickname
// (a one-time PIN modal follows); if it's already claimed by someone else,
// sending is paused and a PIN-verification modal opens instead — see
// openForumClaimModal('verify').
// A quoted message that's just one $$...$$ display equation renders full-
// width/centered inside the small quote strip/banner, which looks bulky —
// collapse it to inline $...$ there (display-vs-inline is a rendering
// choice, not a content one, so this only affects the snippet text, never
// what's actually stored/posted).
function collapseDisplayMath(text) {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => `$${inner.trim()}$`);
}

const FORUM_REPLY_SNIPPET_LIMIT = 80;

function forumReplyQuoteSnippet(text) {
  const trimmed = (text || '').trim();
  if (!trimmed) return '';

  // Whole message is one display block — collapse outright, no length cap
  // needed since it's already just the one equation.
  const whole = /^\$\$([\s\S]+)\$\$$/.exec(trimmed);
  if (whole) return `$${whole[1].trim()}$`;

  if (trimmed.length <= FORUM_REPLY_SNIPPET_LIMIT) return collapseDisplayMath(trimmed);

  // A plain 80-char cut can land in the middle of a $$...$$/$...$ span,
  // which can't render at all (unmatched delimiter) — push the cutoff out
  // to the end of whichever span it would otherwise slice through. Once
  // collapsed to inline right after, that's no longer the bulky result it
  // would have been at full display size, so extending past 80 chars for
  // this case specifically is worth it over showing a broken fragment.
  const spanRe = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g;
  let end = FORUM_REPLY_SNIPPET_LIMIT;
  let m;
  while ((m = spanRe.exec(trimmed)) !== null) {
    if (m.index >= FORUM_REPLY_SNIPPET_LIMIT) break;
    if (m.index + m[0].length > FORUM_REPLY_SNIPPET_LIMIT) end = m.index + m[0].length;
  }

  const cut = collapseDisplayMath(trimmed.slice(0, end));
  return end < trimmed.length ? cut + '…' : cut;
}

function startForumReply(msg) {
  forumReplyTarget = { id: msg.id, author: msg.author_name, snippet: forumReplyQuoteSnippet(msg.body), scope: msg.scope, problem_key: msg.problem_key };
  const banner = document.getElementById('forumReplyBanner');
  const text = document.getElementById('forumReplyBannerText');
  if (text) { text.textContent = `↩ Replying to ${msg.author_name}: "${forumReplyTarget.snippet}"`; renderMathIn(text); }
  if (banner) banner.style.display = 'flex';

  // Locks the composer's own scope selectors to the parent's — same fields
  // onForumScopeQuizChange()/onForumScopeProblemChange() maintain, set
  // directly here since there's no screen navigation involved, just a
  // scope change within the already-open forum.
  const sel = document.getElementById('forumScopeQuizSelect');
  const probSel = document.getElementById('forumScopeProblemSelect');
  const parsed = msg.scope === 'problem' && msg.problem_key ? /^q(\d+)_(.+)$/.exec(msg.problem_key) : null;
  forumComposerQuiz = parsed ? 'q' + parsed[1] : 'global';
  forumComposerProblemId = parsed && parsed[2] !== 'general' ? parsed[2] : '';
  if (sel) sel.value = forumComposerQuiz;
  if (forumComposerQuiz === 'global') {
    if (probSel) { probSel.style.display = 'none'; probSel.innerHTML = ''; }
  } else {
    populateForumComposerProblemSelect(forumComposerQuiz);
    if (probSel) { probSel.style.display = ''; probSel.value = forumComposerProblemId; }
  }

  document.getElementById('forumBodyInput')?.focus();
}

function cancelForumReply() {
  forumReplyTarget = null;
  const banner = document.getElementById('forumReplyBanner');
  if (banner) banner.style.display = 'none';
}

function highlightForumRow(row) {
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.classList.add('forum-message-highlight');
  setTimeout(() => row.classList.remove('forum-message-highlight'), 2000);
}

// Jumps to a message: scrolls+highlights it if already loaded, otherwise
// switches to the 'all' filter anchored right at that message's id (it's
// always the first row of that query) and loads it, then highlights it.
async function jumpForumToMessage(id) {
  const list = document.getElementById('forumMessageList');
  const existing = list && list.querySelector(`[data-msg-id="${id}"]`);
  if (existing) { highlightForumRow(existing); return; }

  if (forumSearchActive) exitForumSearch();
  forumFilter = 'all';
  forumFilterProblemId = '';
  document.querySelectorAll('#forumFilters .sf-chip').forEach(c => c.classList.toggle('active', c.dataset.filter === 'all'));
  updateForumFilterProblemSelect();

  const client = getForumClient();
  if (!client || !list) return;
  const { data, error } = await client
    .from('forum_messages_public')
    .select('id, created_at, author_name, device_id, identity_id, body, scope, problem_key, flag_status, flag_reason, edited_at, avatar_svg, reply_to_id, reply_to_author_name, reply_to_body, reply_to_flag_status')
    .lte('id', id)
    .order('id', { ascending: false })
    .limit(FORUM_PAGE_SIZE);
  if (error || !data || data.length === 0) { setForumStatus("Couldn't find that message."); return; }

  renderForumMessageList(list, forumVisibleData(data));
  forumOldestLoadedId = data[data.length - 1].id;
  forumNoMoreOlder = data.length < FORUM_PAGE_SIZE;
  const loadMoreBtn = document.getElementById('forumLoadMoreBtn');
  if (loadMoreBtn) loadMoreBtn.style.display = forumNoMoreOlder ? 'none' : 'block';

  const row = list.querySelector(`[data-msg-id="${id}"]`);
  if (row) highlightForumRow(row);
}

// ── Composer: optimistic send ────────────────────────────────────────────
// submitForumMessage() below renders the message into the feed the instant
// Send is tapped — before the claim check, moderation, or LaTeX-assist
// conversion have even run — so it reads as "already posted", not
// "sending". forumRevertOptimisticSend() tears the placeholder back out
// and puts the typed text back in the composer if the server ultimately
// rejects it (moderation, a ban, a network hiccup, a LaTeX-assist
// failure) — same end state as if Send had never been tapped.
// forumResolveOptimisticSend() swaps the placeholder for the real row once
// the server confirms it, in place, so nothing else in the list re-renders
// or flashes.
let forumOptimisticSeq = 0;
function forumNextOptimisticId() {
  return `pending-${Date.now()}-${++forumOptimisticSeq}`;
}

// Only fills in the fields renderForumMessage() actually reads — everything
// left unset (flag_status, edited_at, ...) reads the same as "not
// flagged"/"not edited" everywhere those are checked.
function forumBuildOptimisticMessage(tempId, { name, body, scope, problem_key, replySnapshot }) {
  return {
    id: tempId,
    created_at: new Date().toISOString(),
    author_name: name,
    device_id: getForumDeviceId(),
    body,
    scope,
    problem_key,
    avatar_svg: getCachedAvatarSvg(name) || '',
    reply_to_id: replySnapshot ? replySnapshot.id : null,
    reply_to_author_name: replySnapshot ? replySnapshot.author : null,
    reply_to_body: replySnapshot ? replySnapshot.snippet : null,
    reply_to_flag_status: null,
  };
}

// Drops in a status placeholder ('Loading…'/'Nothing's there…', see
// setForumStatus) instead of real rows — clear it out first so the
// optimistic row has an actual list to land in.
function forumInsertOptimisticRow(row) {
  const list = document.getElementById('forumMessageList');
  if (!list) return;
  if (list.querySelector('.forum-status')) list.innerHTML = '';
  list.insertBefore(row, forumListTopAnchor(list));
  forumRevealRow(row);
}

// Whether the feed on screen already includes a message posted to this
// scope/problem, so sending it needs no switch of filter (and no reload).
function forumFeedShows(scope, problemKey) {
  if (forumFilter === 'all') return true;
  if (scope === 'global') return forumFilter === 'global';
  if (forumFilter === 'global' || !problemKey || !problemKey.startsWith(forumFilter + '_')) return false;
  return !forumFilterProblemId || problemKey === `${forumFilter}_${forumFilterProblemId}`;
}

function forumRevertOptimisticSend(tempId, originalBody) {
  const list = document.getElementById('forumMessageList');
  const row = list && list.querySelector(`[data-msg-id="${tempId}"]`);
  if (row) {
    forumStopTween(row);
    row._revealing = false;
    row._pendingUpgrade = null;
    row.style.height = ''; row.style.paddingTop = ''; row.style.paddingBottom = ''; row.style.borderBottomWidth = ''; row.style.opacity = '';
    forumCollapseRow(row);
  }
  const bodyInput = document.getElementById('forumBodyInput');
  if (bodyInput) {
    bodyInput.value = originalBody;
    rebuildForumBodyMirror();
  }
}

// Swaps the placeholder row for the real thing, built only from what
// post-message.ts's response actually returns (id, created_at,
// author_name, body, scope, problem_key) plus what the client already
// knows on its own — this device is the poster, its cached avatar (if
// any) for whatever name the server settled on, and — for a reply — the
// parent it was answering (captured client-side before the send, since
// the response doesn't echo it back).
// Turns an optimistic row into the confirmed row WITHOUT a visible re-render.
// The old code did pendingRow.replaceWith(renderForumMessage(finalMsg)), which
// (a) replayed the 0.3s fade/slide-in entrance on a row that was already
// showing, and (b) rebuilt the body/quote from scratch, so any LaTeX flashed
// back to raw "$...$" until MathJax caught up again. Here the new row is
// built without the entrance animation, and the pending row's already-
// typeset body / reply quote / avatar nodes are moved into it whenever the
// content is unchanged (the server rewrote the body only when LaTeX
// shorthand was converted — that case still gets a fresh body).
function forumUpgradePendingRow(pendingRow, finalMsg) {
  // Still unfolding (forumRevealRow): the reveal does this when it ends.
  if (pendingRow._revealing) { pendingRow._pendingUpgrade = finalMsg; return; }
  const fresh = renderForumMessage(finalMsg, { noEnter: true });
  const fromH = pendingRow.offsetHeight; // before any of its nodes move into `fresh`

  const sameBody = pendingRow.dataset.msgBody === finalMsg.body && !forumHasLatexShorthand(finalMsg.body);
  if (sameBody) {
    const oldBody = pendingRow.querySelector('.forum-message-body');
    const newBody = fresh.querySelector('.forum-message-body');
    if (oldBody && newBody) newBody.replaceWith(oldBody);
  }

  const oldQuote = pendingRow.querySelector('.forum-reply-quote');
  const newQuote = fresh.querySelector('.forum-reply-quote');
  if (oldQuote && newQuote) newQuote.replaceWith(oldQuote);

  if (pendingRow.dataset.msgAvatarSvg === (finalMsg.avatar_svg || '')) {
    const oldAvatar = pendingRow.firstElementChild;
    const newAvatar = fresh.firstElementChild;
    if (oldAvatar && newAvatar) newAvatar.replaceWith(oldAvatar);
  }

  // Same text: only the icons change, so the row keeps its height (a tiny
  // difference still eases). New text (shorthand converted to LaTeX): the
  // row keeps its old height until the equation is typeset, then stretches.
  forumMorphRow(pendingRow, fresh, { fadeBody: !sameBody, fromH });
}

// The optimistic row (if any) that a just-fetched server message is the
// confirmed version of — used by forumLiveTick so a poll that lands before
// our own send response doesn't insert a duplicate next to the pending row.
function forumFindPendingRowFor(list, msg) {
  if (msg.device_id !== getForumDeviceId()) return null;
  const rows = list.querySelectorAll('[data-msg-id^="pending-"]');
  for (const row of rows) {
    if (row.dataset.msgBody === msg.body && row.dataset.msgAuthorName === msg.author_name) return row;
  }
  // The server rewrites LaTeX shorthand, so that body never matches: take
  // our own pending row that had shorthand, oldest first.
  for (const row of [...rows].reverse()) {
    if (row.dataset.msgAuthorName === msg.author_name && forumHasLatexShorthand(row.dataset.msgBody || '')) return row;
  }
  return null;
}

function forumResolveOptimisticSend(tempId, serverMessage, replySnapshot) {
  const finalMsg = {
    ...serverMessage,
    device_id: getForumDeviceId(),
    avatar_svg: getCachedAvatarSvg(serverMessage.author_name) || '',
    flag_status: null,
    flag_reason: null,
    edited_at: null,
    reply_to_id: replySnapshot ? replySnapshot.id : null,
    reply_to_author_name: replySnapshot ? replySnapshot.author : null,
    reply_to_body: replySnapshot ? replySnapshot.snippet : null,
    reply_to_flag_status: null,
  };

  const list = document.getElementById('forumMessageList');
  if (list) {
    const pendingRow  = list.querySelector(`[data-msg-id="${tempId}"]`);
    const alreadyLive = list.querySelector(`[data-msg-id="${finalMsg.id}"]`);
    if (alreadyLive) {
      // A live-poll tick (forumLiveTick) already fetched and rendered this
      // message while we were still waiting on our own response — just
      // drop the placeholder (folding, not vanishing), nothing left to insert.
      if (pendingRow) forumCollapseRow(pendingRow);
    } else if (pendingRow) {
      forumUpgradePendingRow(pendingRow, finalMsg);
    }
  }

  // Keep the cache in step so the next live-poll tick or filter switch
  // recognizes this id as already known instead of treating it as fresh
  // and inserting it a second time (see forumLiveTick's freshMsgs filter).
  const cacheKey = forumCacheKey();
  const cache = forumMessageCache[cacheKey];
  if (cache && !cache.some(m => String(m.id) === String(finalMsg.id))) {
    cache.unshift(finalMsg);
  }
  // An @gemini question gets its "thinking" row as soon as it is confirmed,
  // timed from now (this device saw it posted), not from the server clock.
  if (!forumGeminiWaits.has(finalMsg.id)) forumGeminiLocalStart.set(finalMsg.id, Date.now());
  forumSyncGeminiThinking(cache || [finalMsg]);
}

// The send button is an arrow: while checking or sending it dims and says
// so in its title.
function forumSendBtnBusy(btn, label) {
  btn.classList.toggle('busy', !!label);
  btn.title = label || 'Send';
  btn.setAttribute('aria-label', label || 'Send');
}

async function submitForumMessage(opts = {}) {
  const nameInput = document.getElementById('forumNameInput');
  const bodyInput = document.getElementById('forumBodyInput');
  const sendBtn   = document.getElementById('forumSendBtn');
  const retryBtn  = document.getElementById('forumRetryLatexBtn');
  const forceBtn  = document.getElementById('forumForceSendBtn');
  const statusEl  = document.getElementById('forumComposerStatus');
  if (!bodyInput || !sendBtn || !statusEl) return;

  if (forumBanUntilMs && Date.now() < forumBanUntilMs) {
    statusEl.textContent = `You're banned from posting. Time left: ${forumBanRemainingText(forumBanUntilMs)}`;
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  // "off": ["forum_posting"] in site-version.json (js/core/site-config.js).
  if (siteOff('forum_posting')) {
    statusEl.textContent = 'Posting is paused for now. You can still read the forum.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }

  // Shows the ↻/"Post as is" pair in place of the plain Send button, or
  // switches back — see the latex_assist_failed branch below for when this
  // actually gets triggered.
  function setLatexAssistFailedUI(failed) {
    sendBtn.style.display = failed ? 'none' : '';
    if (retryBtn) retryBtn.style.display = failed ? '' : 'none';
    if (forceBtn) forceBtn.style.display = failed ? '' : 'none';
  }

  const claimedNickname = getForumNickname();
  const name = claimedNickname || (nameInput ? nameInput.value.trim() : '');
  const body = bodyInput.value.trim();

  statusEl.textContent = '';
  statusEl.classList.remove('forum-composer-status-error');

  // Made offline and not registered yet (js/account/offline-account.js): reading is
  // fine, but a post needs the account on the server. Claiming the typed
  // name here instead would make a second account.
  if (!claimedNickname && typeof getPendingAccount === 'function' && getPendingAccount()) {
    statusEl.textContent = 'Posting opens once your account is registered.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }

  // No account: Getting started, and the message goes out once there is one
  // (it stays in the box meanwhile).
  if (!claimedNickname) {
    openForumGettingStarted(() => { if (getForumNickname()) submitForumMessage(opts); });
    return;
  }
  if (!name) {
    statusEl.textContent = 'Enter a name first.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  if (name.length > FORUM_MAX_NAME_LEN) {
    statusEl.textContent = `Name must be under ${FORUM_MAX_NAME_LEN} characters.`;
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  if (!claimedNickname && (!/^[\p{L}\p{N}._-]+$/u.test(name) || /[Ѐ-ӿ]/.test(name))) {
    statusEl.textContent = 'Name can only use Latin letters, numbers, dots, underscores, or hyphens (no spaces).';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  if (!body) {
    statusEl.textContent = 'Write a message first.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  if (body.length > FORUM_MAX_BODY_LEN) {
    statusEl.textContent = `Message must be under ${FORUM_MAX_BODY_LEN} characters.`;
    statusEl.classList.add('forum-composer-status-error');
    return;
  }

  const { scope, problem_key } = buildForumScopePayload();

  // Switch the visible feed to match where this message is headed *before*
  // showing it optimistically, so the placeholder lands in the feed the
  // person is actually looking at. A no-op (skips the reload) in the
  // common case of posting under whatever you're already viewing.
  // Only when the feed on screen wouldn't show it: "All" shows everything,
  // and switching away from it on every first post replaced the whole list
  // with "Loading messages…" for a moment.
  if (!forumFeedShows(scope, problem_key)) {
    const filterKeyBefore = forumFilter + '|' + forumFilterProblemId;
    syncForumFilterFromComposerScope();
    if (filterKeyBefore !== (forumFilter + '|' + forumFilterProblemId)) {
      await loadForumInitial();
    }
  }

  // Snapshot everything the placeholder (and, on success, the final row)
  // needs, before the composer gets cleared below.
  const tempId = forumNextOptimisticId();
  const replySnapshot = forumReplyTarget
    ? { id: forumReplyTarget.id, author: forumReplyTarget.author, snippet: forumReplyTarget.snippet }
    : null;

  forumInsertOptimisticRow(renderForumMessage(
    forumBuildOptimisticMessage(tempId, { name, body, scope, problem_key, replySnapshot }),
    { pending: true }
  ));
  bodyInput.value = '';
  rebuildForumBodyMirror();

  // First message under a not-yet-claimed name: try to claim it before
  // actually posting. Skipped entirely once a device has a nickname, since
  // there's nothing left to claim.
  if (!claimedNickname) {
    sendBtn.disabled = true;
    forumSendBtnBusy(sendBtn, 'Checking name…');
    try {
      const { ok, data } = await callForumClaimNickname(name);
      if (ok && data && data.ok) {
        // 'unchanged'/'renamed' shouldn't happen from this path (device had
        // no nickname), but handled defensively; 'created' is the normal case.
        saveForumIdentity(data.nickname, data.pin || null, { created: !!data.created });
        refreshForumIdentityUI();
        if (data.created) {
          // Show the PIN after the message itself goes out, so posting
          // isn't held up by the person reading/dismissing the modal.
          forumPendingPinToShow = data.pin;
        }
      } else if (data && data.error === 'taken') {
        forumRevertOptimisticSend(tempId, body);
        sendBtn.disabled = false;
        forumSendBtnBusy(sendBtn, '');
        openForumClaimModal('verify', name, () => submitForumMessage());
        return;
      } else {
        // Unexpected error while claiming — don't block posting over it,
        // just send as an ordinary (unclaimed) free-text name this once.
        console.warn('Forum: claim check failed, sending as free text', data);
      }
    } catch (err) {
      console.warn('Forum: claim check network error, sending as free text', err);
    }
  }

  sendBtn.disabled = true;
  forumSendBtnBusy(sendBtn, 'Sending…');
  if (retryBtn) { retryBtn.disabled = true; }
  if (forceBtn) { forceBtn.disabled = true; forceBtn.classList.add('rd-busy'); }

  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/post-message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify({
        author_name: getForumIdentityName() || name,
        device_id: getForumDeviceId(),
        device_secret: getForumDeviceSecret(),
        device_token: getDeviceToken() || undefined,
      identity_token: getIdentityToken() || undefined,
        body,
        scope,
        problem_key,
        force_latex: !!opts.forceLatex,
        reply_to_id: replySnapshot ? replySnapshot.id : null,
      }),
    });

    const data = await res.json().catch(() => null);
    applyDeviceToken(data);

    if (!res.ok || !data || data.ok === false) {
      forumRevertOptimisticSend(tempId, body);
      if (data && data.code === 'latex_assist_failed') {
        statusEl.textContent = 'Couldn\'t convert your LaTeX shorthand. Try again, or post it as is.';
        statusEl.classList.add('forum-composer-status-error');
        setLatexAssistFailedUI(true);
      } else if (data && data.code === 'banned') {
        applyForumBanUI(data.banned_until);
        statusEl.textContent = `You're banned from posting. Time left: ${forumBanRemainingText(new Date(data.banned_until).getTime())}`;
        statusEl.classList.add('forum-composer-status-error');
      } else {
        statusEl.textContent = (data && data.error) || "Couldn't send. Try again.";
        statusEl.classList.add('forum-composer-status-error');
      }
      return;
    }

    setLatexAssistFailedUI(false);
    cancelForumReply();

    if (!getForumNickname()) saveForumName(name);
    // The message showing up in the list says it was sent.
    statusEl.textContent = '';
    statusEl.classList.remove('forum-composer-status-error');

    // Swap the placeholder for the real row, in place — see
    // forumResolveOptimisticSend for why this doesn't touch anything else
    // in the list — and re-sync "last seen" so this message you just
    // posted (and are looking at) doesn't get counted as unread if you
    // head back to the main screen a moment later.
    forumResolveOptimisticSend(tempId, data.message, replySnapshot);
    markForumAsRead();

    // Gemini's reply (if this message tagged it) is generated by the Edge
    // Function as a background task *after* this response already came back
    // — see post-message.ts — so it won't be in the feed yet. No special
    // handling needed here: the general live-poll (startForumLivePolling,
    // running the whole time the forum screen is open) checks for new
    // messages every few seconds regardless of cause, so it picks up
    // Gemini's reply the same way it picks up anyone else's new post.

    // If this send just claimed a brand-new nickname, show the one-time PIN
    // now that the message itself is safely out.
    if (forumPendingPinToShow) {
      const pinToShow = forumPendingPinToShow;
      forumPendingPinToShow = null;
      openForumPinModal(pinToShow, { justClaimed: true });
    }
  } catch (err) {
    console.error('Forum post error:', err);
    forumRevertOptimisticSend(tempId, body);
    statusEl.textContent = await dbFailureText("Couldn't reach the forum, check your connection.");
    statusEl.classList.add('forum-composer-status-error');
  } finally {
    sendBtn.disabled = false;
    forumSendBtnBusy(sendBtn, '');
    if (retryBtn) { retryBtn.disabled = false; retryBtn.textContent = '↻'; }
    if (forceBtn) { forceBtn.disabled = false; forceBtn.classList.remove('rd-busy'); }
  }
}

// ── Composer: edit-message modal ─────────────────────────────────────────────
// Opened from the ✎ button on a message (renderForumMessage above), which
// only ever shows for this device's own, non-deleted messages — so no
// ownership check is needed client-side, though edit-message.ts still
// re-checks device_id server-side regardless (never trust the client for
// something a person could otherwise use to edit someone else's post).
function openForumEditMessageModal(msg) {
  const backdrop  = document.getElementById('forumEditMessageModalBackdrop');
  const bodyInput = document.getElementById('forumEditBodyInput');
  const statusEl  = document.getElementById('forumEditMessageStatus');
  const quizSel   = document.getElementById('forumEditQuizSelect');
  const probSel   = document.getElementById('forumEditProblemSelect');
  if (!backdrop || !bodyInput || !quizSel || !probSel) return;

  forumEditMessageId = msg.id;
  forumEditOrigBody  = msg.body;

  if (statusEl) { statusEl.textContent = ''; statusEl.classList.remove('forum-composer-status-error'); }
  bodyInput.value = msg.body;

  // Parse the message's current scope/problem_key back into quiz+problem
  // values, same shape buildForumScopePayload() produces the other way —
  // see forumTagInfo() above for the same "qN_..." pattern parsed for
  // display.
  if (msg.scope === 'problem' && msg.problem_key) {
    const m = /^q(\d+)_(.+)$/i.exec(msg.problem_key);
    forumEditQuiz      = m ? `q${m[1]}` : 'global';
    forumEditProblemId = (m && m[2].toLowerCase() !== 'general') ? m[2] : '';
  } else {
    forumEditQuiz      = 'global';
    forumEditProblemId = '';
  }

  populateForumComposerQuizSelect('forumEditQuizSelect');
  quizSel.value = forumEditQuiz;
  if (forumEditQuiz === 'global') {
    probSel.style.display = 'none';
    probSel.innerHTML = '';
  } else {
    populateForumComposerProblemSelect(forumEditQuiz, 'forumEditProblemSelect');
    probSel.value = forumEditProblemId;
    probSel.style.display = '';
  }

  backdrop.classList.add('visible');
  setTimeout(() => bodyInput.focus(), 50);
}
function closeForumEditMessageModal() {
  document.getElementById('forumEditMessageModalBackdrop')?.classList.remove('visible');
  forumEditMessageId = null;
}
function onForumEditQuizChange() {
  const quizSel = document.getElementById('forumEditQuizSelect');
  const probSel = document.getElementById('forumEditProblemSelect');
  if (!quizSel || !probSel) return;

  forumEditQuiz = quizSel.value;
  forumEditProblemId = '';

  if (forumEditQuiz === 'global') {
    probSel.style.display = 'none';
    probSel.innerHTML = '';
  } else {
    populateForumComposerProblemSelect(forumEditQuiz, 'forumEditProblemSelect');
    probSel.style.display = '';
  }
}
function onForumEditProblemChange() {
  const probSel = document.getElementById('forumEditProblemSelect');
  if (probSel) forumEditProblemId = probSel.value;
}

function submitForumEditMessage() {
  return rdBusy(document.getElementById('forumEditMessageSave'), 'Saving', _forumEditMessage);
}
async function _forumEditMessage() {
  const bodyInput = document.getElementById('forumEditBodyInput');
  const statusEl  = document.getElementById('forumEditMessageStatus');
  if (!bodyInput || !statusEl || forumEditMessageId == null) return;

  const newBody = bodyInput.value.trim();
  statusEl.textContent = '';
  statusEl.classList.remove('forum-composer-status-error');

  if (!newBody) {
    statusEl.textContent = "Message can't be empty.";
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  if (siteOff('forum_posting')) { // site-version.json, as in submitForumMessage
    statusEl.textContent = 'Editing is paused for now. Your message is unchanged.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }

  // Only send the pieces that actually changed — a topic-only edit
  // shouldn't send `body` at all (see edit-message.ts: sending `body`
  // always re-runs moderation, even if it happens to equal the old text).
  const payload = {
    device_id: getForumDeviceId(),
    device_secret: getForumDeviceSecret(),
    device_token: getDeviceToken() || undefined,
      identity_token: getIdentityToken() || undefined,
    message_id: forumEditMessageId,
  };
  if (newBody !== forumEditOrigBody) payload.body = newBody;
  if (forumEditQuiz === 'global') {
    payload.scope = 'global';
    payload.problem_key = null;
  } else {
    const quizNum = forumEditQuiz.replace('q', '');
    payload.scope = 'problem';
    payload.problem_key = forumEditProblemId ? `q${quizNum}_${forumEditProblemId}` : `q${quizNum}_general`;
  }

  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/edit-message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    applyDeviceToken(data);

    if (data && data.ok) {
      closeForumEditMessageModal();
      loadForumInitial(); // picks up the new body/scope/flag_status right away
    } else if (data && data.error === 'flagged_body') {
      statusEl.textContent = "That wording isn't allowed. Try rephrasing.";
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'deleted') {
      statusEl.textContent = 'This message was removed and can no longer be edited.';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'not_your_message') {
      statusEl.textContent = "This message isn't yours to edit.";
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'not_found') {
      statusEl.textContent = "Couldn't find this message anymore.";
      statusEl.classList.add('forum-composer-status-error');
    } else {
      statusEl.textContent = "Couldn't save. Try again.";
      statusEl.classList.add('forum-composer-status-error');
    }
  } catch (err) {
    console.error('Forum edit-message error:', err);
    statusEl.textContent = await dbFailureText("Couldn't reach the forum, check your connection.");
    statusEl.classList.add('forum-composer-status-error');
  }
}
