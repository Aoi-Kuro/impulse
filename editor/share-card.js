/* ═══════════════════════════════════════════════════════════════════
   share-card.js  ·  The link-preview card for a shared solution
   ───────────────────────────────────────────────────────────────────
   Builds the card (1920×1080; stored as a small JPEG and a 4K WebP poster) that
   a shared solution link will show as its preview: the logo, name and
   course code on top; "Set #1 | Problem 136" large at the bottom with the
   problem's condition under it; and behind them the figure's last step,
   large and tilted, running off the edges. A solution without a figure
   has its own formulas there instead, scattered like on a board. Always
   in the Chalkboard colours, whatever theme the page itself is in (they
   are set on the card, see editor/share-card.css).

   ShareCard.build(host, data) empties `host`, draws the card into it and
   resolves once fonts, maths and the figure are in place. `host` must be
   in the page and not display:none (the figure and the text are
   measured); scaling it down with a transform is fine.

   data: { brand, course, cubeTop, cubeSide, set, problem, condition,
           steps, solution, by }
     brand      'IMPULSE'
     course     'PHYS 161'
     cubeTop, cubeSide  the logo's two colours
     set        1
     problem    136, or an id for a problem without a number
     by         who to name beside the title ("Solution by @name"), for a
                solution that isn't its problem's default; null for the
                default, which names nobody
     condition  the problem's `text` (HTML with $…$ maths; its picture
                is dropped, the card shows the solution's figure instead)
     steps      figure.steps from the solution row; may be empty
     solution   the solution row's text; used only when there is no
                figure

   ShareCard.draw(card) turns the result into the stored pictures, and
   ShareCard.linkText() gives the link's title and description.

   Requires MathJax (configured as on the site), js/maths/figure.js,
   js/maths/solution-render.js and DOMPurify.
   ─────────────────────────────────────────────────────────────────── */

const ShareCard = (function () {
  'use strict';

  const W = 1920, H = 1080;

  // Longest condition shown, in visible characters (maths counted roughly
  // as what it draws, not its source). Today's longest problem is ~650 and
  // fits whole at the smallest size, so this only bites on a future one;
  // past it the text ends in "…".
  // A long condition steps down through TEXT_SIZES ([font size, tallest the
  // text may get], px): small type first, and only at the smallest more
  // lines, which take room from the figure. Whatever still overflows there
  // (lots of tall maths) is trimmed word by word until it fits.
  const TEXT_CAP = 680;
  const TEXT_SIZES = [[46, 200], [42, 200], [38, 215], [34, 330]];

  // $$…$$, \[…\], \(…\) and $…$ are never split; everything else splits
  // at whitespace.
  const TOKEN_RE = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\\])+\$|\s+|[^\s$]+|\$/g;
  const isMath = (t) => /^(\$|\\[([])/.test(t) && t.length > 1;

  /** Plain text of a problem's HTML, without its picture. */
  function conditionText(html) {
    const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
    doc.querySelectorAll('.fig-img-wrap, img, svg, figure').forEach((el) => el.remove());
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
      .replace(/(\d) (?=°|[A-Za-zµμΩ]{1,3}(?![A-Za-z]))/g, '$1\u00A0');   // "16 °C" stays on one line
  }

  function visibleLength(token) {
    if (!isMath(token)) return token.length;
    return token
      .replace(/^(\$\$|\$|\\\(|\\\[)|(\$\$|\$|\\\)|\\\])$/g, '')
      .replace(/\\[a-zA-Z]+/g, 'x')            // \times, \mu … draw one glyph
      .replace(/[{}^_\s]/g, '')
      .length;
  }

  /** The first `count` tokens, ending in "…" when that is not all of them. */
  function joinTokens(tokens, count) {
    const text = tokens.slice(0, count).join('');
    return count >= tokens.length ? text : text.replace(/[\s,;:–—-]+$/, '') + '…';
  }

  function tokensWithinCap(tokens) {
    let len = 0;
    for (let i = 0; i < tokens.length; i++) {
      len += visibleLength(tokens[i]);
      if (len > TEXT_CAP) return i;
    }
    return tokens.length;
  }

  async function typeset(el) {
    if (window.MathJaxReady) await window.MathJaxReady;
    if (window.MathJax && MathJax.typesetPromise) {
      MathJax.typesetClear([el]);
      await MathJax.typesetPromise([el]).catch((err) => console.error('MathJax render error:', err));
    }
  }

  /** Maths straight after a word (no space: "m s$^{-2}$") is kept on the
      word's line; otherwise the line could break between them and leave
      "−2" alone on the next one. */
  function glueMathToWords(root) {
    root.querySelectorAll('mjx-container:not([display="true"])').forEach((m) => {
      const prev = m.previousSibling;
      if (!prev || prev.nodeType !== 3) return;
      const match = /(\S+)$/.exec(prev.data);
      if (!match) return;
      const glue = document.createElement('span');
      glue.style.whiteSpace = 'nowrap';
      prev.data = prev.data.slice(0, -match[1].length);
      m.before(glue);
      glue.append(match[1], m);
    });
  }

  /** Fills `box` with as much of the condition as fits (TEXT_SIZES). */
  async function fitCondition(box, text) {
    const tokens = text.match(TOKEN_RE) || [];
    const count = tokensWithinCap(tokens);
    let room = 0;
    const show = async (n) => { box.textContent = joinTokens(tokens, n); await typeset(box); glueMathToWords(box); };
    const overflows = () => box.offsetHeight > room + 1;

    for (const [size, height] of TEXT_SIZES) {
      box.style.fontSize = size + 'px';
      room = height;
      await show(count);
      if (!overflows()) return;
    }
    // Binary search for the most tokens that still fit.
    let lo = 0, hi = count;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      await show(mid);
      if (overflows()) hi = mid; else lo = mid;
    }
    await show(lo);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ── The figure behind the words ──────────────────────────────────── */

  const rad = (deg) => Math.abs(deg) * Math.PI / 180;
  // Size of a w×h box once tilted.
  const tilted = (w, h, deg) => [w * Math.cos(rad(deg)) + h * Math.sin(rad(deg)), w * Math.sin(rad(deg)) + h * Math.cos(rad(deg))];

  const FIG_TILT = -5;
  const FIG_LINES = [3.5, 7];   // thinnest and thickest line, px on the card

  /** The figure's last step, as large as it gets in one of two places:
      beside the brand (right up to the top edge) or under it, across the
      whole card. Both reach a little past the edges and into the fade
      above the title (top edge `titleTop`). */
  function drawFigure(back, steps, titleTop) {
    const box = el('div', 'sc-fig fig');
    box.innerHTML = figSanitizeSvg(steps[steps.length - 1].svg);   // inlined, so always sanitized
    back.appendChild(box);
    figCropToContent(box);
    const svg = box.querySelector('svg');
    const vb = svg && svg.viewBox && svg.viewBox.baseVal;
    const ratio = vb && vb.width && vb.height ? vb.width / vb.height : 1.6;
    const [tw, th] = tilted(ratio, 1, FIG_TILT);
    const places = [[650, -50, 1960, titleTop + 26], [110, 190, 1950, titleTop + 26]]
      .map(([x0, y0, x1, y1]) => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, h: Math.min((x1 - x0) / tw, (y1 - y0) / th) }));
    const at = places[1].h > places[0].h ? places[1] : places[0];
    const w = at.h * ratio;
    box.style.cssText = `left:${at.x - w / 2}px;top:${at.y - at.h / 2}px;width:${w}px;height:${at.h}px;transform:rotate(${FIG_TILT}deg)`;

    // Even out the lines at this size: a small drawing blown up would get
    // heavy ones, a large one hairlines that vanish in a chat.
    const zoom = vb && vb.width ? w / vb.width : 1;
    const unit = (svg && svg.getScreenCTM()) || null;
    box.querySelectorAll('path, line, circle, ellipse, rect, polyline, polygon').forEach((e) => {
      const style = getComputedStyle(e), m = e.getScreenCTM();
      if (style.stroke === 'none' || !m || !unit) return;
      const area = (k) => Math.sqrt(Math.abs(k.a * k.d - k.b * k.c));
      const scale = zoom * area(m) / area(unit);
      if (!(scale > 0)) return;
      const px = parseFloat(style.strokeWidth) * scale;
      e.style.strokeWidth = Math.min(FIG_LINES[1], Math.max(FIG_LINES[0], px)) / scale;
    });
  }

  /* ── The formulas behind the words, without a figure ──────────────── */

  // Splits `tex` where `isCut(rest)` returns a separator's length, outside
  // any {…} (so never inside a fraction or a \\text).
  function splitTop(tex, isCut) {
    const parts = [''];
    for (let i = 0, depth = 0; i < tex.length;) {
      const n = depth ? 0 : isCut(tex.slice(i));
      if (n) { parts.push(''); i += n; continue; }
      const c = tex[i] === '\\' ? tex.slice(i, i + 2) : tex[i];
      if (c === '{') depth++; else if (c === '}') depth--;
      parts[parts.length - 1] += c;
      i += c.length;
    }
    return parts;
  }
  const ARROW = /^(?:\\(?:rightarrow|Rightarrow|longrightarrow|Longrightarrow|implies|to|quad|qquad)(?![A-Za-z]))/;
  const SPACE = '(?:\\\\[,;:! ]|~|\\s)';
  const TRIM = new RegExp(`^${SPACE}+|(?:${SPACE}|[.,;])+$`, 'g');
  const RELATION = /[=<>]|\\(?:approx|propto|le|leq|ge|geq|sim|simeq|equiv)(?![A-Za-z])/;

  /** One display's separate formulas: without its number, split at arrows,
      and without the final answer (the box and what leads to it), which is
      only shown as a last resort (answerOf). */
  function piecesOf(tex) {
    const plain = tex.replace(/\\tag\*?\{[^{}]*\}|\\(?:nonumber|notag)(?![A-Za-z])/g, '').trim();
    const parts = /\\begin\{/.test(plain) ? [plain] : splitTop(plain, (s) => (ARROW.exec(s) || [''])[0].length);
    return parts.map((part) => {
      const box = part.indexOf('\\boxed');
      const p = box < 0 ? part : part.slice(0, box).replace(/(?:=|\\approx|\\simeq)(?:\\[,;:! ]|~|\s)*$/, '');
      return p.replace(TRIM, '');
    }).filter((p) => RELATION.test(p));
  }

  /** The boxed answer with the quantity it is for ("V = 5.00 L"), or ''. */
  function answerOf(tex) {
    const at = tex.indexOf('\\boxed{');
    if (at < 0) return '';
    let end = at + 6, depth = 0;   // at the box's {
    do {
      if (tex[end] === '\\') end++;
      else if (tex[end] === '{') depth++;
      else if (tex[end] === '}') depth--;
      end++;
    } while (depth && end < tex.length);
    const inside = tex.slice(at + 7, end - 1).replace(TRIM, '');
    if (RELATION.test(inside)) return inside;
    const line = splitTop(tex.slice(0, at), (s) => (ARROW.exec(s) || [''])[0].length).pop();
    const name = splitTop(line, (s) => (/^(?:=|\\approx(?![A-Za-z]))/.exec(s) || [''])[0].length)[0].replace(TRIM, '');
    return name && !/[&]|\\begin/.test(name) ? `${name} = ${inside}` : '';
  }

  // Has numbers or units put in (indices aside, as in v_{\\text{max}}).
  const isNumeric = (tex) => /\d{2}|\d\.\d|\\(?:text|mathrm)\{/.test(tex.replace(/_\{(?:[^{}]|\{[^{}]*\})*\}/g, ''));

  const FORMULAS_MAX = 4, FORMULAS_ENOUGH = 3;

  /** What to scatter, best first. Most solutions without a figure have only
      one or two formulas of their own, so the list is filled up with the
      numbers put into them, then with the given values and, where even that
      makes fewer than FORMULAS_ENOUGH, with the final answer. */
  function formulasOf(source) {
    const displays = [...source.matchAll(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g)];
    const pieces = displays.flatMap((m) => piecesOf(m[1] || m[2]));
    // Given values: the maths before the first display. Only those with
    // their unit inside, since "$n = 16$ mol" would read as a bare n = 16.
    const intro = displays.length ? source.slice(0, displays[0].index) : source;
    const inline = [...intro.matchAll(/(?<![\\$])\$((?:\\.|[^$\\])+)\$|\\\(([\s\S]+?)\\\)/g)]
      .flatMap((m) => piecesOf(m[1] || m[2]));
    const given = inline.filter((p) => /\\(?:text|mathrm)\{[^}]/.test(p.replace(/_\{(?:[^{}]|\{[^{}]*\})*\}/g, '')));

    const seen = new Set();
    const fresh = (p) => { const k = p.replace(/\s|\\[,;:! ]/g, ''); return !seen.has(k) && !!seen.add(k); };
    const bareNumber = (p) => /=\s*[-+]?\d+$/.test(p);   // "x_i = -6": its unit is in the text after it
    const symbolic = [...pieces, ...inline.filter((p) => !bareNumber(p))].filter((p) => !isNumeric(p));
    return [...symbolic.slice(0, FORMULAS_MAX), ...pieces.filter(isNumeric).reverse(), ...given].filter(fresh)
      .map((tex) => ({ tex }))
      .concat(displays.map((m) => answerOf(m[1] || m[2])).filter(Boolean).slice(-1).map((tex) => ({ tex, spare: true })));
  }

  // Where they go, by how many there are: [left, top, right, bottom, tilt,
  // opacity, colour], for a title starting at SLOTS_TITLE (squeezed or
  // stretched to the real one). The places never overlap, so neither do the
  // formulas. The first is the main one.
  const SLOTS_TITLE = 660;
  const SLOTS = {
    1: [[300, 190, 1840, 590, -4, .85, 'accent']],
    2: [[800, 44, 1860, 320, -4, .85, 'accent'], [110, 345, 1560, 615, 3, .66, 'text']],
    3: [[960, 40, 1860, 300, -5, .85, 'accent'], [110, 205, 930, 415, 4, .7, 'text'], [260, 430, 1800, 625, -2.5, .58, 'text']],
    4: [[1180, 44, 1860, 300, -5, .85, 'accent'], [110, 200, 1150, 420, 4, .7, 'text'],
      [1280, 325, 1850, 550, 5, .62, 'accent2'], [110, 440, 1250, 630, -3, .55, 'text']],
  };
  // Fewer formulas may be larger, so one or two still fill the board.
  const FORMULA_MAX_PX = { 1: 240, 2: 170, 3: 140, 4: 128 }, FORMULA_MIN_PX = 40;

  /** Scatters the solution's formulas; false when it has none. */
  async function drawFormulas(back, source, titleTop) {
    const found = [];
    let answer = null;   // kept aside until the others turn out too few
    for (const { tex, spare } of formulasOf(source)) {
      if (!spare && found.length >= FORMULAS_MAX) continue;
      const box = el('div', 'sc-formula', `\\({\\displaystyle ${tex}}\\)`);
      box.style.fontSize = '100px';
      back.appendChild(box);
      await typeset(box);
      const math = box.querySelector('mjx-math');
      const r = math && math.getBoundingClientRect();
      if (!r || !r.width || box.querySelector('mjx-merror')) { box.remove(); continue; }
      const k = W / (back.getBoundingClientRect().width || W);
      const f = { box, math, w: r.width * k / 100, h: r.height * k / 100, main: !isNumeric(tex), spare };   // per px of font size
      // Too long to be read in even the widest place.
      if (f.w * FORMULA_MIN_PX > 1440) { box.remove(); continue; }
      if (spare) answer = f; else found.push(f);
    }

    const stretch = Math.min(1.12, titleTop / SLOTS_TITLE);
    const sizeIn = (f, [x0, y0, x1, y1, tilt]) => {
      const [w, h] = tilted(f.w, f.h, tilt);
      return Math.min(FORMULA_MAX_PX[found.length], (x1 - x0) / w, (y1 - y0) * stretch / h);
    };
    while (found.length || answer) {
      if (answer && found.length < FORMULAS_ENOUGH) { found.push(answer); answer = null; }
      // The main formula first, then the widest in the widest place.
      const slots = SLOTS[found.length];
      const main = found.find((f) => f.main && sizeIn(f, slots[0]) >= 70) || found.slice().sort((a, b) => !!a.spare - !!b.spare || a.w - b.w)[0];
      const byWidth = (a, b) => b.w - a.w;
      const rest = found.filter((f) => f !== main).sort(byWidth);
      const places = slots.slice(1).sort((a, b) => (b[2] - b[0]) - (a[2] - a[0]));
      const plan = [[main, slots[0]], ...rest.map((f, i) => [f, places[i]])];
      const small = plan.find(([f, s]) => sizeIn(f, s) < FORMULA_MIN_PX);
      if (small) {   // lay the others out without it
        small[0].box.remove();
        found.splice(found.indexOf(small[0]), 1);
        continue;
      }
      for (const [f, s] of plan) {
        const px = sizeIn(f, s), [x0, y0, x1, y1, tilt, opacity, colour] = s;
        Object.assign(f.box.style, {
          fontSize: px + 'px', opacity, color: `var(--${colour})`,
          left: (x0 + x1) / 2 + 'px', top: (y0 + y1) / 2 * stretch + 'px',
          transform: `translate(-50%, -50%) rotate(${tilt}deg)`,
        });
      }
      if (answer) answer.box.remove();
      return true;
    }
    return false;
  }

  /** A solution with no formula at all: its opening lines. */
  async function drawProse(back, source) {
    const box = el('div', 'sc-prose', source.replace(/\s+/g, ' ').slice(0, 600));
    back.appendChild(box);
    await typeset(box);
  }

  // Control characters can't be in XML, and the picture is made from the
  // card serialized into an SVG (toImage): one stray character in the text
  // (which MathJax also copies into attributes) and no picture is made.
  const printable = (s) => String(s || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

  async function build(host, data) {
    const steps = (data.steps || []).filter((s) => s && typeof s.svg === 'string' && s.svg.trim());
    const solution = steps.length ? '' : printable(data.solution).trim();

    const card = el('div', 'sc-card');
    card.lang = 'en';
    const back = el('div', 'sc-back');

    const head = el('div', 'sc-head');
    head.innerHTML = '<svg class="sc-cube" viewBox="0 0 118 136"><polygon points="59,0 118,34 59,68 0,34"/>'
      + '<polygon points="0,34 59,68 59,136 0,102" fill="#ffffff"/><polygon points="118,34 59,68 59,136 118,102"/></svg>';
    const faces = head.querySelectorAll('polygon');
    faces[0].setAttribute('fill', data.cubeTop);
    faces[2].setAttribute('fill', data.cubeSide);
    head.append(el('span', 'sc-brand', data.brand), el('span', 'sc-sep'), el('span', 'sc-course', data.course));

    const low = el('div', 'sc-low');
    const title = el('div', 'sc-title');
    title.append(el('span', null, `Set #${data.set}`), el('span', 'sc-sep'), el('span', 'sc-problem', `Problem ${data.problem}`));
    // Another version than the default: whose it is.
    const by = printable(data.by).replace(/^@/, '').trim();
    if (by) {
      const name = el('span', 'sc-by', 'Solution by ');
      name.appendChild(el('b', null, '@' + by));
      title.appendChild(name);
    }
    const text = el('div', 'sc-text');
    low.append(title, text);

    card.append(back, ...(steps.length ? [el('div', 'sc-shade')] : []), head, low);
    host.textContent = '';
    host.appendChild(card);

    // Measuring before the fonts arrive would fit the text in the
    // fallback font's metrics.
    await Promise.all(['italic 900 80px Kanit', '600 132px "Inter Tight"', '500 33px Inter', '40px "STIX Two Text"']
      .map((f) => document.fonts.load(f).catch(() => {})));
    await fitCondition(text, printable(conditionText(data.condition)));
    // The words come first: what is behind them takes the room they leave.
    const titleTop = low.offsetTop;
    card.style.setProperty('--sc-title', titleTop + 'px');
    if (steps.length) drawFigure(back, steps, titleTop);
    else if (solution && !(await drawFormulas(back, solution, titleTop))) await drawProse(back, solution);
    await document.fonts.ready;
    return card;
  }

  /* ── The stored image and the link's text ─────────────────────────── */

  // Bump when the card's look changes: the editor then offers to redraw
  // every stored image made with an older design (share.design).
  // 2: the stored image is 1280×720 instead of 1920×1080.
  // 3: Ocean dark instead of Ocean light.
  // 4: Paper dark (the redesign's themes), with a blurred glow.
  // 5: Chalkboard, the figure or the formulas large behind the words; a 4K
  //    poster is stored too.
  const DESIGN = 5;

  // What is stored, in pixels across. The link's picture stays small: apps
  // show it at a few hundred pixels, and the lighter it is the sooner it
  // appears (about 100 kB). Keep in step with og:image:width/height in
  // cloudflare/functions/s/[[key]].ts. The poster is what readers download
  // (the Solution screen's Poster button), about 240 kB.
  const PICTURES = {
    image: { width: 1280, type: 'image/jpeg', quality: 0.9 },
    poster: { width: 3840, type: 'image/webp', quality: 0.92 },
  };

  // The card's Google fonts. Their stylesheet is from another site, so its
  // rules can't be read off the page like those of the page's own fonts
  // (MathJax, TikZ): it is fetched. A font missing from the picture falls
  // back to another one, drawn over a layout measured with the real one.
  const FONT_CSS_URL = 'https://fonts.googleapis.com/css2?family=Inter:wght@500'
    + '&family=Inter+Tight:wght@600&family=STIX+Two+Text:ital,wght@0,400;1,400'
    + '&family=Kanit:ital,wght@1,900&display=swap';
  const dataUrl = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  // Every font file and stylesheet is fetched once per page.
  const fetched = new Map();
  function once(url, read) {
    if (!fetched.has(url)) {
      fetched.set(url, fetch(url).then((res) => {
        if (!res.ok) throw new Error('could not load the card fonts');
        return read(res);
      }).catch((e) => { fetched.delete(url); throw e; }));
    }
    return fetched.get(url);
  }

  const bare = (family) => family.trim().replace(/^["']|["']$/g, '');
  const srcUrl = (css) => (/url\(\s*["']?([^"')]+)["']?\s*\)/.exec(css) || [])[1];

  /** Every @font-face the page knows: { family, range, css, url }. */
  async function fontFaces() {
    const faces = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch (e) { continue; }   // another site's
      for (const rule of rules) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const url = srcUrl(rule.cssText);
        if (!url) continue;
        faces.push({ css: rule.cssText, url, at: new URL(url, sheet.href || document.baseURI).href,
          family: bare(rule.style.getPropertyValue('font-family')), range: rule.style.getPropertyValue('unicode-range') });
      }
    }
    for (const css of (await once(FONT_CSS_URL, (res) => res.text())).match(/@font-face\s*\{[^}]*\}/g) || []) {
      const url = srcUrl(css);
      faces.push({ css, url, at: url, family: bare(/font-family:([^;]+)/.exec(css)[1]), range: (/unicode-range:([^;}]+)/.exec(css) || [])[1] || '' });
    }
    return faces;
  }

  const ranges = (text) => (text ? text.split(',').map((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
    return from.includes('?') ? [parseInt(from.replace(/\?/g, '0'), 16), parseInt(from.replace(/\?/g, 'F'), 16)]
      : [parseInt(from, 16), parseInt(to || from, 16)];
  }) : null);

  /** The @font-face rules the card needs, their files inlined: the families
      in `families` that have one of `characters` (code points). */
  async function fontCSS(families, characters) {
    const needed = (await fontFaces()).filter((f) => {
      if (!families.has(f.family)) return false;
      const r = ranges(f.range);
      return !r || characters.some((c) => r.some(([a, b]) => c >= a && c <= b));
    });
    return (await Promise.all(needed.map(async (f) =>
      f.css.replace(f.url, await once(f.at, async (res) => dataUrl(await res.blob())))))).join('\n');
  }

  /* ── The card as a picture ──
     The browser draws HTML into a canvas only from an SVG that carries
     everything itself. So the card is copied with its computed styles, but
     only the properties below (all of them would be some 350 per element,
     and most of the time of making a card), equal ones shared as a class. */
  const BOX_PROPS = ('display position left top right bottom width height min-width min-height max-width max-height box-sizing '
    + 'margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left '
    + 'border-top border-right border-bottom border-left border-radius border-collapse border-spacing '
    + 'font-family font-size font-weight font-style font-stretch font-variant font-feature-settings font-kerning line-height letter-spacing word-spacing '
    + 'color background-color background-image opacity visibility overflow-x overflow-y z-index '
    + 'text-align text-indent text-transform text-decoration-line vertical-align white-space overflow-wrap word-break hyphens direction unicode-bidi '
    + 'flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content row-gap column-gap order '
    + 'float clear table-layout transform transform-origin mix-blend-mode mask-image text-overflow clip-path').split(' ');
  // Inside a drawing everything else is in its own attributes, which the copy keeps.
  const DRAWING_PROPS = ['fill', 'stroke', 'stroke-width', 'color', 'stop-color', 'font-family'];

  function copyStyled(card) {
    const classes = new Map(), pseudo = [], families = new Set(), characters = new Set();
    const read = (style, props) => props.map((p) => `${p}:${style.getPropertyValue(p)}`).join(';');
    const note = (style, text) => {
      style.getPropertyValue('font-family').split(',').forEach((f) => families.add(bare(f)));
      for (const c of text) characters.add(c.codePointAt(0));
    };
    const ownText = (e) => { let s = ''; e.childNodes.forEach((n) => { if (n.nodeType === 3) s += n.data; }); return s; };

    const copy = card.cloneNode(true);
    const from = [card, ...card.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((e, i) => {
      const drawing = e instanceof SVGElement && !!e.ownerSVGElement;
      const style = getComputedStyle(e);
      const css = read(style, drawing ? DRAWING_PROPS : BOX_PROPS);
      if (!classes.has(css)) classes.set(css, 'k' + classes.size);
      let name = classes.get(css);
      note(style, ownText(e));
      if (!drawing) {
        for (const which of ['::before', '::after']) {   // MathJax draws its letters there
          const p = getComputedStyle(e, which), content = p.getPropertyValue('content');
          if (!content || content === 'none' || content === 'normal') continue;
          const own = 'p' + pseudo.length;
          pseudo.push(`.${own}${which}{content:${content};${read(p, BOX_PROPS)}}`);
          name += ' ' + own;
          note(p, content.replace(/^"|"$/g, ''));
        }
      }
      const t = to[i];
      t.removeAttribute('style');
      t.setAttribute('class', name);
    });
    return { copy, families, characters: [...characters],
      css: [...classes].map(([css, name]) => `.${name}{${css}}`).join('\n') + pseudo.join('\n') };
  }

  async function toImage(card) {
    const { copy, css, families, characters } = copyStyled(card);
    const style = document.createElement('style');
    // Its own place in the page (far off the screen) is not the picture's.
    style.textContent = `${await fontCSS(families, characters)}\n${css}`;
    copy.prepend(style);
    // A font that is second in a font-family (MathJax lists a helper font
    // before each of its own) is only asked for once the first has loaded,
    // too late for the picture: its letters stay blank. So each is also
    // used by itself, unseen.
    const fonts = document.createElement('div');
    fonts.style.cssText = 'position:absolute;left:0;top:0;opacity:0;font-size:8px';
    families.forEach((f) => {
      const span = el('span', null, 'x1');
      span.style.fontFamily = `"${f}"`;
      fonts.appendChild(span);
    });
    copy.appendChild(fonts);
    const html = new XMLSerializer().serializeToString(copy);
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><foreignObject width="${W}" height="${H}">${html}</foreignObject></svg>`);
    await img.decode();
    return img;
  }

  /* ── Compressing, on the other processor cores ──
     A poster takes longer to compress than to draw, and unlike drawing it
     can be done outside the page: each worker gets the drawn card and
     answers with both files as data: URLs. */
  /* global FileReaderSync */
  function pictureWorker(pictures) {
    onmessage = async ({ data: { id, drawn } }) => {
      try {
        const out = {};
        for (const [name, { width, type, quality }] of Object.entries(pictures)) {
          const canvas = new OffscreenCanvas(width, Math.round(width * drawn.height / drawn.width));
          const g = canvas.getContext('2d', { alpha: false });
          g.imageSmoothingQuality = 'high';
          g.drawImage(drawn, 0, 0, canvas.width, canvas.height);
          const blob = await canvas.convertToBlob({ type, quality });
          // A browser that can't write WebP (Safari) answers with a PNG.
          if (blob.type === type) out[name] = new FileReaderSync().readAsDataURL(blob);
        }
        drawn.close();
        postMessage({ id, out });
      } catch (e) { postMessage({ id, error: String((e && e.message) || e) }); }
    };
  }

  const CORES = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  const workers = [];       // { worker, jobs }
  const jobs = new Map();   // id -> { resolve, reject, lane }
  let lastJob = 0;

  function compress(drawn) {
    let lane = workers.find((w) => !w.jobs);
    if (!lane && workers.length < CORES) {
      const url = URL.createObjectURL(new Blob([`(${pictureWorker})(${JSON.stringify(PICTURES)})`], { type: 'text/javascript' }));
      lane = { worker: new Worker(url), jobs: 0 };
      lane.worker.onmessage = ({ data: { id, out, error } }) => {
        const job = jobs.get(id);
        jobs.delete(id);
        job.lane.jobs--;
        if (error) job.reject(new Error(error)); else job.resolve(out);
      };
      workers.push(lane);
    }
    lane = lane || workers.reduce((a, b) => (b.jobs < a.jobs ? b : a));
    lane.jobs++;
    return new Promise((resolve, reject) => {
      const id = ++lastJob;
      jobs.set(id, { resolve, reject, lane });
      lane.worker.postMessage({ id, drawn }, [drawn]);
    });
  }

  /** Draws a card from build(). Resolves once the card itself is no longer
      needed, with { files }: a promise of the stored pictures, { image,
      poster } as data: URLs (no poster from a browser that can't write
      WebP). Several may be compressing at once. */
  async function draw(card) {
    const img = await toImage(card);
    const canvas = new OffscreenCanvas(PICTURES.poster.width, PICTURES.poster.width * H / W);
    const g = canvas.getContext('2d', { alpha: false });
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const files = compress(canvas.transferToImageBitmap());
    files.catch(() => {});   // for whoever awaits it; never unhandled meanwhile
    return { files };
  }

  const SYMBOLS = {
    times: '×', cdot: '·', pm: '±', mp: '∓', circ: '°', infty: '∞', to: '→', rightarrow: '→',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', sim: '∼', propto: '∝',
    partial: '∂', nabla: '∇', degree: '°', ell: 'ℓ', hbar: 'ħ', sqrt: '√', int: '∫', sum: 'Σ',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ',
    eta: 'η', theta: 'θ', vartheta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ',
    pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  };
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻', '+': '⁺' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };
  const script = (s, map, mark) => ([...s].every((c) => map[c]) ? [...s].map((c) => map[c]).join('') : mark + s);

  /** LaTeX maths as readable plain text, for the link description (which
      apps show as text, not typeset). Good enough for what problems use:
      symbols, \text{}, fractions, simple powers and indices. */
  function mathToText(tex) {
    let s = tex;
    for (let i = 0; i < 4; i++) {           // innermost groups first
      s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|vb|vu|mathsf)\{([^{}]*)\}/g, '$1')
        .replace(/\\(?:dd)\{([^{}]*)\}/g, 'd$1')
        .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
        .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
        .replace(/\^\{([^{}]*)\}/g, (m, x) => script(x, SUP, '^'))
        .replace(/_\{([^{}]*)\}/g, (m, x) => script(x, SUB, '_'));
    }
    return s
      .replace(/\^([0-9])/g, (m, x) => SUP[x]).replace(/_([0-9])/g, (m, x) => SUB[x])
      .replace(/\\([A-Za-z]+)/g, (m, name) => SYMBOLS[name] || '')
      .replace(/\\[,;:! ]/g, ' ').replace(/\\%/g, '%')
      .replace(/\((\w)\)\/\((\w)\)/g, '$1/$2')   // (a)/(b) -> a/b for single letters
      .replace(/[{}]/g, '').replace(/\\/g, '')
      .replace(/\s+/g, ' ').trim();
  }

  /** og:title for a shared link to this solution. The description is left
      empty on purpose: the preview shows only the title and the card (the
      function serving /s/ links writes none either). mathToText above stays
      for when a description comes back.
      by: as for build() (names the author of a non-default version). */
  function linkText({ app, label, condition, by }) {
    const description = '';
    const name = String(by || '').replace(/^@/, '').trim();
    return { title: `${label} | Solution${name ? ' by @' + name : ''} | ${app}`, description };
  }

  return { W, H, TEXT_CAP, DESIGN, CORES, build, draw, linkText, conditionText };
})();
