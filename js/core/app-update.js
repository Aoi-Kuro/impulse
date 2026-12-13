// ── Desktop app updates ──────────────────────────────────────────────────────
// Only inside the Windows app (impulse-desktop; window.__impulseApp). The
// app says its version and how it was installed (appVersion, channel:
// "store" or "exe"); site-version.json says the newest of each:
//
//   "app": { "exe": "1.0.1", "store": "1.0.0" }
//
// An app older than its channel's entry is locked behind the update screen
// until it is updated: nothing of the site can be used, but the window can
// still be moved, minimised and closed.
//   exe    Download update → the installer goes to Downloads (the app's own
//          download handling), then Run installer | Show in folder. The
//          installer asks to close the app, then puts the new version in its place.
//   store  Update in Microsoft Store: a Store app may only update through
//          the Store. Raise "store" only once the Store has the new version
//          live, or Store users get locked with nothing to update to.
// Apps from before this check say no version: they are 1.0.0 from the site.
// Checked on load, every 15 minutes, and when the window comes back.
(function () {
  const api = window.__impulseApp;
  if (!api) return;

  const placeholder = (v) => typeof v !== 'string' || !v || v.startsWith('__');
  const mine = placeholder(api.appVersion) ? '1.0.0' : api.appVersion;
  const channel = api.channel === 'store' ? 'store' : 'exe';
  const app = typeof APP_NAME === 'string' ? APP_NAME : 'The app';
  const storeId = typeof MS_STORE_ID === 'string' ? MS_STORE_ID : '';
  const exeName = `${app}-setup.exe`;
  const VERSION_RE = /^\d+(\.\d+){0,3}$/;

  function older(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x < y;
    }
    return false;
  }

  let shown = null;   // the overlay, once up
  let need = '';
  let waitingForDownload = false;
  let file = '';      // the downloaded installer's path
  let lastCheck = 0;

  async function check() {
    if (shown || Date.now() - lastCheck < 60 * 1000) return;
    lastCheck = Date.now();
    let data = null;
    try {
      const r = await fetch('site-version.json?app=' + Date.now(), { cache: 'no-store' });
      if (r.ok) data = await r.json();
    } catch (e) { return; } // offline: the app keeps working
    const latest = data && data.app && data.app[channel];
    if (typeof latest !== 'string' || !VERSION_RE.test(latest) || !older(mine, latest)) return;
    need = latest;
    show();
  }
  window.checkAppUpdate = check;

  // ── The finished download: the app reports every one (init.js
  // _downloaded); the installer's is taken here instead of the usual notice.
  const usual = api._downloaded;
  api._downloaded = (path, ok) => {
    const ours = waitingForDownload && (!ok || /-setup\.exe$/i.test(String(path || '')));
    if (!ours) { if (typeof usual === 'function') usual(path, ok); return; }
    waitingForDownload = false;
    if (ok && path) setState('done', path);
    else setState('failed');
  };
  const invoke = (cmd, args) => {
    try { return window.__TAURI_INTERNALS__.invoke(cmd, args); } catch (e) { return null; }
  };
  const openFile = (path) => (api.openDownload ? api.openDownload(path) : invoke('download_open', { path }));
  const showFile = (path) => (api.showDownload ? api.showDownload(path) : invoke('download_show', { path }));

  // ── The screen ──
  const CSS = `
    html.app-update-lock body { overflow: hidden !important; }
    html.app-update-lock #appWinCtl, html.app-update-lock #appDrag { z-index: 2147483001 !important; }
    #appUpdate {
      position: fixed; inset: 0; z-index: 2147483000;
      display: flex; align-items: center; justify-content: center; padding: 24px;
      background: color-mix(in srgb, var(--bg, #0b0b0c) 72%, transparent);
      -webkit-backdrop-filter: blur(14px) saturate(140%); backdrop-filter: blur(14px) saturate(140%);
      font-family: var(--sans, 'Inter', system-ui, sans-serif); color: var(--text, #f5f5f7);
      animation: auFade 0.35s ease both;
    }
    .au-card {
      width: min(440px, 100%); padding: 34px 32px 30px; border-radius: 26px; text-align: center;
      background: var(--surface, #161618); border: 1px solid color-mix(in srgb, var(--text, #fff) 10%, transparent);
      box-shadow: 0 30px 80px rgba(0, 0, 0, 0.35);
      animation: auRise 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) 0.05s both;
    }
    .au-logo { width: 64px; height: 64px; margin: 0 auto 18px; position: relative; }
    .au-logo img { width: 100%; height: 100%; display: block; animation: auFloat 3.2s ease-in-out infinite; }
    .au-logo::after {
      content: ''; position: absolute; left: 50%; bottom: -10px; width: 40px; height: 6px; margin-left: -20px; border-radius: 50%;
      background: color-mix(in srgb, var(--text, #fff) 16%, transparent); animation: auShadow 3.2s ease-in-out infinite;
    }
    .au-card h2 { margin: 0; font-family: var(--font-display, var(--sans)); font-size: 24px; font-weight: 600; letter-spacing: -0.01em; }
    .au-text { margin: 10px 0 0; font-size: 15px; line-height: 1.55; color: var(--muted, #8e8e93); }
    .au-ver { display: inline-flex; align-items: center; gap: 8px; margin-top: 16px; padding: 6px 12px; border-radius: 980px;
      background: color-mix(in srgb, var(--text, #fff) 7%, transparent); font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; }
    .au-ver s { opacity: 0.55; }
    .au-ver b { color: var(--accent, #2997ff); font-weight: 600; }
    .au-stage { margin-top: 24px; min-height: 96px; display: grid; }
    .au-step { grid-area: 1 / 1; display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .au-step[hidden] { display: none; }
    .au-step.in { animation: auStep 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
    .au-btn {
      height: 46px; padding: 0 24px; border: 0; border-radius: 980px; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      background: var(--rd-btn, #0071e3); color: var(--rd-on-btn, #fff); font: 500 15px var(--sans, system-ui);
      transition: transform 0.15s, filter 0.15s;
    }
    .au-btn:hover { filter: brightness(1.08); }
    .au-btn:active { transform: scale(0.97); }
    .au-btn.quiet { background: color-mix(in srgb, var(--text, #fff) 8%, transparent); color: var(--text, #f5f5f7); }
    .au-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .au-btn img { width: 20px; height: 20px; margin-left: -4px; }
    .au-row { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
    .au-note { font-size: 13px; line-height: 1.5; color: var(--muted, #8e8e93); max-width: 340px; }
    .au-bar { width: 100%; max-width: 300px; height: 6px; border-radius: 3px; overflow: hidden; background: color-mix(in srgb, var(--text, #fff) 9%, transparent); position: relative; }
    .au-bar i { position: absolute; top: 0; bottom: 0; width: 40%; border-radius: 3px; background: var(--accent, #2997ff); animation: auSlide 1.2s ease-in-out infinite; }
    .au-file { font-size: 14px; }
    .au-file b { font-weight: 600; }
    .au-check { width: 44px; height: 44px; }
    .au-check circle { fill: color-mix(in srgb, var(--rd-good, #34c759) 16%, transparent); transform-origin: center; animation: auPop 0.45s cubic-bezier(0.3, 1.5, 0.5, 1) both; }
    .au-check path { fill: none; stroke: var(--rd-good, #34c759); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round;
      stroke-dasharray: 24; stroke-dashoffset: 24; animation: auDraw 0.4s ease 0.25s forwards; }
    @keyframes auFade { from { opacity: 0; } }
    @keyframes auRise { from { opacity: 0; transform: translateY(18px) scale(0.97); } }
    @keyframes auStep { from { opacity: 0; transform: translateY(8px); } }
    @keyframes auFloat { 0%, 100% { transform: translateY(0) rotate(0); } 50% { transform: translateY(-7px) rotate(-4deg); } }
    @keyframes auShadow { 0%, 100% { transform: scaleX(1); opacity: 1; } 50% { transform: scaleX(0.75); opacity: 0.6; } }
    @keyframes auSlide { from { left: -40%; } to { left: 100%; } }
    @keyframes auPop { from { transform: scale(0.4); opacity: 0; } }
    @keyframes auDraw { to { stroke-dashoffset: 0; } }
    @media (prefers-reduced-motion: reduce) {
      #appUpdate, #appUpdate * { animation-duration: 0.01s !important; animation-iteration-count: 1 !important; }
      .au-check path { stroke-dashoffset: 0; }
    }
  `;
  const ICON = {
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
    run: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8Z"/></svg>',
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
    retry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>',
  };

  function show() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    document.documentElement.classList.add('app-update-lock');

    const store = channel === 'store';
    const el = document.createElement('div');
    el.id = 'appUpdate';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'auTitle');
    el.innerHTML = `
      <div class="au-card">
        <div class="au-logo"><img src="favicon/favicon.svg" alt=""></div>
        <h2 id="auTitle">Time to update</h2>
        <p class="au-text">A new version of ${app} is out. This one can’t go on until it’s updated.</p>
        <span class="au-ver"><s>${mine}</s><span aria-hidden="true">→</span><b>${need}</b></span>
        <div class="au-stage" aria-live="polite">
          <div class="au-step" data-step="ready">
            ${store
              ? `<button type="button" class="au-btn" data-act="store"><img src="downloads/ms-store-icon.svg" alt="">Update in Microsoft Store</button>
                 <span class="au-note">Then open ${app} again.</span>`
              : `<button type="button" class="au-btn" data-act="download">${ICON.down}Download update</button>
                 <span class="au-note">About 2 MB. It goes to your Downloads folder.</span>`}
          </div>
          <div class="au-step" data-step="loading" hidden>
            <span class="au-file">Downloading <b>${exeName}</b></span>
            <div class="au-bar"><i></i></div>
          </div>
          <div class="au-step" data-step="done" hidden>
            <svg class="au-check" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="22"/><path d="m14 22.5 5.5 5.5L30 17"/></svg>
            <span class="au-file">Saved to <b>Downloads</b>: <b class="au-name"></b></span>
            <div class="au-row">
              <button type="button" class="au-btn" data-act="run">${ICON.run}Run installer</button>
              <button type="button" class="au-btn quiet" data-act="folder">${ICON.folder}Show in folder</button>
            </div>
            <span class="au-note">The installer asks to close ${app}, then puts the new version in its place.</span>
          </div>
          <div class="au-step" data-step="failed" hidden>
            <span class="au-file">The download didn’t finish.</span>
            <button type="button" class="au-btn" data-act="download">${ICON.retry}Try again</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(el);
    shown = el;

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'download') {
        setState('loading');
        waitingForDownload = true;
        const a = document.createElement('a');
        a.href = 'downloads/' + exeName + '?v=' + encodeURIComponent(need);
        a.download = exeName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else if (act === 'run' && file) openFile(file);
      else if (act === 'folder' && file) showFile(file);
      else if (act === 'store' && storeId) {
        // The app hands ms-windows-store: links to Windows (main.rs).
        const a = document.createElement('a');
        a.href = 'ms-windows-store://pdp/?ProductId=' + storeId;
        a.click();
      }
    });
    // Keyboard focus stays on the screen.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const f = [...el.querySelectorAll('.au-step:not([hidden]) button')];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1) + f.length) % f.length].focus();
    });
    setTimeout(() => { const b = el.querySelector('[data-step="ready"] button'); if (b) b.focus(); }, 400);
  }

  function setState(step, path) {
    if (!shown) return;
    if (path) {
      file = path;
      shown.querySelector('.au-name').textContent = String(path).split(/[\\/]/).pop();
    }
    shown.querySelectorAll('.au-step').forEach((s) => {
      const on = s.dataset.step === step;
      s.hidden = !on;
      s.classList.toggle('in', on);
    });
    const b = shown.querySelector(`[data-step="${step}"] button`);
    if (b) b.focus();
  }

  const start = () => {
    check();
    setInterval(check, 15 * 60 * 1000);
    addEventListener('focus', check);
    addEventListener('online', check);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
