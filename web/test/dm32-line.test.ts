import test from 'node:test'; import assert from 'node:assert/strict';
import { SerialLine, CableGone } from '../src/dm32/line.js';
import type { SerialLike } from '../src/multi/espsdr.js';
import { crc16, crc32, ascii } from '../src/dm32/bytes.js';

function port(): { p: SerialLike; feed: (b: number[]) => void; fail: (name: string) => void; end: () => void; sent: number[] } {
  let c!: ReadableStreamDefaultController<Uint8Array>; const sent: number[] = [];
  const fresh = () => new ReadableStream<Uint8Array>({ start(x) { c = x; } });
  const p = { readable: fresh() as ReadableStream<Uint8Array> | null, writable: new WritableStream<Uint8Array>({ write(b) { sent.push(...b); } }), async open() {}, async close() {} };
  return { p, sent, feed: b => c.enqueue(Uint8Array.from(b)), fail: name => { const old = c; p.readable = fresh(); old.error(Object.assign(new Error(name), { name })); }, end: () => { const old = c; p.readable = null; old.error(new Error('gone')); } };
}
const tick = () => new Promise(r => setTimeout(r, 5));
test('the checksums are the ones the radio uses', () => { assert.equal(crc32(ascii('123456789')), 0xcbf43926); assert.equal(crc16(ascii('123456789')), 0x29b1); });
test('switching the radio off and on breaks the reader, and reading goes on', async () => {
  const s = port(), l = await SerialLine.open(s.p);
  s.feed([1, 2]); await tick(); s.fail('BreakError'); await tick(); s.fail('FramingError'); await tick(); s.feed([3]); await tick();
  assert.deepEqual([...l.buf], [1, 2, 3]); assert.equal(l.lost, false);
  await l.write(Uint8Array.of(9)); assert.deepEqual(s.sent, [9]); await l.close();
});
test('an unplugged cable is said to be gone, not silent', async () => {
  const s = port(), l = await SerialLine.open(s.p); s.end(); await tick();
  assert.equal(l.lost, true); await assert.rejects(l.write(Uint8Array.of(1)), CableGone);
});
