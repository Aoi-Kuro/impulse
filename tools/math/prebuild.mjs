// Builds course/math/q<N>.json: every problem's typeset maths, per set, for
// js/math-cache.js's loadPrebuiltMath (Entire set then opens without MathJax
// running, even on a first visit).
//
//   node tools/math/prebuild.mjs            (minify.py runs it before packing)
//
// How: serves the site from this folder, opens it in headless Edge (or
// Chrome) with a fresh profile, waits for STIX Two Text to load, then for
// each enabled set runs Entire set through the app's own pipeline (cards,
// MathJax, cache capture) and saves what the page's math cache holds for
// that set's problems. Nothing doubtful goes in: entries with a MathJax error
// or without the CSS their glyphs need are left out, so the browser typesets
// those in place. Exits non-zero if anything fails; the old files are then
// left as they are (the page checks every entry against the problem text).
//
// The page never reaches the database here: Supabase requests are refused,
// and the account check is satisfied by a local stand-in name.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'course', 'math');
const LIMIT_MS = 85000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[math-prebuild]', ...a);

const BROWSERS = [
  process.env.PREBUILD_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

async function main() {
  const browserPath = BROWSERS.find((b) => fs.existsSync(b));
  if (!browserPath) throw new Error('no Edge or Chrome found (set PREBUILD_BROWSER)');
  const server = await serve();
  const site = `http://127.0.0.1:${server.address().port}/index.html?noprebuiltmath`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'math-prebuild-'));
  const port = 9400 + Math.floor(Math.random() * 400);
  const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${port}`, '--disable-extensions',
    '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => {
    try { browser.kill(); } catch (e) { /* gone */ }
    server.close();
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked */ } }, 500);
  };
  try {
    let target = null;
    for (let i = 0; i < 60 && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); }
      catch (e) { await sleep(250); }
    }
    if (!target) throw new Error('browser did not start');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
    let id = 0; const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result?.result?.value;
    };
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    // No database: Supabase refused before any page script runs.
    await send('Page.addScriptToEvaluateOnNewDocument', { source:
      "window.__noPrebuiltMath=true;(()=>{const f=window.fetch;window.fetch=function(u,o){return String(u&&u.url||u).includes('supabase')?Promise.reject(new TypeError('prebuild: offline')):f.call(this,u,o)};})();" });

    const load = async () => {
      await send('Page.navigate', { url: site });
      for (let i = 0; i < 80; i++) {
        await sleep(250);
        const ok = await evaluate("typeof startEntireFromSetup==='function'&&typeof _mathCacheMap!=='undefined'&&!!window.MathJax&&!!MathJax.version&&!!window.tier2Loaded").catch(() => false);
        if (ok) return;
      }
      throw new Error('page did not load');
    };
    await load();
    const info = await evaluate(`(async()=>{
      await document.fonts.load('16px "STIX Two Text"'); await document.fonts.ready;
      return { stix: document.fonts.check('16px "STIX Two Text"'), mathjax: MathJax.version, schema: MATH_CACHE_SCHEMA,
               sets: QUIZZES.map((q, i) => q.enabled && q.problems && q.problems.length ? i + 1 : 0).filter(Boolean) };
    })()`);
    if (!info.stix) throw new Error('STIX Two Text did not load (no network?): maths would be sized for a fallback font');
    log(`MathJax ${info.mathjax}, cache schema ${info.schema}, sets ${info.sets.join(', ')}`);

    const files = {};
    for (const n of info.sets) {
      await load();
      const got = await evaluate(`(async()=>{
        await document.fonts.load('16px "STIX Two Text"'); await document.fonts.ready;
        if (!document.fonts.check('16px "STIX Two Text"')) throw new Error('STIX Two Text missing');
        window.getForumNickname = () => 'prebuild';
        selectQuiz(${n});
        openHomeSetup('solveall');
        await new Promise(r => setTimeout(r, 600));
        startEntireFromSetup();
        const box = document.getElementById('solveAllContainer');
        const t0 = Date.now();
        while (!(box && box.classList.contains('cards-settled'))) {
          if (Date.now() - t0 > 60000) throw new Error('set ${n}: typesetting did not finish');
          await new Promise(r => setTimeout(r, 200));
        }
        if (box.querySelector('.problem-card.mj-cached')) throw new Error('set ${n}: cards came from a cache, not typeset afresh');
        const want = new Map(solveAllProblems.map(p => [mathCacheKeyFor(p), p]));
        const entries = {}, skipped = [];
        for (const [key, p] of want) {
          const e = _mathCacheMap.get(key);
          if (!e || e.hash !== mathCacheHashOf(p.text)) { skipped.push(key + ' (not cached)'); continue; }
          if (/<mjx-merror|data-mjx-error/i.test(e.html)) { skipped.push(key + ' (MathJax error)'); continue; }
          if (/mjx-c[0-9A-Fa-f]/.test(e.html) && !(e.css || '').trim()) { skipped.push(key + ' (no CSS)'); continue; }
          if (!e.html.includes('mjx-container')) {
            // No maths in it: kept (so a first visit needs no typesetting at
            // all) only when neither the text nor the result holds a TeX
            // delimiter, i.e. there was truly nothing to typeset.
            if (/\\$|\\\\\\(|\\\\\\[/.test(p.text + e.html)) { skipped.push(key + ' (unrendered TeX?)'); continue; }
            entries[key] = { hash: e.hash, html: e.html, css: '', plain: true };
            continue;
          }
          entries[key] = { hash: e.hash, html: e.html, css: e.css };
        }
        const cards = box.querySelectorAll('.problem-card');
        const diag = 'cards ' + cards.length + ', typeset ' + box.querySelectorAll('.problem-card mjx-container').length +
          ' formulas, restored ' + box.querySelectorAll('.problem-card.mj-cached').length + ', cache ' + _mathCacheMap.size;
        return { entries, skipped, total: want.size, diag };
      })()`);
      files[n] = got;
      // A problem the page should have typeset but didn't means this run
      // went wrong: nothing is written, the last good files stay.
      const missing = got.skipped.filter((k) => k.endsWith('(not cached)'));
      if (missing.length) throw new Error(`set ${n}: ${missing.length} of ${got.total} problems were not typeset (${got.diag})`);
      log(`set ${n}: ${Object.keys(got.entries).length}/${got.total} problems` + (got.skipped.length ? ` | left to the browser: ${got.skipped.join(', ')}` : ''));
    }
    ws.close();

    fs.mkdirSync(OUT, { recursive: true });
    const built = new Date().toISOString();
    let bytes = 0;
    for (const [n, got] of Object.entries(files)) {
      const body = JSON.stringify({ schema: info.schema, mathjax: info.mathjax, built, entries: got.entries });
      fs.writeFileSync(path.join(OUT, `q${n}.json`), body);
      bytes += body.length;
    }
    log(`wrote ${Object.keys(files).length} files to course/math (${(bytes / 1048576).toFixed(2)} MB)`);
  } finally {
    cleanup();
  }
}

const guard = setTimeout(() => { console.error('[math-prebuild] timed out'); process.exit(2); }, LIMIT_MS);
main().then(() => { clearTimeout(guard); process.exit(0); },
  (e) => { clearTimeout(guard); console.error('[math-prebuild] failed:', e.message); process.exit(1); });
