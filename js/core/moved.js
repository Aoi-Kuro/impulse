// ── We moved ─────────────────────────────────────────────────────────────────
// The old addresses (display.formerHosts in js/core/course-config.js) send
// every visitor to the same page here with ?moved=1 added: a redirect alone
// doesn't say where somebody came from. They get the window in
// html/windows/moved.html; the mark is taken off the address at once, so a
// reload or a copied link doesn't show it again. The redirects themselves are
// in tools/old-address/.
(function () {
  const params = new URLSearchParams(location.search);
  if (!params.has('moved')) return;
  params.delete('moved');
  const rest = params.toString();
  try { history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch (e) { /* ignore */ }

  const backdrop = document.getElementById('movedBackdrop');
  // Safe Exam Browser: nothing to bookmark there.
  if (!backdrop || document.documentElement.classList.contains('lockdown')) return;

  const label = document.getElementById('movedCopyLabel');
  const copyBtn = document.getElementById('movedCopyBtn');
  document.getElementById('movedFrom').textContent = (_display.formerHosts || [])[0] || '';
  let before = null;
  let copied = 0;

  function open() {
    before = document.activeElement;
    backdrop.classList.add('visible');
    copyBtn.focus({ preventScroll: true });
    document.addEventListener('keydown', onKey, true);
  }
  function close() {
    if (!backdrop.classList.contains('visible')) return;
    backdrop.classList.remove('visible');
    document.removeEventListener('keydown', onKey, true);
    if (before && before.focus) before.focus({ preventScroll: true });
  }
  // Esc closes it; Tab stays between its buttons.
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const buttons = [...backdrop.querySelectorAll('button')];
    const next = buttons.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1);
    e.preventDefault();
    buttons[(next + buttons.length) % buttons.length].focus();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(_display.siteUrl);
    } catch (e) {
      // No clipboard (refused): select the address, ready for Ctrl+C.
      getSelection().selectAllChildren(document.getElementById('movedTo'));
      return;
    }
    clearTimeout(copied);
    backdrop.classList.add('copied');
    label.textContent = 'Copied';
    copied = setTimeout(() => { backdrop.classList.remove('copied'); label.textContent = 'Copy'; }, 1800);
  }
  window.closeMoved = close;
  window.copyMovedAddress = copy;

  // Once the late scripts are in, so they don't make the animation stutter;
  // on a slow connection, after 4 seconds anyway.
  let opened = false;
  const start = () => { if (!opened) { opened = true; setTimeout(open, 350); } };
  window.addEventListener('tier2-loaded', start, { once: true });
  setTimeout(start, 4000);
})();
