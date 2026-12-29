import test from 'node:test'; import assert from 'node:assert/strict';
import { Loader, unpackLz4, Stopped } from '../src/dm32/loader.js';
import { LOADER_SHA256, loaderImage } from '../src/dm32/loader-image.js';
import { FakeDm32, noise, openImage } from './lib/dm32.js';
import { sha256, same, concat } from '../src/dm32/bytes.js';

async function up(r = new FakeDm32()): Promise<{ r: FakeDm32; l: Loader }> {
  const l = new Loader(r); const p = l.start({ wait: 3000 }); setTimeout(() => r.powerOn(), 40); await p; return { r, l };
}
const app = (img: Uint8Array, len = 0x21000) => { const o = new Uint8Array(len).fill(255); o.set(img); return o; };

test('the loader is the published one, byte for byte', async () => { assert.equal(await sha256(loaderImage()), LOADER_SHA256); });
test('the boot ROM takes the loader from a radio that is switched on while the page waits', async () => {
  const { r, l } = await up(); assert.deepEqual(r.events, ['on', 'loader']); assert.equal(l.version, 7); assert.equal(r.configured, true);
});
test('a radio whose boot ROM gave up is told apart from a silent cable', async () => {
  const r = new FakeDm32(), l = new Loader(r); r.state = 'dead';
  await assert.rejects(l.start({ wait: 150 }), /did not answer/);
  const r2 = new FakeDm32(), l2 = new Loader(r2); r2.write = async () => undefined;   // a cable that only listens
  const p = l2.start({ wait: 3000 }); setTimeout(() => r2.powerOn(30), 20); await assert.rejects(p, /started its firmware/);
});
test('a read gives the memory exactly, through damaged frames too', async () => {
  const { r, l } = await up(); r.damage = 3; const seen: number[] = [];
  const got = await l.read('data', 0x1000, 0xc9000, { progress: d => seen.push(d) });
  assert.ok(same(got, r.data.subarray(0x1000, 0xc9000))); assert.equal(seen[seen.length - 1], 0xc8000);
});
test('a read can be stopped', async () => {
  const { l } = await up(); const s = { stop: false };
  await assert.rejects(l.read('program', 0, 0x100000, { stop: () => s.stop, progress: () => { s.stop = true; } }), Stopped);
});
test('a write changes only what differs, the first sector last, and is read back', async () => {
  const { r, l } = await up(), want = app(openImage()), boot = r.progmem.slice(0, 0xc000);
  const res = await l.writeProgram(want, 0xc000);
  assert.ok(same(r.progmem.subarray(0xc000, 0xc000 + want.length), want)); assert.ok(same(r.progmem.subarray(0, 0xc000), boot));
  assert.equal(r.writes[r.writes.length - 1], 0xc000); assert.equal(res.written, 0x21);
  const again = await l.writeProgram(want, 0xc000); assert.equal(again.written, 0);
});
test('a sector that reads back wrong is written again, and one that never takes stops the write', async () => {
  const { r, l } = await up(); r.badWrites = 2; await l.writeProgram(app(openImage()), 0xc000);
  const b = await up(); b.r.badWrites = 99; await assert.rejects(b.l.writeProgram(app(openImage()), 0xc000), /reads back wrong/);
});
test('nothing outside the application is ever written, whoever asks', async () => {
  const { r, l } = await up(), s = new Uint8Array(4096);
  for (const [d, at] of [[s, 0], [s, 0xb000], [new Uint8Array(0x2000), 0xb000], [s, 0x100000], [new Uint8Array(0xf5000), 0xc000], [s, 0xc100]] as [Uint8Array, number][]) await assert.rejects(l.writeProgram(d, at), /outside|whole/);
  assert.equal(r.writes.length, 0);
});
test('the radio restarts on its own at the end', async () => { const { r, l } = await up(); await l.restart(); assert.ok(r.events.includes('reset')); });
test('LZ4 records unpack, and a damaged one does not pass', () => {
  assert.deepEqual([...unpackLz4(Uint8Array.of(0x14, 7, 1, 0, 0x50, 1, 2, 3, 4, 5), 14)!], [7, 7, 7, 7, 7, 7, 7, 7, 7, 1, 2, 3, 4, 5]);
  assert.equal(unpackLz4(Uint8Array.of(0x14, 7, 9, 0, 0x50, 1, 2, 3, 4, 5), 14), null);
  assert.equal(unpackLz4(concat(Uint8Array.of(0xf0, 255), noise(20, 3)), 4096), null);
});
