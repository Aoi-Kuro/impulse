// Gemini's side of the list: the "thinking" row under a question, the answer
// growing in it as it is written, and how the wait ends.

// ── "Gemini is thinking" rows ───────────────────────────────────────────────
// post-message.ts answers an @gemini message in the background, often 20-50 s
// later. Until the answer lands, a placeholder row from Gemini sits at the
// top of the list (where the answer will appear), cycling short status words
// and counting seconds, so the question doesn't look ignored. Everyone whose
// feed shows the question sees it, not only the asker. It ends one of three
// ways: the answer arrives and the row turns into it (forumLiveTick); the
// server says it is done without posting (moderation, or Gemini chose not to
// reply: the "gemini-done" broadcast, see post-message.ts); or nothing comes
// for FORUM_GEMINI_WAIT_MAX_MS. In the last two it says so briefly and folds.
const FORUM_GEMINI_WAIT_MAX_MS = 120000;
const FORUM_GEMINI_MENTION_RE = /(?:^|\s)@gemini\b/i;
const forumGeminiWaits = new Map();   // question id -> { el, startedAt, timer, ending }
const forumGeminiEnded = new Set();   // question ids whose wait is over, never shown again
const forumGeminiLocalStart = new Map(); // own questions: id -> Date.now() when the send was confirmed
// Messages nobody tagged Gemini in, that post-message.ts decided to answer
// anyway: its "gemini-start" broadcast (or the first streamed text, for a
// tab that missed that) puts them here, and only then do they get a row.
const forumGeminiVolunteered = new Set();

const FORUM_GEMINI_PHRASES = [
  [0, ['Thinking', 'Reading your message', 'Looking at the thread']],
  [8, ['Processing', 'Working through the physics', 'Fungulating', 'Crunching the numbers', 'Checking the units', 'Sketching it out']],
  [30, ['Hard one, still on it', 'Double-checking the answer', 'Writing it up', 'Almost there']],
];

function forumGeminiPhrase(elapsedS, step) {
  let pool = FORUM_GEMINI_PHRASES[0][1];
  for (const [from, list] of FORUM_GEMINI_PHRASES) if (elapsedS >= from) pool = list;
  return pool[step % pool.length];
}

// Whether post-message.ts will (probably) answer this message: an explicit
// @gemini, a question asked in reply to one of Gemini's own messages
// (a "thanks!" in reply to Gemini usually gets no answer by design, so only
// replies with a "?" count), or a message the server said it is answering
// unprompted (forumGeminiVolunteered).
function forumTriggersGemini(msg, known) {
  if (!msg || msg.device_id === FORUM_GEMINI_BOT_DEVICE_ID || msg.flag_status === 'deleted') return false;
  if (FORUM_GEMINI_MENTION_RE.test(msg.body || '') || forumGeminiVolunteered.has(msg.id)) return true;
  if (!msg.reply_to_id) return false;
  const parent = known.find((m) => m.id === msg.reply_to_id);
  const parentIsGemini = parent ? parent.device_id === FORUM_GEMINI_BOT_DEVICE_ID : msg.reply_to_author_name === 'Gemini';
  return parentIsGemini && (msg.body || '').includes('?');
}

function forumGeminiStartedAt(msg) {
  const w = forumGeminiWaits.get(msg.id);
  if (w) return w.startedAt;
  if (forumGeminiLocalStart.has(msg.id)) return forumGeminiLocalStart.get(msg.id);
  const t = Date.parse(msg.created_at);
  return Number.isFinite(t) ? Math.min(t, Date.now()) : Date.now();
}

function forumBuildGeminiThinkingRow(question) {
  const row = renderForumMessage({
    id: 'gemini-wait-' + question.id,
    created_at: new Date().toISOString(),
    author_name: 'Gemini',
    device_id: FORUM_GEMINI_BOT_DEVICE_ID,
    body: '',
    scope: question.scope,
    problem_key: question.problem_key,
    reply_to_id: question.id,
    reply_to_author_name: question.author_name,
    reply_to_body: question.body,
    reply_to_flag_status: null,
  }, { pending: true, noEnter: true });
  delete row.dataset.msgId;
  row.dataset.geminiWait = String(question.id);
  row.classList.add('forum-gemini-thinking');
  row.setAttribute('aria-live', 'polite');
  const body = row.querySelector('.forum-message-body');
  body.textContent = '';
  const line = document.createElement('div');
  line.className = 'forum-message-line forum-gemini-thinking-line';
  const phrase = document.createElement('span');
  phrase.className = 'forum-gemini-phrase';
  const dots = document.createElement('span');
  dots.className = 'forum-gemini-dots';
  dots.setAttribute('aria-hidden', 'true');
  dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  line.append(phrase, dots);
  body.appendChild(line);
  return row;
}

// The status words under the streamed text: the model's own thought headline
// when post-message.ts sends one, "Writing" once answer text is showing, the
// generic rotating words otherwise.
function forumGeminiSetPhrase(w, text) {
  const phraseEl = w.el.querySelector('.forum-gemini-phrase');
  if (!phraseEl || phraseEl.textContent === text || phraseEl.dataset.next === text) return;
  if (!phraseEl.textContent || forumReduceMotion()) { phraseEl.textContent = text; return; }
  phraseEl.dataset.next = text;
  phraseEl.classList.add('is-swapping');
  setTimeout(() => {
    // A long notice can wrap onto a second line: ease the row's height.
    const row = w.el;
    const fromH = row.offsetHeight;
    phraseEl.textContent = phraseEl.dataset.next || text;
    delete phraseEl.dataset.next;
    phraseEl.classList.remove('is-swapping');
    const toH = row.offsetHeight;
    if (Math.abs(toH - fromH) > 0.5 && row.isConnected && forumListNearTop() && !forumReduceMotion() && !row._tweening && !row._revealing) {
      forumTweenHeight(row, fromH, toH, 260);
    }
  }, 220);
}

// What the status line says now: a model-switch notice for a few seconds,
// then "Writing" once answer text shows, else the model's thought headline,
// else the generic words.
function forumGeminiStatusText(w, elapsedS) {
  if (w.notice && Date.now() < w.noticeUntil) return w.notice;
  if (w.text) return 'Writing';
  return w.thought || forumGeminiPhrase(elapsedS, Math.floor(elapsedS / 3));
}

function forumGeminiTick(id) {
  const w = forumGeminiWaits.get(id);
  if (!w || w.ending) return;
  const elapsedS = Math.floor((Date.now() - w.startedAt) / 1000);
  if (Date.now() - w.startedAt >= FORUM_GEMINI_WAIT_MAX_MS) {
    forumEndGeminiWait(id, "Gemini couldn't answer this time.");
    return;
  }
  const time = w.el.querySelector('.forum-message-time');
  if (time) time.textContent = elapsedS + 's';
  forumGeminiSetPhrase(w, forumGeminiStatusText(w, elapsedS));
}

// ── Streamed answer text ────────────────────────────────────────────────────
// post-message.ts broadcasts "gemini-stream" while Gemini writes: the answer
// so far (whole lines/sentences only, never half an equation) and the latest
// thought headline. The text grows above the status line of the thinking row.
// Updates are applied one at a time (w.chain), always rendering the newest
// text; lines already shown stay as they are, a line that grew is swapped for
// its longer version once typeset, and new lines fade in while the row
// stretches to fit.
// "gemini-start" (post-message.ts): Gemini will answer a message nobody
// tagged it in, so that message gets its thinking row now.
function forumGeminiStart(payload) {
  const id = payload && Number(payload.message_id);
  if (!id || forumGeminiEnded.has(id) || forumGeminiVolunteered.has(id)) return;
  forumGeminiVolunteered.add(id);
  forumSyncGeminiThinking();
}

function forumGeminiStream(payload) {
  const id = payload && Number(payload.message_id);
  // Text for a question this tab has no row for: an unprompted answer whose
  // "gemini-start" it missed (opened mid-answer, or a dropped broadcast).
  if (id && !forumGeminiWaits.has(id) && !forumGeminiEnded.has(id) && !forumGeminiVolunteered.has(id)) forumGeminiStart(payload);
  const w = id && forumGeminiWaits.get(id);
  if (!w || w.ending) return;
  if (payload.seq && w.seq && payload.seq <= w.seq) return;
  w.seq = payload.seq || 0;
  if (payload.thought && payload.thought !== w.thought) w.thought = payload.thought;
  if (payload.attempt !== w.attempt) w.attempt = payload.attempt; // a retry starts its text afresh
  // "Gemini 3.6 Flash is busy, switching to Gemini 3.5 Flash Lite…"
  if (payload.notice) { w.notice = payload.notice; w.noticeUntil = Date.now() + 6000; w.thought = ''; }
  const text = stripMarkdownArtifacts(payload.text || '');
  if (text !== w.text) {
    w.text = text;
    forumGeminiPrepare(w);
  }
  forumGeminiSetPhrase(w, forumGeminiStatusText(w, Math.floor((Date.now() - w.startedAt) / 1000)));
}

// Gemini writes a whole answer in a second or two, so it arrives in a few big
// pieces; shown as they come, that is one small block, then dozens of lines
// at once. Instead each piece is typeset in one go, hidden inside the row
// (every MathJax call costs ~100+ ms, and right after the forum opens it
// queues behind the whole thread), and the typeset lines are then shown one
// every FORUM_GEMINI_LINE_MS: faster than anyone reads, but it flows in, and
// raw "$...$" never shows.
const FORUM_GEMINI_LINE_MS = 100;

function forumGeminiSplit(text) {
  return text ? text.split(/\r\n|\r|\n/) : [];
}

// The row's visible streamed lines (box) and its hidden staging area, where
// lines wait typeset until their turn. The body is position:relative, so the
// stage takes no room.
function forumGeminiBoxes(w) {
  const body = w.el.querySelector('.forum-message-body');
  let box = body.querySelector(':scope > .forum-gemini-stream');
  let stage = body.querySelector(':scope > .forum-gemini-stage');
  if (!box) {
    box = document.createElement('div');
    box.className = 'forum-gemini-stream';
    body.insertBefore(box, body.firstChild);
  }
  if (!stage) {
    stage = document.createElement('div');
    stage.className = 'forum-gemini-stage';
    stage.setAttribute('aria-hidden', 'true');
    body.appendChild(stage);
  }
  return { box, stage };
}

// Builds and typesets (one MathJax call) the lines of w.text not prepared yet.
function forumGeminiPrepare(w) {
  w.prepChain = (w.prepChain || Promise.resolve()).then(async () => {
    if (!w.el.isConnected || w.ending) return;
    const { stage } = forumGeminiBoxes(w);
    const target = forumGeminiSplit(w.text || '');
    const have = w.lines || [];
    let keep = 0;
    while (keep < have.length && keep < target.length && have[keep].text === target[keep]) keep++;
    if (keep === have.length && keep === target.length) return;
    const ownName = getForumIdentityName().trim().toLowerCase();
    const fresh = target.slice(keep).map((text) => {
      const el = document.createElement('div');
      el.className = 'forum-message-line';
      renderForumLineWithMentions(el, text, ownName);
      stage.appendChild(el);
      return { text, el };
    });
    if (fresh.some((l) => forumHasMath(l.text))) {
      await Promise.race([renderMathIn(stage), new Promise((r) => setTimeout(r, 6000))]);
      await new Promise((r) => requestAnimationFrame(() => r()));
    }
    // Lines that were dropped or replaced (grew, or a retry) leave the stage.
    have.slice(keep).forEach((l) => { if (l.el.parentNode === stage) l.el.remove(); });
    w.lines = have.slice(0, keep).concat(fresh);
    forumGeminiPump(w);
  }).catch(() => {});
  return w.prepChain;
}

// Brings the visible lines in step with the prepared ones, one change at a
// time: a new line every FORUM_GEMINI_LINE_MS (fading in, the row
// stretching), a line that grew is swapped for its longer self at once, and
// lines a retry made obsolete are dropped.
function forumGeminiPump(w) {
  if (w.pumping) return w.pumping;
  w.pumping = (async () => {
    for (;;) {
      const row = w.el;
      if (!row.isConnected || w.ending) break;
      const { box } = forumGeminiBoxes(w);
      const lines = w.lines || [];
      const vis = [...box.children];
      let i = 0;
      while (i < vis.length && i < lines.length && vis[i] === lines[i].el) i++;
      if (i === vis.length && i === lines.length) break;

      const animate = forumListNearTop() && !forumReduceMotion();
      const beforeDoc = document.documentElement.scrollHeight;
      const fromH = row.offsetHeight; // mid-tween, the height on screen now
      forumStopTween(row);
      row.style.height = '';
      row.style.overflow = '';
      let added = null;
      if (i < vis.length) {
        if (i < lines.length) vis[i].replaceWith(lines[i].el); // grew
        else vis.slice(i).forEach((el) => el.remove());       // a retry dropped them
      } else {
        added = lines[i].el;
        box.appendChild(added);
      }
      if (!animate) {
        if (!forumListNearTop()) window.scrollBy(0, document.documentElement.scrollHeight - beforeDoc);
      } else {
        const toH = row.offsetHeight;
        // Not awaited: the next line may come while this one still settles;
        // its tween takes over from wherever this one got to.
        if (Math.abs(toH - fromH) > 0.5) forumTweenHeight(row, fromH, toH, Math.min(360, 180 + Math.abs(toH - fromH) * 0.4));
        if (added) added.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
      }
      if (added) await new Promise((r) => setTimeout(r, FORUM_GEMINI_LINE_MS));
    }
    w.pumping = null;
  })().catch(() => { w.pumping = null; });
  return w.pumping;
}

// Resolves once every line of w.text is prepared and shown.
async function forumGeminiDrain(w) {
  for (let i = 0; i < 50; i++) {
    await (w.prepChain || Promise.resolve());
    await (w.pumping || Promise.resolve());
    const { box } = forumGeminiBoxes(w);
    const lines = w.lines || [];
    const vis = [...box.children];
    const done = vis.length === lines.length && vis.every((el, k) => el === lines[k].el)
      && lines.map((l) => l.text).join('\n') === forumGeminiSplit(w.text || '').join('\n');
    if (done || !w.el.isConnected) return;
  }
}

// Takes streamed text off a row that won't become an answer (held back by
// moderation, declined, failed), shrinking it to its status line.
function forumGeminiDropStream(w) {
  const row = w.el;
  const stage = row.querySelector('.forum-gemini-stage');
  if (stage) stage.remove();
  const box = row.querySelector('.forum-gemini-stream');
  if (!box) return Promise.resolve();
  if (!row.isConnected || forumReduceMotion() || !forumListNearTop()) { forumRemoveKeepingView(box); return Promise.resolve(); }
  const fromH = row.offsetHeight;
  box.remove();
  const toH = row.offsetHeight;
  return forumTweenHeight(row, fromH, toH, 360);
}

// Ends a wait that produced no answer: any streamed text goes, a short note
// says why, then the row folds. An unprompted answer that didn't come folds
// at once with no note: nobody asked, so there's nothing to explain.
function forumEndGeminiWait(id, note) {
  const w = forumGeminiWaits.get(id);
  forumGeminiEnded.add(id);
  if (!w) return;
  w.ending = true;
  clearInterval(w.timer);
  if (!w.el.isConnected) { forumGeminiWaits.delete(id); return; }
  w.el.classList.add('is-ended');
  const time = w.el.querySelector('.forum-message-time');
  if (time) time.textContent = '';
  const silent = forumGeminiVolunteered.has(id);
  (w.chain || Promise.resolve()).then(() => forumGeminiDropStream(w)).then(() => {
    if (!silent) forumGeminiSetPhrase(w, note);
    setTimeout(() => {
      forumCollapseRow(w.el).then(() => { if (forumGeminiWaits.get(id) === w) forumGeminiWaits.delete(id); });
    }, silent ? 0 : 2600);
  });
}

// Gemini's answer arrived: its row takes the thinking row's place. When the
// answer was already streamed in, its text is (nearly) all on screen, so the
// row is swapped without fading the body; only the height eases.
function forumResolveGeminiWait(answerRow, answerMsg) {
  const id = answerMsg.reply_to_id;
  const w = forumGeminiWaits.get(id);
  forumGeminiEnded.add(id);
  if (!w) return false;
  clearInterval(w.timer);
  forumGeminiWaits.delete(id);
  if (!w.el.isConnected) return false;
  const streamed = !!w.text;
  if (!streamed) {
    w.ending = true;
    forumMorphRow(w.el, answerRow, { fadeBody: true, stage: true });
    return true;
  }
  // The rest of the answer is revealed line by line first, while the saved
  // row is typeset off screen; then it takes the thinking row's place.
  w.text = stripMarkdownArtifacts(answerMsg.body || '');
  const staged = forumStageRow(answerRow, w.el.parentNode);
  forumGeminiPrepare(w);
  Promise.all([forumGeminiDrain(w), staged]).then(([, stagedH]) => {
    w.ending = true;
    if (w.el.isConnected) forumMorphRow(w.el, answerRow, { fadeBody: false, stagedH });
  });
  return true;
}

// The server's "gemini-done" broadcast (post-message.ts): Gemini finished
// with this question. If it posted, the answer is on its way through the
// usual live update; if it didn't, the wait ends now, saying why.
const FORUM_GEMINI_END_NOTES = {
  declined: 'Gemini decided not to answer this one.',
  moderated: "Gemini's answer was held back by moderation.",
};
function forumGeminiServerDone(payload) {
  const id = payload && Number(payload.message_id);
  if (!id || !forumGeminiWaits.has(id)) return;
  if (payload.posted) {
    _forumRealtimeWake();
    setTimeout(() => {
      if (forumGeminiWaits.has(id) && !forumGeminiWaits.get(id).ending) forumEndGeminiWait(id, "Gemini couldn't answer this time.");
    }, 12000);
  } else {
    // Older servers send no reason; their only "not posted" case was a decline.
    const reason = payload.reason || 'declined';
    forumEndGeminiWait(id, FORUM_GEMINI_END_NOTES[reason] || "Gemini couldn't answer this time.");
  }
}

// Brings the thinking rows in line with what the list shows: one for each
// question on screen that is still waiting, newest first, at the very top.
function forumSyncGeminiThinking(known) {
  const list = document.getElementById('forumMessageList');
  if (!list) return;
  if (forumSearchActive || !list.querySelector(':scope > [data-msg-id]')) {
    for (const w of forumGeminiWaits.values()) if (w.el.isConnected && !w.ending) w.el.remove();
    return;
  }
  const msgs = known || forumMessageCache[forumCacheKey()] || [];
  const answered = new Set(msgs.filter((m) => m.device_id === FORUM_GEMINI_BOT_DEVICE_ID && m.reply_to_id).map((m) => m.reply_to_id));
  const now = Date.now();
  const want = msgs.filter((m) => !forumGeminiEnded.has(m.id) && !answered.has(m.id)
    && forumTriggersGemini(m, msgs)
    && now - forumGeminiStartedAt(m) < FORUM_GEMINI_WAIT_MAX_MS)
    .sort((a, b) => b.id - a.id);
  const wantIds = new Set(want.map((m) => m.id));

  for (const [id, w] of forumGeminiWaits) {
    if (answered.has(id)) { clearInterval(w.timer); forumGeminiWaits.delete(id); forumGeminiEnded.add(id); if (w.el.isConnected) w.el.remove(); }
    else if (!wantIds.has(id) && !w.ending && w.el.isConnected) w.el.remove(); // other feed, or search
  }

  want.forEach((m, i) => {
    let w = forumGeminiWaits.get(m.id);
    const isNew = !w;
    if (isNew) {
      w = { el: forumBuildGeminiThinkingRow(m), startedAt: forumGeminiStartedAt(m), timer: null, ending: false };
      forumGeminiWaits.set(m.id, w);
      w.timer = setInterval(() => forumGeminiTick(m.id), 1000);
      forumGeminiTick(m.id);
    }
    if (list.children[i] === w.el) return;
    const wasShown = w.el.isConnected;
    const nearTop = forumListNearTop();
    const before = document.documentElement.scrollHeight;
    list.insertBefore(w.el, list.children[i] || null);
    if (!wasShown && nearTop) forumRevealRow(w.el);
    else if (!wasShown) window.scrollBy(0, document.documentElement.scrollHeight - before);
  });
}
