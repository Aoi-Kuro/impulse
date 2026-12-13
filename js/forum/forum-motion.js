// How rows of the list move: a new one unfolds, a removed one folds away, a
// changed one turns into the next, and the page never jumps.

// ── Smooth row motion ───────────────────────────────────────────────────────
// Every change at the top of the list used to land in a single frame: a new
// row pushed everything below it down by its full height at once, and a row
// whose body changed (LaTeX shorthand converted, math typeset) snapped to its
// new height. These helpers make the list move instead: a new row unfolds
// from zero height, a row that changes height stretches to it. Each waits
// for the row's MathJax pass first (row._typeset, set by renderForumMessage),
// so the height it animates to is the final one, and raw "$...$" is never
// shown on the way.
const FORUM_ROW_MOTION_MS = 280;

function forumReduceMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

// Resolves once the row's math is typeset (capped, so a stuck MathJax never
// holds a row back), plus two frames: one for MathJax's stylesheet to apply,
// one so the layout work that causes is done before an animation starts
// (started any earlier, its first painted frame lands half way through).
function forumRowTypeset(row, capMs = 500) {
  const done = row && row._typeset ? row._typeset : Promise.resolve();
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  return Promise.race([done, new Promise((r) => setTimeout(r, capMs))]).then(frame).then(frame);
}

// Typesets and measures a row off screen at the list's width, so the row it
// replaces can stay on screen meanwhile. Resolves with the row's height.
function forumStageRow(row, list) {
  const sizer = document.createElement('div');
  sizer.className = list.className;
  sizer.setAttribute('aria-hidden', 'true');
  sizer.style.cssText = `position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;width:${list.getBoundingClientRect().width}px`;
  sizer.append(row, document.createElement('div')); // so the row isn't :last-child
  document.body.appendChild(sizer);
  // A long cap: the row being replaced stays on screen meanwhile, so waiting
  // for a long answer's math costs nothing, and swapping early would let the
  // height jump once MathJax finishes.
  return forumRowTypeset(row, 8000).then(() => {
    const h = row.offsetHeight;
    row.remove();
    sizer.remove();
    return h;
  });
}

// The first child of the list that new rows go in front of: Gemini's
// "thinking" rows always stay above everything, because the answer they
// stand in for will be the newest message once it lands.
function forumListTopAnchor(list) {
  let el = list.firstChild;
  while (el && el.dataset && el.dataset.geminiWait) el = el.nextSibling;
  return el;
}

// Whether the top of the list, where new rows land, is on screen. Changes
// there animate; above the reader's view they happen at once, with the scroll
// position adjusted so what they are reading stays put.
// The newest end is the bottom of the message pane (#forumScroll, a
// column-reverse scroller: scrollTop is 0 at the bottom, negative above).
function forumListNearTop() {
  const scroller = document.getElementById('forumScroll');
  if (!scroller) return true;
  return Math.abs(scroller.scrollTop) < 40;
}

// Height changes step once per painted frame instead of following the clock.
// While the page is busy (MathJax typesetting a long thread blocks the main
// thread for 100-500 ms at a time, mostly right after the forum opens), a
// clock-driven animation skips to its end during the stall and the row jumps
// anyway; this one just pauses there and carries on, so no frame moves more
// than a small step. ~17 frames for FORUM_ROW_MOTION_MS on a 60 Hz screen.
// A newer tween on the same element supersedes an older one (resolves false).
function forumTweenHeight(el, fromH, toH, ms, onStep) {
  const frames = Math.max(2, Math.round(ms / 16.7));
  const token = (el._tween = (el._tween || 0) + 1);
  el._tweening = true;
  el.style.overflow = 'hidden';
  el.style.height = fromH + 'px';
  return new Promise((resolve) => {
    let i = 0;
    const step = () => {
      if (el._tween !== token) { resolve(false); return; }
      i += 1;
      const t = Math.min(1, i / frames);
      const k = 1 - Math.pow(1 - t, 3); // ease-out
      el.style.height = (fromH + (toH - fromH) * k) + 'px';
      if (onStep) onStep(k);
      if (t < 1) { requestAnimationFrame(step); return; }
      el.style.height = '';
      el.style.overflow = '';
      el._tweening = false;
      resolve(true);
    };
    requestAnimationFrame(step);
  });
}

function forumStopTween(el) {
  el._tween = (el._tween || 0) + 1;
  el._tweening = false;
}

function forumMotionMs(dh) {
  return Math.min(700, FORUM_ROW_MOTION_MS + Math.abs(dh) * 0.6);
}

// A row just put into the list unfolds from nothing to its natural height.
// A confirmation that lands mid-unfold (forumUpgradePendingRow) waits for it.
function forumRevealRow(row) {
  row.classList.remove('forum-message-enter');
  if (forumReduceMotion()) return Promise.resolve();
  const s = row.style;
  const fold = () => { s.overflow = 'hidden'; s.height = '0px'; s.paddingTop = '0px'; s.paddingBottom = '0px'; s.borderBottomWidth = '0px'; s.opacity = '0'; };
  const unfold = () => { s.height = ''; s.paddingTop = ''; s.paddingBottom = ''; s.borderBottomWidth = ''; s.opacity = ''; s.overflow = ''; };
  fold();
  row._revealing = true;
  const finish = (done) => {
    row._revealing = false;
    if (row._pendingUpgrade) {
      const msg = row._pendingUpgrade;
      row._pendingUpgrade = null;
      if (row.isConnected) { forumUpgradePendingRow(row, msg); return; }
    }
    if (done) forumSettleLate(row);
  };
  return forumRowTypeset(row).then(() => {
    unfold();
    if (!row.isConnected) { finish(false); return; }
    const cs = getComputedStyle(row);
    const pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0, bw = parseFloat(cs.borderBottomWidth) || 0;
    const h = row.offsetHeight;
    fold(); // back to nothing before the next paint; the tween takes it from here
    return forumTweenHeight(row, 0, h, FORUM_ROW_MOTION_MS, (k) => {
      s.paddingTop = pt * k + 'px'; s.paddingBottom = pb * k + 'px'; s.borderBottomWidth = bw * k + 'px';
      s.opacity = String(Math.min(1, k * 1.5));
    }).then((done) => {
      if (done) unfold();
      finish(done);
    });
  });
}

// For a row shown before its math finished typesetting (the wait is capped):
// hold its height, and once MathJax is done, ease to the real one instead of
// letting the row snap.
function forumSettleLate(row) {
  if (!row._typeset || row._typesetDone || !row.isConnected || forumReduceMotion()) return;
  const lockH = row.offsetHeight;
  const token = (row._tween = (row._tween || 0) + 1);
  row.style.height = lockH + 'px';
  row.style.overflow = 'hidden';
  row._typeset
    .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    .then(() => {
      if (row._tween !== token) return; // something else took over this row
      row.style.height = '';
      if (!row.isConnected) { row.style.overflow = ''; return; }
      const toH = row.offsetHeight;
      if (Math.abs(toH - lockH) <= 0.5) { row.style.overflow = ''; return; }
      forumTweenHeight(row, lockH, toH, forumMotionMs(toH - lockH));
    });
}

// A row on its way out folds to nothing, then is removed.
function forumCollapseRow(row) {
  if (!row.isConnected) return Promise.resolve();
  if (forumReduceMotion() || !forumListNearTop()) { forumRemoveKeepingView(row); return Promise.resolve(); }
  const cs = getComputedStyle(row);
  const pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0, bw = parseFloat(cs.borderBottomWidth) || 0;
  const s = row.style;
  return forumTweenHeight(row, row.offsetHeight, 0, FORUM_ROW_MOTION_MS + 60, (k) => {
    s.paddingTop = pt * (1 - k) + 'px'; s.paddingBottom = pb * (1 - k) + 'px'; s.borderBottomWidth = bw * (1 - k) + 'px';
    s.opacity = String(1 - k);
  }).then((done) => { if (done) row.remove(); });
}

// Removing a row above the reader's view would pull the page up under them.
function forumRemoveKeepingView(row) {
  const keep = !forumListNearTop();
  const before = document.documentElement.scrollHeight;
  row.remove();
  if (keep) window.scrollBy(0, document.documentElement.scrollHeight - before);
}

// Puts `next` in place of `prev` and stretches it from prev's height to its
// own, with the body fading in. Used when a pending row is confirmed with a
// different body (LaTeX shorthand converted) and when Gemini's answer takes
// the place of its "thinking" row: the author line stays put, and only the
// text and the height change.
function forumMorphRow(prev, next, { fadeBody = true, fromH = null, stage = fadeBody, stagedH = null } = {}) {
  next.classList.remove('forum-message-enter');
  // The row it replaces is on screen: no hiding until typeset (fm-math-wait,
  // renderForumMessage). New text is typeset off screen before the swap
  // (forumStageRow) and same text arrives already typeset, so the hide only
  // blinked the row out and faded it back in — the flash after a send was
  // confirmed.
  next.classList.remove('fm-math-wait');
  if (!prev.isConnected) return Promise.resolve();
  if (forumReduceMotion() || !forumListNearTop()) {
    // Off screen (or no motion): no animation, but still typeset first, so
    // raw "$...$" never shows if the reader scrolls back up mid-way.
    const go = () => {
      if (!prev.isConnected) return;
      const before = document.documentElement.scrollHeight;
      const off = !forumListNearTop();
      forumStopTween(prev);
      prev.replaceWith(next);
      if (off) window.scrollBy(0, document.documentElement.scrollHeight - before);
    };
    if (stagedH === null && stage) return forumStageRow(next, prev.parentNode).then(go);
    go();
    return Promise.resolve();
  }
  const body = next.querySelector('.forum-message-body');
  // New text: typeset it off screen first, with the old row still showing,
  // then swap at the old height. Same text (already typeset): swap now, in
  // this same task, so code right after this call finds the new row.
  const swap = (stagedH) => {
    if (!prev.isConnected) return Promise.resolve();
    if (fromH === null) fromH = prev.offsetHeight;
    forumStopTween(prev);
    if (fadeBody && body) body.style.opacity = '0';
    prev.replaceWith(next);
    const toH = stagedH !== null ? stagedH : next.offsetHeight;
    const waits = [];
    if (Math.abs(toH - fromH) > 0.5) waits.push(forumTweenHeight(next, fromH, toH, forumMotionMs(toH - fromH)));
    if (fadeBody && body) {
      body.style.opacity = '';
      waits.push(body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' }).finished.catch(() => {}));
    }
    return Promise.all(waits).then(() => forumSettleLate(next));
  };
  if (stagedH !== null) return swap(stagedH);
  return stage ? forumStageRow(next, prev.parentNode).then(swap) : swap(null);
}
