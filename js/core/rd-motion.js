// ── Motion helpers for the redesign ─────────────────────────────────────────
// rdSetHTML(el, html): the setup pages and Stats redraw their option buttons
// from a template on every pick. A fresh button has no "before", so its colour
// transition never ran and every pick snapped. When the new markup has the
// same shape (same number of children, same tags), the existing buttons are
// patched in place instead: classes and attributes change on the same
// element, so the CSS transitions play. Otherwise it falls back to innerHTML.
//
// Segmented controls (.rd-seg, .stats-seg, the Results | Review tabs) get a
// gliding pill: when the picked button changes, by rdSetHTML or by code that
// flips classes in place, a copy of the new button's background travels from
// the old button to the new one (like the Topics switch's .tp-switch-pill on
// Stats), then hands over to the button's own background. One observer sees
// every such change, so no caller has to ask for it. Nothing is left behind:
// the pill removes itself, and a redraw mid-glide drops it.

(function () {
  const SEG = '.rd-seg, .stats-seg, .rd-results-tablist';
  const GLIDE_MS = 260;

  function reduced() {
    return document.documentElement.classList.contains('settings-reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // "Picked", in any of the ways the controls say it.
  function isOn(attr, value) {
    if (attr === 'class') return /(^|\s)active(\s|$)/.test(value || '');
    return value === 'true';
  }

  function syncAttrs(from, to) {
    for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
    for (const a of [...from.attributes]) if (to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value);
  }

  function dropPills(seg) {
    seg.querySelectorAll(':scope > .rd-seg-pill').forEach((p) => p.remove());
  }

  // Hand over without the buttons' own background transition, or the picked
  // button would fade in under a pill that is already gone (a dip).
  function handOver(seg) {
    const btns = [...seg.children].filter((b) => b.tagName === 'BUTTON');
    btns.forEach((b) => { b.style.transition = 'none'; });
    seg.classList.remove('rd-seg-gliding');
    void seg.offsetWidth;
    btns.forEach((b) => { b.style.transition = ''; });
  }

  function glide(seg, fromBtn, toBtn) {
    if (reduced() || !seg.offsetWidth || !fromBtn.offsetWidth || !toBtn.offsetWidth) return;
    dropPills(seg);
    seg.classList.remove('rd-seg-gliding');
    // The picked look, not the first frame of its colour transition (which
    // is still the unpicked one).
    toBtn.style.transition = 'none';
    const cs = getComputedStyle(toBtn);
    const look = { background: cs.backgroundColor, boxShadow: cs.boxShadow, borderRadius: cs.borderRadius };
    toBtn.style.transition = '';
    if (look.background === 'rgba(0, 0, 0, 0)' || look.background === 'transparent') return;
    // offsetLeft/Top/Width are in the control's own (unzoomed) CSS px, the
    // same space the pill is positioned in, so zoom: 0.78 pages line up.
    if (getComputedStyle(seg).position === 'static') seg.style.position = 'relative';
    const pill = document.createElement('span');
    pill.className = 'rd-seg-pill';
    pill.setAttribute('aria-hidden', 'true');
    Object.assign(pill.style, {
      left: toBtn.offsetLeft + 'px', top: toBtn.offsetTop + 'px',
      width: toBtn.offsetWidth + 'px', height: toBtn.offsetHeight + 'px',
      background: look.background, boxShadow: look.boxShadow, borderRadius: look.borderRadius,
    });
    seg.prepend(pill);
    seg.classList.add('rd-seg-gliding');
    const dx = fromBtn.offsetLeft - toBtn.offsetLeft;
    const sx = fromBtn.offsetWidth / toBtn.offsetWidth;
    const anim = pill.animate(
      [{ transform: `translateX(${dx}px) scaleX(${sx})` }, { transform: 'none' }],
      { duration: GLIDE_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    const done = () => {
      if (!pill.isConnected) return;       // a newer glide took over
      pill.remove();
      handOver(seg);
    };
    anim.finished.then(done, done);
  }

  // Each batch of attribute changes: per control, the button that stopped
  // being picked and the one that started.
  // One window handing over to the next (Getting started -> nickname ->
  // PIN, and Back): each has its own backdrop, so the old one's fade-out
  // and the new one's fade-in crossed and the blur behind dipped for a
  // moment. When one closes and another opens in the same step, both
  // backdrops switch at once (the blur stays put) and only the new window
  // fades in.
  const SWAP_MS = 220;
  function modalSwap(closed, opened) {
    const all = closed.concat(opened);
    all.forEach((b) => { b.style.transition = 'none'; });
    requestAnimationFrame(() => requestAnimationFrame(() => all.forEach((b) => { b.style.transition = ''; })));
    if (reduced()) return;
    opened.forEach((b) => {
      const box = b.querySelector(':scope > .stats-modal-box');
      if (box && box.animate) {
        box.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
          { duration: SWAP_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    });
  }

  function onMutations(records) {
    const closed = [], opened = [];
    for (const r of records) {
      const b = r.target;
      if (r.attributeName !== 'class' || !b.classList || !b.classList.contains('stats-modal-backdrop')) continue;
      const was = /(^|\s)visible(\s|$)/.test(r.oldValue || '');
      const now = b.classList.contains('visible');
      if (was && !now && !closed.includes(b)) closed.push(b);
      if (!was && now && !opened.includes(b)) opened.push(b);
    }
    const swapOpened = opened.filter((b) => !closed.includes(b));
    const swapClosed = closed.filter((b) => !opened.includes(b));
    if (swapClosed.length && swapOpened.length) modalSwap(swapClosed, swapOpened);

    const moves = new Map();
    for (const r of records) {
      const btn = r.target;
      if (btn.tagName !== 'BUTTON' || !btn.parentElement || !btn.parentElement.matches(SEG)) continue;
      const was = isOn(r.attributeName, r.oldValue);
      const now = isOn(r.attributeName, btn.getAttribute(r.attributeName));
      if (was === now) continue;
      const m = moves.get(btn.parentElement) || {};
      if (was) m.from = m.from || btn; else m.to = btn;
      moves.set(btn.parentElement, m);
    }
    moves.forEach((m, seg) => { if (m.from && m.to && m.from !== m.to) glide(seg, m.from, m.to); });
  }

  if ('MutationObserver' in window && Element.prototype.animate) {
    const start = () => new MutationObserver(onMutations).observe(document.body, {
      subtree: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['class', 'aria-checked', 'aria-selected'],
    });
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }

  // A panel whose content was just swapped (a Settings tab, a Manual page)
  // fades in. Opacity only, so nothing fixed or sticky inside moves; the
  // reflow lets quick switches replay it.
  window.rdFadeIn = function (el) {
    if (!el || reduced()) return;
    el.classList.remove('rd-fade-in');
    void el.offsetWidth;
    el.classList.add('rd-fade-in');
    clearTimeout(el._rdFadeT);
    el._rdFadeT = setTimeout(() => el.classList.remove('rd-fade-in'), 400);
  };

  // rdReveal(el, show): a section that appears or goes away (Draw from on
  // Set #2 and later, the ML goals under the switch) opens and closes
  // instead of snapping: its height, padding, border and the parent's gap
  // grow from nothing while it fades in, so what is under it slides down;
  // closing runs the same backwards and then sets hidden. Only when the
  // page is showing: while it is hidden (built before it opens), and with
  // reduced motion, it just sets hidden. A toggle mid-way turns back from
  // where it is.
  const REVEAL_MS = 300;
  const BOX = ['height', 'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth', 'marginTop'];
  function parentGap(el) {
    const p = el.parentElement;
    if (!p) return 0;
    const cs = getComputedStyle(p);
    const column = (cs.display.includes('flex') && cs.flexDirection.startsWith('column')) || cs.display.includes('grid');
    if (!column) return 0;
    // No gap above the first child that shows.
    let prev = el.previousElementSibling;
    while (prev && (prev.hidden || getComputedStyle(prev).display === 'none')) prev = prev.previousElementSibling;
    return prev ? parseFloat(cs.rowGap) || 0 : 0;
  }
  function boxNow(el) {
    const cs = getComputedStyle(el);
    const o = { opacity: cs.opacity };
    BOX.forEach((k) => { o[k] = cs[k]; });
    return o;
  }
  function boxShut(el, open) {
    const o = { opacity: 0, marginTop: (parseFloat(open.marginTop) - parentGap(el)) + 'px' };
    BOX.forEach((k) => { if (k !== 'marginTop') o[k] = '0px'; });
    return o;
  }
  window.rdReveal = function (el, show) {
    if (!el) return;
    const running = el._rdReveal;
    if (!running && el.hidden === !show) return;
    if (running && running.show === show) return;
    const showing = el.parentElement && el.parentElement.getClientRects().length > 0;
    if (!showing || reduced() || !el.animate) {
      if (running) { running.anim.cancel(); el._rdReveal = null; }
      el.hidden = !show;
      return;
    }
    const from = running ? boxNow(el) : null;   // mid-way: from where it is
    if (running) { running.anim.cancel(); el._rdReveal = null; }
    el.hidden = false;
    const open = boxNow(el);
    const shut = boxShut(el, open);
    const frames = show ? [from || shut, open] : [from || open, shut];
    const anim = el.animate(frames, { duration: REVEAL_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: show ? 'none' : 'forwards' });
    el.style.overflow = 'hidden';
    el._rdReveal = { anim, show };
    anim.finished.then(() => {
      if (!el._rdReveal || el._rdReveal.anim !== anim) return;
      el._rdReveal = null;
      el.style.overflow = '';
      if (!show) { el.hidden = true; anim.cancel(); }
    }, () => {});
  };

  // rdResize(find, change): cards whose content a pick changes grow or shrink
  // to their new height, and what is under them slides along. find() lists
  // the cards and runs again after change(), which may build them anew. A
  // pick mid-way goes on from where the cards are.
  window.rdResize = function (find, change) {
    const height = (el) => (el && el.getClientRects().length ? parseFloat(getComputedStyle(el).height) || 0 : 0);
    const before = reduced() ? null : find().map(height);
    change();
    if (!before) return;
    const cards = find();
    cards.forEach((el) => { if (el && el._rdResize) el._rdResize.cancel(); });
    const after = cards.map(height);
    cards.forEach((el, i) => {
      if (!before[i] || !after[i] || Math.abs(before[i] - after[i]) < 1) return;
      const anim = el.animate([{ height: before[i] + 'px' }, { height: after[i] + 'px' }],
        { duration: REVEAL_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      el.style.overflow = 'hidden';
      el._rdResize = anim;
      const done = () => { if (el._rdResize === anim) { el._rdResize = null; el.style.overflow = ''; } };
      anim.finished.then(done, done);
    });
  };

  // While work() runs, the pressed button shows a spinner in place of its
  // label and can't be pressed again. This is how every window says "wait":
  // no status text next to it. The label is for screen readers.
  window.rdBusy = async function (btn, label, work) {
    if (!btn) return work();
    if (btn.classList.contains('rd-busy')) return undefined;
    const hadFocus = document.activeElement === btn;
    btn.classList.add('rd-busy');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.setAttribute('aria-label', label);
    try {
      return await work();
    } finally {
      btn.classList.remove('rd-busy');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.removeAttribute('aria-label');
      if (hadFocus && document.activeElement === document.body) btn.focus({ preventScroll: true });
    }
  };

  window.rdSetHTML = function (el, html) {
    if (!el) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const next = [...tpl.content.children];
    dropPills(el);
    if (el.classList.contains('rd-seg-gliding')) handOver(el);
    const cur = [...el.children];
    const onlyElements = [...tpl.content.childNodes].every((n) => n.nodeType === 1 || (n.nodeType === 3 && !n.textContent.trim()));
    const same = onlyElements && cur.length === next.length && cur.length > 0 &&
      cur.every((c, i) => c.tagName === next[i].tagName);
    if (!same) { el.innerHTML = html; return; }
    cur.forEach((c, i) => {
      syncAttrs(next[i], c);
      if (c.innerHTML !== next[i].innerHTML) c.innerHTML = next[i].innerHTML;
    });
  };
})();
