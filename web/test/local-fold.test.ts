// FORK (local): the local cards start folded (src/local/fold.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { FOLD_CARDS, parseOpen } from '../src/local/fold.js';

test('every card that folds is one a local module draws', () => {
  const src = readdirSync('src/local').filter(f => f.endsWith('-ui.ts')).map(f => readFileSync(`src/local/${f}`, 'utf8')).join('\n');
  for (const k of FOLD_CARDS) assert.ok(src.includes(`'${k}'`) || src.includes(`"${k}"`) || src.includes(` ${k}`), k);
});

test('the open cards read back, and anything else reads as all folded', () => {
  assert.deepEqual([...parseOpen('["lc-card","la-card"]')], ['lc-card', 'la-card']);
  assert.equal(parseOpen(null).size, 0);
  assert.equal(parseOpen('not json').size, 0);
  assert.equal(parseOpen('["nope"]').size, 0);
});
