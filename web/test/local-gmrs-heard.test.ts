import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { noteRows, isGmrsCall, sortedRepeaters, type GmrsBook, type RowLike } from '../src/local/gmrs-heard.js';
import { cardHtml } from '../src/local/gmrs-heard-ui.js';

const rpt = (o: Partial<NonNullable<RowLike['rpt']>> = {}) => ({ outHz: 462_725_000, inHz: 467_725_000, inTone: 141.3, inDcs: 0, outTone: 141.3, outDcs: 0, outHeard: true, ...o });

test('GMRS callsigns', () => {
  for (const c of ['WRAB123', 'WQZZ999', 'KAE1234']) assert.ok(isGmrsCall(c), c);
  for (const c of ['W0SOE', 'KB0VAC', 'WRAB12', 'wrab123']) assert.ok(!isGmrsCall(c), c);
});

test('keeps repeaters, counts each keyup once, never erases a tone', () => {
  const b: GmrsBook = {}, seen = new Set<number>();
  const rows: RowLike[] = [
    { id: 1, live: false, endMs: 1000, rpt: rpt(), calls: ['WRAB123', 'W0SOE'] },
    { id: 2, live: true, endMs: 0, rpt: rpt() },                         // still talking: wait
    { id: 3, live: false, endMs: 2000, rpt: null },                      // simplex: not a repeater
  ];
  assert.ok(noteRows(b, rows, seen));
  assert.ok(!noteRows(b, rows.filter(r => !r.live), seen), 'the same snapshot again changes nothing');
  const r = b['462725000'];
  assert.equal(r.keyups, 1);
  assert.deepEqual(r.calls, ['WRAB123'], 'ham calls are not GMRS IDs');
  noteRows(b, [{ id: 4, live: false, endMs: 5000, rpt: rpt({ inTone: 0, outTone: 0, outHeard: false }) }], seen);
  assert.equal(r.inTone, 141.3, 'a keyup without a tone keeps the one heard');
  assert.equal(r.keyups, 2);
  assert.equal(r.lastMs, 5000);
  noteRows(b, [{ id: 5, live: false, endMs: 6000, rpt: rpt({ outHz: 462_550_000, inHz: 467_550_000, inTone: 0, inDcs: 23 }) }], seen);
  assert.deepEqual(sortedRepeaters(b).map(x => x.outHz), [462_550_000, 462_725_000]);
});

test('the card', () => {
  assert.match(cardHtml({}, 0), /None yet/);
  const b: GmrsBook = {};
  noteRows(b, [{ id: 1, live: false, endMs: 0, rpt: rpt(), calls: ['WRAB123'] }], new Set());
  const html = cardHtml(b, 2 * 3600_000);
  assert.match(html, /462\.725/);
  assert.match(html, /send PL 141\.3/);
  assert.match(html, /WRAB123/);
  assert.match(html, /input 467\.725/);
  assert.match(html, /2 h ago/);
  assert.doesNotMatch(readFileSync('src/local/gmrs-heard-ui.ts', 'utf8'), /mayhem\.bookmarks/);
  assert.match(readFileSync('src/main.ts', 'utf8'), /noteGmrsSnap\(e\.data\)/);
});
