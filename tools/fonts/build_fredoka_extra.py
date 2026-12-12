"""Fredoka (the Twilight theme's title font) has no ğ ū ş İ, which the
Kazakh splash lines use. This builds them from Fredoka's own letters and
accent marks, one file per weight, for css/themes.css ('Fredoka Extra').
Fredoka itself is untouched and still comes from Google Fonts.

    python tools/fonts/build_fredoka_extra.py

Needs fontTools. Downloads the four weights from Google Fonts and writes
vendor/fonts/fredoka-extra/. Every other font on the site has these letters.
"""
import io, pathlib, re, urllib.request
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent

OUT = pathlib.Path(__file__).resolve().parents[2] / 'vendor/fonts/fredoka-extra'
CAP_LIFT = 190   # Fredoka's own lift of a mark from a small to a capital letter (Ñ 180, É 197, Ö 200)
# letter: (base, mark, lift)
NEW = {
    'ğ': ('g', '\u0306', 0), 'Ğ': ('G', '\u0306', CAP_LIFT),
    'ū': ('u', '\u0304', 0), 'Ū': ('U', '\u0304', CAP_LIFT),
    'ş': ('s', '\u0327', 0), 'Ş': ('S', '\u0327', 0),
    'İ': ('I', '\u0307', 120),
}


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'curl/8'}), timeout=20).read()


def component(name, x, y):
    c = GlyphComponent()
    c.glyphName, c.x, c.y, c.flags = name, x, y, 0x4   # whole units
    return c


def build(weight):
    css = fetch(f'https://fonts.googleapis.com/css2?family=Fredoka:wght@{weight}').decode()
    font = TTFont(io.BytesIO(fetch(re.search(r'url\((.*?)\)', css).group(1))))
    opt = Options()
    opt.layout_features, opt.hinting, opt.name_IDs, opt.notdef_outline = [], False, ['*'], True
    sub = Subsetter(opt)
    sub.populate(unicodes={ord(c) for base, mark, _ in NEW.values() for c in base + mark})
    sub.subset(font)

    cmap, glyf, hmtx = font.getBestCmap(), font['glyf'], font['hmtx']
    added = {}
    for letter, (base, mark, lift) in NEW.items():
        b, m = cmap[ord(base)], cmap[ord(mark)]
        B, M = glyf[b], glyf[m]
        x = round((B.xMin + B.xMax) / 2 - (M.xMin + M.xMax) / 2)   # centred, as Fredoka's own accents are
        g = Glyph()
        g.numberOfContours = -1
        g.components = [component(b, 0, 0), component(m, x, lift)]
        name = f'uni{ord(letter):04X}'
        font.setGlyphOrder(font.getGlyphOrder() + [name])
        glyf.glyphs[name] = g
        glyf.glyphOrder = font.getGlyphOrder()
        g.recalcBounds(glyf)
        hmtx[name] = (hmtx[b][0], g.xMin)
        added[ord(letter)] = name
    for table in font['cmap'].tables:
        table.cmap = dict(added)   # only the new letters: the rest stay Fredoka's
    for rec in font['name'].names:
        if rec.nameID in (1, 3, 4, 6, 16):
            rec.string = 'FredokaExtra' if rec.nameID in (3, 6) else 'Fredoka Extra'
    font.flavor = 'woff'
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f'FredokaExtra-{weight}.woff'
    font.save(path)
    print(path.name, path.stat().st_size, 'bytes')


for w in (400, 500, 600, 700):
    build(w)
(OUT / 'OFL.txt').write_bytes(fetch('https://raw.githubusercontent.com/google/fonts/main/ofl/fredoka/OFL.txt'))
