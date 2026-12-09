import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LISTENS, nextListen, parseListenState, toggleDone } from '../src/learn/first-listens.js';
import { cardHtml } from '../src/learn/first-listens-ui.js';

// node --test runs from web/ (npm test)
const main = readFileSync('src/main.ts', 'utf8');

test('every first listen opens an app that exists, on a sensible frequency', () => {
  assert.equal(LISTENS.length, 6);
  for (const l of LISTENS) {
    assert.ok(main.includes(`id: '${l.go.app}'`), `${l.id}: no app '${l.go.app}' in main.ts`);
    if (l.go.hz) assert.ok(l.go.hz > 1e6 && l.go.hz < 6e9, l.id);
  }
  const noaa = LISTENS.find(l => l.id === 'noaa')!;
  assert.ok(noaa.go.hz! >= 162_400_000 && noaa.go.hz! <= 162_550_000);
  assert.deepEqual(LISTENS.find(l => l.id === 'ft8')!.go, { app: 'ham', mode: 'USB', hz: 14_074_000, digi: 'ft8' });
});

test('ticking off moves the highlight to the next one, and progress survives bad storage', () => {
  let s = parseListenState(null);
  assert.deepEqual(s, { done: [], hidden: false });
  assert.equal(nextListen(s)!.id, 'repeater');
  s = toggleDone(s, 'repeater');
  assert.equal(nextListen(s)!.id, 'noaa');
  assert.match(cardHtml(s), /1 of 6 done/);
  s = toggleDone(s, 'repeater');
  assert.deepEqual(s.done, []);
  for (const l of LISTENS) s = toggleDone(s, l.id);
  assert.equal(nextListen(s), null);
  assert.match(cardHtml(s), /well done/);
  assert.deepEqual(parseListenState(JSON.stringify({ done: ['noaa', 'bogus', 3], hidden: true })), { done: ['noaa'], hidden: true });
  assert.deepEqual(parseListenState('{oops'), { done: [], hidden: false });
});
