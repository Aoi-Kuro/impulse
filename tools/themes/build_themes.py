"""Builds css/themes.css: the redesign's design themes, each with a dark and
a light version. Impulse (the default) is css/redesign.css itself and has no
block here.

Each palette gives the core colours; everything else (borders, lines, chips,
switches, tinted backgrounds, the Stats activity map) is derived from them in
one shared block, so every theme is complete by construction. Edit a palette
here and rerun:  python tools/themes/build_themes.py
"""
from pathlib import Path

# name: display name, fonts, background pattern; dark/light: core colours.
# keys: bg surface surface2 text text2 muted accent onbtn accent2 good part bad
#       sets (4 Stats set colours) svgb svgr (figure blue/red) fig (figure bg)
THEMES = {
    'paper': dict(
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
        sans="'Quicksand', system-ui, sans-serif", display="'Fredoka', 'Quicksand', sans-serif",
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


out = ['''/* Generated by tools/themes/build_themes.py: edit the palettes there and rerun.
   Design themes, each with a dark and a light version. Impulse (the
   default) is css/redesign.css itself and has no block here. */
''']
out.append("""
/* What every theme derives from its palette (both versions). html carries
   data-rd-theme (set in index.html's <head>, so the first paint is right);
   html[...] body outranks redesign.css's body / body.light blocks. */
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
/* The Stats ML chance map: likely right in the theme's blue, likely wrong
   in its red (the figures' pair, always far apart; the accent can be a red
   itself, as in Paper, and both ends looked the same). */
html[data-rd-theme] body #statsScreen .am-b4 { background: var(--svg-blue); }
html[data-rd-theme] body #statsScreen .am-b3 { background: color-mix(in srgb, var(--svg-blue) 50%, transparent); }
html[data-rd-theme] body #statsScreen .am-b2 { background: var(--rd-none); }
html[data-rd-theme] body #statsScreen .am-b1 { background: color-mix(in srgb, var(--svg-red) 45%, transparent); }
html[data-rd-theme] body #statsScreen .am-b0 { background: var(--svg-red); }
html[data-rd-theme] body #statsScreen .am-solved::after { background: var(--rd-on-btn); }
html[data-rd-theme] body #statsScreen .am-missed::after { border-color: var(--rd-on-btn); }
""")

for tid, t in THEMES.items():
    fonts = {'--sans': t['sans'], '--mono': t['mono'], '--rd-theme-display': t['display']}
    out.append(f'\n/* ── {tid} ── */\n')
    out.append(block(f'html[data-rd-theme="{tid}"] body', {**palette(t['dark'], False), **fonts}))
    out.append(block(f'html[data-rd-theme="{tid}"] body.light', palette(t['light'], True)))
    if tid in PATTERNS:
        img, size = PATTERNS[tid]
        out.append(f'html[data-rd-theme="{tid}"] body {{ --rd-pattern: {img}; --rd-pattern-size: {size}; }}\n')

# The user's chosen font (Settings > Font) still wins over the theme's;
# index.html's rule sets --sans/--mono only, so headings follow it too.
out.append('\nhtml[data-rd-theme][data-ui-font] body { --font-display: var(--ui-font); }\n')

root = Path(__file__).resolve().parents[2]
(root / 'css' / 'themes.css').write_text(''.join(out), encoding='utf-8')
print('wrote css/themes.css', sum(len(x) for x in out), 'chars')
