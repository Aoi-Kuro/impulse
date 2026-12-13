// Starts serve.py for one course on a free port, for the scripts here that
// open the site in a browser.
import { spawn } from 'node:child_process';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

// Resolves to { url, close() }.
export function serveCourse(course) {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const child = spawn(python, ['serve.py', String(course), '--port', '0'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let output = '';
    const read = (data) => {
      output += data;
      const m = /http:\/\/localhost:(\d+)\//.exec(output);
      if (m) resolve({ url: `http://127.0.0.1:${m[1]}/`, close: () => child.kill() });
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', reject);
    child.on('exit', () => reject(new Error(`serve.py ${course} stopped: ${output.trim().split('\n')[0]}`)));
  });
}
