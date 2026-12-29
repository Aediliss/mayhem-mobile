/** The position a Fusion radio sends with its voice: the record itself, and through the receiver's data units. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ysfStation } from '../src/dsp/hamid/ysfpos.js';
import { YsfReceiver } from '../src/dsp/hamid/ysf.js';

/** A record laid out by hand: 48 07.04 N, 115 10.00 W, as the bytes' notes give it, with speed and course octets. */
function rec(motion = [0x6c, 0x20, 0x1c]): Uint8Array {
  const b = [1, 0x22, 0x62, 0x5f, 0x2b, 0x54, 0x38, 0x50, 0x57, 0x50, 0x54, 0x26 + 5, 0x26, 0x1c, ...motion, 0x20, 3];
  return Uint8Array.from([...b, b.reduce((a, x) => a + x, 0) & 255]);
}
const sum = (b: Uint8Array, end = 18) => { b[end + 1] = b.subarray(0, end + 1).reduce((a, x) => a + x, 0); return b; };

test('a Fusion station record gives the place, the speed and the course', () => {
  const r = ysfStation(rec())!;
  assert.ok(Math.abs(r.pos!.lat - (48 + 7.04 / 60)) < 1e-6 && Math.abs(r.pos!.lon + (115 + 10 / 60)) < 1e-6, JSON.stringify(r));
  assert.deepEqual([r.speedKmh, r.heading], [-1, -1], 'no speed or course is not zero');
  // 50 knots toward 270 degrees: 5 tens, no units and 2 hundreds, then 70
  assert.deepEqual([ysfStation(rec([28 + 5, 28 + 2, 28 + 70]))!.speedKmh, ysfStation(rec([28 + 5, 28 + 2, 28 + 70]))!.heading], [93, 270]);
  const east = rec(); east[8] = 0x37; east[9] = 0x30; east[10] = 0x34; east[11] = 0x26 + 2; const e = ysfStation(sum(east))!;
  assert.ok(e.pos!.lat < 0 && Math.abs(e.pos!.lon - (12 + 10 / 60)) < 1e-6, 'south, east, under 100 degrees');
});
test('a Fusion record that does not add up is left alone', () => {
  const bad = (i: number, v: number) => { const b = rec(); b[i] = v; return ysfStation(sum(b)); };
  const b = rec(); b[19] ^= 1; assert.equal(ysfStation(b), null);
  assert.equal(bad(18, 4), null); assert.equal(bad(1, 0x47), null); assert.equal(bad(7, 0x5a), null); assert.equal(bad(7, 0x46), null); assert.equal(bad(12, 0x20), null); assert.equal(bad(5, 0x59), null);
  assert.equal(ysfStation(rec().slice(0, 10)), null, 'half a record');
  const none = sum(Uint8Array.from([3, 0x22, 0x61, 0x5f, 0x2b, 3, 0]), 5); assert.deepEqual(ysfStation(none), { pos: null, speedKmh: -1, heading: -1 });
});
test('the Fusion receiver puts the halves together', () => {
  const rx = new YsfReceiver(), r = rec(), half = (rx as unknown as { half(fn: number, u: Uint8Array): void }).half.bind(rx);
  half(6, r.slice(0, 10)); assert.equal(rx.id.position, null); half(7, r.slice(10));
  assert.equal(rx.id.position?.source, 'ysf'); assert.ok(Math.abs(rx.id.position!.lat - 48.11733) < 1e-4);
});
