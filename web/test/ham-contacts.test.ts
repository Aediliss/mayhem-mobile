// FORK: lines between stations in contact (ham-contacts.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { HamContacts, contactShapes, ft8Pair, greatCircle } from '../src/ham-contacts.js';

test('who sends to whom in an FT8 message', () => {
  assert.deepEqual(ft8Pair('W9XYZ K1ABC -12'), { from: 'K1ABC', to: 'W9XYZ' });
  assert.deepEqual(ft8Pair('<PJ4/K1ABC> W9XYZ RR73'), { from: 'W9XYZ', to: 'PJ4/K1ABC' });
  for (const t of ['CQ K1ABC FN42', 'CQ DX K1ABC FN42', '<...> K1ABC 73', 'TNX BOB 73 GL', 'K1ABC', '']) assert.equal(ft8Pair(t), null, t);
});
test('a line needs both grids; dashed until both ends are heard; gone after an hour', () => {
  const c = new HamContacts(), grids: Record<string, string> = { K1ABC: 'FN42', JA1ABC: 'PM95' };
  const shapes = (now: number) => contactShapes(c.list(now), x => grids[x], { sel: '', id: (_c, call) => call, color: () => '#fff' });
  c.ft8('JA1ABC K1ABC -10', 1000); c.ft8('G4ABC K1ABC -10', 1000);
  const one = shapes(2000); assert.ok(one.length >= 1); assert.ok(one.every(s => s.dashed && s.line && s.label === 'K1ABC to JA1ABC · FT8'));
  c.ft8('K1ABC JA1ABC R-08', 3000);
  assert.ok(shapes(4000).every(s => !s.dashed && s.label === 'JA1ABC and K1ABC · FT8'));
  assert.equal(c.list(3000 + 3_600_001).length, 0);
});
test('groups and a station alone make no contact', () => {
  const c = new HamContacts(); c.hear('JS8', 'K1ABC', '@HB', 1); c.hear('JS8', 'K1ABC', '', 1); c.hear('JS8', 'K1ABC', 'K1ABC', 1);
  assert.equal(c.list(2).length, 0);
});
test('the way over the globe, cut at the date line', () => {
  const s = greatCircle({ lat: 38, lon: -122 }, { lat: 35, lon: 139 });
  assert.equal(s.length, 2); assert.equal(Math.abs(s[0][s[0].length - 1][1]), 180); assert.equal(s[1][0][1], -s[0][s[0].length - 1][1]); assert.equal(s[0][s[0].length - 1][0], s[1][0][0]);
  assert.ok(Math.max(...s.flat().map(p => p[0])) > 45, 'bends north');
  for (const seg of s) for (let i = 1; i < seg.length; i++) assert.ok(Math.abs(seg[i][1] - seg[i - 1][1]) < 20);
  assert.deepEqual(greatCircle({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }), []);
});
