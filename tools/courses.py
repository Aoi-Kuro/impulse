"""Which file belongs to which course: used by serve.py, minify.py and the
figure tools.

The repository holds one site for several courses. Everything outside
courses/ is shared. courses/<id>/ holds what only that course has, and the
site sees it at the usual addresses:

    courses/<id>/favicon/…    /favicon/…
    courses/<id>/downloads/…  /downloads/…
    courses/<id>/<the rest>   /course/<the rest>     (quizzes/, figures/ …)

A course's own file wins over a shared one at the same address. Two things in
courses/<id>/ are not part of the site: course.json and drawings/ (the sources
tools/figures/export.py draws the course's figures from).

Shared pages name the course with placeholders, {{site.appName}} and so on,
filled in from js/core/course-config.js and course.json (site_values below).

A page can be written in pieces: a line <!-- include: html/… --> in index.html
(or in a piece) is replaced by that file. The site gets the joined page; html/
itself is never served or deployed. tools/checks/pages.mjs joins the same way.
"""
import html
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COURSES_DIR = 'courses'
COURSES = sorted(d for d in os.listdir(os.path.join(ROOT, COURSES_DIR))
                 if os.path.exists(os.path.join(ROOT, COURSES_DIR, d, 'course.json')))
OWN_FOLDERS = ('favicon', 'downloads')      # served at /favicon/ and /downloads/
NOT_SERVED = ('course.json', 'drawings')
FILLED_EXT = {'.html', '.js', '.json', '.webmanifest', '.ts'}
MANIFEST = 'site-version.json'
INCLUDE = re.compile(r'^[ \t]*<!-- include: (\S+) -->$', re.M)
PLACEHOLDER = re.compile(r'\{\{site\.(\w+)\}\}')


def config_block(course):
    """The course's entry in js/core/course-config.js, as text."""
    with open(os.path.join(ROOT, 'js', 'core', 'course-config.js'), encoding='utf-8') as fh:
        m = re.search(r'^  ' + re.escape(course) + r': \{$(.*?)^  \},$', fh.read().replace('\r\n', '\n'), re.S | re.M)
    if not m:
        raise SystemExit(f'js/core/course-config.js has no course "{course}"')
    return m.group(1)


def config_field(course, name):
    """One text value of that entry, or None."""
    m = re.search(r'\b' + name + r":\s*(['\"])(.*?)\1,", config_block(course))
    return m.group(2).replace("\\'", "'") if m else None


def course_json(course):
    with open(os.path.join(ROOT, COURSES_DIR, course, 'course.json'), encoding='utf-8') as fh:
        return json.load(fh)


def site_values(course):
    """What the {{site.…}} placeholders become for this course."""
    values = {name: config_field(course, name) for name in ('appName', 'siteUrl', 'githubRepo', 'ogDescription')}
    values['course'] = course
    values['siteHost'] = (values['siteUrl'] or '').split('//')[-1].strip('/')
    values.update(course_json(course)['text'])
    return values


def fill(text, course, ext, where=''):
    """text with its placeholders replaced, escaped for the kind of file."""
    if '{{site.' not in text:
        return text
    values = site_values(course)

    def value(m):
        v = values.get(m.group(1))
        if v is None:
            raise SystemExit(f'{where}: no value for {m.group(0)} ({course}): see tools/courses.py')
        if ext == '.html':
            return html.escape(v, quote=False).replace('"', '&quot;')
        return json.dumps(v, ensure_ascii=False)[1:-1]
    return PLACEHOLDER.sub(value, text)


def join_pieces(text, where=''):
    """text with each <!-- include: html/… --> line replaced by that file."""
    def piece(m):
        path = os.path.join(ROOT, *m.group(1).split('/'))
        if not os.path.isfile(path):
            raise SystemExit(f'{where}: there is no {m.group(1)} to include')
        with open(path, encoding='utf-8') as fh:
            return join_pieces(fh.read(), m.group(1)).removesuffix('\n')
    return INCLUDE.sub(piece, text)


def own_address(rel):
    """Where the site shows courses/<id>/<rel>, or None if it doesn't."""
    top = rel.split('/')[0]
    if top in NOT_SERVED:
        return None
    return rel if top in OWN_FOLDERS else 'course/' + rel


def find(course, address):
    """The file on disk behind an address of the site ('course/manual.json')."""
    parts = address.split('/')
    own = address if parts[0] in OWN_FOLDERS else '/'.join(parts[1:]) if parts[0] == 'course' else None
    if own and own_address(own):
        path = os.path.join(ROOT, COURSES_DIR, course, *own.split('/'))
        if os.path.isfile(path):
            return path
    path = os.path.join(ROOT, *parts)
    return path if os.path.isfile(path) else None


def read_text(course, address):
    """The file at an address, as text, filled in for the course."""
    path = find(course, address)
    if not path:
        raise FileNotFoundError(f'{address} ({course})')
    with open(path, encoding='utf-8') as fh:
        text = fh.read()
    if address.endswith('.html'):
        text = join_pieces(text, address)
    if address == MANIFEST:
        text = with_course_settings(text, course_json(course))
    return fill(text, course, os.path.splitext(address)[1].lower(), address)


def with_course_settings(manifest_text, info):
    """site-version.json with this course's own settings on top (course.json
    "siteVersion"), so one course can pause its sync without the other."""
    own = info.get('siteVersion')
    if not own:
        return manifest_text
    return json.dumps({**json.loads(manifest_text), **own}, ensure_ascii=False, indent=2) + '\n'


def read_bytes(course, address):
    """The file at an address exactly as the site should serve it, or None."""
    path = find(course, address)
    if not path:
        return None
    if address == MANIFEST or os.path.splitext(address)[1].lower() in FILLED_EXT:
        return read_text(course, address).encode('utf-8')
    with open(path, 'rb') as fh:
        return fh.read()


def course_files(course):
    """Addresses of the course's own files."""
    base = os.path.join(ROOT, COURSES_DIR, course)
    for folder, dirs, files in os.walk(base):
        dirs.sort()
        for f in sorted(files):
            address = own_address(os.path.relpath(os.path.join(folder, f), base).replace(os.sep, '/'))
            if address:
                yield address


def course_argument(args, usage):
    """Takes the course out of a command line; stops if it isn't there."""
    named = [a for a in args if a in COURSES]
    if len(named) != 1:
        raise SystemExit(f'Say which course: {" or ".join(COURSES)}\n{usage}')
    args.remove(named[0])
    return named[0]
