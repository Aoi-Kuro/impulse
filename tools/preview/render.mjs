// Screenshots tools/preview/site-preview.html as the site's link preview.
//
//   node tools/preview/render.mjs <course> [out.png]
//   e.g. node tools/preview/render.mjs phys161   (writes courses/phys161/preview.png)
//
// Serves the course's site on a free local port (serve.py), opens the page in
// headless Edge (or Chrome) at 2560×1440 and saves the PNG.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { serveCourse } from '../serve-course.mjs';

const [course, out = `courses/${course}/preview.png`] = process.argv.slice(2);
if (!course) { console.error('usage: node tools/preview/render.mjs <course> [out.png]'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BROWSERS = [process.env.PREBUILD_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);

const server = await serveCourse(course);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'site-preview-'));
const port = 9300 + Math.floor(Math.random() * 90);
const browser = spawn(BROWSERS.find((b) => fs.existsSync(b)), ['--headless=new', `--remote-debugging-port=${port}`,
  '--disable-extensions', '--disable-lcd-text', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const guard = setTimeout(() => { console.error('timed out'); process.exit(2); }, 60000);
try {
  let t = null;
  for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); } catch { await sleep(250); } }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${server.url}tools/preview/site-preview.html?id=${course}` });
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    const r = await send('Runtime.evaluate', { expression: "document.body && document.body.dataset.ready === '1'", returnByValue: true });
    if (r.result?.result?.value) break;
  }
  await sleep(300);
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 2560, height: 1440, scale: 1 } });
  fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('saved', out);
  ws.close();
} finally {
  clearTimeout(guard);
  browser.kill();
  server.close();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked */ } process.exit(0); }, 500);
}
