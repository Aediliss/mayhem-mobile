// FORK: does the app open? Serves a folder, opens it once in headless Chrome and counts the app tiles on Home.
// usage: node scripts/smoke.mjs <folder>   (after `npm run build`; CHROME=/path/to/chrome when it is not found)
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const WANT = 40;
const root = resolve(process.argv[2] ?? '.');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));
if (!chrome) { console.error('smoke: no Chrome found; set CHROME'); process.exit(1); }

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), file = resolve(root, '.' + (path.endsWith('/') ? path + 'index.html' : path));
  try {
    if (!file.startsWith(root + sep)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/`;

const open = async () => {
  const profile = await mkdtemp(join(tmpdir(), 'smoke-'));
  try {
    const dom = await new Promise((done, fail) => execFile(chrome, ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--use-mock-keychain', ...(process.env.CI ? ['--no-sandbox'] : []),
      // only this server: nothing on the internet is needed to open, or asked
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', '--virtual-time-budget=8000', '--dump-dom', url],
    { timeout: 60_000, maxBuffer: 64 << 20 }, (e, out, err) => e ? fail(new Error(`${e.message}\n${err.slice(-800)}`)) : done(out)));
    return (dom.match(/<button class="tile ftile[^>]*data-app="/g) ?? []).length;
  } finally { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
};
let n = 0;
for (let i = 1; i <= 2 && n < WANT; i++) n = await open().catch(e => { console.error(`smoke: try ${i}: ${e.message}`); return 0; });   // one retry: a busy build machine
server.close();
console.log(`smoke: Home shows ${n} apps (at least ${WANT} wanted) · ${root}`);
process.exit(n >= WANT ? 0 : 1);
