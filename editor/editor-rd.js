/* Editor redesign: the parts of the new look that need script.
   Loaded after editor.js. Nothing here saves or publishes; it only drives
   the top bar, the Settings window, the tabs over the two columns, the
   problem search, the holiday drawing on the key window, the new-version
   window and the calm start. editor.js keeps every old element id, so its
   own logic is untouched. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const P = STORAGE_PREFIX;
  const reduced = () => document.documentElement.classList.contains('settings-reduce-motion') ||
    (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ── Calm start ── The page shows once the fonts are in and editor.js
     says the first screen is built (the key window or the first problem). */
  let shown = false;
  window.edxReady = function () {
    if (shown) return;
    shown = true;
    const fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).then(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const root = document.documentElement;
        root.classList.add('edx-boot-in');
        setTimeout(() => root.classList.remove('edx-boot', 'edx-boot-in'), 700);
      }));
    });
  };

  if (window.__edxReadyAsked) window.edxReady();

  // The problem title eases in when another problem opens.
  (function titleSwap() {
    const k = $('edProbKey');
    if (!k) return;
    new MutationObserver(() => {
      k.classList.remove('edx-swap'); void k.offsetWidth; k.classList.add('edx-swap');
    }).observe(k, { childList: true, characterData: true, subtree: true });
  })();

  /* ── Brand: the course's name, code and cube colours ── */
  try {
    const d = (typeof _active !== 'undefined' && _active.display) || {};
    if (d.brandName) $('edxBrand').textContent = d.brandName;
    if (d.courseCode) $('edxCourse').textContent = d.courseCode.replace(/^([A-Z]+)(\d)/, '$1 $2');
    if (d.brandName) document.querySelectorAll('.edx-phone-brand .edx-wordmark').forEach((w) => { w.textContent = d.brandName; });
    document.querySelectorAll('.edx-cube').forEach((cube) => {
      if (d.cubeTop) cube.style.setProperty('--cube-top', d.cubeTop);
      if (d.cubeSide) cube.style.setProperty('--cube-side', d.cubeSide);
    });
  } catch (e) { /* defaults stay */ }

  /* ── Phone screen ── (index.html #edxPhone) The class is first set in
     <head>; here it follows the screen when it turns or resizes, and the
     link, Copy and Share are wired up. */
  (function phoneScreen() {
    const root = document.documentElement;
    const box = $('edxPhone');
    if (!box) return;
    try {
      const mq = matchMedia('(max-width: 760px), (max-height: 500px) and (pointer: coarse)');
      const sync = () => root.classList.toggle('edx-phone', mq.matches);
      if (mq.addEventListener) mq.addEventListener('change', sync); else mq.addListener(sync);
    } catch (e) { /* the <head> guess stays */ }
    const url = () => location.origin + '/editor/' + location.hash;
    const urlEl = $('edxPhoneUrl');
    const paint = () => { if (urlEl) urlEl.textContent = url().replace(/^https?:\/\//, ''); };
    paint();
    window.addEventListener('hashchange', paint);
    const copy = $('edxPhoneCopy');
    let undo = 0;
    if (copy) copy.addEventListener('click', () => {
      const done = () => {
        copy.classList.add('done'); copy.firstElementChild.textContent = 'Copied';
        clearTimeout(undo);
        undo = setTimeout(() => { copy.classList.remove('done'); copy.firstElementChild.textContent = 'Copy'; }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url()).then(done, () => {});
    });
    const share = $('edxPhoneShare');
    if (share && navigator.share) {
      share.hidden = false;
      share.addEventListener('click', () => {
        const d = (typeof _active !== 'undefined' && _active.display) || {};
        navigator.share({ title: (d.brandName || 'Impulse') + ' editor', url: url() }).catch(() => {});
      });
    }
  })();

  /* ── Holiday drawing on the key window (js/home/holiday-art.js) ── */
  (function holiday() {
    const box = $('edxHoliday');
    const key = window.holidayArt && window.holidayArt.today && window.holidayArt.today();
    if (!box || !key) return;
    fetch('images/holidays/' + key + '.svg')
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((svg) => {
        if (!svg.trim().startsWith('<svg')) return;
        box.innerHTML = svg;
        requestAnimationFrame(() => box.classList.add('on'));
      })
      .catch(() => { /* offline: no drawing */ });
  })();

  /* ── Tabs over the two columns ── left: Figure | Captions | Solution,
     right: Figure | Solution | Both. Remembered for every problem. */
  function wireTabs(host, attr, key, fallback) {
    const tabs = [...host.querySelectorAll(':scope > .edx-tabs > .edx-tab')];
    const pick = (v, animate) => {
      if (!tabs.some((t) => t.dataset[attr] === v)) v = fallback;
      host.dataset[attr] = v;
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset[attr] === v)));
      try { localStorage.setItem(key, v); } catch (e) { /* ignore */ }
      if (animate && window.rdFadeIn) {
        host.querySelectorAll(':scope > [data-pane]').forEach((p) => { if (p.offsetParent) window.rdFadeIn(p); });
      }
      // A figure that compiled while its pane was hidden couldn't be
      // measured: a resize makes editor.js fit it again.
      window.dispatchEvent(new Event('resize'));
    };
    tabs.forEach((t) => t.addEventListener('click', () => pick(t.dataset[attr], true)));
    let saved = null;
    try { saved = localStorage.getItem(key); } catch (e) { /* ignore */ }
    pick(saved || fallback, false);
  }
  wireTabs($('edLeft'), 'tab', P + '-editor-tab', 'figure');
  wireTabs($('edRight'), 'view', P + '-editor-view', 'both');

  /* ── Problem search ── matches the position (#3), the problem id and the key. */
  (function search() {
    const input = $('edxSearch'), list = $('edList');
    if (!input || !list) return;
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
    // Each problem's own words too: its text without tags, TeX commands and $.
    let texts = null;
    const plain = (t) => norm(String(t || '').replace(/<[^>]*>/g, ' ').replace(/\\[a-zA-Z]+/g, ' ').replace(/[${}^_\\]/g, ''));
    function textOf(key) {
      if (!texts && window.edxProblems) {
        texts = new Map();
        window.edxProblems.forEach((p) => texts.set(p.key, plain(p.text) + ' ' + norm(p.answer) + ' ' + norm(p.units)));
      }
      return (texts && texts.get(key)) || '';
    }
    function apply() {
      const q = norm(input.value);
      list.classList.toggle('edx-searching', !!q);
      const hitQuiz = new Set();
      list.querySelectorAll('.ed-item').forEach((it) => {
        const hay = norm(it.dataset.key + ' ' + it.textContent + ' p' + it.dataset.quiz) + ' ' + textOf(it.dataset.key);
        const hit = !!q && hay.includes(q);
        it.classList.toggle('edx-hit', hit);
        if (hit) hitQuiz.add(it.dataset.quiz);
      });
      list.querySelectorAll('.ed-group').forEach((g) => g.classList.toggle('edx-hit', hitQuiz.has(g.dataset.quiz)));
    }
    input.addEventListener('input', apply);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { input.value = ''; apply(); }
      if (e.key === 'Enter') { const first = list.querySelector('.ed-item.edx-hit'); if (first) first.click(); }
    });
    new MutationObserver(() => { if (input.value) apply(); }).observe(list, { childList: true });
  })();

  /* ── Top bar: Problems is current unless the manual is open ── */
  (function nav() {
    const man = $('edManual'), probs = $('edxNavProblems'), manBtn = $('edManualBtn');
    const sync = () => {
      const open = man && !man.hidden;
      probs.setAttribute('aria-current', open ? 'false' : 'page');
      manBtn.setAttribute('aria-current', open ? 'page' : 'false');
    };
    if (man) new MutationObserver(sync).observe(man, { attributes: true, attributeFilter: ['hidden'] });
    probs.addEventListener('click', () => {
      if (man && !man.hidden) { const c = $('edManualClose'); if (c) c.click(); }
      const s = $('edxSearch');
      if (s && !document.body.classList.contains('sb-closed')) s.focus();
    });
    sync();
  })();

  /* ── Settings window ── Shares the site's settings in this browser:
     light/dark ('-theme'), Follow device and the display settings in
     flux_settings, the theme (js/core/themes.js). */
  const SETTINGS_KEY = 'flux_settings';
  function readDisplay() {
    try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); return (s && s.display) || {}; }
    catch (e) { return {}; }
  }
  function writeDisplay(k, v) {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') s = {};
    if (!s.display || typeof s.display !== 'object') s.display = {};
    s.display[k] = v;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
  }

  // Follow device (on unless turned off, as on the site).
  const deviceDark = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  const following = () => readDisplay().followDeviceTheme !== false;
  function followNow() {
    if (!following() || !deviceDark) return;
    setThemeMode(!deviceDark.matches);
  }
  if (deviceDark && deviceDark.addEventListener) deviceDark.addEventListener('change', () => { followNow(); paintMode(); });
  followNow();

  const modal = $('edxSettings');
  const modeSeg = $('edxMode');
  function paintMode() {
    const v = following() ? 'device' : (document.body.classList.contains('light') ? 'light' : 'dark');
    modeSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === v)));
  }
  modeSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const m = b.dataset.mode;
    writeDisplay('followDeviceTheme', m === 'device');
    if (m === 'device') followNow(); else setThemeMode(m === 'light');
    paintMode();
    paintThemes();
  });

  // Theme tiles, each in its own colours (read once, the first time).
  let palettes = null;
  function readPalettes() {
    const root = document.documentElement, body = document.body;
    const was = root.getAttribute('data-rd-theme') || 'default';
    const light = body.classList.contains('light');
    root.classList.add('edx-measuring');
    const out = {};
    (window.RD_THEMES || []).forEach((t) => {
      window.applyRdTheme(t.id);
      out[t.id] = {};
      [false, true].forEach((l) => {
        body.classList.toggle('light', l);
        const cs = getComputedStyle(body);
        const v = (n) => cs.getPropertyValue(n).trim();
        out[t.id][l ? 'light' : 'dark'] = { bg: v('--bg'), text: v('--text'), accent: v('--accent'), accent2: v('--accent2') };
      });
    });
    window.applyRdTheme(was);
    body.classList.toggle('light', light);
    root.classList.remove('edx-measuring');
    return out;
  }
  function paintThemes() {
    const box = $('edxThemes');
    if (!palettes) palettes = cachedPalettes() || readPalettes();
    const cur = typeof getColorTheme === 'function' ? getColorTheme() : 'default';
    const mode = document.body.classList.contains('light') ? 'light' : 'dark';
    if (!box.children.length) {
      (window.RD_THEMES || []).forEach((t) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'edx-theme';
        b.dataset.id = t.id;
        b.innerHTML = '<span class="edx-theme-dots"><i></i><i></i></span><span class="edx-theme-name"></span>';
        b.querySelector('.edx-theme-name').textContent = t.name;
        b.addEventListener('click', () => {
          if (typeof applyColorTheme === 'function') applyColorTheme(t.id, true);
          paintThemes();
        });
        box.appendChild(b);
      });
    }
    [...box.children].forEach((b) => {
      const p = palettes[b.dataset.id] && palettes[b.dataset.id][mode];
      if (p) {
        b.style.background = p.bg; b.style.color = p.text;
        const dots = b.querySelectorAll('i');
        dots[0].style.background = p.accent; dots[1].style.background = p.accent2;
      }
      b.setAttribute('aria-pressed', String(b.dataset.id === cur));
    });
  }

  const fontSel = $('edxFont');
  (window.UI_FONT_OPTIONS || []).forEach((f) => {
    const o = document.createElement('option');
    o.value = f.id; o.textContent = f.name;
    fontSel.appendChild(o);
  });
  fontSel.addEventListener('change', () => { writeDisplay('uiFont', fontSel.value); window.applyUiFont(fontSel.value); });

  const ccSel = $('edxCC');
  ccSel.addEventListener('change', () => {
    const v = ccSel.value;
    writeDisplay('colorCorrection', v);
    if (v === 'off') document.documentElement.removeAttribute('data-color-correction');
    else document.documentElement.setAttribute('data-color-correction', v);
  });

  function setSwitch(el, on) { el.setAttribute('aria-checked', String(!!on)); }
  const motion = $('edxMotion');
  motion.addEventListener('click', () => {
    const on = motion.getAttribute('aria-checked') !== 'true';
    writeDisplay('reduceMotion', on);
    document.documentElement.classList.toggle('settings-reduce-motion', on);
    setSwitch(motion, on);
  });

  // Wrap: the same switch as the ↩ Wrap buttons over the code boxes.
  const wrapSw = $('edxWrap');
  const wrapNow = () => $('edWrapTikz').getAttribute('aria-pressed') === 'true';
  wrapSw.addEventListener('click', () => { $('edWrapTikz').click(); setSwitch(wrapSw, wrapNow()); });

  /* ── Side menu hides itself ── Open and untouched for a minute (no
     pointer, wheel, key or focus in it), it slides away. Settings > Side
     menu turns this off. Not remembered as "closed": the next visit opens
     it as before. */
  const SB_AUTO = P + '-sb-autohide';
  const sbAutoOn = () => localStorage.getItem(SB_AUTO) !== '0';
  const sbAuto = $('edxSbAuto');
  const sidebarAutoHide = (function () {
    const sb = $('edSidebar');
    if (!sb) return { arm() {} };
    let timer = 0;
    const open = () => !document.body.classList.contains('sb-closed');
    const busy = () => sb.matches(':hover') || sb.contains(document.activeElement);
    function arm() {
      clearTimeout(timer);
      if (!sbAutoOn() || !open()) return;
      timer = setTimeout(function fire() {
        if (!sbAutoOn() || !open()) return;
        if (busy() || document.hidden) { timer = setTimeout(fire, 5000); return; }
        document.body.classList.add('sb-closed');
      }, 60000);
    }
    ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focusin', 'input'].forEach((ev) => sb.addEventListener(ev, arm, { passive: true }));
    let was = open();
    new MutationObserver(() => { const now = open(); if (now !== was) { was = now; arm(); } })
      .observe(document.body, { attributes: true, attributeFilter: ['class'] });
    arm();
    return { arm };
  })();
  if (sbAuto) sbAuto.addEventListener('click', () => {
    const on = !sbAutoOn();
    localStorage.setItem(SB_AUTO, on ? '1' : '0');
    setSwitch(sbAuto, on);
    sidebarAutoHide.arm();
  });

  function fillSettings() {
    const d = readDisplay();
    paintMode();
    paintThemes();
    fontSel.value = (window.UI_FONT_OPTIONS || []).some((f) => f.id === d.uiFont) ? d.uiFont : 'theme';
    ccSel.value = ['protan', 'deutan', 'tritan'].includes(d.colorCorrection) ? d.colorCorrection : 'off';
    setSwitch(motion, document.documentElement.classList.contains('settings-reduce-motion'));
    setSwitch(wrapSw, wrapNow());
    if (sbAuto) setSwitch(sbAuto, sbAutoOn());
  }

  let lastFocus = null;
  function openSettings() {
    fillSettings();
    lastFocus = document.activeElement;
    modal.hidden = false;
    modal.classList.remove('closing');
    $('edxSettingsBtn').setAttribute('aria-current', 'page');
    requestAnimationFrame(() => $('edxSetClose').focus());
  }
  function closeSettings() {
    if (modal.hidden || modal.classList.contains('closing')) return;
    $('edxSettingsBtn').setAttribute('aria-current', 'false');
    if (reduced()) { modal.hidden = true; return; }
    modal.classList.add('closing');
    setTimeout(() => { modal.hidden = true; modal.classList.remove('closing'); if (lastFocus) lastFocus.focus(); }, 180);
  }
  $('edxSettingsBtn').addEventListener('click', openSettings);
  $('edxSetClose').addEventListener('click', closeSettings);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) closeSettings(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeSettings(); });

  /* ── New version window ── Reload = the editor's own update (keeps drafts). */
  const banner = $('update-banner');
  $('edxUpdReload').addEventListener('click', () => {
    banner.classList.remove('visible');
    $('edVer').click();
  });
  $('edxUpdDismiss').addEventListener('click', () => {
    banner.dataset.dismissed = $('banner-new-version').textContent;
    banner.classList.remove('visible');
  });

  /* ── Check all: the report opens as a panel on the right ── a second
     tap of ✕ is editor.js's own close; Escape closes it too. */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !modal.hidden) return;
    const box = $('edCheck');
    const close = box && !box.hidden && box.querySelector('.ed-check-close');
    if (close) close.click();
  });

  /* ── Theme colours, read in a tiny hidden page ── Reading them in this
     page restyles all of it per theme (about 2 s before Colors opened).
     A blank frame with the same two stylesheets reads all six themes in
     both modes in a few ms; done once, when the page is idle. */
  function probeThemes() {
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.tabIndex = -1;
      f.style.cssText = 'position:fixed;left:-9999px;top:0;width:10px;height:10px;border:0;visibility:hidden';
      f.srcdoc = '<!doctype html><html><head><link rel="stylesheet" href="/editor/editor-rd.css"><link rel="stylesheet" href="/css/themes.css"></head><body></body></html>';
      f.addEventListener('load', () => {
        try {
          const d = f.contentDocument, root = d.documentElement, body = d.body;
          const read = () => {
            const cs = f.contentWindow.getComputedStyle(body);
            const v = (n) => cs.getPropertyValue(n).trim();
            return { bg: v('--bg'), surface: v('--surface'), text: v('--text'), accent: v('--accent'), accent2: v('--accent2'), border: v('--border') };
          };
          const out = (window.RD_THEMES || []).map((t) => {
            if (t.id === 'default') root.removeAttribute('data-rd-theme'); else root.setAttribute('data-rd-theme', t.id);
            const e = { id: t.id, name: t.name };
            body.classList.remove('light'); e.night = read();
            body.classList.add('light'); e.day = read();
            return e;
          });
          if (out.length && out[0].night.bg) window.edxThemeCache = out;
        } catch (e) { /* the slow way stays */ }
        f.remove();
        resolve(window.edxThemeCache || null);
      });
      document.body.appendChild(f);
    });
  }
  function cachedPalettes() {
    const c = window.edxThemeCache;
    if (!c) return null;
    const out = {};
    c.forEach((t) => { out[t.id] = { dark: t.night, light: t.day }; });
    return out;
  }
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
  idle(() => probeThemes());

  /* ── Code boxes grow with their text ── (TikZ, SVG, Solution), never
     shorter than a minimum, so the column scrolls instead of the box. */
  const GROW = { edTikz: 220, edSvg: 220, edSol: 280 };
  function grow(ta) {
    if (!ta.offsetParent) return;
    const min = GROW[ta.id] || 160;
    ta.style.height = 'auto';
    ta.style.height = Math.max(min, ta.scrollHeight + 2) + 'px';
  }
  Object.keys(GROW).forEach((id) => {
    const ta = $(id);
    if (!ta) return;
    const own = Object.getOwnPropertyDescriptor(ta, 'value');
    if (own && own.set) {
      Object.defineProperty(ta, 'value', {
        configurable: true,
        get() { return own.get.call(this); },
        set(v) { own.set.call(this, v); requestAnimationFrame(() => grow(ta)); },
      });
    }
    ['input', 'keyup', 'focus'].forEach((ev) => ta.addEventListener(ev, () => grow(ta)));
    // Folding a block changes the text height too.
    const wrap = ta.parentElement;
    if (wrap) wrap.addEventListener('mouseup', () => setTimeout(() => grow(ta), 30));
  });
  const growAll = () => Object.keys(GROW).forEach((id) => { const ta = $(id); if (ta) grow(ta); });
  window.addEventListener('resize', () => requestAnimationFrame(growAll));
  document.addEventListener('click', (e) => { if (e.target.closest('.edx-tab, .ed-segbtn, .ed-wrapbtn, #edxWrap, #edFigToggle')) requestAnimationFrame(growAll); });
  setTimeout(growAll, 0);

  /* ── TikZ | SVG: the same gliding pill as the other switches ──
     js/core/rd-motion.js glides on aria-checked; mirror aria-pressed into it. */
  document.querySelectorAll('.ed-seg').forEach((seg) => {
    seg.classList.add('rd-seg');
    const btns = [...seg.querySelectorAll('.ed-segbtn')];
    const mirror = () => btns.forEach((b) => {
      const v = b.getAttribute('aria-pressed') === 'true' ? 'true' : 'false';
      if (b.getAttribute('aria-checked') !== v) b.setAttribute('aria-checked', v);
    });
    mirror();
    new MutationObserver(mirror).observe(seg, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
  });

  /* ── Things that close fade out ── Floating panels (Editors, Reviews,
     History, Colors, sign out), the big windows, Full preview and the
     Check report are removed or hidden at once by editor.js. A copy takes
     their place for a moment and fades out, so nothing just vanishes. */
  const GHOST = '.ed-float, .ed-colorpop, .ed-lc-back, .ed-preview, .ed-check';
  function ghost(node, parent, next) {
    if (reduced() || !node.getBoundingClientRect) return;
    const g = node.cloneNode(true);
    g.removeAttribute('hidden');
    g.removeAttribute('id');
    g.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    g.classList.add('edx-ghost');
    g.setAttribute('aria-hidden', 'true');
    g.style.pointerEvents = 'none';
    g.style.animation = 'none';
    parent.insertBefore(g, next && next.parentNode === parent ? next : null);
    const slide = g.classList.contains('ed-check') ? 'translateX(24px)' : 'translateY(6px) scale(.98)';
    const a = g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: slide }], { duration: 180, easing: 'ease', fill: 'forwards' });
    a.finished.then(() => g.remove(), () => g.remove());
  }
  new MutationObserver((records) => {
    records.forEach((r) => {
      if (r.type === 'childList') {
        r.removedNodes.forEach((n) => {
          if (n.nodeType === 1 && !n.classList.contains('edx-ghost') && n.matches(GHOST) && !n.hidden) ghost(n, r.target, r.nextSibling);
        });
      } else if (r.type === 'attributes' && r.target.matches && r.target.matches(GHOST) && r.target.hidden && r.oldValue === null) {
        ghost(r.target, r.target.parentNode, r.target.nextSibling);
      }
    });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });

  /* ── Another problem, Hide figure: the columns fade in again ── */
  (function swaps() {
    const split = $('edSplit');
    let lastKey = $('edProbKey').textContent;
    new MutationObserver(() => {
      const k = $('edProbKey').textContent;
      if (k !== lastKey) { lastKey = k; if (window.rdFadeIn) window.rdFadeIn(split); requestAnimationFrame(growAll); }
    }).observe($('edProbKey'), { childList: true, characterData: true, subtree: true });
    let fig = document.body.classList.contains('fig-closed');
    new MutationObserver(() => {
      const now = document.body.classList.contains('fig-closed');
      if (now !== fig) { fig = now; if (window.rdFadeIn) window.rdFadeIn(split); requestAnimationFrame(growAll); }
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  })();
})();
