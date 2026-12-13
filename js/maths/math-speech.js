// ── A spoken label for every formula ──
// MathJax can write these itself, but its way (the speech rule engine) took
// about 97% of the time a formula needed: 0.6 s for an average solution, for
// text only a screen reader uses. That part is switched off where MathJax is
// set up (html/page/mathjax.html, offline.html, editor/index.html: enableEnrichment,
// enableSpeech, enableBraille). Instead, each formula is read here from the
// tree MathJax has already built, in well under a millisecond, and its box
// gets role="img" and an aria-label: "v sub 0 squared over 2 g".
//
// Called by MathJax through options.renderActions on those pages, once per
// formula, right after it is typeset. The label is part of the formula's
// HTML, so maths saved for later (js/maths/math-cache.js, course/math) keeps it.
(function () {
  const WORDS = {
    '=': 'equals', '+': 'plus', '-': 'minus', '−': 'minus', '±': 'plus or minus', '∓': 'minus or plus',
    '×': 'times', '⋅': 'times', '·': 'times', '∗': 'times', '*': 'times', '/': 'over', '÷': 'divided by', '∕': 'over',
    '<': 'is less than', '>': 'is greater than', '≤': 'is at most', '≥': 'is at least', '⩽': 'is at most', '⩾': 'is at least',
    '≪': 'is much less than', '≫': 'is much greater than', '≠': 'is not equal to', '≈': 'approximately equals',
    '≃': 'approximately equals', '≅': 'approximately equals', '∼': 'is about', '≡': 'is identical to', '∝': 'is proportional to',
    '→': 'goes to', '⟶': 'goes to', '⇒': 'implies', '⟹': 'implies', '⇔': 'is equivalent to', '⟺': 'is equivalent to', '↔': 'goes both ways to',
    '(': 'open bracket', ')': 'close bracket', '[': 'open square bracket', ']': 'close square bracket', '{': 'open brace', '}': 'close brace',
    '∫': 'integral', '∮': 'closed integral', '∬': 'double integral', '∭': 'triple integral', '∑': 'sum', '∏': 'product',
    '∂': 'partial', '∇': 'del', '∞': 'infinity', '√': 'square root', '∥': 'is parallel to', '⟂': 'is perpendicular to', '⊥': 'perpendicular',
    '∠': 'angle', '°': 'degrees', '∘': 'degrees', '′': 'prime', '″': 'double prime', '%': 'percent', '…': 'and so on', '⋯': 'and so on',
    '∈': 'in', '∴': 'therefore', '∵': 'because', 'ℏ': 'h bar', 'ℓ': 'l', '|': 'bar', '∣': 'bar', '‖': 'double bar',
    '⟨': 'open angle bracket', '⟩': 'close angle bracket', '⊙': 'out of the page', '⊗': 'into the page',
  };
  'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma sigma tau upsilon phi chi psi omega'
    .split(' ').forEach((name, i) => {
      WORDS[String.fromCharCode(0x3b1 + i)] = name;
      if (i !== 17) WORDS[String.fromCharCode(0x391 + i)] = 'capital ' + name;   // 17: the final sigma has no capital
    });
  Object.assign(WORDS, { 'ϵ': 'epsilon', 'ϑ': 'theta', 'ϕ': 'phi', 'ϱ': 'rho', 'ϖ': 'pi', 'ς': 'sigma', 'µ': 'mu', '∆': 'capital delta', 'Δ': 'delta', 'Ω': 'ohm' });
  const ACCENTS = { '→': 'vector', '⃗': 'vector', '^': 'hat', '̂': 'hat', 'ˆ': 'hat', '¯': 'bar', '‾': 'bar', '―': 'bar', '_': 'bar', '̄': 'bar', '˙': 'dot', '.': 'dot', '¨': 'double dot', '~': 'tilde', '˜': 'tilde', '⏞': '', '⏟': '' };

  const word = (t) => (Object.prototype.hasOwnProperty.call(WORDS, t) ? WORDS[t] : t);
  const text = (n) => (n.kind === 'text' ? n.getText() : (n.childNodes || []).map((c) => (c ? text(c) : '')).join(''));
  const plain = (n) => text(n).replace(/[⁡-⁤​]/g, '').trim();
  const join = (parts) => parts.filter(Boolean).join(' ').replace(/ +([,.;:])/g, '$1').replace(/ {2,}/g, ' ').trim();
  // One number, letter or word: needs no "end fraction" to be clear.
  const single = (s) => !/\s/.test(s.replace(/^minus /, ''));

  function power(node) {
    const t = plain(node);
    if (t === '2') return 'squared';
    if (t === '3') return 'cubed';
    if (t === '∘' || t === '°') return 'degrees';
    if (/^[′'’]+$/.test(t)) return t.length > 1 ? 'double prime' : 'prime';
    if (t === '*' || t === '∗') return 'star';
    const s = say(node);
    return s && 'to the power ' + s;   // \dv's empty exponent says nothing
  }
  const under = (node) => { const s = say(node); return s && 'sub ' + s; };

  function accent(base, mark) {
    const a = ACCENTS[plain(mark)];
    if (a === undefined) return null;
    const b = say(base);
    return a === 'vector' ? 'vector ' + b : a === 'hat' ? b + ' hat' : join([b, a]);
  }

  function row(nodes) {
    return join(nodes.map((n) => (n ? say(n) : '')));
  }

  function say(n) {
    const c = n.childNodes || [];
    switch (n.kind) {
      case 'text': return n.getText();
      case 'mspace': case 'mphantom': case 'maligngroup': case 'malignmark': case 'annotation': case 'annotation-xml': return '';
      case 'mi': case 'mo': {
        const t = plain(n);
        if (!t) return '';
        return t.length === 1 || Object.prototype.hasOwnProperty.call(WORDS, t) ? word(t) : [...t].some((ch) => /[α-ωΑ-Ω]/.test(ch)) ? [...t].map(word).join(' ') : t;
      }
      case 'mn': return plain(n).replace('−', 'minus ').replace(/%$/, ' percent');
      case 'mtext': return text(n).replace(/ /g, ' ').split(/(\s+)/).map((w) => word(w)).join('').trim();
      case 'mfrac': {
        const a = say(c[0]), b = say(c[1]);
        return single(a) && single(b) ? `${a} over ${b}` : `fraction ${a} over ${b} end fraction`;
      }
      case 'msqrt': { const a = row(c); return single(a) ? `square root of ${a}` : `square root of ${a} end root`; }
      case 'mroot': return `root ${say(c[1])} of ${say(c[0])} end root`;
      case 'msup': return join([say(c[0]), power(c[1])]);
      case 'msub': return join([say(c[0]), under(c[1])]);
      case 'msubsup': {
        if (/^[∫∮∬∭]$/.test(plain(c[0]))) return join([say(c[0]), 'from', say(c[1]), 'to', say(c[2]), 'of']);
        return join([say(c[0]), under(c[1]), power(c[2])]);
      }
      case 'mover': {
        const a = accent(c[0], c[1]);
        return a === null ? join([say(c[0]), 'with', say(c[1]), 'above']) : a;
      }
      case 'munder': {
        const a = accent(c[0], c[1]);
        if (a !== null) return a;
        return join([say(c[0]), /^[∑∏]$/.test(plain(c[0])) ? 'over' : 'with', say(c[1]), /^[∑∏]$/.test(plain(c[0])) ? 'of' : 'below']);
      }
      case 'munderover': return join([say(c[0]), 'from', say(c[1]), 'to', say(c[2]), 'of']);
      case 'mtable': return c.map(say).filter(Boolean).join('; ');
      case 'mlabeledtr': return row(c.slice(1));   // without the equation's number
      case 'merror': return 'formula with an error';
      default: return row(c);   // math, mrow, mstyle, TeXAtom, mtr, mtd, menclose, ...
    }
  }

  /** Labels one MathJax MathItem's box; leaves a labelled one alone. */
  window.labelMath = function (item) {
    const box = item && item.typesetRoot;
    if (!box || !box.setAttribute || box.hasAttribute('aria-label') || !item.root) return;
    try {
      const label = say(item.root);
      if (!label) return;
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', label);
    } catch (e) { /* a label must never stop the maths */ }
  };
})();
