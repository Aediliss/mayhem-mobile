// FORK: text decoded off the air must never reach the page as markup, and the page must refuse scripts if some ever does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []);

test('digital text and the DMR talker are escaped where the page is drawn', () => {
  const s = readFileSync('src/main.ts', 'utf8');
  assert.match(s, /id="digi-text"[^>]*>\$\{esc\(g\.text\)/);
  assert.match(s, /el\.innerHTML = dmrSlotHtml\(/);
  assert.match(readFileSync('src/ham-rows.ts', 'utf8'), /<span>\$\{esc\(who\)[^}]*\}<\/span><span class="dim">\$\{esc\(sl\.last/);
  assert.doesNotMatch(s, /\$\{g\.text\}/);
});

test('both pages carry a policy that runs no script from markup', () => {
  for (const f of ['index.html', 'multi.html']) {
    const p = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(readFileSync(f, 'utf8'))?.[1] ?? '';
    const script = p.split(';').map(x => x.trim()).find(x => x.startsWith('script-src')) ?? '';
    assert.ok(script.includes("'self'"), f);
    assert.ok(!/unsafe/.test(script), f);
  }
});

test('no on... attribute in the markup the app writes: the policy would block it', () => {
  for (const f of files('src')) assert.doesNotMatch(readFileSync(f, 'utf8'), /<[a-z][^>`]*\son[a-z]+=["']/, f);
});
