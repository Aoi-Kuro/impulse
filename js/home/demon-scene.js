// ── Maxwell's Demon, at work beside the clock ──────────────────────────────
// When a splash comes from the demon (js/home/splash.js: the rare demon lines and
// the minute-exact anniversary events), he shows up in the empty space to
// the right of the clock: a box of gas split by a wall, and the demon at a
// little door in it. He opens the door for fast molecules (red) heading
// right and for slow ones (blue) heading left, so the gas slowly sorts
// itself, hot on the right and cold on the left: the thought experiment
// itself. The colours are the theme's figure pair (--svg-red, --svg-blue).
//
// demonScene.show() / demonScene.hide(). Only drawn while it shows and Home
// is on screen; reduced motion gets a still picture. Skipped where the
// clock leaves no room beside it (phones).
(function () {
  const view = document.querySelector('#landingScreen .home-view');
  if (!view) return;
  const box = document.createElement('div');
  box.className = 'home-demon';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = '<canvas></canvas><div class="home-demon-cap">Maxwell\'s Demon</div>';
  view.appendChild(box);
  const canvas = box.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const still = { get matches() { return mq.matches || document.documentElement.classList.contains('settings-reduce-motion'); } };
  const landing = document.getElementById('landingScreen');

  let W = 0, H = 0, frame = 0, last = 0, shown = false;
  // While Home rests (js/home/home-rest.js) the gas and the demon slow to a stop
  // over about 1.5 s, and speed back up when it wakes: pace eases toward its
  // target, and the drawing stops once it reaches 0.
  let pace = 1, paceTarget = 1;
  let parts = [], door = 0, eyeX = 0, colors = {};

  const N = 26, R = 3.8;
  const FAST = [95, 150], SLOW = [22, 48];   // px per second

  function css(name, fallback) {
    return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
  }

  // Room beside the clock: from its last digit (the seconds', when shown)
  // to the page's right edge, and from the date's top down to the greeting.
  function fit() {
    const time = view.querySelector('#homeTime') || view.querySelector('.home-clock');
    const sec = view.querySelector('#homeSec');
    const greet = view.querySelector('.home-greeting');
    if (!time || !greet) return false;
    const v = view.getBoundingClientRect();
    const right = Math.max(time.getBoundingClientRect().right, sec ? sec.getBoundingClientRect().right : 0);
    const room = v.right - right - 60;
    const height = greet.getBoundingClientRect().top - v.top - 12;
    if (room < 260 || height < 96) return false;
    W = Math.min(440, room); H = Math.min(170, height);
    box.style.width = W + 'px';
    box.style.height = H + 'px';
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  // The box sits low in the canvas, leaving a band on top for the demon,
  // who perches on the middle wall, and for his name.
  function geo() {
    const L = 2, T = 36, Rt = W - 2, B = H - 2, wall = W / 2;
    const mid = (T + B) / 2, half = (B - T) * 0.22;
    return { L, T, Rt, B, wall, dTop: mid - half, dBot: mid + half };
  }

  // The gas starts mixed: fast and slow on both sides.
  function seed() {
    const g = geo();
    parts = [];
    for (let i = 0; i < N; i++) {
      const fast = i % 2 === 0;
      const [lo, hi] = fast ? FAST : SLOW;
      const speed = lo + Math.random() * (hi - lo);
      const a = Math.random() * Math.PI * 2;
      parts.push({
        x: g.L + 2 * R + Math.random() * (g.Rt - g.L - 4 * R),
        y: g.T + 2 * R + Math.random() * (g.B - g.T - 4 * R),
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, fast,
      });
    }
    door = 0;
  }

  function step(dt) {
    const { L, T, Rt, B, wall, dTop, dBot } = geo();
    // Is a molecule he would let through coming up to the door?
    let want = false, look = 0, nearest = Infinity;
    for (const p of parts) {
      const towards = p.x < wall ? p.vx > 0 : p.vx < 0;
      const dist = Math.abs(p.x - wall);
      if (towards && dist < 24 && p.y > dTop && p.y < dBot) {
        if (p.fast ? p.x < wall : p.x > wall) want = true;   // fast go right, slow go left
      }
      if (towards && dist < nearest) { nearest = dist; look = Math.max(-1, Math.min(1, (p.x - wall) / 40)); }
    }
    door += ((want ? 1 : 0) - door) * Math.min(1, dt * 14);
    eyeX += (look - eyeX) * Math.min(1, dt * 6);
    const open = door > 0.6;

    for (const p of parts) {
      const nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
      if (nx < L + R || nx > Rt - R) p.vx = -p.vx;
      if (ny < T + R || ny > B - R) p.vy = -p.vy;
      // The middle wall: through only at an open door.
      if ((p.x - wall) * (nx - wall) < 0 || Math.abs(nx - wall) < R) {
        if (!(open && ny > dTop + R && ny < dBot - R)) p.vx = -p.vx;
      }
      p.x = Math.max(L + R, Math.min(Rt - R, p.x + p.vx * dt));
      p.y = Math.max(T + R, Math.min(B - R, p.y + p.vy * dt));
    }
  }

  function draw() {
    const { L, T, Rt, B, wall, dTop, dBot } = geo();
    ctx.clearRect(0, 0, W, H);
    // The box.
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(L, T, Rt - L, B - T, 10); else ctx.rect(L, T, Rt - L, B - T);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // The wall, and the door sliding up into it.
    ctx.strokeStyle = colors.muted;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wall, T); ctx.lineTo(wall, dTop);
    ctx.moveTo(wall, dBot); ctx.lineTo(wall, B);
    ctx.stroke();
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wall, dTop); ctx.lineTo(wall, dTop + (dBot - dTop) * (1 - door) + 0.01);
    ctx.stroke();
    ctx.lineCap = 'butt';
    // The gas.
    for (const p of parts) {
      ctx.fillStyle = p.fast ? colors.red : colors.blue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
    }
    // The demon, perched on top of the wall, watching the door.
    const hx = wall, hy = T - 13;
    ctx.fillStyle = colors.text;
    ctx.beginPath(); // horns
    ctx.moveTo(hx - 8, hy - 5); ctx.lineTo(hx - 11, hy - 17); ctx.lineTo(hx - 2, hy - 9);
    ctx.moveTo(hx + 8, hy - 5); ctx.lineTo(hx + 11, hy - 17); ctx.lineTo(hx + 2, hy - 9);
    ctx.fill();
    ctx.beginPath(); // head
    ctx.arc(hx, hy, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath(); // a little tail over the wall
    ctx.strokeStyle = colors.text; ctx.lineWidth = 1.6;
    ctx.moveTo(hx + 6, hy + 8);
    ctx.quadraticCurveTo(hx + 22, hy + 14, hx + 18, hy + 2);
    ctx.stroke();
    ctx.fillStyle = colors.red; // eyes, on the next molecule
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(hx + sx * 4 + eyeX * 2, hy, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function homeOn() {
    return !document.hidden && landing && !landing.classList.contains('hidden') && landing.dataset.view === 'home';
  }

  function loop(t) {
    frame = 0;
    if (!shown) return;
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    pace += (paceTarget - pace) * Math.min(1, dt * 2.2);
    if (Math.abs(paceTarget - pace) < 0.01) pace = paceTarget;
    if (homeOn() && !still.matches && pace > 0) step(dt * pace);
    draw();
    if (!still.matches && homeOn() && (pace > 0 || paceTarget > 0)) frame = requestAnimationFrame(loop);
    else last = 0;
  }

  function show() {
    if (shown || !fit()) return;
    colors = {
      red: css('--svg-red', '#ff8a98'), blue: css('--svg-blue', '#79afff'),
      text: css('--text', '#ececec'), muted: css('--muted', '#999'),
      accent: css('--accent', '#2997ff'), line: css('--rd-line', 'rgba(255,255,255,.12)'),
    };
    shown = true;
    seed();
    box.classList.add('on');
    last = 0;
    if (!frame) frame = requestAnimationFrame(loop);
  }

  // He keeps moving while he fades out (css/home.css, .6 s), then stops.
  let stopTimer = 0;
  function hide() {
    if (!shown) return;
    shown = false;
    box.classList.remove('on');
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => { if (!shown) { cancelAnimationFrame(frame); frame = 0; } }, 650);
  }

  // Coming back to the tab (or to Home) picks the motion up again.
  document.addEventListener('visibilitychange', () => { if (shown && !frame) frame = requestAnimationFrame(loop); });
  new MutationObserver(() => { if (shown && !frame) frame = requestAnimationFrame(loop); })
    .observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  window.addEventListener('resize', () => { if (shown && !fit()) hide(); });
  if (window.homeRest) {
    window.homeRest.on((resting) => {
      paceTarget = resting ? 0 : 1;
      if (shown && !frame) frame = requestAnimationFrame(loop);
    });
  }

  window.demonScene = { show, hide };
})();
