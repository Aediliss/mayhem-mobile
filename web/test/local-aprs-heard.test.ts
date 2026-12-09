import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heardFrom, isCall, note, emptyBook, sorted, agoText } from '../src/local/aprs-heard.js';
import { cardHtml } from '../src/local/aprs-heard-ui.js';

test('callsigns, not path aliases', () => {
  for (const c of ['W0SOE', 'W0SOE-1', 'KB0VAC', 'N0YYI-9', 'K0X-2', 'AA0ABC-15', '2E0ABC']) assert.ok(isCall(c), c);
  for (const a of ['WIDE1-1', 'WIDE2', 'WIDE2-1', 'TRACE3-3', 'RELAY', 'KS2-2', 'qAR', 'TCPIP', 'APRS', 'NOGATE']) assert.ok(!isCall(a), a);
});

test('who was heard on the air', () => {
  assert.deepEqual(heardFrom('N0CAR-9>APRS,W0ABC-1*,WIDE2-1:!3741.23N/09720.00W>'), { direct: 'W0ABC-1', relayed: true, upstream: [] });
  assert.deepEqual(heardFrom('N0CAR-9>APRS,K0X-2,W0ABC-1*:>hi'), { direct: 'W0ABC-1', relayed: true, upstream: ['K0X-2'] });
  assert.deepEqual(heardFrom('N0CAR-9>APRS,K0X-2,WIDE2*:>hi'), { direct: null, relayed: true, upstream: ['K0X-2'] }, 'an alias last: unknown who');
  assert.deepEqual(heardFrom('N0CAR-9>APRS,WIDE1*,WIDE2-1:>hi'), { direct: null, relayed: true, upstream: [] });
  assert.deepEqual(heardFrom('N0CAR-9>APRS,WIDE1-1,WIDE2-1:>hi'), { direct: 'N0CAR-9', relayed: false, upstream: [] }, 'nothing used: the sender');
  assert.deepEqual(heardFrom('N0CAR-9>APRS:>hi'), { direct: 'N0CAR-9', relayed: false, upstream: [] });
  // third-party: only the outer RF header counts, never the inner internet path
  assert.deepEqual(heardFrom('W0GATE-10>APRS,W0ABC-1*:}K0FAR>APRS,TCPIP,W0GATE-10*:>x'), { direct: 'W0ABC-1', relayed: true, upstream: [] });
  assert.deepEqual(heardFrom('K0FAR>APRS,TCPIP*,qAC,T2X:>x'), { direct: null, relayed: false, upstream: [] });
  assert.equal(heardFrom('not a packet'), null);
});

test('the book keeps relays only, and promotes a far one once it is heard directly', () => {
  const b = emptyBook();
  assert.ok(!note(b, 'N0CAR-9>APRS,WIDE1-1:>hi', 1000), 'a car heard directly is not a digipeater');
  assert.ok(note(b, 'N0CAR-9>APRS,K0X-2,W0ABC-1*:>hi', 2000));
  assert.deepEqual(Object.keys(b.digis), ['W0ABC-1']);
  assert.deepEqual(Object.keys(b.upstream), ['K0X-2']);
  note(b, 'N0CAR-9>APRS,K0X-2*:>hi', 3000);
  assert.deepEqual(Object.keys(b.digis).sort(), ['K0X-2', 'W0ABC-1']);
  assert.deepEqual(Object.keys(b.upstream), []);
  note(b, 'W0ABC-1>APRS:!beacon', 4000);
  assert.equal(b.digis['W0ABC-1'].direct, 1);
  assert.equal(b.digis['W0ABC-1'].relays, 1);
  assert.deepEqual(sorted(b.digis).map(s => s.call), ['W0ABC-1', 'K0X-2']);
});

test('the card: empty note, rows, no FAVES, no fixed frequency', () => {
  const empty = cardHtml(emptyBook(), 0, false);
  assert.match(empty, /None yet/);
  assert.doesNotMatch(empty, /CLEAR/);
  const b = emptyBook();
  note(b, 'N0CAR-9>APRS,W0ABC-1*:>hi', 0);
  const html = cardHtml(b, 5 * 60_000, false);
  assert.match(html, /W0ABC-1/);
  assert.match(html, /relayed 1 packet to you · 5 min ago/);
  assert.match(html, /aprs\.fi\/info\/a\/W0ABC-1/);
  assert.equal(agoText(30 * 3600_000), '30 h ago');
  const src = readFileSync('src/local/aprs-heard-ui.ts', 'utf8');
  assert.doesNotMatch(src, /mayhem\.bookmarks/);
  assert.match(readFileSync('src/main.ts', 'utf8'), /noteAprsHeard\(e\.data\.line as string\)/);
});
