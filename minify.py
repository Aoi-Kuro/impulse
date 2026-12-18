"""
minify.py  ·  Builds a minified copy of one course's site and deploys it to Cloudflare Pages.

<course> is phys161 (Impulse) or phys162 (Lumen), always given; "all" does
every course: all are built first, then uploaded at the same time, so a build
that fails leaves every live site as it was.

    python minify.py <course>              -> ../impulse-site.zip or ../lumen-site.zip
    python minify.py <course> path/out.zip -> that file instead
    python minify.py --deploy <course>     -> deploys the build to Cloudflare Pages instead of zipping it
    python minify.py --draft <course>      -> the same, as a preview deployment: own address, live site
                                              untouched; the build is kept for --publish
    python minify.py --publish <course>    -> puts the last --draft build live, as it is (no rebuild)
    python minify.py --check <course>      -> only runs the checks in tools/checks. Passed, they are
                                              remembered: --deploy and --draft skip them for a day as
                                              long as no file has changed (with --check they run anyway)
    --no-nickname-hashes             -> builds without nickname-hashes.json (offline sign-up off)
    --skip-checks                    -> --deploy or --draft without running tools/checks first (emergencies)

--deploy uses wrangler (Node.js, then `npm install -g wrangler` and
`wrangler login`). It is the only way that also deploys the Pages Functions
in cloudflare/ — the shared solution links (/s/<key>) and their previews,
/db-status and /solutions-copy: a zip uploaded by hand deploys the static
files only. The functions are given the course's Supabase project and names
from js/core/course-config.js, and the build goes to that course's own Pages
project (pagesProject there).

Never writes into this project folder: the copy is built in a temporary
folder and only the finished zip is written, outside the project unless a
path inside it is given.

What it does
  - puts the course's files (courses/<course>/) where the site expects them
    and fills in its name and links in the shared pages (tools/courses.py)
  - copies the site, leaving out what isn't part of the website:
    .git, superbase/ (edge functions + SQL, deployed to Supabase instead),
    cloudflare/ (Pages Functions, deployed beside the site by --deploy),
    vendor-src/ (sources the vendor/ builds are made from),
    tools/ (the generator behind the redrawn figures: tools/figures),
    README.md, START-HERE.md, *.zip and the scripts (*.py)
  - minifies our own .js and .css with esbuild: whitespace, syntax and the
    names of LOCAL variables only. Top-level names are never renamed — the
    pages share globals across <script> files, inline onclick="…" calls
    them, and the editor reads Quiz_N_Problems by name
  - minifies inline <script>/<style> inside the .html pages, drops HTML
    comments, trims indentation (<pre>/<textarea> contents untouched)
  - compacts .json / .webmanifest
  - vendor/ is copied as-is (already minified upstream)

Checks before zipping (the build fails instead of shipping a broken site)
  - --deploy and --draft only, before anything is built: tools/checks (linter,
    static, answer and browser tests, about three minutes), unless they passed
    on exactly these files within a day. --publish does not run them again:
    its build was checked when it was drafted
  - every minified script, including inline ones, still parses
  - every top-level name of the originals is still present
  - every JSON file holds the same data
  - the nickname rules in js/account/nickname-rules.js and claim-nickname.ts are the
    same block, word for word
  - nickname-hashes.json comes from this course's own database (or its last
    good copy)
  - --deploy only: the published solutions, from the same database (or its
    last copy), go into cloudflare/shared/solutions-copy.bin, brotli
    compressed, for reading while the database is off (build_solutions_copy)
  - site-version.json: only known keys and sane values (js/core/site-config.js),
    "version" matching CURRENT_VERSION and the changelog, "min_version" not
    above "version". What the file will make open tabs do, compared with the
    last commit (reloads, slower polling, Realtime off, sync paused, cache
    refills), is listed at the end of the build.

esbuild is downloaded once from the npm registry into a cache folder in
your user profile (not this project); nothing else needs installing.
"""
import datetime, hashlib, html, io, json, os, platform, re, shutil, subprocess, sys, tarfile, tempfile, time, urllib.request, zipfile

ESBUILD_VERSION = '0.28.2'

SRC = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(SRC, 'tools'))
import courses  # noqa: E402

COURSE = None     # the course being built, set in main()
SELF = os.path.basename(__file__)
SKIP_DIRS = {'.git', '.github', 'superbase', 'supabase', 'cloudflare', '.netlify', '.wrangler', 'vendor-src', 'tools', 'courses', 'html', '.claude', '.vscode', 'node_modules', '__pycache__'}
SKIP_ROOT_FILES = {'README.md', 'START-HERE.md', SELF, 'nickname-hashes.json'}   # the last is always built fresh
SKIP_FILES = {'.gitignore', 'seb/127.0.0.1.seb'}   # the second: a config for testing on this computer
SKIP_EXT = {'.zip', '.py'}
MINIFY_EXT = {'.js', '.css', '.html', '.json', '.webmanifest'}


# ── esbuild ─────────────────────────────────────────────────────────────
def esbuild_path():
    system, machine = platform.system().lower(), platform.machine().lower()
    arch = 'arm64' if machine in ('arm64', 'aarch64') else 'x64'
    plat = {'windows': 'win32', 'darwin': 'darwin', 'linux': 'linux'}.get(system)
    if not plat:
        sys.exit(f'Unsupported system for esbuild: {system}')
    exe = 'esbuild.exe' if plat == 'win32' else 'esbuild'
    cache_root = os.environ.get('LOCALAPPDATA') or os.path.join(os.path.expanduser('~'), '.cache')
    cache = os.path.join(cache_root, 'impulse-minify', f'esbuild-{ESBUILD_VERSION}-{plat}-{arch}')
    path = os.path.join(cache, exe)
    if os.path.exists(path):
        return path
    pkg = f'{plat}-{arch}'
    url = f'https://registry.npmjs.org/@esbuild/{pkg}/-/{pkg}-{ESBUILD_VERSION}.tgz'
    print(f'Downloading esbuild {ESBUILD_VERSION} ({pkg}) once...')
    data = urllib.request.urlopen(url, timeout=60).read()
    inner = 'package/esbuild.exe' if plat == 'win32' else 'package/bin/esbuild'
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tar:
        member = tar.getmember(inner)
        os.makedirs(cache, exist_ok=True)
        with tar.extractfile(member) as src, open(path, 'wb') as dst:
            shutil.copyfileobj(src, dst)
    os.chmod(path, 0o755)
    return path


ESBUILD = None
ESBUILD_MINIFY = ['--minify', '--tree-shaking=false', '--legal-comments=none']
ESBUILD_DONE = {}     # (code, loader, minify) -> the result, filled by esbuild_ahead

def esbuild_ahead(jobs):
    """Runs esbuild once for many files instead of once per file. The calls to
    esbuild() that follow find their result here. If esbuild refuses any of
    them nothing is kept: each file then runs on its own and names its error."""
    for minify in (True, False):
        todo = list(dict.fromkeys(j for j in jobs if j[2] == minify and j not in ESBUILD_DONE))
        if not todo:
            continue
        with tempfile.TemporaryDirectory(prefix='minify-', ignore_cleanup_errors=True) as tmp:
            names = [f'{i}.{loader}' for i, (_, loader, _) in enumerate(todo)]
            for name, (code, _, _) in zip(names, todo):
                with open(os.path.join(tmp, name), 'wb') as fh:
                    fh.write(code.encode('utf-8'))
            r = subprocess.run([ESBUILD, *names, '--outdir=done', '--charset=utf8', '--log-level=error',
                                *(ESBUILD_MINIFY if minify else [])], cwd=tmp, capture_output=True)
            if r.returncode != 0:
                continue
            for name, job in zip(names, todo):
                with open(os.path.join(tmp, 'done', name), 'rb') as fh:
                    ESBUILD_DONE[job] = fh.read().decode('utf-8')


def esbuild(code, loader, minify=True):
    done = ESBUILD_DONE.get((code, loader, minify))
    if done is not None:
        return done
    args = [ESBUILD, f'--loader={loader}', '--charset=utf8', '--log-level=error']
    if minify:
        args += ESBUILD_MINIFY
    r = subprocess.run(args, input=code.encode('utf-8'), capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode('utf-8', 'replace'))
    return r.stdout.decode('utf-8')


# ── HTML ────────────────────────────────────────────────────────────────
# Comments and protected elements in ONE scan, so a "<script>" mentioned
# inside a comment is never mistaken for a real one (and vice versa).
PROTECT = re.compile(r'<!--(?!\[if).*?-->|(<(script|style|pre|textarea)\b[^>]*>)(.*?)(</\2\s*>)', re.S | re.I)

def squeeze(chunk):
    chunk = re.sub(r'<!--(?!\[if).*?-->', '', chunk, flags=re.S)
    return '\n'.join(l.strip() for l in chunk.split('\n') if l.strip())

def is_js_script(open_tag):
    typ = re.search(r'type\s*=\s*["\']([^"\']+)', open_tag, re.I)
    return not typ or typ.group(1).lower() in ('text/javascript', 'application/javascript')

def inline_code(html):
    """The esbuild jobs of a page: its inline scripts and styles."""
    jobs = []
    for m in PROTECT.finditer(html):
        if m.group(1) is None or not m.group(3).strip():
            continue
        tag = m.group(2).lower()
        if tag == 'style':
            jobs.append((m.group(3), 'css', True))
        elif tag == 'script' and 'src=' not in m.group(1).lower() and is_js_script(m.group(1)):
            jobs.append((m.group(3), 'js', True))
    return jobs

def minify_html(html):
    out, last = [], 0
    for m in PROTECT.finditer(html):
        out.append(squeeze(html[last:m.start()]))
        last = m.end()
        if m.group(1) is None:              # a comment: dropped
            continue
        open_tag, tag, body, close_tag = m.group(1), m.group(2).lower(), m.group(3), m.group(4)
        if tag == 'script' and 'src=' not in open_tag.lower() and body.strip():
            if is_js_script(open_tag):
                body = esbuild(body, 'js').strip()
            elif re.search(r'type\s*=\s*["\'][^"\']*json', open_tag, re.I):
                body = json.dumps(json.loads(body), ensure_ascii=False, separators=(',', ':'))
        elif tag == 'style' and body.strip():
            body = esbuild(body, 'css').strip()
        out.append(squeeze(open_tag) + body + close_tag)      # pre/textarea bodies untouched
    out.append(squeeze(html[last:]))
    return ''.join(out)


# ── bundles ─────────────────────────────────────────────────────────────
# Every <script src>/<link rel=stylesheet> is a request — including the empty
# 304 a browser gets back on every visit for every unchanged file. So in the
# pages below, each run of adjacent local
# scripts (and stylesheets) becomes one file, named by its content hash and
# served with a one-year immutable cache (_headers): a visit re-checks only
# index.html, and a deploy changes the names in it.
#
# A JS bundle is NOT the files glued together. Glued, they would share one
# script: every file's function declarations hoisted to the top of it, a
# `typeof laterFile_fn === 'function'` guard suddenly true (or a TDZ
# ReferenceError on a later file's const), and one file's top-level error
# stopping every file after it. Instead the bundle holds each file as a
# string and runs it as its own inline <script>, in order, synchronously —
# exactly the separate classic scripts the page had. `//# sourceURL` keeps
# each file's own name in DevTools and error stacks.
#
# Only the pages listed here are bundled, each with its own bundles (the
# site and the editor load different files). The original files stay in the
# build too: offline.html, sw.js's precache list and the editor's
# loadQuiz() fetch some of them by name.
BUNDLE_PAGES = {'index.html': 'site', 'editor/index.html': 'editor'}
# vendor/mathjax and vendor/tikzjax locate their own files from their script
# URL, so they keep it.
NO_BUNDLE = ('vendor/mathjax/', 'vendor/tikzjax/')

SCRIPT_RUN = re.compile(r'(?:<script src="[^"]+"></script>\s*){2,}')
STYLE_RUN = re.compile(r'(?:<link rel="stylesheet" href="[^"]+">\s*){2,}')
# The tier-2 loader's list in index.html: an array of only quoted paths.
LIST_LITERAL = re.compile(r'\[\s*"[^"\]]+\.js"(?:\s*,\s*"[^"\]]+")+\s*\]')

def _local(page_rel, ref):
    """Site-relative path of a same-origin ref, or None (CDN, data:, ...)."""
    if re.match(r'^(?:[a-z]+:)?//', ref, re.I) or ref.startswith('data:'):
        return None
    ref = ref.split('?')[0].split('#')[0]
    if ref.startswith('/'):
        return ref[1:]
    return os.path.normpath(os.path.join(os.path.dirname(page_rel), ref)).replace(os.sep, '/')

def _bundleable(path, ext):
    return path and path.endswith(ext) and not path.startswith(NO_BUNDLE)

def _split(page_rel, refs, ext):
    """Consecutive bundleable refs as groups; anything else ends a group."""
    groups, cur = [], []
    for ref in refs:
        if _bundleable(_local(page_rel, ref), ext):
            cur.append(ref)
        else:
            if cur: groups.append(cur)
            groups.append(ref)
            cur = []
    if cur: groups.append(cur)
    return groups

def _write_bundle(out, name, ext, text):
    digest = hashlib.sha256(text.encode('utf-8')).hexdigest()[:12]
    rel = f'{ext}/bundle/{name}.{digest}.{ext}'
    dst = os.path.join(out, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(text)
    return rel

def _js_bundle(out, page_rel, refs, problems):
    parts = []
    for ref in refs:
        path = _local(page_rel, ref)
        code = open(os.path.join(out, path), encoding='utf-8').read()
        code = re.sub(r'^//# sourceMappingURL=.*$', '', code, flags=re.M)
        parts.append(json.dumps(code + f'\n//# sourceURL=/{path}\n', ensure_ascii=False))
    return ('(function(){var d=document,s=d.currentScript,p=s?s.parentNode:d.head,n=s?s.nextSibling:null,f=['
            + ','.join(parts)
            + '];for(var i=0;i<f.length;i++){var e=d.createElement("script");e.text=f[i];p.insertBefore(e,n);p.removeChild(e)}})();\n')

def _css_bundle(out, page_rel, refs, problems):
    parts = []
    for ref in refs:
        path = _local(page_rel, ref)
        css = open(os.path.join(out, path), encoding='utf-8').read()
        # Moved into css/bundle/, a relative url() would point elsewhere, and
        # an @import/@charset is only valid at the top of a stylesheet.
        for m in re.finditer(r'url\(\s*["\']?([^"\')]+)', css):
            if not re.match(r'^(?:data:|[a-z]+:|//|/|#)', m.group(1), re.I):
                problems.append(f'{path}: relative url({m.group(1)}) cannot be bundled')
        if re.search(r'@import|@charset', css, re.I):
            problems.append(f'{path}: @import/@charset cannot be bundled')
        parts.append(css)
    return '\n'.join(parts) + '\n'

# What only Safe Exam Browser needs is listed in js/exam/lockdown.js rather than in a
# page, so everyone else never downloads it. Called before the pages are
# bundled, because lockdown.js is itself inside one of their bundles.
LOCKDOWN_LOADER = 'js/exam/lockdown.js'
LOCKDOWN_LIST = re.compile(r'\[\s*"css/lockdown-session\.css"[^\]]*\]')

def bundle_lockdown(out, problems):
    path = os.path.join(out, LOCKDOWN_LOADER)
    code = open(path, encoding='utf-8').read()
    m = LOCKDOWN_LIST.search(code)
    if not m:
        problems.append(f'{LOCKDOWN_LOADER}: the list of lockdown session files was not found')
        return []
    refs = json.loads(m.group(0))
    css = [r for r in refs if r.endswith('.css')]
    js = [r for r in refs if r.endswith('.js')]
    made = [
        (_write_bundle(out, 'lockdown', 'css', _css_bundle(out, 'index.html', css, problems)), css),
        (_write_bundle(out, 'lockdown', 'js', _js_bundle(out, 'index.html', js, problems)), js),
    ]
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(code[:m.start()] + json.dumps([rel for rel, _ in made]) + code[m.end():])
    return made

def bundle_page(out, page_rel, name, problems):
    path = os.path.join(out, page_rel)
    html = open(path, encoding='utf-8').read()
    root = '/' if page_rel != 'index.html' else ''      # the editor uses absolute paths
    made = []
    counter = [0]

    def emit(kind, refs):
        counter[0] += 1
        if kind == 'js':
            rel = _write_bundle(out, f'{name}-{counter[0]}', 'js', _js_bundle(out, page_rel, refs, problems))
        else:
            rel = _write_bundle(out, f'{name}-{counter[0]}', 'css', _css_bundle(out, page_rel, refs, problems))
        made.append((rel, refs))
        return root + rel

    def scripts(m):
        refs = re.findall(r'<script src="([^"]+)"></script>', m.group(0))
        tags = []
        for g in _split(page_rel, refs, '.js'):
            srcs = [emit('js', g)] if isinstance(g, list) and len(g) > 1 else (g if isinstance(g, list) else [g])
            tags += [f'<script src="{s}"></script>' for s in srcs]
        return '\n'.join(tags) + '\n'

    def styles(m):
        refs = re.findall(r'<link rel="stylesheet" href="([^"]+)">', m.group(0))
        tags = []
        for g in _split(page_rel, refs, '.css'):
            hrefs = [emit('css', g)] if isinstance(g, list) and len(g) > 1 else (g if isinstance(g, list) else [g])
            tags += [f'<link rel="stylesheet" href="{h}">' for h in hrefs]
        return '\n'.join(tags) + '\n'

    def loader_list(m):
        refs = json.loads(m.group(0))
        items = []
        for g in _split(page_rel, refs, '.js'):
            items += [emit('js', g)] if isinstance(g, list) and len(g) > 1 else (g if isinstance(g, list) else [g])
        return json.dumps(items)

    def inline_scripts(m):
        return m.group(1) + LIST_LITERAL.sub(loader_list, m.group(2)) + m.group(3)

    html = SCRIPT_RUN.sub(scripts, html)
    html = STYLE_RUN.sub(styles, html)
    html = re.sub(r'(<script>)(.*?)(</script>)', inline_scripts, html, flags=re.S)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(html)
    scripts_made = {rel: open(os.path.join(out, rel), encoding='utf-8').read() for rel, _ in made if rel.endswith('.js')}
    esbuild_ahead([(code, 'js', False) for code in scripts_made.values()])
    for rel, code in scripts_made.items():
        try:
            esbuild(code, 'js', minify=False)
        except RuntimeError as e:
            problems.append(f'{rel}: bundle does not parse: {str(e).strip()}')
    check_html(page_rel, html, problems)
    return made


# ── checks ──────────────────────────────────────────────────────────────
TOP_LEVEL = re.compile(r'^(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var|class)\s+([A-Za-z_$][\w$]*))', re.M)

def check_js(rel, original, minified, problems):
    try:
        esbuild(minified, 'js', minify=False)              # parse check
    except RuntimeError as e:
        problems.append(f'{rel}: minified code does not parse: {str(e).strip()}')
        return
    for m in TOP_LEVEL.finditer(original):
        name = m.group(1) or m.group(2)
        if not re.search(r'(^|[^\w$])' + re.escape(name) + r'([^\w$]|$)', minified):
            problems.append(f'{rel}: top-level name "{name}" is missing after minifying')

def check_html(rel, minified, problems):
    inline = [(i, m) for i, m in enumerate(re.finditer(r'<script\b([^>]*)>(.*?)</script>', minified, re.S | re.I), 1)
              if 'src=' not in m.group(1).lower() and m.group(2).strip() and is_js_script(m.group(1))]
    esbuild_ahead([(m.group(2), 'js', False) for _, m in inline])
    for i, m in inline:
        try:
            esbuild(m.group(2), 'js', minify=False)
        except RuntimeError as e:
            problems.append(f'{rel}: inline script #{i} does not parse: {str(e).strip()}')


# ── site-version.json ───────────────────────────────────────────────────
# Every open tab reads this file every few minutes, and besides the version
# it can carry settings that act on all of them at once (js/core/site-config.js
# describes each key). A typo there reaches everyone within minutes, so the
# build checks it and lists what it will do. The poll limits and the "off"
# names are read from js/core/site-config.js itself, so the two can't drift apart.
MANIFEST = 'site-version.json'
MANIFEST_KEYS = {'version', 'editor', 'min_version', 'poll', 'off', 'sync_paused', 'purge_id', 'app'}
VERSION_RE = re.compile(r'^\d+(?:\.\d+)*$')
OFF_EFFECT = {
    'realtime': 'Realtime is OFF: no live connections, every tab relies on its poll intervals.',
    'forum_posting': 'The forum is READ-ONLY: new messages, replies and edits are refused.',
}

def _vcmp(a, b):
    pa, pb = [int(x) for x in a.split('.')], [int(x) for x in b.split('.')]
    n = max(len(pa), len(pb))
    pa, pb = pa + [0] * (n - len(pa)), pb + [0] * (n - len(pb))
    return (pa > pb) - (pa < pb)

def _app_name():
    """The course's appName (js/core/course-config.js), as in <App>-setup.exe."""
    return course_field('appName')

def _read(rel):
    """A file of the site as this course has it (tools/courses.py)."""
    return courses.read_text(COURSE, rel.replace(os.sep, '/'))

def _site_config_tables():
    """SITE_POLL as {name: (default, min, max, label)} and SITE_OFF_NAMES."""
    js = _read('js/core/site-config.js')
    body = re.search(r'const SITE_POLL = \{(.*?)\n\};', js, re.S).group(1)
    poll = {}
    for m in re.finditer(r'^\s*(\w+):\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\],\s*//\s*(.*)$', body, re.M):
        label = re.sub(r'\s*\(js/[^)]*\)\s*$', '', m.group(5)).strip()
        label = label[:1].upper() + label[1:]
        poll[m.group(1)] = (int(m.group(2)), int(m.group(3)), int(m.group(4)), label)
    off = re.findall(r"'([^']+)'", re.search(r'const SITE_OFF_NAMES = \[(.*?)\];', js).group(1))
    return poll, off

def _committed_manifest():
    def committed(rel):
        r = subprocess.run(['git', 'show', f'HEAD:{rel}'], cwd=SRC, capture_output=True, timeout=10)
        return r.stdout.decode('utf-8') if r.returncode == 0 else None
    try:
        manifest = committed(MANIFEST)
        own = committed(f'{courses.COURSES_DIR}/{COURSE}/course.json')
        return manifest and json.loads(courses.with_course_settings(manifest, json.loads(own or '{}')))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None

def _version_ok(v):
    return isinstance(v, str) and bool(VERSION_RE.match(v))

def check_manifest(problems):
    """Checks site-version.json; returns lines saying what it makes open tabs do."""
    def bad(msg):
        problems.append(f'{MANIFEST}: {msg}')
    try:
        data = json.loads(_read(MANIFEST))
    except (OSError, ValueError) as e:
        bad(f'cannot be read: {e}')
        return []
    if not isinstance(data, dict):
        bad('must be one JSON object')
        return []
    poll_table, off_names = _site_config_tables()
    if 'update' not in poll_table or not off_names:
        bad('could not read SITE_POLL / SITE_OFF_NAMES from js/core/site-config.js to check against')
        return []
    prev = _committed_manifest()
    old = prev if isinstance(prev, dict) else {}
    actions = []

    for key in sorted(set(data) - MANIFEST_KEYS):
        bad(f'unknown key "{key}" (a typo? tabs would ignore it). Known: {", ".join(sorted(MANIFEST_KEYS))}')

    # version: must match the page's CURRENT_VERSION and the changelog, or
    # every tab sees an update it can never reach.
    version = data.get('version')
    if not _version_ok(version):
        bad(f'"version" must look like "12.5.1", got {version!r}')
        version = None
    else:
        m = re.search(r"const CURRENT_VERSION = '([^']+)'", _read('js/core/update-check.js'))
        if not m or m.group(1) != version:
            bad(f'"version" is {version} but CURRENT_VERSION in js/core/update-check.js is {m.group(1) if m else "missing"}: '
                'tabs would be told to update to a version the page never reports')
        m = re.search(r'const CHANGELOG = \[\s*\{\s*version:\s*"([^"]+)"', _read('js/data/changelog.js'))
        if not m or m.group(1) != version:
            bad(f'"version" is {version} but the newest entry in js/data/changelog.js is {m.group(1) if m else "missing"}')
        prev_v = old.get('version')
        if _version_ok(prev_v) and prev_v != version:
            if _vcmp(version, prev_v) < 0:
                actions.append(f'Version goes DOWN, {prev_v} -> {version}: open tabs on {prev_v} are told to "update" to the older one.')
            else:
                actions.append(f'New version {version} (was {prev_v}): open tabs show the update banner and reload by themselves after 48 h (after a 5-min countdown banner).')

    editor = data.get('editor')
    if editor is not None and not _version_ok(editor):
        bad(f'"editor" must look like "1.0.1", got {editor!r}')
    elif editor is not None and _version_ok(old.get('editor')) and old.get('editor') != editor:
        actions.append(f'Editor version {old.get("editor")} -> {editor} (students are not asked to reload).')

    update_s = poll_table['update'][0]
    if isinstance(data.get('poll'), dict) and isinstance(data['poll'].get('update'), (int, float)):
        update_s = data['poll']['update']

    # "app": the newest Windows app per channel (js/core/app-update.js); older apps lock until updated.
    if 'app' in data:
        av = data['app']
        if not isinstance(av, dict) or set(av) - {'exe', 'store'}:
            bad('"app" must look like {"exe": "1.0.1", "store": "1.0.0"} (the Windows app would ignore it)')
        else:
            for ch, v in av.items():
                if not (isinstance(v, str) and re.fullmatch(r'\d+(\.\d+){0,3}', v)):
                    bad(f'"app.{ch}" must look like "1.0.1", got {v!r}')
                elif ch == 'exe' and not courses.find(COURSE, f'downloads/{_app_name()}-setup.exe'):
                    bad(f'"app.exe" is {v} but downloads/{_app_name()}-setup.exe is missing: locked apps could not update')
                else:
                    was = (old.get('app') or {}).get(ch) if isinstance(old.get('app'), dict) else None
                    if was != v:
                        actions.append(f'Windows app ({ch}): apps older than {v} lock behind the update screen'
                                       + (' (raise "store" only once the Store has it live).' if ch == 'store' else '.'))

    if data.get('min_version', '') != '':               # "" is the placeholder: no minimum
        mv = data['min_version']
        if not _version_ok(mv):
            bad(f'"min_version" must look like "12.4.6", got {mv!r} (tabs would ignore it)')
        elif version and _vcmp(mv, version) > 0:
            bad(f'"min_version" {mv} is above "version" {version}: every tab would reload trying to reach a version '
                'that is not deployed (once a day each, the reload guard stops more)')
        else:
            same = ' (unchanged)' if old.get('min_version') == mv else ''
            actions.append(f'Tabs below {mv} reload within one update check (~{update_s / 60:.0f} min) plus a 5-min "critical" countdown, instead of after 48 h; '
                           f'a timed quiz first, unless it has run 3 h{same}.')

    if 'poll' in data:
        poll = data['poll']
        if not isinstance(poll, dict):
            bad('"poll" must be an object like {"attempts": 120}')
            poll = {}
        effective = {}
        for name, value in poll.items():
            if name not in poll_table:
                bad(f'"poll.{name}" is not a known interval. Known: {", ".join(poll_table)}')
                continue
            default, lo, hi, label = poll_table[name]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                bad(f'"poll.{name}" must be a number of seconds, got {value!r}')
                continue
            if value <= 0:
                bad(f'"poll.{name}" is {value}: tabs ignore zero or less and keep the default {default} s; '
                    'remove the key instead')
                continue
            if not lo <= value <= hi:
                bad(f'"poll.{name}" is {value} s, outside {lo}-{hi} s (tabs would clamp it to {min(hi, max(lo, value))} s)')
                continue
            effective[name] = value
            if value != default:
                actions.append(f'{label}: every {value:g} s instead of {default} s '
                               f'(~{3600 / value:.1f} instead of {3600 / default:.1f} an hour per open tab).')
        fq = effective.get('forum_quiet', poll_table['forum_quiet'][0])
        fn = effective.get('forum', poll_table['forum'][0])
        if fq < fn:
            actions.append(f'Note: the quiet forum check ({fq:g} s) is MORE frequent than the normal one ({fn:g} s), '
                           'so quiet mode saves nothing.')

    if 'off' in data:
        off = data['off']
        if not isinstance(off, list) or not all(isinstance(x, str) for x in off):
            bad('"off" must be a list like ["realtime"]')
        else:
            for name in off:
                if name not in off_names:
                    bad(f'"off" has unknown "{name}". Known: {", ".join(off_names)}')
                else:
                    actions.append(OFF_EFFECT.get(name, f'"{name}" is turned off.'))

    if 'sync_paused' in data:
        if not isinstance(data['sync_paused'], bool):
            bad(f'"sync_paused" must be true or false, got {data["sync_paused"]!r}')
        elif data['sync_paused']:
            actions.append('Sync is PAUSED: attempts and Solve-All progress stay in each browser until you remove it.')

    if data.get('purge_id', '') != '':                  # "" is the placeholder: no refill
        pid = data['purge_id']
        if not isinstance(pid, str) or not pid.strip() or len(pid.strip()) > 100:
            bad(f'"purge_id" must be a short string (or "" for none), got {pid!r}')
        elif old.get('purge_id') != pid:
            actions.append(f'New purge_id "{pid}": every browser refills its offline cache once (a few MB each).')

    if prev is None:
        actions.append(f'(Could not read {MANIFEST} from the last commit, so nothing is compared with it.)')
    return actions


# ── build ───────────────────────────────────────────────────────────────
# ── Pages Functions (--deploy) ──────────────────────────────────────────
FUNCTIONS_SRC = 'cloudflare'          # functions/ (the routes) and shared/
COURSE_FILE = 'shared/course.ts'
COURSE_SLOT = 'JSON.parse("null")'


def _course_block(config, course):
    """The `<course>: { … }` entry of COURSES in js/core/course-config.js."""
    m = re.search(r'^  ' + re.escape(course) + r': \{\n(.*?)^  \},$', config, re.S | re.M)
    return m.group(1) if m else None


def function_course(problems):
    """What the functions need about this course, from js/core/course-config.js."""
    course = course_id()
    block = course and _course_block(_read('js/core/course-config.js'), course)
    if not block:
        problems.append(f'Pages Functions: no "{course}" course in js/core/course-config.js')
        return None
    def field(name):
        m = re.search(r'\b' + name + r":\s*(['\"])(.*?)\1,", block)
        return m.group(2) if m else None
    values = {k: field(k) for k in ('url', 'publishableKey', 'appName', 'ogDescription')}
    missing = [k for k, v in values.items() if not v]
    if missing:
        problems.append(f'Pages Functions: {course} in js/core/course-config.js has no {", ".join(missing)}')
        return None
    return {
        'supabaseUrl': values['url'].rstrip('/'),
        'publishableKey': values['publishableKey'],
        'shareTitle': f"{values['appName']} Practice App",   # SHARE_TITLE in course-config.js
        'description': values['ogDescription'].replace("\\'", "'"),
    }


def stage_functions(stage, problems, solutions_copy=None):
    """Copies cloudflare/ next to the built site (wrangler takes functions/
    from the folder it runs in), with this course's values filled in and the
    solutions copy (build_solutions_copy) written beside them."""
    course = function_course(problems)
    if not course:
        return
    for part in ('functions', 'shared'):
        shutil.copytree(os.path.join(SRC, FUNCTIONS_SRC, part), os.path.join(stage, part))

    def fill(rel, slot, value):
        path = os.path.join(stage, rel)
        text = open(path, encoding='utf-8').read()
        if text.count(slot) != 1:
            problems.append(f'{FUNCTIONS_SRC}/{rel}: expected exactly one {slot} to fill in')
            return
        with open(path, 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(text.replace(slot, value))

    fill(COURSE_FILE, COURSE_SLOT,
         'JSON.parse(' + json.dumps(json.dumps(course, ensure_ascii=False)) + ')')
    if solutions_copy:
        with open(os.path.join(stage, SOLUTIONS_COPY_FILE), 'wb') as fh:
            fh.write(solutions_copy['br'])
        fill(SOLUTIONS_COPY_FUNCTION, SOLUTIONS_COPY_BUILT_SLOT, json.dumps(solutions_copy['builtAt']))


# ── Search engines ──────────────────────────────────────────────────────
# One index.html serves both courses, so the course-specific search tags are
# filled in here from the built course's display block in js/core/course-config.js
# (siteUrl, ogDescription, appName as the site name), and robots.txt,
# sitemap.xml and Google Search Console's verification file are written next
# to the page. The verification file name is the site owner's account, the same for both courses (as is the
# google-site-verification meta tag in index.html).
GOOGLE_VERIFY_FILE = 'google99a60ffe12c3bcb8.html'
# Not for search results: the solutions editor, the Safe Exam Browser files,
# the offline fallback page and the PDF check (js/entire-set/pdf-export.js).
# The pages in sitemap.xml, after the site's address: the main page, the
# Download page (downloads/index.html) and the privacy policy (privacy.html,
# which Cloudflare Pages serves at /privacy).
SITEMAP_PAGES = ('', 'downloads/', 'privacy')
ROBOTS_DISALLOW = ('/editor/', '/seb/', '/offline.html', '/check')


def stamp_build_date(out, problems):
    """The changelog's "You're on X.Y.Z (date)": the day this build was
    made, into index.html's #changelogDate data-built (js/screens/changelog.js
    shows it; empty = no brackets, as when the page runs unbuilt)."""
    page = os.path.join(out, 'index.html')
    text = open(page, encoding='utf-8').read()
    day = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')
    text, n = re.subn(r'(<span id="changelogDate" data-built=")[^"]*(")', lambda m: m.group(1) + day + m.group(2), text)
    if n != 1:
        problems.append(f'build date: index.html should have exactly one #changelogDate (found {n})')
        return
    with open(page, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(text)


def seo_files(out, problems):
    course = course_id()
    block = course and _course_block(_read('js/core/course-config.js'), course)
    if not block:
        problems.append(f'search tags: no "{course}" course in js/core/course-config.js')
        return
    def field(name):
        m = re.search(r'\b' + name + r":\s*(['\"])(.*?)\1,", block)
        return m.group(2).replace("\\'", "'") if m else None
    url, desc, name = field('siteUrl'), field('ogDescription'), field('appName')
    if not url or not re.fullmatch(r'https://[a-z0-9.-]+/', url) or 'your-domain' in url:
        problems.append(f'search tags: {course} siteUrl in js/core/course-config.js must be the live https address ending in "/" (got {url!r})')
        return
    if not desc:
        problems.append(f'search tags: {course} has no ogDescription in js/core/course-config.js')
        return
    if not name:
        problems.append(f'search tags: {course} has no appName in js/core/course-config.js')
        return
    # The site name Google shows above the result; without it, the host's.
    site_ld = json.dumps({'@context': 'https://schema.org', '@type': 'WebSite', 'name': name, 'url': url},
                         ensure_ascii=False, separators=(',', ':')).replace('</', r'<\/')
    page = os.path.join(out, 'index.html')
    text = open(page, encoding='utf-8').read()
    esc = lambda s: html.escape(s, quote=True)
    for pat, rep in (
        (r'(<meta\s+name="description"\s+content=")[^"]*(")', esc(desc)),
        (r'(<link\s+rel="canonical"\s+href=")[^"]*(")', esc(url)),
        (r'(<meta\s+property="og:url"\s+content=")[^"]*(")', esc(url)),
        (r'(<meta\s+property="og:site_name"\s+content=")[^"]*(")', esc(name)),
        (r'(<script type="application/ld\+json">)[^<]*(</script>)', site_ld),
        (r'(<p class="noscript-summary">)[^<]*(</p>)', esc(desc) + ' This site needs JavaScript.'),
    ):
        text, n = re.subn(pat, lambda m, r=rep: m.group(1) + r + m.group(2), text)
        if n != 1:
            problems.append(f'search tags: index.html should have exactly one match for {pat} (found {n})')
    with open(page, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(text)
    robots = 'User-agent: *\n' + ''.join(f'Disallow: {p}\n' for p in ROBOTS_DISALLOW) + f'\nSitemap: {url}sitemap.xml\n'
    sitemap = ('<?xml version="1.0" encoding="UTF-8"?>\n'
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
               + ''.join(f'  <url><loc>{esc(url + path)}</loc><lastmod>{datetime.date.today().isoformat()}</lastmod></url>\n'
                         for path in SITEMAP_PAGES)
               + '</urlset>\n')
    for fname, body in (('robots.txt', robots), ('sitemap.xml', sitemap),
                       (GOOGLE_VERIFY_FILE, f'google-site-verification: {GOOGLE_VERIFY_FILE}')):
        with open(os.path.join(out, fname), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(body)
    return f'search: {url} as "{name}" (description, canonical, site name, robots.txt, sitemap.xml, {GOOGLE_VERIFY_FILE})'


# ── Nickname list for signing up offline ────────────────────────────────
# js/account/offline-account.js checks a new nickname against nickname-hashes.json
# while the database is offline. The file comes from THIS course's database
# (the Supabase project js/core/course-config.js names) via
# nickname_hashes() (superbase/migrations/019): 20-bit hashes, never names. It
# says which course and project it was built from, and the page ignores a file
# that isn't its own. No database answer: the last good list for the same
# course and project, kept outside the project; none at all stops the build,
# as an empty list would let every name through. --no-nickname-hashes builds
# without one (offline sign-up is then off: the page lets quizzes start
# unregistered, as before).
NICKNAME_HASHES = 'nickname-hashes.json'
NICKNAME_RULES = (os.path.join('js', 'account', 'nickname-rules.js'), os.path.join('superbase', 'edge-functions', 'claim-nickname.ts'))
NICKNAME_RULES_BLOCK = re.compile(r'// <nickname-rules>\n.*?// </nickname-rules>', re.S)


def check_nickname_rules(problems):
    """The rules block must be the same, word for word, on both sides."""
    blocks = []
    for rel in NICKNAME_RULES:
        found = NICKNAME_RULES_BLOCK.findall(_read(rel).replace('\r\n', '\n'))
        if len(found) != 1:
            problems.append(f'{rel}: expected exactly one // <nickname-rules> … // </nickname-rules> block')
            return
        blocks.append(found[0])
    if blocks[0] != blocks[1]:
        problems.append(f'nickname rules differ between {NICKNAME_RULES[0]} and {NICKNAME_RULES[1]}: copy one block over the other')


def course_id():
    return COURSE


def course_field(name):
    """A plain 'string' field of this course's entry in js/core/course-config.js."""
    course = course_id()
    block = course and _course_block(_read('js/core/course-config.js'), course)
    m = block and re.search(r'\b' + name + r":\s*(['\"])(.*?)\1,", block)
    return m.group(2) if m else None


def _hashes_cache(course, ref):
    root = os.environ.get('LOCALAPPDATA') or os.path.join(os.path.expanduser('~'), '.cache')
    return os.path.join(root, 'impulse-minify', f'nickname-hashes-{course}-{ref}.json')


def build_nickname_hashes(out, problems):
    """Writes nickname-hashes.json into the built site. Returns a line for
    the report."""
    course = course_id()
    edge = function_course(problems)
    if not edge:
        return None
    ref = re.match(r'https://([a-z0-9]+)\.supabase\.co$', edge['supabaseUrl'])
    if not course or not ref:
        problems.append(f'{NICKNAME_HASHES}: no course in index.html, or js/core/course-config.js has no *.supabase.co url for it')
        return None
    ref = ref.group(1)
    cache = _hashes_cache(course, ref)
    note = None
    try:
        req = urllib.request.Request(
            edge['supabaseUrl'] + '/rest/v1/rpc/nickname_hashes', data=b'{}', method='POST',
            headers={'apikey': edge['publishableKey'], 'Authorization': 'Bearer ' + edge['publishableKey'],
                     'Content-Type': 'application/json'})
        data = json.load(urllib.request.urlopen(req, timeout=20))
        hashes = data.get('hashes') if isinstance(data, dict) else None
        if not (isinstance(data.get('salt'), str) and data['salt'] and data.get('bits') == 20 and isinstance(hashes, list)
                and all(isinstance(h, int) and 0 <= h < 1 << 20 for h in hashes)):
            raise ValueError('unexpected answer from nickname_hashes()')
        result = {'course': course, 'projectRef': ref,
                  'builtAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                  'salt': data['salt'], 'bits': 20, 'count': int(data.get('count') or 0), 'hashes': sorted(set(hashes))}
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with open(cache, 'w', encoding='utf-8') as fh:
            json.dump(result, fh, separators=(',', ':'))
        note = f'{NICKNAME_HASHES}: {result["count"]} names from {ref} ({course})'
    except Exception as e:   # noqa: BLE001 — any failure means "no fresh list"
        try:
            with open(cache, encoding='utf-8') as fh:
                result = json.load(fh)
        except (OSError, ValueError):
            problems.append(f'{NICKNAME_HASHES}: the {course} database ({ref}) did not answer ({e}) and there is no '
                            'earlier list for it. Apply superbase/migrations/019_nickname_hashes.sql there, or build '
                            'with --no-nickname-hashes (offline sign-up is then off)')
            return None
        if result.get('course') != course or result.get('projectRef') != ref:
            problems.append(f'{cache}: kept list is not for {course} / {ref}')
            return None
        note = f'{NICKNAME_HASHES}: database unreachable ({e}); kept list from {result.get("builtAt")} ({result.get("count")} names)'
    with open(os.path.join(out, NICKNAME_HASHES), 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(result, fh, separators=(',', ':'))
    return note


# ── Solutions copy for a database that is off (--deploy) ─────────────────
# cloudflare/functions/solutions-copy.ts hands out every published solution
# while the database is off, and a 404 while it's up; js/screens/solutions.js asks for
# it only when its indicator says the database is offline. The copy is part of
# that function (cloudflare/shared/solutions-copy.bin, empty in the repo),
# never a file of the site, so it can't be downloaded past that check. Built
# here from THIS course's database: the columns Go offline downloads
# (SOLUTIONS_ROW_COLUMNS in js/screens/solutions.js), without each figure's TikZ source
# (the page only draws the compiled steps), brotli quality 5 (by Node, which
# wrangler needs anyway). No database answer: the last copy for the same course
# and project, kept outside the project. None at all: deployed without a copy
# (the function then always says 404), with a warning, since a missing copy only
# loses solutions during an outage and can't let anything through.
SOLUTIONS_COPY_FILE = 'shared/solutions-copy.bin'
SOLUTIONS_COPY_FUNCTION = 'functions/solutions-copy.ts'
SOLUTIONS_COPY_BUILT_SLOT = '"" /* <solutions-copy-built-at> */'
SOLUTIONS_COPY_PAGE = 500
NODE_BROTLI = r"""
const z = require('zlib'); const parts = [];
process.stdin.on('data', (d) => parts.push(d)).on('end', () => {
  const raw = Buffer.concat(parts);
  const br = z.brotliCompressSync(raw, { params: {
    [z.constants.BROTLI_PARAM_QUALITY]: 5, [z.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
  if (!z.brotliDecompressSync(br).equals(raw)) { console.error('brotli round trip differs'); process.exit(1); }
  process.stdout.write(br);
});
"""


def _solutions_copy_cache(course, ref):
    root = os.environ.get('LOCALAPPDATA') or os.path.join(os.path.expanduser('~'), '.cache')
    return os.path.join(root, 'impulse-minify', f'solutions-copy-{course}-{ref}.json')


def _fetch_published_solutions(edge):
    m = re.search(r"const SOLUTIONS_ROW_COLUMNS = '([a-z_,]+)';", _read(os.path.join('js', 'screens', 'solutions.js')))
    if not m:
        raise ValueError('js/screens/solutions.js has no SOLUTIONS_ROW_COLUMNS')
    rows = []
    while True:
        req = urllib.request.Request(
            f"{edge['supabaseUrl']}/rest/v1/problem_solutions?select={m.group(1)}&status=eq.published&order=id.asc",
            headers={'apikey': edge['publishableKey'], 'Authorization': 'Bearer ' + edge['publishableKey'],
                     'Range-Unit': 'items', 'Range': f'{len(rows)}-{len(rows) + SOLUTIONS_COPY_PAGE - 1}'})
        page = json.load(urllib.request.urlopen(req, timeout=60))
        if not isinstance(page, list):
            raise ValueError('unexpected answer from problem_solutions')
        rows += page
        if len(page) < SOLUTIONS_COPY_PAGE:
            break
    for r in rows:
        if isinstance(r.get('figure'), dict):
            r['figure'].pop('tikz', None)
    return rows


def build_solutions_copy(problems):
    """Returns (copy for the function or None, a line for the report)."""
    course = course_id()
    edge = function_course(problems)
    if not edge:
        return None, None
    ref = re.match(r'https://([a-z0-9]+)\.supabase\.co$', edge['supabaseUrl'])
    if not course or not ref:
        problems.append('solutions copy: no course in index.html, or js/core/course-config.js has no *.supabase.co url for it')
        return None, None
    ref = ref.group(1)
    cache = _solutions_copy_cache(course, ref)
    try:
        payload = {'course': course, 'projectRef': ref,
                   'builtAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                   'rows': _fetch_published_solutions(edge)}
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with open(cache, 'w', encoding='utf-8') as fh:
            json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
        source = f'from {ref} ({course})'
    except Exception as e:   # noqa: BLE001 — any failure means "no fresh copy"
        try:
            with open(cache, encoding='utf-8') as fh:
                payload = json.load(fh)
        except (OSError, ValueError):
            return None, (f'WARNING solutions copy: the {course} database ({ref}) did not answer ({e}) and there is '
                          'no earlier copy, so this deploy has none (solutions can\'t be read while the database is off)')
        if payload.get('course') != course or payload.get('projectRef') != ref:
            problems.append(f'{cache}: kept solutions copy is not for {course} / {ref}')
            return None, None
        source = f'database unreachable ({e}); kept copy from {payload.get("builtAt")}'
    raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    node = shutil.which('node')
    if not node:
        problems.append('solutions copy: Node.js is needed to compress it (brotli); install it as for wrangler')
        return None, None
    done = subprocess.run([node, '-e', NODE_BROTLI], input=raw, capture_output=True)
    if done.returncode != 0:
        problems.append(f'solutions copy: brotli failed: {done.stderr.decode(errors="replace").strip()}')
        return None, None
    copy = {'builtAt': payload['builtAt'], 'br': done.stdout}
    note = (f'solutions copy: {len(payload["rows"])} solutions {source}, '
            f'{len(raw) / 1048576:.2f} MB -> {len(done.stdout) / 1024:.0f} KB brotli (in {FUNCTIONS_SRC}/{SOLUTIONS_COPY_FILE})')
    return copy, note


# ── The site's own checks (tools/checks) ────────────────────────────────
CHECKS_DIR = os.path.join(SRC, 'tools', 'checks')
CHECKS = [('lint', 'linter'), ('static', 'static tests'), ('answers', 'answer checker tests'), ('browser', 'browser tests')]
CHECK_TIMEOUT_S = 300   # each; the browser tests stop themselves before this
CHECKS_KEPT_S = 24 * 3600     # how long a passed run counts: some tests depend on the date
BROWSER_FOLDERS = ('C:/Program Files (x86)/Microsoft/Edge/Application', 'C:/Program Files/Microsoft/Edge/Application')


def _checks_passed_file():
    root = os.environ.get('LOCALAPPDATA') or os.path.join(os.path.expanduser('~'), '.cache')
    return os.path.join(root, 'impulse-minify', 'checks-passed.json')


def checks_fingerprint():
    """One value for everything the checks look at: the name and bytes of every
    file git tracks or would track, the installed check tools, and the
    versions of Node.js, Python and Edge. None if it can't be worked out,
    which means: run the checks."""
    try:
        names = subprocess.run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                               cwd=SRC, capture_output=True, check=True, timeout=20).stdout
        node = subprocess.run([shutil.which('node'), '--version'], capture_output=True, check=True, timeout=20).stdout
    except (OSError, TypeError, subprocess.SubprocessError):
        return None
    browser = [sorted(v for v in os.listdir(d) if v[:1].isdigit()) for d in BROWSER_FOLDERS if os.path.isdir(d)]
    total = hashlib.sha256(json.dumps([node.decode(), sys.version, browser, os.environ.get('CHECKS_BROWSER')]).encode())
    files = sorted({n for n in names.split(b'\0') if n}) + [b'tools/checks/node_modules/.package-lock.json']
    for name in files:
        try:
            with open(os.path.join(SRC, os.fsdecode(name)), 'rb') as fh:
                digest = hashlib.sha256(fh.read()).hexdigest()
        except FileNotFoundError:
            digest = 'deleted'
        except OSError:
            return None
        total.update(name + b'\0' + digest.encode() + b'\n')
    return total.hexdigest()


def _checks_passed(fingerprint):
    """{course: when} of the passed checks that still count for these files."""
    try:
        with open(_checks_passed_file(), encoding='utf-8') as fh:
            kept = json.load(fh)
        now = time.time()
        return {c: t for c, t in kept['courses'].items() if kept['fingerprint'] == fingerprint and 0 <= now - t < CHECKS_KEPT_S}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def _remember_checks(fingerprint, chosen):
    path = _checks_passed_file()
    passed = {**_checks_passed(fingerprint), **{c: time.time() for c in chosen}}
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf-8') as fh:
            json.dump({'fingerprint': fingerprint, 'courses': passed}, fh)
    except OSError:
        pass    # the next deploy just runs them again


def _run_npm(npm, *args):
    """Runs npm in tools/checks. Returns None if it worked, else its output.
    The output goes through a file: a browser left behind by a timeout would
    keep a pipe open and hang the build."""
    with tempfile.TemporaryFile() as log:
        try:
            code = subprocess.run([npm, *args], cwd=CHECKS_DIR, stdin=subprocess.DEVNULL, stdout=log,
                                  stderr=subprocess.STDOUT, timeout=CHECK_TIMEOUT_S).returncode
        except subprocess.TimeoutExpired:
            code = f'no result after {CHECK_TIMEOUT_S} s'
        log.seek(0)
        output = log.read().decode('utf-8', 'replace').strip()
    return None if code == 0 else f'{output}\n(exit: {code})'


def run_checks(chosen, always=False):
    """--check, --deploy and --draft: stops here, before anything is built,
    unless every check in tools/checks passes. The browser tests run for the
    chosen courses, the others cover every course. Checks that passed on
    exactly these files are not run again, unless always."""
    def stop(why):
        # The tools print signs like ✖ that an older Windows console can't.
        encoding = sys.stdout.encoding or 'ascii'
        why = why.encode(encoding, 'replace').decode(encoding)
        print(f'{why}\nNothing was built or deployed. Fix it and run this again; '
              'in an emergency, --skip-checks deploys anyway.')
        sys.exit(1)

    npm = shutil.which('npm')
    if not npm:
        stop('The checks need Node.js (npm was not found).')
    before = checks_fingerprint()
    passed = _checks_passed(before) if before else {}
    if not always and all(c in passed for c in chosen):
        when = datetime.datetime.fromtimestamp(min(passed[c] for c in chosen)).strftime('%H:%M')
        print(f'Checks skipped: they passed at {when} and no file has changed since (--check runs them anyway).', flush=True)
        return
    print('Checking the site (tools/checks, about three minutes)...', flush=True)
    lock = os.path.join(CHECKS_DIR, 'package-lock.json')
    installed = os.path.join(CHECKS_DIR, 'node_modules', '.package-lock.json')
    if not os.path.exists(installed) or os.path.getmtime(installed) < os.path.getmtime(lock):
        print('  installing the check tools (first time, or they changed)...', flush=True)
        failed = _run_npm(npm, 'ci', '--no-audit', '--no-fund')
        if failed:
            stop(f'{failed}\n\nThe check tools could not be installed.')
    for script, label in CHECKS:
        only = ['--', *(f'--project={c}' for c in chosen)] if script == 'browser' else []
        failed = _run_npm(npm, 'run', '--silent', script, *only)
        if failed:
            stop(f'{failed}\n\nFAILED: {label} (cd tools/checks, then  npm run {script}  to see it again).')
        print(f'  ok  {label}', flush=True)
    # Only if nothing was edited while they ran.
    if before and checks_fingerprint() == before:
        _remember_checks(before, chosen)


# ── Cloudflare Pages ────────────────────────────────────────────────────
PRODUCTION_BRANCH = 'main'     # both Pages projects' production branch
DRAFT_BRANCH = 'preview'       # any other name makes a preview deployment


def check_deploy_project(problems):
    """--deploy only: the course must name its own Pages project."""
    if not course_field('pagesProject'):
        problems.append(f'js/core/course-config.js: {course_id()} has no pagesProject, so the build has nowhere to go. '
                        'Add it before deploying')


def _wrangler():
    cli = shutil.which('wrangler')
    if not cli:
        print('Not deployed: wrangler is not installed. Install Node.js, then run  npm install -g wrangler  and  wrangler login')
        sys.exit(1)
    return cli


def _deploy_command(cli, project, draft):
    return [cli, 'pages', 'deploy', 'site', '--project-name', project,
            '--branch', DRAFT_BRANCH if draft else PRODUCTION_BRANCH, '--commit-dirty=true']


def deploy_together(builds, draft=False):
    """Deploys several (stage, project) at the same time. Returns the projects
    that are done; the caller deploys the others one by one."""
    cli = _wrangler()
    # Renews the Cloudflare login if it ran out: two uploads renewing it at
    # once would use the same one-time token, and one of them would fail.
    try:
        ready = subprocess.run([cli, 'pages', 'project', 'list'], stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60).returncode == 0
    except subprocess.TimeoutExpired:
        ready = False
    if not ready:
        return set()
    print(f'Deploying {"previews " if draft else ""}to Cloudflare Pages projects '
          + ' and '.join(project for _, project in builds) + ' at the same time …', flush=True)
    running = []
    for stage, project in builds:
        log = tempfile.TemporaryFile()
        running.append((project, log, subprocess.Popen(_deploy_command(cli, project, draft), cwd=stage,
                                                       stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)))
    done = set()
    encoding = sys.stdout.encoding or 'ascii'
    for project, log, process in running:
        code = process.wait()
        log.seek(0)
        text = log.read().decode('utf-8', 'replace').strip()
        log.close()
        print(f'\n{project}:\n' + text.encode(encoding, 'replace').decode(encoding), flush=True)
        if code == 0:
            done.add(project)
        else:
            print(f'{project} did not upload beside the others, so it is tried again on its own.', flush=True)
    return done


def deploy(stage, project, draft=False):
    """Deploys stage/site plus stage/functions to production, or as a preview
    (draft=True) that leaves the live site as it is."""
    cmd = _deploy_command(_wrangler(), project, draft)
    print(f'Deploying {"a preview " if draft else ""}to Cloudflare Pages project {project} …', flush=True)
    # From the stage folder, so wrangler finds functions/ there.
    result = subprocess.run(cmd, cwd=stage)
    if result.returncode != 0:
        print(f'Cloudflare deploy of {project} failed (see above). That live site did not change.')
        sys.exit(result.returncode)


def _draft_dir(course):
    root = os.environ.get('LOCALAPPDATA') or os.path.join(os.path.expanduser('~'), '.cache')
    return os.path.join(root, 'impulse-minify', f'draft-{course}')


def keep_draft(stage, project):
    """Keeps the build a preview was made from, so --publish can put exactly
    those files live."""
    course = course_id()
    dst = _draft_dir(course)
    shutil.rmtree(dst, ignore_errors=True)
    shutil.copytree(stage, dst, ignore=shutil.ignore_patterns('.wrangler'))
    info = {'course': course, 'project': project, 'version': json.loads(_read(MANIFEST)).get('version'),
            'builtAt': datetime.datetime.now().strftime('%Y-%m-%d %H:%M')}
    with open(os.path.join(dst, 'draft.json'), 'w', encoding='utf-8') as fh:
        json.dump(info, fh)


def publish_draft():
    """--publish: the kept preview build goes live as it is."""
    course = course_id()
    dst = _draft_dir(course)
    try:
        with open(os.path.join(dst, 'draft.json'), encoding='utf-8') as fh:
            info = json.load(fh)
    except (OSError, ValueError):
        sys.exit(f'Nothing to publish: no kept --draft build for {course} ({dst})')
    project = course_field('pagesProject')
    if info.get('course') != course or info.get('project') != project:
        sys.exit(f'{dst}: kept build is for {info.get("course")} / {info.get("project")}, not {course} / {project}')
    print(f'Publishing the {course} build of {info.get("builtAt")} (version {info.get("version")}), as it was drafted.')
    deploy(dst, project)
    # Used up: publishing it again later would put this older build back.
    shutil.rmtree(dst, ignore_errors=True)
    print('Published.')


# ── Prebuilt maths for Entire set (courses/<course>/math/q<N>.json) ───────────────
def prebuild_math():
    """Runs tools/math/prebuild.mjs (headless Edge or Chrome) so first-time
    visitors open Entire set without MathJax running. A failure only warns:
    the files from the last good run stay, and the page checks every entry
    against the problem text, typesetting any that don't match in place."""
    script = os.path.join(SRC, 'tools', 'math', 'prebuild.mjs')
    if not os.path.exists(script):
        return None
    if '--no-prebuilt-math' in sys.argv:
        return 'Prebuilt maths: skipped (--no-prebuilt-math), the files from the last run are packed'
    node = shutil.which('node')
    if not node:
        return 'WARNING prebuilt maths: Node.js not found, the files from the last run are packed'
    print('Prebuilding the maths of Entire set (headless browser, up to 90 s)...')
    try:
        r = subprocess.run([node, script, COURSE], cwd=SRC, capture_output=True, text=True, timeout=95)
    except subprocess.TimeoutExpired:
        return 'WARNING prebuilt maths: timed out, the files from the last run are packed'
    lines = [l for l in (r.stdout + r.stderr).splitlines() if l.strip()]
    if r.returncode != 0:
        return 'WARNING prebuilt maths failed, the files from the last run are packed:\n  ' + '\n  '.join(lines[-3:])
    return 'Prebuilt maths:\n  ' + '\n  '.join(l.split('|')[0].strip() for l in lines)


def site_addresses():
    """Every file of the site, by address: the shared ones and the course's."""
    shared = set()
    for root, dirs, files in os.walk(SRC):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        rel_root = os.path.relpath(root, SRC)
        for f in files:
            if not (rel_root == '.' and f in SKIP_ROOT_FILES):
                shared.add(os.path.normpath(os.path.join(rel_root, f)).replace(os.sep, '/'))
    return sorted(a for a in shared | set(courses.course_files(COURSE))
                  if os.path.splitext(a)[1].lower() not in SKIP_EXT and a not in SKIP_FILES)


def main():
    global COURSE
    args = sys.argv[1:]
    if 'all' in args:
        args.remove('all')
        chosen = courses.COURSES
    else:
        chosen = [courses.course_argument(args, __doc__.split('<course> is', 1)[0].strip()
                                          + '\n\n    python minify.py --deploy phys161   (or phys162, or all)')]
    flags = {a for a in args if a.startswith('--')}
    unknown = flags - {'--deploy', '--draft', '--publish', '--no-nickname-hashes', '--no-prebuilt-math', '--skip-checks', '--check'}
    paths = [a for a in args if not a.startswith('--')]
    if unknown or len(paths) > 1 or (paths and len(chosen) > 1):
        sys.exit(f'Not understood: {" ".join(sorted(unknown) or paths)}\n{__doc__}')
    uploading = bool(flags & {'--deploy', '--draft'}) and '--publish' not in flags
    if '--check' in flags and not uploading:
        run_checks(chosen, always=True)
        return
    if uploading:
        if '--skip-checks' in flags:
            print('WARNING --skip-checks: deploying without running tools/checks.')
        else:
            run_checks(chosen, always='--check' in flags)
        build_and_deploy(chosen, flags)
        return
    for i, COURSE in enumerate(chosen):
        if len(chosen) > 1:
            print(f'\n══ {course_field("appName")} ({COURSE}) ══', flush=True)
        try:
            if '--publish' in flags:
                publish_draft()
            else:
                build(flags, paths[0] if paths else None)
        except SystemExit:
            if chosen[i + 1:]:
                print(f'Stopped here: {", ".join(chosen[i + 1:])} not started.')
            raise


def build_and_deploy(chosen, flags):
    """--deploy and --draft: every course is built before any is uploaded."""
    global COURSE
    draft = '--draft' in flags
    builds = []     # (course, stage folder, Pages project)
    try:
        for COURSE in chosen:
            if len(chosen) > 1:
                print(f'\n══ {course_field("appName")} ({COURSE}) ══', flush=True)
            builds.append((COURSE, build(flags, None), course_field('pagesProject')))
        done = set()
        if len(builds) > 1:
            print('\n══ Upload ══', flush=True)
            done = deploy_together([(stage, project) for _, stage, project in builds], draft)
        failed = []
        for COURSE, stage, project in builds:
            if project not in done:
                try:
                    deploy(stage, project, draft)
                except SystemExit:
                    failed.append(project)
                    continue
            if draft:
                keep_draft(stage, project)
                print(f'All checks passed. Preview of {project} deployed; the live site is unchanged. '
                      'Put this exact build live with:  python minify.py --publish ' + COURSE)
            else:
                # A preview kept from before is older than what is live now.
                shutil.rmtree(_draft_dir(course_id()), ignore_errors=True)
                print(f'All checks passed. {project} deployed.')
        if failed:
            sys.exit(f'NOT deployed: {", ".join(failed)}')
    finally:
        for _, stage, _ in builds:
            shutil.rmtree(stage, ignore_errors=True)


def build(flags, zip_path):
    """Builds COURSE. For --deploy and --draft returns the folder that holds
    the build (the caller uploads and deletes it), else writes the zip."""
    global ESBUILD
    draft = '--draft' in flags
    deploying = '--deploy' in flags or draft
    no_hashes = '--no-nickname-hashes' in flags
    zip_path = os.path.abspath(zip_path or os.path.join(SRC, '..', f'{course_field("appName").lower()}-site.zip'))
    ESBUILD = esbuild_path()

    stage = tempfile.mkdtemp(prefix='minify-')
    out = os.path.join(stage, 'site')
    stats = {k: [0, 0, 0] for k in ('js', 'css', 'html', 'json', 'copied')}
    problems = []
    manifest_actions = check_manifest(problems)
    check_nickname_rules(problems)
    if deploying:
        check_deploy_project(problems)
    hashes_note = copy_note = seo_note = None
    math_note = prebuild_math()
    if math_note:
        print(math_note)
    keep_stage = False
    try:
        texts = {a: _read(a) for a in site_addresses()
                 if not a.startswith('vendor/') and os.path.splitext(a)[1].lower() in ('.js', '.css', '.html')}
        sources = []
        for a, text in texts.items():
            ext = os.path.splitext(a)[1].lower()
            sources += inline_code(text) if ext == '.html' else [(text, ext[1:], True)]
        esbuild_ahead(sources)
        esbuild_ahead([(ESBUILD_DONE[j], 'js', False) for j in sources if j[1] == 'js' and j in ESBUILD_DONE])
        for rel_web in site_addresses():
            ext = os.path.splitext(rel_web)[1].lower()
            src = courses.find(COURSE, rel_web)
            dst = os.path.join(out, *rel_web.split('/'))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            before = os.path.getsize(src)
            kind = 'copied'
            if not rel_web.startswith('vendor/') and ext in MINIFY_EXT:
                text = texts[rel_web] if rel_web in texts else _read(rel_web)
                before = len(text.encode('utf-8'))      # index.html: with its pieces from html/
                if ext == '.js':
                    mini, kind = esbuild(text, 'js'), 'js'
                    check_js(rel_web, text, mini, problems)
                elif ext == '.css':
                    mini, kind = esbuild(text, 'css'), 'css'
                elif ext == '.html':
                    mini, kind = minify_html(text), 'html'
                    check_html(rel_web, mini, problems)
                else:
                    data = json.loads(text)
                    mini, kind = json.dumps(data, ensure_ascii=False, separators=(',', ':')), 'json'
                    if json.loads(mini) != data:
                        problems.append(f'{rel_web}: JSON data changed')
                with open(dst, 'w', encoding='utf-8', newline='\n') as fh:
                    fh.write(mini)
            else:
                shutil.copy2(src, dst)
            s = stats[kind]; s[0] += 1; s[1] += before; s[2] += os.path.getsize(dst)

        bundles = []
        if not problems:
            bundles += bundle_lockdown(out, problems)
            for page_rel, name in BUNDLE_PAGES.items():
                if os.path.exists(os.path.join(out, page_rel)):
                    bundles += bundle_page(out, page_rel, name, problems)
        if not problems:
            seo_note = seo_files(out, problems)
        if not problems:
            stamp_build_date(out, problems)
        if deploying and not problems:
            solutions_copy, copy_note = build_solutions_copy(problems)
            stage_functions(stage, problems, solutions_copy)
        if not problems:
            hashes_note = (f'{NICKNAME_HASHES}: left out (--no-nickname-hashes), offline sign-up is off'
                           if no_hashes else build_nickname_hashes(out, problems))

        if problems:
            print('Build stopped, nothing was ' + ('deployed:' if deploying else 'zipped:'))
            for p in problems:
                print('  -', p)
            sys.exit(1)

        if deploying:
            report(stats, bundles, manifest_actions, hashes_note, copy_note, seo_note)
            keep_stage = True
            return stage

        tmp_zip = os.path.join(stage, 'site.zip')
        count = 0
        with zipfile.ZipFile(tmp_zip, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for root, _, files in os.walk(out):
                for f in sorted(files):
                    p = os.path.join(root, f)
                    z.write(p, os.path.relpath(p, out).replace(os.sep, '/'))
                    count += 1
        os.makedirs(os.path.dirname(zip_path), exist_ok=True)
        shutil.move(tmp_zip, zip_path)
    finally:
        if not keep_stage:
            shutil.rmtree(stage, ignore_errors=True)

    report(stats, bundles, manifest_actions, hashes_note, seo_note=seo_note)
    print(f'All checks passed. {count} files -> {zip_path} ({os.path.getsize(zip_path) / 1024 / 1024:.2f} MB)')


def report(stats, bundles, manifest_actions, hashes_note=None, copy_note=None, seo_note=None):
    for k, (n, b, a) in stats.items():
        if n:
            print(f'  {k:7s} {n:4d} files  {b / 1024:9.1f} KB -> {a / 1024:9.1f} KB')
    for rel, refs in bundles:
        print(f'  bundle  {rel}  <- {len(refs)} files')
    print(f'{MANIFEST}, once deployed (compared with the last commit):')
    for line in manifest_actions or ['Nothing unusual: no new version, no settings that change what open tabs do.']:
        print('  *', line)
    if hashes_note:
        print(hashes_note)
    if copy_note:
        print(copy_note)
    if seo_note:
        print(seo_note)


if __name__ == '__main__':
    main()
