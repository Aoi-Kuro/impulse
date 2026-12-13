// Linter for the site's own scripts. It reports likely bugs only, nothing
// about style. Run from the project root: npm --prefix tools/checks run lint
import globals from 'globals';
import { COURSES, PAGES, pageGlobals, pageScripts } from './pages.mjs';

// Names from vendor/ and the Supabase client.
const LIBRARIES = ['MathJax', 'DOMPurify', 'PTAnswer', 'supabase', 'qrcode', 'jspdf', 'htmlToImage', 'XLSX'];

const pages = PAGES.flatMap((page) => COURSES.map((course) => ({
  scripts: new Set(pageScripts(page, course)), names: pageGlobals(page, course),
})));

// One entry per set of pages a file is used on: it may use what any of them define.
const groups = new Map();
for (const file of new Set(pages.flatMap((p) => [...p.scripts]))) {
  if (file.startsWith('vendor/')) continue;
  const key = pages.map((p) => (p.scripts.has(file) ? '1' : '0')).join('');
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(file);
}
const shared = [...groups].map(([key, files]) => ({
  files,
  languageOptions: {
    globals: Object.fromEntries(pages.flatMap((p, i) => (key[i] === '1' ? [...p.names] : [])).map((n) => [n, 'writable'])),
  },
}));

export default [
  { ignores: ['vendor/**', 'vendor-src/**', 'tools/**', 'courses/*/math/**'] },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser, ...Object.fromEntries(LIBRARIES.map((n) => [n, 'readonly'])) },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-undef': 'error',
      // A warning: unused code is clutter, not a bug.
      'no-unused-vars': ['warn', { vars: 'local', args: 'none', caughtErrors: 'none' }],
      'no-const-assign': 'error',
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-class-members': 'error',
      'no-dupe-else-if': 'error',
      'no-duplicate-case': 'error',
      'no-func-assign': 'error',
      'no-self-assign': 'error',
      'no-self-compare': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-cond-assign': ['error', 'except-parens'],
      'no-compare-neg-zero': 'error',
      'no-sparse-arrays': 'error',
      'no-invalid-regexp': 'error',
      'no-loss-of-precision': 'error',
      'getter-return': 'error',
      'valid-typeof': 'error',
      'use-isnan': 'error',
      'for-direction': 'error',
    },
  },
  ...shared,
  {
    // Optional per set: used only after a typeof check.
    files: ['courses/*/quizzes/quizzes.js'],
    languageOptions: {
      globals: Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((n) => [`Quiz_${n}_Gaps`, `Quiz_${n}_Retired`]).map((n) => [n, 'readonly'])),
    },
  },
  { files: ['sw.js'], languageOptions: { globals: globals.serviceworker } },
];
