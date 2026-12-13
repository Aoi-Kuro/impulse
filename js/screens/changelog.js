// ── Changelog page (the redesign) ───────────────────────────────────────────
// Home's footer link opens it as a view of the landing screen
// (#landingScreen data-view="changelog", js/home/home.js): ‹ Changelog with Field
// lines and GitHub on the right, "You're on X.Y.Z. Newest first.", then the
// versions on a rail, newest first:
//   X.0.0 (and its headline, the second entry of the same version in
//         js/data/changelog.js)   a card: version, headline, what changed
//   X.Y.0                         a row with a middle dot
//   X.Y.Z                         an indented row with a small grey dot
//
// Each CHANGELOG entry has a `scope`: 0 = shown for every course, or a
// course's own COURSE_CHANGELOG_SCOPE id (js/core/course-config.js) = shown only
// for that course. A run of hidden entries between two visible ones shows
// as one "N updates for another course" button, which reveals just that run.
// Never at the very start or end of the list.
//
// Field lines (off unless Settings > Display > "Show field lines" turns
// them on for a fresh visit; the button changes only this visit): the
// electric field of two fixed charges and the pointer, drawn behind the
// page on a canvas, redrawn as the pointer moves.

// ── Open and close ──────────────────────────────────────────────────────────
function openChangelogPage() {
  if (typeof setHomeView === 'function') setHomeView('changelog');
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  const title = document.getElementById('changelogTitle');
  if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}
// Older name, kept for anything still calling it.
const toggleChangelog = openChangelogPage;

// ── Field lines on/off ──────────────────────────────────────────────────────
let fieldLinesEnabled = false;   // js/screens/settings.js sets it from showFieldLinesByDefault
let fieldLinesSuppressed = false; // a screen opened over the landing screen

function setFieldLinesEnabled(enabled) {
  fieldLinesEnabled = !!enabled;
  const btn = document.getElementById('fieldLinesToggle');
  if (btn) {
    btn.setAttribute('aria-pressed', String(fieldLinesEnabled));
    btn.title = fieldLinesEnabled ? 'Hide field lines' : 'Show field lines';
  }
  if (window.__changelogField) window.__changelogField.update();
}
window.setFieldLinesEnabled = setFieldLinesEnabled;

// This visit only: Settings decides how the next visit starts.
function toggleFieldLines() {
  setFieldLinesEnabled(!fieldLinesEnabled);
}

// Other screens hide the lines while they cover the landing screen.
window.setFieldLinesVisible = function (visible) {
  fieldLinesSuppressed = !visible;
  if (window.__changelogField) window.__changelogField.update();
};

// ── The list ────────────────────────────────────────────────────────────────
function changelogLevel(version) {
  const [, minor, patch] = version.split('.').map(Number);
  return minor === 0 && patch === 0 ? 0 : patch === 0 ? 1 : 2;
}

function renderChangelog() {
  const list = document.getElementById('changelogList');
  if (!list || typeof CHANGELOG === 'undefined') return;

  const scope = (typeof COURSE_CHANGELOG_SCOPE !== 'undefined') ? COURSE_CHANGELOG_SCOPE : null;
  // scope === null (see course-config.js's own check) means "fail open":
  // no filtering, every entry is visible.
  const isVisible = (entry) => scope == null || entry.scope === 0 || entry.scope === scope;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function buildItem(entry, headline) {
    const level = changelogLevel(entry.version);
    if (level === 0 || headline) {
      const item = el('div', 'cl-item cl-major');
      item.appendChild(el('span', 'cl-dot'));
      const card = el('div', 'cl-card');
      const head = el('div', 'cl-card-head');
      head.appendChild(el('span', 'cl-ver', entry.version));
      if (headline) head.appendChild(el('span', 'cl-headline', headline));
      card.appendChild(head);
      if (entry.note) card.appendChild(el('p', 'cl-card-note', entry.note));
      item.appendChild(card);
      return item;
    }
    const item = el('div', 'cl-item ' + (level === 1 ? 'cl-minor' : 'cl-patch'));
    item.appendChild(el('span', 'cl-dot'));
    item.appendChild(el('span', 'cl-ver', entry.version));
    item.appendChild(el('span', 'cl-note', entry.note));
    return item;
  }

  const frag = document.createDocumentFragment();
  let renderedAny = false;
  let latest = null;
  let hiddenRun = null;   // { wrap, count } while inside a run of hidden entries

  function flushHiddenRun() {
    if (!hiddenRun) return;
    if (renderedAny) {
      const { wrap, count } = hiddenRun;
      const btn = el('button', 'cl-gap');
      btn.type = 'button';
      btn.title = 'Show these updates anyway';
      btn.appendChild(el('span', 'cl-gap-rest', `${count} update${count === 1 ? '' : 's'} for another course`));
      btn.appendChild(el('span', 'cl-gap-hover', 'Show them'));
      // The button folds away and the updates slide in where it was.
      btn.addEventListener('click', () => {
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches
          || document.documentElement.classList.contains('settings-reduce-motion');
        const show = () => { btn.remove(); wrap.hidden = false; if (!still) wrap.classList.add('cl-run-in'); };
        if (still || !btn.animate) { show(); return; }
        btn.disabled = true;
        const h = btn.offsetHeight;
        btn.animate([{ opacity: 1, height: h + 'px', marginTop: '6px', marginBottom: '6px' },
                     { opacity: 0, height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }],
          { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished.then(show, show);
      }, { once: true });
      frag.appendChild(btn);
      frag.appendChild(wrap);
    }
    hiddenRun = null;
  }

  // The other course's note for a version this course shows its own note
  // for (one per course, js/data/changelog.js) is left out, not hidden:
  // revealed, it read as the same version twice.
  const ownVersions = new Set(CHANGELOG.filter(isVisible).map((e) => e.version));

  for (let i = 0; i < CHANGELOG.length; i++) {
    const entry = CHANGELOG[i];
    if (!isVisible(entry) && ownVersions.has(entry.version)) continue;
    // A major release is two entries: what changed, then its headline.
    const next = CHANGELOG[i + 1];
    const pair = next && next.version === entry.version && changelogLevel(entry.version) === 0
      && isVisible(entry) === isVisible(next);
    const headline = pair ? next.note : '';
    if (pair) i++;
    const item = buildItem(entry, headline);

    if (isVisible(entry)) {
      flushHiddenRun();
      frag.appendChild(item);
      renderedAny = true;
      if (latest === null) latest = entry.version;
    } else {
      if (!hiddenRun) {
        const wrap = el('div', 'cl-hidden-run');
        wrap.hidden = true;
        hiddenRun = { wrap, count: 0 };
      }
      hiddenRun.wrap.appendChild(item);
      hiddenRun.count += pair ? 2 : 1;
    }
  }
  // A hidden run reaching the end of the list is dropped (never at the end).

  list.textContent = '';
  list.appendChild(frag);

  // The latest version this course shows, not just CHANGELOG[0].
  if (latest) {
    const foot = document.getElementById('changelogBtnVersion');
    if (foot) foot.textContent = latest;
    const cur = document.getElementById('changelogCurrent');
    if (cur) cur.textContent = latest;
    // " (6 Dec 2026)": the day of the last deploy, stamped into index.html
    // by minify.py (stamp_build_date); nothing when the page runs unbuilt.
    const day = document.getElementById('changelogDate');
    const built = day && /^\d{4}-\d{2}-\d{2}$/.test(day.dataset.built || '') ? day.dataset.built : '';
    if (built) {
      day.textContent = ' (' + new Date(built + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + ')';
      day.hidden = false;
    }
  }
}

// ── Field lines ─────────────────────────────────────────────────────────────
// Two fixed charges (− high on the right, + low on the right) and a +
// charge at the pointer. Lines start around each + charge and follow the
// field until they reach the − charge or leave the screen. Drawn only
// while the Changelog page is showing with field lines on.
(function () {
  const landing = document.getElementById('landingScreen');
  if (!landing) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'cl-field';
  canvas.setAttribute('aria-hidden', 'true');
  landing.prepend(canvas);
  const ctx = canvas.getContext('2d');

  let px = null, py = null;   // the pointer, CSS px in the viewport
  let cx = null, cy = null;   // the charge, gliding after the pointer
  let lastT = 0;
  let frame = 0;
  // How far the charge closes the gap per 60 Hz frame (as before the redesign).
  const FOLLOW = 0.055;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function active() {
    return fieldLinesEnabled && !fieldLinesSuppressed
      && !landing.classList.contains('hidden') && landing.dataset.view === 'changelog';
  }

  function topBarHeight() {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-bar-h'))
      || parseFloat(getComputedStyle(document.body).getPropertyValue('--top-bar-h'));
    return isFinite(v) ? v : 56;
  }

  function lineSet(W, H, top) {
    const h = H - top;
    const charges = [
      { x: W * 0.82, y: top + h * 0.26, q: -1.2 },
      { x: W * 0.9, y: top + h * 0.78, q: 0.9 },
      { x: cx, y: cy, q: 1.4 },
    ];
    // Unit field direction at (x, y), and the distance to the nearest charge
    // (which sets the step: fine where lines bend hard, coarse in open space).
    function dir(x, y) {
      let ex = 0, ey = 0, near = Infinity;
      for (const d of charges) {
        const dx = x - d.x, dy = y - d.y;
        const r2 = dx * dx + dy * dy + 0.01;
        near = Math.min(near, r2);
        const r3 = r2 * Math.sqrt(r2);
        ex += d.q * dx / r3;
        ey += d.q * dy / r3;
      }
      const m = Math.hypot(ex, ey) || 1;
      return [ex / m, ey / m, Math.sqrt(near)];
    }
    const sink = charges[0];
    // Lines may leave the screen and come back (a wide loop into the −
    // charge); they only stop once well outside or after a long run.
    const PAD = Math.max(W, H) * 0.6;
    const BUDGET = (W + H) * 4;
    const lines = [];
    charges.filter((c) => c.q > 0).forEach((c) => {
      const pointer = c === charges[2];
      const n = pointer ? 16 : 10;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (pointer ? 0 : Math.PI / n);
        let x = c.x + Math.cos(a) * 7, y = c.y + Math.sin(a) * 7;
        const pts = [[x, y]];
        let run = 0, prevX = 0, prevY = 0;
        for (let k = 0; k < 2500 && run < BUDGET; k++) {
          // Midpoint step (RK2): stays on the curve where Euler cuts corners.
          const [ax, ay, near] = dir(x, y);
          const h = Math.min(8, Math.max(1.2, near * 0.18));
          const [bx, by] = dir(x + ax * h / 2, y + ay * h / 2);
          // Turning straight back: a point where the field vanishes. Stop
          // there rather than zigzag on the spot.
          if (k && bx * prevX + by * prevY < -0.3) break;
          prevX = bx; prevY = by;
          x += bx * h;
          y += by * h;
          run += h;
          if (Math.hypot(x - sink.x, y - sink.y) < 6) { pts.push([sink.x, sink.y]); break; }
          if (x < -PAD || y < -PAD || x > W + PAD || y > H + PAD) { pts.push([x, y]); break; }
          // Keep a point every ~2 px of path (and every point near a charge).
          const last = pts[pts.length - 1];
          if (h < 3 || Math.abs(x - last[0]) + Math.abs(y - last[1]) > 2.5) pts.push([x, y]);
        }
        lines.push({ pts, alpha: pointer ? 0.55 : 0.35 });
      }
    });
    return { lines, charges };
  }

  function draw(t) {
    frame = 0;
    // Off: the next time the charge starts again from the button.
    if (!active()) { canvas.classList.remove('on'); lastT = 0; cx = cy = px = py = null; return; }
    // Until the pointer moves, the charge sits on the Field lines button, so
    // the first move glides from there instead of jumping.
    if (cx === null) {
      const b = document.getElementById('fieldLinesToggle');
      const r = b && b.getBoundingClientRect();
      if (r && r.width) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
      else { cx = window.innerWidth * 0.62; cy = window.innerHeight * 0.5; }
    }
    // The charge glides after the pointer, closing the same share of the gap
    // each 60 Hz frame on any refresh rate; frames keep coming until it lands.
    let moving = false;
    if (px !== null) {
      if (reducedMotion.matches) { cx = px; cy = py; }
      else {
        const dt = lastT ? Math.min(t - lastT, 64) : 16.667;
        const k = 1 - Math.pow(1 - FOLLOW, dt / 16.667);
        cx += (px - cx) * k;
        cy += (py - cy) * k;
        if (Math.abs(px - cx) + Math.abs(py - cy) < 0.3) { cx = px; cy = py; }
        else moving = true;
      }
    }
    lastT = moving ? t : 0;
    canvas.classList.add('on');
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    const light = document.body.classList.contains('light');
    const css = getComputedStyle(document.body);
    const lineColor = css.getPropertyValue(light ? '--rd-btn' : '--accent').trim() || '#2997ff';
    const plus = css.getPropertyValue('--rd-flag').trim() || (light ? '#c73a4a' : '#ff8a98');
    const minus = light ? '#2c6dd5' : '#79afff';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const { lines, charges } = lineSet(W, H, topBarHeight());
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = lineColor;
    lines.forEach((l) => {
      if (l.pts.length < 2) return;
      ctx.globalAlpha = l.alpha;
      ctx.beginPath();
      ctx.moveTo(l.pts[0][0], l.pts[0][1]);
      for (let k = 1; k < l.pts.length; k++) ctx.lineTo(l.pts[k][0], l.pts[k][1]);
      ctx.stroke();
    });
    ctx.globalAlpha = 0.9;
    charges.forEach((c, k) => {
      ctx.beginPath();
      ctx.arc(c.x, c.y, k === 2 ? 6 : 8, 0, Math.PI * 2);
      ctx.fillStyle = c.q > 0 ? plus : minus;
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    if (moving) update();
  }

  function update() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  window.__changelogField = { update };

  window.addEventListener('pointermove', (e) => {
    if (!active()) return;
    px = e.clientX;
    py = e.clientY;
    update();
  }, { passive: true });
  window.addEventListener('resize', update);
  new MutationObserver(update).observe(landing, { attributes: true, attributeFilter: ['class', 'data-view'] });
  new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ['class'] });
})();

document.addEventListener('DOMContentLoaded', renderChangelog);
if (document.readyState !== 'loading') renderChangelog();
