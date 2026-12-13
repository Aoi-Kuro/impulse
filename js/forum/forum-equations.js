// Maths in the message box: the window for building an equation, its quick
// buttons, and the preview of $...$ typed by hand.

// ── Composer: insert-equation modal ──────────────────────────────────────────
// The textarea already supports typing $...$ / \(...\) directly (rendered
// once the message posts — see renderForumMessage). This modal is just a
// helper for building that LaTeX without having to remember the delimiters:
// type raw code up top, see it typeset live at the bottom, then it gets
// wrapped in $...$ (or $$...$$ for "own line") and dropped into the message
// box at wherever the cursor was.
let forumEqCaretPos      = null;
let forumEqPreviewTimer  = null;

function openForumEquationModal() {
  const backdrop = document.getElementById('forumEqModalBackdrop');
  const bodyInput = document.getElementById('forumBodyInput');
  const eqInput   = document.getElementById('forumEqInput');
  const toggle    = document.getElementById('forumEqDisplayToggle');
  const preview   = document.getElementById('forumEqPreview');
  if (!backdrop) return;

  // Remember where in the message box to insert the result later.
  forumEqCaretPos = bodyInput ? bodyInput.selectionStart : null;

  if (eqInput) eqInput.value = '';
  if (toggle) toggle.checked = false;
  if (preview) preview.textContent = '—';

  backdrop.classList.add('visible');
  if (eqInput) setTimeout(() => eqInput.focus(), 50);
}

function closeForumEquationModal() {
  const backdrop = document.getElementById('forumEqModalBackdrop');
  if (backdrop) backdrop.classList.remove('visible');
  clearTimeout(forumEqPreviewTimer);
}

// Debounced so rapid typing doesn't trigger a MathJax pass every keystroke.
function updateForumEquationPreview() {
  clearTimeout(forumEqPreviewTimer);
  forumEqPreviewTimer = setTimeout(renderForumEquationPreviewNow, 150);
}

function renderForumEquationPreviewNow() {
  const eqInput = document.getElementById('forumEqInput');
  const toggle  = document.getElementById('forumEqDisplayToggle');
  const preview = document.getElementById('forumEqPreview');
  if (!eqInput || !preview) return;

  const code = eqInput.value.trim();
  if (!code) {
    preview.textContent = '—';
    return;
  }
  const isDisplay = !!(toggle && toggle.checked);
  preview.textContent = isDisplay ? `$$${code}$$` : `$${code}$`;
  renderMathIn(preview);
}

function insertForumEquation() {
  const eqInput   = document.getElementById('forumEqInput');
  const toggle    = document.getElementById('forumEqDisplayToggle');
  const bodyInput = document.getElementById('forumBodyInput');
  if (!eqInput || !bodyInput) return;

  const code = eqInput.value.trim();
  if (!code) { closeForumEquationModal(); return; }

  const wrapped = toggle && toggle.checked ? `$$${code}$$` : `$${code}$`;
  const pos     = forumEqCaretPos != null ? forumEqCaretPos : bodyInput.value.length;
  const before  = bodyInput.value.slice(0, pos);
  const after   = bodyInput.value.slice(pos);

  bodyInput.value = before + wrapped + after;
  rebuildForumBodyMirror();
  closeForumEquationModal();

  bodyInput.focus();
  const newPos = pos + wrapped.length;
  bodyInput.setSelectionRange(newPos, newPos);
}

// ── Composer: quick-insert grid inside the equation modal ───────────────────
// "Calculator button" shortcuts for common LaTeX — each inserts a template
// into #forumEqInput at the caret and, where the template has a literal "x"
// placeholder, selects it immediately so typing overwrites it in place
// (same convenience pattern graphing-calculator apps use for function keys).
const FORUM_EQ_QUICK_INSERTS = [
  // ── Functions (argument-taking or operator symbols) ──
  { label: '\\sin(x)',     insert: '\\sin{\\left(x\\right)}' },
  { label: '\\cos(x)',     insert: '\\cos{\\left(x\\right)}' },
  { label: '\\tan(x)',     insert: '\\tan{\\left(x\\right)}' },
  { label: '\\cot(x)',     insert: '\\cot{\\left(x\\right)}' },
  { label: '\\arcsin(x)',  insert: '\\arcsin{\\left(x\\right)}' },
  { label: '\\frac{a}{b}', insert: '\\frac{x}{y}' },
  { label: 'e^{x}',        insert: '\\exp{\\left(x\\right)}' },
  { label: '\\sqrt{x}',    insert: '\\sqrt{x}' },
  { label: '\\cdot',       insert: '\\cdot ' },
  { label: '\\times',      insert: '\\times ' },
  { label: '\\int',        insert: '\\int_{a}^{b} {x} \\mathrm{d}{x}' },
  { label: '\\sum',        insert: '\\sum_{i=1}^{n} {x}' },
  { label: '\\log(x)',     insert: '\\log{\\left(x\\right)}' },
  // ── Greek letters (plain symbols, no argument) ──
  { label: '\\pi',           insert: '\\pi ' },
  { label: '\\phi',          insert: '\\phi ' },
  { label: '\\theta',        insert: '\\theta ' },
  { label: '\\varepsilon',   insert: '\\varepsilon ' },
  { label: '\\tau',          insert: '\\tau ' },
  { label: '\\delta',        insert: '\\delta ' },
  { label: '\\rho',          insert: '\\rho ' },
];

// Only devices with an actual mouse-like hover+precise pointer get the
// native `title` tooltip on these buttons. On touch/mobile, Chrome/Safari's
// built-in title tooltip renders as a full-width bar pinned to the top of
// the viewport on tap-and-hold — jarring and disconnected from the button
// itself — so we skip setting `title` there entirely rather than fight the
// browser's own accessibility tooltip placement. Evaluated once since a
// device's pointer type doesn't change mid-session.
const FORUM_EQ_SUPPORTS_HOVER_TITLE =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: hover) and (pointer: fine)').matches;

// `label` is a short representative LaTeX snippet for the button face —
// deliberately not always the same as `insert` (e.g. \int's button just
// shows "∫" typeset, not the full bounds-and-dx template it inserts).
// Built once and typeset with a single MathJax.typesetPromise over the
// whole grid, rather than one call per button.
function renderForumEqQuickGrid() {
  const grid = document.getElementById('forumEqQuickGrid');
  if (!grid) return;
  grid.innerHTML = '';
  FORUM_EQ_QUICK_INSERTS.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'forum-eq-quick-btn';
    if (FORUM_EQ_SUPPORTS_HOVER_TITLE) btn.title = item.insert.trim();
    btn.textContent = `$${item.label}$`;
    btn.addEventListener('click', () => insertForumEqSnippet(item.insert));
    grid.appendChild(btn);
  });
  renderMathIn(grid);
}

function insertForumEqSnippet(snippetText) {
  const eqInput = document.getElementById('forumEqInput');
  if (!eqInput) return;

  const start  = eqInput.selectionStart ?? eqInput.value.length;
  const end    = eqInput.selectionEnd ?? start;
  const before = eqInput.value.slice(0, start);
  const after  = eqInput.value.slice(end);

  eqInput.value = before + snippetText + after;

  // Select the first "x" placeholder in what we just inserted so typing
  // replaces it immediately; templates with no "x" (·, ×) just place the
  // caret after the insert instead.
  const placeholderIdx = snippetText.indexOf('x');
  let selStart, selEnd;
  if (placeholderIdx !== -1) {
    selStart = start + placeholderIdx;
    selEnd   = selStart + 1;
  } else {
    selStart = selEnd = start + snippetText.length;
  }

  eqInput.focus();
  eqInput.setSelectionRange(selStart, selEnd);
  updateForumEquationPreview();
}

// ── Composer: hover preview for $...$ / $$...$$ typed directly ─────────────
// The textarea itself stays a plain, fully-functional <textarea> — typing,
// selection, and clicking are never intercepted. An invisible "mirror" div
// sits on top (same font/padding/scroll position, pointer-events:none) purely
// so mousemove positions can be hit-tested against it; this code does its own
// rect-based hit-testing rather than relying on the mirror to receive events.
// Because it's a <div> standing in for a <textarea>'s wrapping, this is an
// approximation — line-wrap edges may be off by a few pixels in some browsers.
let forumBodyRegions     = [];   // [{start, end, code, display}] for the current textarea value
let forumHoverRegionIdx  = null; // index into forumBodyRegions currently shown (via hover OR auto-flash)
let forumRealMouseOverIdx = null; // index the mouse is *actually* sitting over right now, updated on every
                                   // mousemove independent of anything else — this is what the auto-flash
                                   // timeout checks before hiding, so it never yanks the preview away while
                                   // someone is genuinely hovering it.
let forumAutoPreviewTimer = null;

function escapeHtmlForForumMirror(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Finds already-closed, non-overlapping $$...$$ and $...$ pairs. $$ is
// matched first so "$$x$$" isn't mistaken for a pair of "$...$" matches.
function parseForumEquationRegions(text) {
  const regions = [];
  const claimed = [];

  const displayRe = /\$\$([^$]+?)\$\$/g;
  let m;
  while ((m = displayRe.exec(text))) {
    regions.push({ start: m.index, end: m.index + m[0].length, code: m[1].trim(), display: true });
    claimed.push([m.index, m.index + m[0].length]);
  }

  const inlineRe = /\$([^$\n]+?)\$/g;
  while ((m = inlineRe.exec(text))) {
    const start = m.index, end = m.index + m[0].length;
    if (!claimed.some(([cs, ce]) => start < ce && end > cs)) {
      regions.push({ start, end, code: m[1].trim(), display: false });
    }
  }

  regions.sort((a, b) => a.start - b.start);
  return regions;
}

function rebuildForumBodyMirror() {
  const bodyInput = document.getElementById('forumBodyInput');
  const mirror    = document.getElementById('forumBodyMirror');
  if (!bodyInput || !mirror) return;

  const text = bodyInput.value;
  forumBodyRegions = parseForumEquationRegions(text);
  hideForumEqHoverPreview();

  let html = '';
  let cursor = 0;
  forumBodyRegions.forEach((region, idx) => {
    html += escapeHtmlForForumMirror(text.slice(cursor, region.start));
    html += `<span class="forum-eq-region" data-region-idx="${idx}">${escapeHtmlForForumMirror(text.slice(region.start, region.end))}</span>`;
    cursor = region.end;
  });
  html += escapeHtmlForForumMirror(text.slice(cursor));
  mirror.innerHTML = html;
}

// Rendered fresh every time it's shown (no caching) — same as everywhere
// else LaTeX shows up in the forum.
function showForumEqHoverPreview(region, clientX, clientY) {
  const preview = document.getElementById('forumEqHoverPreview');
  if (!preview) return;

  preview.textContent = region.display ? `$$${region.code}$$` : `$${region.code}$`;
  renderMathIn(preview);
  preview.classList.add('visible');

  requestAnimationFrame(() => {
    const rect = preview.getBoundingClientRect();
    let left = clientX - rect.width / 2;
    let top  = clientY - rect.height - 14;
    left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));
    if (top < 8) top = clientY + 18;
    preview.style.left = `${left}px`;
    preview.style.top  = `${top}px`;
  });
}

function hideForumEqHoverPreview() {
  const preview = document.getElementById('forumEqHoverPreview');
  if (preview) preview.classList.remove('visible');
  forumHoverRegionIdx = null;
}

function onForumBodyMouseMove(e) {
  const mirror    = document.getElementById('forumBodyMirror');
  const bodyInput = document.getElementById('forumBodyInput');
  if (!mirror || !bodyInput || forumBodyRegions.length === 0) return;

  let hit = null;
  const spans = mirror.querySelectorAll('.forum-eq-region');
  for (const span of spans) {
    for (const r of span.getClientRects()) {
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        hit = parseInt(span.dataset.regionIdx, 10);
        break;
      }
    }
    if (hit !== null) break;
  }

  if (hit !== null) {
    bodyInput.style.cursor = 'help';
    forumRealMouseOverIdx = hit;
    if (hit !== forumHoverRegionIdx) {
      forumHoverRegionIdx = hit;
      showForumEqHoverPreview(forumBodyRegions[hit], e.clientX, e.clientY);
    }
  } else {
    bodyInput.style.cursor = '';
    forumRealMouseOverIdx = null;
    if (forumHoverRegionIdx !== null) hideForumEqHoverPreview();
  }
}

// Discoverability aid: the hover-preview feature is easy to never stumble
// onto by accident, so every time an edit leaves the caret inside a
// completed $...$/$$...$$ region, flash that region's preview for 2 seconds
// even without the mouse touching it — same preview, just triggered by
// typing instead of hovering. If the mouse genuinely is hovering the region
// when the 2s is up, this defers to that instead of hiding it out from
// under someone actively looking at it.
function maybeAutoShowForumEqPreview() {
  const mirror = document.getElementById('forumBodyMirror');
  const bodyInput = document.getElementById('forumBodyInput');
  if (!mirror || !bodyInput || forumBodyRegions.length === 0) return;

  const caret = bodyInput.selectionStart;
  const idx = forumBodyRegions.findIndex(r => caret >= r.start && caret <= r.end);
  if (idx === -1) return;

  const span = mirror.querySelector(`.forum-eq-region[data-region-idx="${idx}"]`);
  if (!span) return;
  const rect = span.getBoundingClientRect();

  forumHoverRegionIdx = idx;
  showForumEqHoverPreview(forumBodyRegions[idx], rect.left + rect.width / 2, rect.top);

  clearTimeout(forumAutoPreviewTimer);
  forumAutoPreviewTimer = setTimeout(() => {
    if (forumRealMouseOverIdx !== idx) hideForumEqHoverPreview();
  }, 2000);
}

function initForumBodyHoverPreview() {
  const bodyInput = document.getElementById('forumBodyInput');
  const mirror    = document.getElementById('forumBodyMirror');
  if (!bodyInput || !mirror) return;

  bodyInput.addEventListener('input', () => {
    rebuildForumBodyMirror();
    maybeAutoShowForumEqPreview();
    updateForumMentionState();
  });
  bodyInput.addEventListener('keydown', onForumBodyKeydown);
  bodyInput.addEventListener('scroll', () => { mirror.scrollTop = bodyInput.scrollTop; });
  bodyInput.addEventListener('mousemove', onForumBodyMouseMove);
  bodyInput.addEventListener('mouseleave', () => {
    bodyInput.style.cursor = '';
    forumRealMouseOverIdx = null;
    hideForumEqHoverPreview();
  });

  rebuildForumBodyMirror();
}
