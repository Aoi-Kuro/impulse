// ── App offer on Home ────────────────────────────────────────────────────────
// Now and then someone using the site in a browser tab opens Home to find a
// card in place of the empty Add scenario slots offering the app, with an
// install button (arrow) and a cross to say no:
// - Windows (any browser, once the app has a Store ID): the Windows app,
//   from Microsoft Store, never the web app. Store opens the Store app at
//   the listing; .exe leads to the Download page (the .exe, with the
//   Defender warning first).
// - Elsewhere, where the browser can install the site right away (Chrome and
//   Edge fire beforeinstallprompt: computers, Android): the web app.
//   Install opens the browser's own Install dialog.
// Nothing else gets it (Safari, Firefox off Windows, iPhone), nor anyone
// already in the app or with it on this device (html.app-installed, see the
// script under the top bar in html/page/top-bar.html).
//
// When: at least 24 h after this device first opened the site, at most once
// a week and twice in all, never again once they install. Only for
// signed-in users. The rules every Home offer shares (one per load, 3 h
// apart, Home only, never in Safe Exam Browser) are in js/home/home-offers.js.
(function () {
  const H = window.HomeOffers;
  if (!H) return;
  const NAME = 'app';
  const OFFER_KEY = STORAGE_PREFIX + '-app-offer';
  const MAX_SHOWS = 2;
  const PROMPT_WAIT = 15000;   // how long after load a late install prompt may still bring it
  const app = typeof APP_NAME === 'string' ? APP_NAME : 'Impulse';
  const storeId = typeof MS_STORE_ID === 'string' ? MS_STORE_ID : '';

  // Testing: ?appoffer=store or ?appoffer=web, see HomeOffers.forced.
  const forcedKind = H.forced('appoffer');
  const forced = forcedKind !== null;

  const windows = (() => {
    try {
      const p = navigator.userAgentData && navigator.userAgentData.platform;
      return p ? p === 'Windows' : /Windows NT/.test(navigator.userAgent);
    } catch (e) { return false; }
  })();

  // The browser's install prompt, kept for the button. Kept (default
  // prevented) on every page, so Android's own mini bar doesn't pop up on
  // top of the card.
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    if (waiting) show();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    save({ done: true });
    end();
  });

  const record = () => H.readRecord(OFFER_KEY);
  function save(patch) {
    try { localStorage.setItem(OFFER_KEY, JSON.stringify(Object.assign(record(), patch))); } catch (e) { /* nothing kept */ }
  }

  const installed = () => document.documentElement.classList.contains('app-installed') || !!window.__impulseApp;

  // 'store', 'web' or '' (nothing to offer here).
  function kind() {
    if (forced) return forcedKind === 'web' || forcedKind === 'store' ? forcedKind : (windows && storeId ? 'store' : 'web');
    if (windows) return storeId ? 'store' : '';
    return installPrompt ? 'web' : '';
  }

  function due() {
    const r = record();
    const now = Date.now();
    return !r.done && !installed() && H.signedIn() &&
      now - H.firstSeen >= H.DAY &&
      (r.count || 0) < MAX_SHOWS &&
      now - (r.last || 0) >= 7 * H.DAY &&
      H.open();
  }

  let offer = null;     // { card, kind, stop }
  let waiting = false;  // loaded, and the install prompt may still come

  function show() {
    if (offer) return;
    // Never inside the app (or with it on this device) nor in Safe Exam
    // Browser, test mode included: the same marks that hide Download in
    // the top bar.
    if (installed() || document.documentElement.classList.contains('lockdown')) return;
    if (forced ? !H.onHome() : !due()) return;
    const k = kind();
    if (!k) return;
    waiting = false;
    const card = document.createElement('div');
    card.className = 'app-offer';
    card.dataset.kind = k;
    const store = k === 'store';
    const title = store ? `${app} for Windows` : `${app} as an app`;
    // Narrow screens are short of room beside the buttons: shorter words
    // there (a narrow Windows window has two buttons to fit).
    const name = store ? `<span class="ao-wide">${title}</span><span class="ao-narrow">Windows app</span>` : title;
    const sub = store ? '<span class="ao-wide">Microsoft Store | works offline</span><span class="ao-narrow">Microsoft Store</span>'
      : '<span class="ao-wide">Its own window | works offline</span><span class="ao-narrow">Works offline</span>';
    const yes = store ? 'Get it from Microsoft Store' : `Install ${app}`;
    // Store: the Store's own icon, and the button is a link straight into
    // the Store app at the listing (Windows hands ms-windows-store: links to
    // it; the browser may ask once). Web app: the site's icon, and the
    // button opens the browser's Install dialog in the same click.
    const icon = store ? '/downloads/ms-store-icon.svg' : '/favicon/favicon.svg';
    // Store: a second, quieter way, the .exe installer. Never downloaded
    // from here: it leads to the Download page's Windows tab, which warns
    // about the Defender (SmartScreen) screen before the download.
    const yesTag = store
      ? `<a class="to-btn ao-alt" href="/downloads#windows" title="The .exe installer, on the Download page (read the Windows warning first)">${H.icons.install}<span>.exe</span></a>
         <a class="to-btn to-yes ao-get" href="ms-windows-store://pdp/?ProductId=${encodeURIComponent(storeId)}" aria-label="${yes}" title="${yes}">${H.icons.install}<span>Store</span></a>`
      : `<button type="button" class="to-btn to-yes ao-get" aria-label="${yes}" title="${yes}">${H.icons.install}<span>Install</span></button>`;
    card.setAttribute('aria-label', title);
    card.innerHTML = `
      <div class="hs-run to-text">
        <img class="ao-icon" src="${icon}" alt="" width="30" height="30">
        <span class="hs-text"><span class="hs-name">${name}</span><span class="hs-sub">${sub}</span></span>
      </div>
      ${yesTag}
      <button type="button" class="to-btn to-no" aria-label="No, thanks" title="No, thanks">${H.icons.cross}</button>`;
    if (!H.claim(NAME, forced)) return;
    if (!H.place(card)) { H.release(NAME); return; }
    if (!forced) { const r = record(); save({ count: (r.count || 0) + 1, last: Date.now() }); }

    // Leaving Home ends it, and so does the card being drawn over (the
    // slots redrawn after a sync).
    const stopWatch = H.onLeaveHome(() => end());
    const gone = new MutationObserver(() => { if (offer && !offer.card.isConnected) end(); });
    gone.observe(card.parentNode, { childList: true });
    offer = { card, kind: k, stop: () => { stopWatch(); gone.disconnect(); } };

    const yesEl = card.querySelector('.to-yes');
    yesEl.addEventListener('click', () => take(k));
    // The name and line act as the button too.
    card.querySelector('.to-text').addEventListener('click', () => yesEl.click());
    card.querySelector('.to-no').addEventListener('click', () => end());
  }

  async function take(k) {
    if (k === 'store') {
      // The link itself opens the Store; the card goes once it has.
      if (!forced) save({ done: true });
      setTimeout(end, 400);
      return;
    }
    const p = installPrompt;
    if (!p) { end(); return; }   // only in a forced test: nothing to open
    installPrompt = null;   // a prompt shows once
    try {
      p.prompt();
      const choice = await p.userChoice;
      if (choice && choice.outcome === 'accepted' && !forced) save({ done: true });
    } catch (e) { /* the browser said no: nothing more to do */ }
    end();
  }

  function end() {
    if (!offer) return;
    const o = offer;
    offer = null;
    o.stop();
    H.release(NAME);
    H.restoreSlots(o.card);
  }
  window.endAppOffer = end;

  H.ready.then(() => {
    waiting = true;
    show();
    setTimeout(() => { waiting = false; }, PROMPT_WAIT);
  });
})();
