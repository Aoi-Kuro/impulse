"""The colours of the design themes, in one place.

    python tools/themes/build_themes.py           write every file below
    python tools/themes/build_themes.py --check   only say which are out of step

Edit a palette here and run it. It writes:

    css/themes.css                  the themes on the site and in the editor
    html/shared/theme-list.html     their names, fonts and preview colours
                                    (window.RD_THEMES)
    html/shared/theme-colours.html  the same themes, smaller, for the pages
                                    that don't load the site's CSS: 404,
                                    offline, Download and Privacy
    editor/share-card.css, tools/preview/site-preview.html
                                    only the block between the two
                                    "theme colours" comments

Each palette gives the core colours; everything else (borders, lines, chips,
switches, tinted backgrounds, the Stats activity map) is derived from them in
one shared block, so every theme is complete by construction. Impulse (the
default) is not here: its colours are css/base.css, read from there. After
changing them there, run this too.

`npm run static` (tools/checks) fails when a file is out of step.
"""
import json
import re
import sys
from pathlib import Path

# name, sans/display/mono: fonts. site_fonts: the Google Fonts it needs that
# the site loads for every theme anyway (index.html); more_fonts: the rest.
# dark/light: core colours.
# keys: bg surface surface2 text text2 muted accent onbtn accent2 good part bad
#       sets (4 Stats set colours) svgb svgr (figure blue/red) fig (figure bg)
THEMES = {
    'paper': dict(
        name='Paper', site_fonts='',
        more_fonts='family=Literata:wght@400;500;600;700&family=Fraunces:wght@500;600;700',
        sans="'Literata', Georgia, serif", display="'Fraunces', Georgia, serif",
        mono="'Roboto Mono', 'IBM Plex Mono', monospace",
        dark=dict(bg='#1b1712', surface='#25201a', surface2='#2f2920', text='#ece3d3', text2='#d3c7b3',
                  muted='#9a8c78', accent='#e3a76f', onbtn='#1b1712', accent2='#8fb8de',
                  good='#9cc77f', part='#e8b25a', bad='#f07a6a',
                  sets=['#e3a76f', '#8fb8de', '#b5c98a', '#d9a3c4'], svgb='#8fb8de', svgr='#f08a7a', fig='#221d17'),
        light=dict(bg='#ebe3d2', surface='#fbf7ee', surface2='#fffdf8', text='#2b2520', text2='#4a4037',
                   muted='#857766', accent='#8c2f1b', onbtn='#ffffff', accent2='#1f4e79',
                   good='#3c6e2f', part='#9a5500', bad='#b0261c',
                   sets=['#8c2f1b', '#1f4e79', '#5b6f2a', '#a8741a'], svgb='#1f4e79', svgr='#a3301f', fig='#f4eee2'),
    ),
    'blueprint': dict(
        name='Blueprint', site_fonts='family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;600;700',
        more_fonts='',
        sans="'IBM Plex Sans', system-ui, sans-serif", display="'IBM Plex Mono', monospace",
        mono="'Roboto Mono', 'IBM Plex Mono', monospace",
        dark=dict(bg='#0b2342', surface='#0f2f58', surface2='#143a6a', text='#e6f1ff', text2='#c3d8f2',
                  muted='#86a3c8', accent='#5fd0ff', onbtn='#04203d', accent2='#ffcf5c',
                  good='#6ee0a0', part='#ffcf5c', bad='#ff7a7a',
                  sets=['#5fd0ff', '#ffcf5c', '#9be37a', '#ff9ec4'], svgb='#5fd0ff', svgr='#ff8a8a', fig='#0d2a4f'),
        light=dict(bg='#dfe8f4', surface='#f6faff', surface2='#ffffff', text='#0d2a4d', text2='#24456e',
                   muted='#5d7699', accent='#0b5cad', onbtn='#ffffff', accent2='#c2410c',
                   good='#1c7c4a', part='#a85600', bad='#c0262d',
                   sets=['#0b5cad', '#c2410c', '#2f855a', '#7c3aed'], svgb='#0b5cad', svgr='#c0262d', fig='#edf3fb'),
    ),
    'chalk': dict(
        name='Chalkboard', site_fonts='',
        more_fonts='family=Nunito:wght@400;600;700;800&family=Patrick+Hand',
        sans="'Nunito', system-ui, sans-serif", display="'Patrick Hand', 'Nunito', sans-serif",
        mono="'Roboto Mono', 'Space Mono', monospace",
        dark=dict(bg='#1f2b26', surface='#27362f', surface2='#2f4038', text='#f1f0e8', text2='#d9d8cc',
                  muted='#93a199', accent='#f6d860', onbtn='#1f2b26', accent2='#f2a0b8',
                  good='#9fe0a8', part='#f6c060', bad='#ff8c7a',
                  sets=['#f6d860', '#8fd3f5', '#f2a0b8', '#b8e986'], svgb='#8fd3f5', svgr='#f2a0b8', fig='#24322c'),
        light=dict(bg='#dfe7df', surface='#f8faf6', surface2='#ffffff', text='#1e2b25', text2='#34453d',
                   muted='#66786e', accent='#2f6f4f', onbtn='#ffffff', accent2='#c2507a',
                   good='#2f7d3f', part='#9a6200', bad='#c23a2b',
                   sets=['#2f6f4f', '#2a6fb0', '#c2507a', '#b07a00'], svgb='#2a6fb0', svgr='#c2507a', fig='#eef2ed'),
    ),
    'phosphor': dict(
        name='Phosphor', site_fonts='family=Space+Mono:wght@400;700',
        more_fonts='family=VT323',
        sans="'Space Mono', monospace", display="'VT323', 'Space Mono', monospace",
        mono="'Space Mono', monospace",
        dark=dict(bg='#090b07', surface='#10150d', surface2='#171d12', text='#b6f39a', text2='#9fdc84',
                  muted='#62904f', accent='#ffb000', onbtn='#090b07', accent2='#66e0ff',
                  good='#7dff6a', part='#ffb000', bad='#ff5f56',
                  sets=['#7dff6a', '#ffb000', '#66e0ff', '#ff7edb'], svgb='#66e0ff', svgr='#ff6f66', fig='#0c100a'),
        light=dict(bg='#e4ecdb', surface='#f6f9f1', surface2='#ffffff', text='#1a2a14', text2='#2c4022',
                   muted='#5e7255', accent='#0f7a2f', onbtn='#ffffff', accent2='#b35c00',
                   good='#1f7a2a', part='#9a5400', bad='#b3261e',
                   sets=['#0f7a2f', '#b35c00', '#1d6fa5', '#9b2c8f'], svgb='#1d6fa5', svgr='#b3261e', fig='#eef3e8'),
    ),
    'twilight': dict(
        name='Twilight', site_fonts='family=Quicksand:wght@400;500;600;700',
        more_fonts='family=Fredoka:wght@400;500;600;700',
        sans="'Quicksand', system-ui, sans-serif", display="'Fredoka', 'Fredoka Extra', 'Quicksand', sans-serif",
        mono="'Roboto Mono', 'Space Mono', monospace",
        dark=dict(bg='#1d1730', surface='#282042', surface2='#30284f', text='#f3edff', text2='#d8cff0',
                  muted='#9d92c0', accent='#c4a5ff', onbtn='#1d1730', accent2='#ffb38a',
                  good='#8ee3b8', part='#ffc98a', bad='#ff8fa3',
                  sets=['#c4a5ff', '#ffb38a', '#8ee3e0', '#ff9fd0'], svgb='#9fc0ff', svgr='#ff8fa3', fig='#231c3a'),
        light=dict(bg='#efe4f4', surface='#fffaff', surface2='#ffffff', text='#2d2340', text2='#463a5c',
                   muted='#83779a', accent='#7c4dff', onbtn='#ffffff', accent2='#e0673a',
                   good='#2e8a5e', part='#a85a14', bad='#d23a5c',
                   sets=['#7c4dff', '#e0673a', '#1c8f8a', '#c2408f'], svgb='#3d6fd8', svgr='#d23a5c', fig='#f6eff8'),
    ),
}

# Page backgrounds that make a theme more than a palette. `body` paints the
# page; screens that paint their own background simply cover it.
PATTERNS = {
    'blueprint': ("linear-gradient(color-mix(in srgb, var(--accent) 9%, transparent) 1px, transparent 1px),"
                  " linear-gradient(90deg, color-mix(in srgb, var(--accent) 9%, transparent) 1px, transparent 1px)",
                  "28px 28px"),
    'paper': ("radial-gradient(color-mix(in srgb, var(--text) 5%, transparent) 0.7px, transparent 0.8px)", "6px 6px"),
    'phosphor': ("repeating-linear-gradient(0deg, color-mix(in srgb, var(--text) 4%, transparent) 0 1px, transparent 1px 3px)", "auto"),
    'chalk': ("radial-gradient(ellipse at 30% 20%, color-mix(in srgb, var(--text) 5%, transparent), transparent 60%),"
              " radial-gradient(ellipse at 80% 90%, color-mix(in srgb, var(--text) 4%, transparent), transparent 55%)", "auto"),
    'twilight': ("linear-gradient(160deg, color-mix(in srgb, var(--accent) 14%, var(--bg)), var(--bg) 45%,"
                 " color-mix(in srgb, var(--accent2) 12%, var(--bg)))", "auto"),
}


def rgb(h):
    h = h.lstrip('#')
    return ', '.join(str(int(h[i:i + 2], 16)) for i in (0, 2, 4))


def palette(p, light):
    v = {
        '--bg': p['bg'], '--surface': p['surface'], '--surface-2': p['surface2'],
        '--text': p['text'], '--rd-text2': p['text2'], '--muted': p['muted'], '--splash-color': p['muted'],
        '--accent': p['accent'], '--accent-rgb': rgb(p['accent']),
        '--accent2': p['accent2'], '--accent2-rgb': rgb(p['accent2']),
        '--correct': p['good'], '--correct-rgb': rgb(p['good']),
        '--partial': p['part'], '--partial-rgb': rgb(p['part']),
        '--wrong': p['bad'], '--wrong-rgb': rgb(p['bad']),
        '--rd-good': p['good'], '--rd-part': p['part'], '--rd-bad': p['bad'], '--rd-warn': p['part'],
        '--svg-blue': p['svgb'], '--svg-red': p['svgr'], '--rd-fig': p['fig'],
        '--rd-btn': p['accent'], '--rd-sel': p['accent'], '--rd-on-btn': p['onbtn'], '--rd-on-mark': p['onbtn'],
        '--rd-input': p['surface2'] if light else p['bg'],
        '--rd-seg-on': p['surface2'] if light else f"color-mix(in srgb, {p['text']} 20%, {p['surface']})",
        '--chrome-dark': p['bg'] if not light else p['text'],
        # Screens' own per-mode colours (forum bars, Settings tab, PDF stage).
        '--fm-bar': p['surface2'] if light else f"color-mix(in srgb, {p['surface']} 50%, {p['bg']})",
        '--set-tab-on': p['surface2'] if light else f"color-mix(in srgb, {p['text']} 10%, {p['surface']})",
        '--pdfx-stage': f"color-mix(in srgb, {p['text']} 5%, {p['bg']})",
    }
    for i, c in enumerate(p['sets'], 1):
        v[f'--rd-set{i}'] = c
    return v


def block(sel, v, important=True):
    imp = ' !important' if important else ''
    return sel + ' {\n' + ''.join(f'  {k}: {val}{imp};\n' for k, val in v.items()) + '}\n'


THEMES_CSS = '''/* Generated by tools/themes/build_themes.py: edit the palettes there and rerun.
   Design themes, each with a dark and a light version. Impulse (the
   default) is css/base.css itself and has no block here. */

/* The Kazakh letters Fredoka (Twilight's title font) lacks, built from its own
   shapes by tools/fonts/build_fredoka_extra.py. */
@font-face { font-family: 'Fredoka Extra'; font-weight: 400; font-display: swap; src: url('/vendor/fonts/fredoka-extra/FredokaExtra-400.woff') format('woff'); unicode-range: U+011E-011F, U+0130, U+015E-015F, U+016A-016B; }
@font-face { font-family: 'Fredoka Extra'; font-weight: 500; font-display: swap; src: url('/vendor/fonts/fredoka-extra/FredokaExtra-500.woff') format('woff'); unicode-range: U+011E-011F, U+0130, U+015E-015F, U+016A-016B; }
@font-face { font-family: 'Fredoka Extra'; font-weight: 600; font-display: swap; src: url('/vendor/fonts/fredoka-extra/FredokaExtra-600.woff') format('woff'); unicode-range: U+011E-011F, U+0130, U+015E-015F, U+016A-016B; }
@font-face { font-family: 'Fredoka Extra'; font-weight: 700; font-display: swap; src: url('/vendor/fonts/fredoka-extra/FredokaExtra-700.woff') format('woff'); unicode-range: U+011E-011F, U+0130, U+015E-015F, U+016A-016B; }

/* What every theme derives from its palette (both versions). html carries
   data-rd-theme (set in html/page/before-paint.html, so the first paint is right);
   html[...] body outranks base.css's body / body.light blocks. */
html[data-rd-theme] body {
  --border: color-mix(in srgb, var(--text) 14%, var(--bg)) !important;
  --rd-line: color-mix(in srgb, var(--text) 10%, transparent);
  --rd-dash: color-mix(in srgb, var(--text) 22%, transparent);
  --rd-seg: color-mix(in srgb, var(--text) 7%, transparent);
  --rd-switch-off: color-mix(in srgb, var(--text) 22%, var(--surface));
  --rd-knob-off: color-mix(in srgb, var(--text) 50%, var(--surface));
  --rd-ring-bg: color-mix(in srgb, var(--text) 9%, transparent);
  --rd-chip: color-mix(in srgb, var(--text) 8%, var(--surface));
  --rd-none: color-mix(in srgb, var(--text) 10%, var(--surface));
  --rd-float: var(--surface-2);
  --rd-pop: var(--surface-2);
  --accent-dim: color-mix(in srgb, var(--accent) 24%, var(--bg)) !important;
  --rd-btn-hover: color-mix(in srgb, var(--rd-btn) 88%, var(--text));
  --rd-good-bg: color-mix(in srgb, var(--rd-good) 14%, transparent);
  --rd-part-bg: color-mix(in srgb, var(--rd-part) 14%, transparent);
  --rd-bad-bg: color-mix(in srgb, var(--rd-bad) 14%, transparent);
  --rd-warn-bg: color-mix(in srgb, var(--rd-warn) 14%, transparent);
  --rd-flag: var(--accent2);
  --rd-flag-bg: color-mix(in srgb, var(--accent2) 15%, transparent);
  --rd-cube-left: color-mix(in srgb, var(--text) 85%, var(--bg));
  --font-display: var(--rd-theme-display);
  --fm-glass: color-mix(in srgb, var(--surface-2) 80%, transparent);
  --fm-bot-bg: color-mix(in srgb, var(--accent) 16%, transparent);
  --fm-quote-bg: color-mix(in srgb, var(--text) 4%, transparent);
  --ld-lock: var(--rd-part);
  --ld-lock-bg: var(--rd-part-bg);
}
/* The background pattern, on the page and on every screen that covers it.
   Fixed to the window, so the screens' copy lines up with the page's and
   no edge or gap shows. Settings > Plain background (html.rd-plain-bg)
   turns it off. */
html[data-rd-theme]:not(.rd-plain-bg) :is(body, #forumScreen, #licenseScreen, #manualScreen, #settingsScreen,
    #solutionScreen, #reviewScreen, #statsScreen, #choicePage, .loading-screen) {
  background-image: var(--rd-pattern);
  background-size: var(--rd-pattern-size);
  background-attachment: fixed;
}
/* Touch screens: a fixed background is repainted on every scrolled frame
   (scroll lag, user 2026-12-05), so there the dots scroll with the page. */
@media (pointer: coarse) {
  /* Not the one-screen gradients (Twilight, Chalk), drawn to the viewport. */
  html[data-rd-theme]:not(.rd-plain-bg):not([data-rd-theme="twilight"]):not([data-rd-theme="chalk"]) :is(body, #forumScreen, #licenseScreen, #manualScreen, #settingsScreen,
      #solutionScreen, #reviewScreen, #statsScreen, #choicePage, .loading-screen) { background-attachment: scroll; }
}
/* The Stats ML chance map: likely right in the theme's blue, likely wrong
   in its red (the figures' pair, always far apart; the accent can be a red
   itself, as in Paper, and both ends looked the same). */
html[data-rd-theme] body :is(#statsScreen, .am-tip) .am-b4 { background: var(--svg-blue); }
html[data-rd-theme] body :is(#statsScreen, .am-tip) .am-b3 { background: color-mix(in srgb, var(--svg-blue) 50%, transparent); }
html[data-rd-theme] body :is(#statsScreen, .am-tip) .am-b2 { background: var(--rd-none); }
html[data-rd-theme] body :is(#statsScreen, .am-tip) .am-b1 { background: color-mix(in srgb, var(--svg-red) 45%, transparent); }
html[data-rd-theme] body :is(#statsScreen, .am-tip) .am-b0 { background: var(--svg-red); }
html[data-rd-theme] body #statsScreen .am-solved::after { background: var(--rd-on-btn); }
html[data-rd-theme] body #statsScreen .am-missed::after { border-color: var(--rd-on-btn); }
'''


def themes_css():
    out = [THEMES_CSS]
    for tid, t in THEMES.items():
        fonts = {'--sans': t['sans'], '--mono': t['mono'], '--rd-theme-display': t['display']}
        out.append(f'\n/* ── {tid} ── */\n')
        out.append(block(f'html[data-rd-theme="{tid}"] body', {**palette(t['dark'], False), **fonts}))
        out.append(block(f'html[data-rd-theme="{tid}"] body.light', palette(t['light'], True)))
        if tid in PATTERNS:
            img, size = PATTERNS[tid]
            out.append(f'html[data-rd-theme="{tid}"] body {{ --rd-pattern: {img}; --rd-pattern-size: {size}; }}\n')
    # The user's chosen font (Settings > Font) still wins over the theme's;
    # html/page/before-paint.html sets --sans/--mono only, so headings follow it too.
    out.append('\nhtml[data-rd-theme][data-ui-font] body { --font-display: var(--ui-font); }\n')
    return ''.join(out)


def impulse():
    """Impulse's dark and light colours, read from css/base.css, with the
    palettes' names for them."""
    css = re.sub(r'/\*.*?\*/', '', read('css/base.css'), flags=re.S)
    found = {}
    for sel, body in re.findall(r'^(body(?:\.light)?) \{(.*?)^\}', css, re.S | re.M):
        for name, value in re.findall(r'(--[\w-]+):\s*([^;!]+?)\s*(?:!important)?;', body):
            found.setdefault((sel, name), value)
    button = dict(re.findall(r'(--rd-(?:btn|on-btn)):\s*(#[0-9a-fA-F]{6});', css))
    names = {'bg': '--bg', 'surface': '--surface', 'surface2': '--surface-2', 'text': '--text', 'muted': '--muted',
             'accent': '--accent', 'accent2': '--accent2', 'part': '--partial', 'svgb': '--svg-blue', 'svgr': '--svg-red'}
    try:
        return {mode: {**{k: found[sel, v] for k, v in names.items()}, 'btn': button['--rd-btn'], 'onbtn': button['--rd-on-btn']}
                for mode, sel in (('dark', 'body'), ('light', 'body.light'))}
    except KeyError as e:
        raise SystemExit(f'css/base.css: no {e} where Impulse\'s colours are expected')


# ── html/shared/theme-list.html ──
def theme_list():
    own = impulse()
    # A Settings tile: page, card, text, accent. Impulse's light one shows the
    # button blue, the colour the eye meets first there.
    rows = [dict(id='default', name='{{site.appName}}', siteFonts='', fonts='', sans='', display="'Inter Tight', sans-serif",
                 dark=[own['dark'][k] for k in ('bg', 'surface2', 'text', 'accent')],
                 light=[own['light'][k] for k in ('bg', 'surface2', 'text', 'btn')])]
    for tid, t in THEMES.items():
        rows.append(dict(id=tid, name=t['name'], siteFonts=t['site_fonts'], fonts=t['more_fonts'], sans=t['sans'], display=t['display'],
                         **{mode: [t[mode][k] for k in ('bg', 'surface2', 'text', 'accent')] for mode in ('dark', 'light')}))
    return f"""<!-- Generated by tools/themes/build_themes.py: edit the themes there and rerun. -->
<script>
  // The design themes. dark and light are a small preview: page, card, text,
  // accent. siteFonts and fonts are the Google Fonts a theme uses: the site
  // loads the first for every theme anyway, other pages need both.
  window.RD_THEMES = [
{',{0}'.format(chr(10)).join('    ' + json.dumps(r, ensure_ascii=False) for r in rows)}
  ];
</script>
"""


# ── html/shared/theme-colours.html ──
def page_colours(p):
    return {'--bg': p['bg'], '--surface': p['surface'], '--tb-surface': p['surface'], '--text': p['text'], '--sec': p['muted'],
            '--accent': p['accent'], '--accent2': p['accent2'], '--btn': p.get('btn', p['accent']), '--on-btn': p['onbtn']}


def rule(sel, v, end=''):
    return f'  {sel} {{ ' + ' '.join(f'{k}: {val}{end};' for k, val in v.items()) + ' }\n'


def theme_colours():
    own = impulse()
    out = ["""<!-- Generated by tools/themes/build_themes.py: edit the themes there and rerun
     (Impulse's own colours: css/base.css). -->
<style>
""", rule(':root', page_colours(own['dark'])), rule('html.light', page_colours(own['light']))]
    for tid, t in THEMES.items():
        for mode, sel in (('dark', f'html[data-rd-theme="{tid}"]'), ('light', f'html.light[data-rd-theme="{tid}"]')):
            out.append(rule(sel, page_colours(t[mode]), ' !important'))
    known = ', '.join(f'[data-rd-theme="{tid}"]' for tid in THEMES)
    out.append(f"  /* A page's own --chip, --pill and --bar, in the theme's colours. */\n  html:is({known}) {{\n" + """    --chip: color-mix(in srgb, var(--text) 9%, var(--surface)) !important;
    --pill: color-mix(in srgb, var(--surface) 88%, transparent) !important;
    --bar: color-mix(in srgb, var(--surface) 85%, transparent) !important;
  }
""")
    for tid, (img, size) in PATTERNS.items():
        out.append(f'  html[data-rd-theme="{tid}"]:not(.rd-plain-bg) body {{ background-image: {img}; background-size: {size}; background-attachment: fixed; }}\n')
    # One-screen gradients stay fixed on a touch screen, as in themes.css.
    scroll = ', '.join(f'html[data-rd-theme="{tid}"]:not(.rd-plain-bg) body' for tid, (_, size) in PATTERNS.items() if tid not in ('twilight', 'chalk'))
    out.append(f'  @media (pointer: coarse) {{ {scroll} {{ background-attachment: scroll; }} }}\n</style>\n')
    return ''.join(out)


# ── One theme's colours inside a hand-written file ──
MARKED = re.compile(r'(/\* theme colours: (\w+) (dark|light), written by tools/themes/build_themes\.py \*/\n)(.*?)([ \t]*/\* end of theme colours \*/)', re.S)


def marked(path):
    def fill(m):
        p = THEMES[m.group(2)][m.group(3)]
        v = {'--bg': p['bg'], '--surface': p['surface'], '--text': p['text'], '--text2': p['text2'], '--muted': p['muted'],
             '--accent': p['accent'], '--accent-rgb': rgb(p['accent']), '--accent2': p['accent2'], '--accent2-rgb': rgb(p['accent2']),
             '--svg-blue': p['svgb'], '--svg-red': p['svgr']}
        pad = re.match(r'[ \t]*', m.group(5)).group(0)
        wanted = re.findall(r'(--[\w-]+):', m.group(4))
        return m.group(1) + ''.join(f'{pad}{k}: {v[k]};\n' for k in wanted) + m.group(5)
    text, n = MARKED.subn(fill, read(path))
    if n != 1:
        raise SystemExit(f'{path}: expected one "theme colours" block, found {n}')
    return text


ROOT = Path(__file__).resolve().parents[2]


def read(path):
    return (ROOT / path).read_text(encoding='utf-8')


def files():
    return {
        'css/themes.css': themes_css(),
        'html/shared/theme-list.html': theme_list(),
        'html/shared/theme-colours.html': theme_colours(),
        'editor/share-card.css': marked('editor/share-card.css'),
        'tools/preview/site-preview.html': marked('tools/preview/site-preview.html'),
    }


def main():
    check = sys.argv[1:] == ['--check']
    if sys.argv[1:] and not check:
        raise SystemExit(__doc__)
    stale = [path for path, text in files().items() if not (ROOT / path).is_file() or read(path) != text]
    if check:
        if stale:
            raise SystemExit('Out of step with tools/themes/build_themes.py (run it): ' + ', '.join(stale))
        print('The themes are in step.')
        return
    for path in stale:
        (ROOT / path).write_text(files()[path], encoding='utf-8')
    print('Wrote ' + ', '.join(stale) if stale else 'Nothing to change.')


if __name__ == '__main__':
    main()
