// Which scripts each page loads for each course, and the names they share.
//
// The site has no modules: the scripts of a page share one global scope. So
// the linter can only tell a typo from a name defined in another file if it
// knows the page. This reads that from the HTML itself, so a new script needs
// no change here.
import fs from 'node:fs';
import path from 'node:path';
import * as espree from 'espree';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const PAGES = ['index.html', 'editor/index.html'];
export const COURSES = fs.readdirSync(path.join(ROOT, 'courses')).filter((c) => fs.existsSync(path.join(ROOT, 'courses', c, 'course.json')));

// The file behind an address of the site: the course's own, else the shared
// one (the rules of tools/courses.py, for what the pages load).
export function fileFor(course, address) {
  const own = address.startsWith('course/') ? `courses/${course}/${address.slice('course/'.length)}` : `courses/${course}/${address}`;
  const isOwn = /^(course|favicon|downloads)\//.test(address) && fs.existsSync(path.join(ROOT, own));
  return isOwn ? own : address;
}

// Scripts a page loads only when they are needed, by name from another script.
// A file in js/, editor/, course/ or courses/ that is neither in the HTML nor here fails
// the static tests: add it here if something does load it.
const ON_DEMAND = {
  'index.html': [
    'js/entire-set/pdf-build.js',          // Export PDF (js/entire-set/pdf-export.js, js/screens/stats-export.js)
    'js/screens/stats-pdf.js',          // Stats as PDF (js/screens/stats-export.js)
    'js/exam/lockdown-session.js',   // inside Safe Exam Browser (js/exam/lockdown.js)
    'js/exam/calculator.js',         // the same
  ],
  'editor/index.html': [
    'editor/store-mock.js',     // swapped in by hand to run the editor without a database
  ],
};

// A page is joined from its pieces in html/, as join_pieces in tools/courses.py does.
const INCLUDE = /^[ \t]*<!-- include: (\S+) -->$/gm;
export const pieces = (file) => [...raw(file).matchAll(INCLUDE)].map((m) => m[1]);
const raw = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
export const read = (file) => (file.endsWith('.html') ? raw(file).replace(INCLUDE, (_, piece) => read(piece).replace(/\n$/, '')) : raw(file));
const parse = (code) => espree.parse(code, { ecmaVersion: 'latest', sourceType: 'script', loc: true });

const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '');

// A path as a page writes it ("js/forum/forum-core.js", "/js/forum/forum-core.js?v=2"), from the root.
function fromRoot(src, page) {
  const clean = src.split(/[?#]/)[0];
  if (clean.startsWith('/')) return clean.slice(1);
  return path.posix.normalize(path.posix.join(path.posix.dirname(page), clean));
}

// Classic inline scripts of a page, in order.
export function inlineScripts(page) {
  return [...withoutComments(read(page)).matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\btype=/.test(m[1])).map((m) => m[2]);
}

// Every script file a page loads, for a course: <script src>, the list index.html loads
// afterwards (loadSequentially), and those loaded on demand.
export function pageScripts(page, course) {
  const html = withoutComments(read(page));
  const tags = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  const later = [...html.matchAll(/loadSequentially\(\[([\s\S]*?)\]\)/g)]
    .flatMap((m) => [...m[1].matchAll(/^\s*'([^']+\.js[^']*)'/gm)].map((s) => s[1]));
  return [...[...tags, ...later].filter((s) => !/^https?:/.test(s)).map((s) => fromRoot(s, page)), ...ON_DEMAND[page]]
    .map((address) => fileFor(course, address));
}

function namesIn(pattern) {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier': return [pattern.name];
    case 'ObjectPattern': return pattern.properties.flatMap((p) => namesIn(p.value || p.argument));
    case 'ArrayPattern': return pattern.elements.flatMap(namesIn);
    case 'AssignmentPattern': return namesIn(pattern.left);
    case 'RestElement': return namesIn(pattern.argument);
    default: return [];
  }
}

// Names a script declares at its top level: [{ name, kind, line }].
export function topLevelNames(code) {
  return parse(code).body.flatMap((node) => {
    const line = node.loc.start.line;
    if (node.type === 'FunctionDeclaration') return [{ name: node.id.name, kind: 'function', line }];
    if (node.type === 'ClassDeclaration') return [{ name: node.id.name, kind: 'class', line }];
    if (node.type !== 'VariableDeclaration') return [];
    return node.declarations.flatMap((d) => namesIn(d.id)).map((name) => ({ name, kind: node.kind, line }));
  });
}

// Names a script puts on window from inside a function: window.foo = …
export function windowNames(code) {
  return [...code.matchAll(/\bwindow\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map((m) => m[1]);
}

// Every name the scripts of a page share.
export function pageGlobals(page, course) {
  const names = new Set();
  for (const code of [...inlineScripts(page), ...pageScripts(page, course).filter((f) => !f.startsWith('vendor/')).map(read)]) {
    topLevelNames(code).forEach((n) => names.add(n.name));
    windowNames(code).forEach((n) => names.add(n));
  }
  return names;
}
