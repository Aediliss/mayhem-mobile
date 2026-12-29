import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES, PHONE, TIDY_WIDE, labelOf } from '../src/ui/tidy.js';

test('the setup button names a lit choice the way it reads on its own', () => {
  assert.equal(labelOf('433.92'), '433.92 MHz');
  assert.equal(labelOf(' 27 '), 'CH 27');
  assert.equal(labelOf('n41 · 30 kHz'), 'n41 · 30 kHz');
  assert.equal(labelOf('GMRS /\n FRS'), 'GMRS / FRS');
  assert.equal(labelOf(''), '');
});

test('a page with a setup button has something to put behind it, and no row is in two places', () => {
  for (const [app, p] of Object.entries(PAGES)) {
    if (p.label) assert.ok(p.near || p.tuck?.length, app);
    if (p.tuck || p.near) assert.ok(p.label, app);
    const all = [...(p.tuck ?? []), ...(p.beside ?? []), ...(p.join ?? [])];
    assert.equal(new Set(all).size, all.length, app);
  }
});

test('the style sheet lays out a tidied page at the very sizes it is tidied', () => {
  assert.ok(readFileSync('styles.css', 'utf8').includes(`@media ${TIDY_WIDE} {`));
});

test('the pages that also get the button on a phone have one to give', () => { for (const app of PHONE) assert.ok(PAGES[app]?.label, app); });
