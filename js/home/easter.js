/* ═══════════════════════════════════════════════════════════════════
   easter.js  ·  Pi Hour & Pi Day
   ───────────────────────────────────────────────────────────────────
   Pi Hour: the clock reads 3:14 (AM or PM), any day. Pi Day: March 14.
   Checked every few seconds, so it also fires while Home's clock ticks
   over to 3:14, not only on a page load. Each one shows once: a Pi Hour
   once per 3:14, Pi Day once that day. Never during a running practice
   exam or in lockdown, and only while the page is visible.

   The look (user 2026-12-05, the redesign): the page's own colours and
   light or dark (CSS variables, so it follows the theme and Follow
   device), a large π in the maths font with digits of π drifting behind,
   and the site's floating card under it. A tap or Esc closes it; it goes
   by itself after about 7 s. Console preview: playPiEasterEgg('hour' |
   'day').
   ─────────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  const SEEN_KEY = (typeof STORAGE_PREFIX === 'string' ? STORAGE_PREFIX : 'flux') + '_pi_seen';
  const PI = '31415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679';

  function due () {
    const now = new Date();
    const date = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    if ((now.getHours() === 3 || now.getHours() === 15) && now.getMinutes() === 14) {
      return { kind: 'hour', id: `${date} ${now.getHours()}:14` };
    }
    if (now.getMonth() === 2 && now.getDate() === 14) return { kind: 'day', id: date };
    return null;
  }

  function busy () {
    const root = document.documentElement;
    if (root.classList.contains('lockdown')) return true;
    // A running practice exam (js/exam/exam-timer.js).
    try { if (typeof _quizTimerActive !== 'undefined' && _quizTimerActive) return true; } catch (e) { /* not loaded */ }
    return document.hidden;
  }

  function seen (id) {
    try { return localStorage.getItem(SEEN_KEY) === id; } catch (e) { return false; }
  }
  function markSeen (id) {
    try { localStorage.setItem(SEEN_KEY, id); } catch (e) { /* shows again next load */ }
  }

  function reducedMotion () {
    return matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('settings-reduce-motion');
  }

  let styled = false;
  function addStyle () {
    if (styled) return;
    styled = true;
    const style = document.createElement('style');
    style.textContent = `
      #pi-easter-overlay {
        position: fixed; inset: 0; z-index: 99999;
        display: flex; align-items: center; justify-content: center;
        overflow: hidden; cursor: pointer;
        background: var(--bg, #0b0b0c);
        color: var(--text, #f5f5f7);
        font-family: var(--sans, 'Inter', system-ui, sans-serif);
        animation: pi-in .45s ease both;
      }
      #pi-easter-overlay.pi-hide { animation: pi-out .5s ease forwards; pointer-events: none; }
      @keyframes pi-in { from { opacity: 0; } }
      @keyframes pi-out { to { opacity: 0; } }

      /* Digits of π drifting up behind, faint */
      .pi-digit {
        position: absolute; bottom: -40px;
        font-family: var(--font-math, 'STIX Two Text', serif);
        color: color-mix(in srgb, var(--accent, #2997ff) 22%, transparent);
        pointer-events: none; user-select: none;
        animation: pi-rise linear infinite;
      }
      @keyframes pi-rise {
        0% { transform: translateY(0); opacity: 0; }
        12% { opacity: 1; }
        88% { opacity: 1; }
        100% { transform: translateY(-115vh); opacity: 0; }
      }

      #pi-stage { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 0 20px; }
      #pi-hero {
        font-family: var(--font-math, 'STIX Two Text', serif);
        font-style: italic;
        font-size: clamp(140px, 34vw, 240px);
        line-height: .9;
        color: var(--accent, #2997ff);
        animation: pi-hero 1.3s cubic-bezier(.2,.8,.2,1) both;
      }
      @keyframes pi-hero {
        0% { opacity: 0; transform: translateY(40px) scale(.85) rotate(-8deg); filter: blur(8px); }
        60% { opacity: 1; filter: blur(0); }
        100% { opacity: 1; transform: none; }
      }

      #pi-card {
        min-width: 260px; max-width: 360px; box-sizing: border-box;
        padding: 18px 22px;
        border: 1px solid var(--rd-line, rgba(255,255,255,.09));
        border-radius: 18px;
        background: var(--rd-float, #1c1c1e);
        box-shadow: 0 14px 44px rgba(0, 0, 0, .35);
        text-align: center;
        animation: pi-card .5s cubic-bezier(.2,.7,.3,1) .9s both;
      }
      body.light #pi-card { box-shadow: 0 14px 44px rgba(0, 0, 0, .12); }
      @keyframes pi-card { from { opacity: 0; transform: translateY(10px) scale(.97); } }
      #pi-title {
        font-family: var(--font-display, 'Inter Tight', 'Inter', sans-serif);
        font-size: 26px; font-weight: 600; letter-spacing: -.01em;
        color: var(--text, #f5f5f7);
      }
      #pi-title i { font-family: var(--font-math, 'STIX Two Text', serif); font-weight: 400; }
      #pi-sub { margin-top: 6px; font-size: 14px; color: var(--muted, #8e8e93); }
      #pi-sub b { font-family: var(--font-math, 'STIX Two Text', serif); font-weight: 400; color: var(--text, #f5f5f7); }

      @media (prefers-reduced-motion: reduce) {
        #pi-easter-overlay, #pi-hero, #pi-card { animation-duration: .01s; animation-delay: 0s; }
        .pi-digit { display: none; }
      }
      html.settings-reduce-motion #pi-hero,
      html.settings-reduce-motion #pi-card { animation-duration: .01s; animation-delay: 0s; }
      html.settings-reduce-motion .pi-digit { display: none; }
    `;
    document.head.appendChild(style);
  }

  let timer = 0;
  function close () {
    const overlay = document.getElementById('pi-easter-overlay');
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey);
    if (!overlay) return;
    overlay.classList.add('pi-hide');
    setTimeout(() => overlay.remove(), 520);
  }
  function onKey (e) { if (e.key === 'Escape') close(); }

  function show (kind) {
    if (document.getElementById('pi-easter-overlay')) return;
    addStyle();
    const overlay = document.createElement('div');
    overlay.id = 'pi-easter-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', kind === 'hour' ? 'Happy π Hour' : 'Happy π Day');

    if (!reducedMotion()) {
      const count = Math.min(46, Math.round(window.innerWidth / 30));
      for (let i = 0; i < count; i++) {
        const d = document.createElement('span');
        d.className = 'pi-digit';
        d.textContent = PI[(Math.random() * PI.length) | 0];
        d.style.left = (Math.random() * 100) + '%';
        d.style.fontSize = (14 + Math.random() * 22).toFixed(0) + 'px';
        d.style.animationDuration = (7 + Math.random() * 9).toFixed(1) + 's';
        d.style.animationDelay = (-Math.random() * 12).toFixed(1) + 's';
        overlay.appendChild(d);
      }
    }

    const sub = kind === 'hour'
      ? '<b>π</b> ≈ 3.14159… | It’s 3:14.'
      : '<b>π</b> ≈ 3.14159… | March 14.';
    overlay.insertAdjacentHTML('beforeend', `
      <div id="pi-stage">
        <div id="pi-hero" aria-hidden="true">π</div>
        <div id="pi-card">
          <div id="pi-title">Happy <i>π</i> ${kind === 'hour' ? 'Hour' : 'Day'}!</div>
          <div id="pi-sub">${sub}</div>
        </div>
      </div>`);
    overlay.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    timer = setTimeout(close, 7000);
  }

  function check () {
    const d = due();
    if (!d || seen(d.id) || busy()) return;
    markSeen(d.id);
    show(d.kind);
  }

  // Console preview (and screenshots): playPiEasterEgg('hour') or ('day').
  window.playPiEasterEgg = (kind) => show(kind === 'day' ? 'day' : 'hour');

  function start () {
    // After the page's light or dark is applied (js/core/light-dark.js).
    setTimeout(check, 1500);
    setInterval(check, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
