// Checks that need no browser: what the linter can't see because it spans
// files. Run: npm --prefix tools/checks run static
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { COURSES, PAGES, ROOT, fileFor, inlineScripts, pageGlobals, pageScripts, pieces, read, topLevelNames } from '../pages.mjs';

const exists = (file) => fs.existsSync(path.join(ROOT, file));
const filesIn = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true })
  .map((f) => path.posix.join(dir, String(f).replaceAll('\\', '/')));
const own = (page, course) => pageScripts(page, course).filter((f) => !f.startsWith('vendor/'));

for (const course of COURSES) for (const page of PAGES) {
  test(`${course} ${page}: every script it loads exists`, () => {
    assert.ok(own(page, course).length > 10, 'the script list was not read from the page');
    assert.deepEqual(pageScripts(page, course).filter((f) => !exists(f)), []);
  });

  // Two scripts of a page defining one name: with functions the later one
  // silently wins, with const the later file does not run at all.
  test(`${course} ${page}: no name is defined by two scripts`, () => {
    const seen = new Map();
    const clashes = [];
    const add = (from, code) => {
      for (const { name, line } of topLevelNames(code)) {
        const before = seen.get(name);
        if (before && before.from !== from) clashes.push(`${name}: ${before.from}:${before.line} and ${from}:${line}`);
        else seen.set(name, { from, line });
      }
    };
    inlineScripts(page).forEach((code, i) => add(`inline script ${i + 1}`, code));
    // store-mock.js replaces store.js, so it has its names on purpose.
    own(page, course).filter((f) => f !== 'editor/store-mock.js').forEach((file) => add(file, read(file)));
    assert.deepEqual(clashes, []);
  });

  // onclick="foo()" in the HTML: foo must exist, or the button does nothing.
  test(`${course} ${page}: every onclick calls a function that exists`, () => {
    const names = pageGlobals(page, course);
    const html = read(page).replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
    const missing = new Set();
    for (const [, code] of html.matchAll(/\son[a-z]+="([^"]*)"/g)) {
      const plain = code.replace(/'[^']*'/g, "''");
      for (const [, name] of plain.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
        if (!names.has(name) && !['if', 'function', 'return', 'setTimeout'].includes(name)) missing.add(name);
      }
    }
    assert.deepEqual([...missing], []);
  });
}

test('every script file is used by a page', () => {
  const used = new Set(COURSES.flatMap((course) => PAGES.flatMap((page) => pageScripts(page, course))));
  const unused = ['js', 'editor', 'course', 'courses'].flatMap(filesIn).filter((f) => f.endsWith('.js') && !used.has(f));
  assert.deepEqual(unused, []);
});

// A piece nobody includes is missing from the site; one included twice repeats
// its ids. html/shared/ is for several pages, but still once on each.
test('every piece in html/ is included once, and every id of index.html is used once', () => {
  const files = filesIn('html').filter((f) => f.endsWith('.html'));
  const all = (file) => pieces(file).flatMap((f) => [f, ...all(f)]);
  const onPages = ['index.html', 'editor/index.html', '404.html', 'offline.html', 'privacy.html', 'downloads/index.html'].map(all);
  for (const used of onPages) assert.deepEqual(used.filter((f, i) => used.indexOf(f) !== i), []);
  const own = (f) => !f.startsWith('html/shared/');
  assert.deepEqual(onPages.flat().filter(own).sort(), files.filter(own).sort());
  assert.deepEqual([...new Set(onPages.flat())].sort(), files.sort());
  const page = read('index.html');
  assert.doesNotMatch(page, /<!--\s*include:/, 'an include line that was not understood');
  const ids = [...page.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

// Full offline mode downloads these by name; a renamed file would be missed.
for (const course of COURSES) test(`${course}: every file listed for offline mode exists`, () => {
  const list = /const OFFLINE_CORE_FILES = \[([\s\S]*?)\n\];/.exec(read('js/core/offline-mode.js'))[1];
  const files = [...list.matchAll(/^\s*'([^']+)'/gm)].map((m) => m[1]);
  assert.ok(files.length > 50);
  assert.deepEqual(files.filter((f) => !exists(fileFor(course, f))), []);
});

// The theme colours on every page come from tools/themes/build_themes.py (and
// Impulse's from css/base.css): fails if one was changed without running it.
// README.md and START-HERE.md: links lead to a real file and heading, and every
// file START-HERE.md names exists. GitHub makes a heading's address this way.
test('the links and file names in the documentation are right', () => {
  const docs = ['README.md', 'START-HERE.md'];
  const text = Object.fromEntries(docs.map((f) => [f, read(f)]));
  const anchors = Object.fromEntries(docs.map((f) => [f, new Set([...text[f].replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)]
    .map(([, title]) => title.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')))]));
  const wrong = [];
  for (const doc of docs) {
    for (const [, file, anchor] of text[doc].matchAll(/\]\((?!https?:)([^)#\s]*)(?:#([^)\s]+))?\)/g)) {
      const target = file || doc;
      if (!exists(target)) wrong.push(`${doc}: ${file}`);
      else if (anchor && !anchors[target]?.has(anchor)) wrong.push(`${doc}: ${file}#${anchor}`);
    }
  }
  for (const [, name] of text['START-HERE.md'].matchAll(/`([\w./-]+\/[\w.-]*|[\w-]+\.(?:py|js|html|md))`/g)) {
    if (!name.startsWith('/') && !exists(name)) wrong.push(`START-HERE.md: ${name}`);
  }
  assert.deepEqual(wrong, []);
});

test('theme colours are the same everywhere', () => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const run = spawnSync(python, ['-X', 'utf8', 'tools/themes/build_themes.py', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

// {{site.…}} in shared files: every one must have a value for every course.
test('every course fills in every placeholder', () => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const code = 'import sys; sys.path.insert(0, "tools"); import courses\nfor c in courses.COURSES:\n    for a in sys.argv[1:]: assert "{{site." not in courses.read_text(c, a), a';
  const files = spawnSync('git', ['grep', '-lF', '{{site.', '--', '*.html', '*.js', '*.json', '*.webmanifest', '*.ts'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.ok(files.length > 5);
  const run = spawnSync(python, ['-c', code, ...files], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

for (const course of COURSES) test(`${course} problems: ids are unique in a set and no field is missing`, () => {
  const scripts = filesIn(`courses/${course}/quizzes`).filter((f) => /\/quiz\d+\.js$/.test(f));
  assert.ok(scripts.length > 0);
  for (const file of scripts) {
    const n = /quiz(\d+)\.js$/.exec(file)[1];
    const problems = [...vm.runInNewContext(`${read(file)}\nQuiz_${n}_Problems`)];
    const ids = problems.map((p) => p.id);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], `${file}: repeated ids`);
    assert.deepEqual(problems.filter((p) => !p.id || !p.text || !p.topic || p.answer == null).map((p) => p.id), [], `${file}: missing fields`);
  }
});
