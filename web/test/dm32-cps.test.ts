import test from 'node:test'; import assert from 'node:assert/strict';
import { connectCps, packCodeplug, openCodeplug, restored, codeplugOf, OriginalCps, OpenCps, CpsError } from '../src/dm32/cps.js';
import { FakeDm32, openImage, openData, stockProgram, CAL_PAGE } from './lib/dm32.js';
import { same } from '../src/dm32/bytes.js';

const quick = { answer: 60, pause: 0 };
const stock = () => { const r = new FakeDm32(); r.state = 'stock'; return r; };
const open = () => { const p = stockProgram(); p.fill(255, 0xc000); p.set(openImage(), 0xc000); const r = new FakeDm32(p, openData()); r.start(); return r; };

test('the firmware in the radio is told by what it answers', async () => {
  const a = await connectCps(stock(), quick), b = await connectCps(open(), quick);
  assert.ok(a instanceof OriginalCps && b instanceof OpenCps); assert.equal(a.version, 'DM32.01.01.049'); assert.ok(b.features.includes('P25')); assert.equal(b.version, '0123abcd');
});
test('no answer, another radio, a password and storage that belongs to another firmware each say so', async () => {
  const off = new FakeDm32(); await assert.rejects(connectCps(off, quick), /did not answer/);
  const other = stock(); other.model = 'BF1801X'; await assert.rejects(connectCps(other, quick), /not a DM-32/);
  const locked = stock(); locked.password = 1; await assert.rejects(connectCps(locked, quick), /password/);
  const db = open(); db.board = 'DB25-D'; await assert.rejects(connectCps(db, quick), /DB25-D/);
  const foreign = open(); foreign.region = 2; await assert.rejects(connectCps(foreign, quick), /storage/);
});
test('the original firmware\u2019s pages are read, except the calibration', async () => {
  const r = stock(), c = await connectCps(r, quick), seen: number[] = [], p = await c.read({ progress: d => seen.push(d) });
  assert.deepEqual(p.pages, [0x3000, 0x5000, 0x6000, 0x9000, 0xa000, 0xb000, 0xc000, 0xd000, 0xe000, 0xf000]);
  for (const a of p.pages) assert.ok(same(p.bytes.subarray(a, a + 4096), r.data.subarray(a, a + 4096)));
  assert.ok(seen.length > 5 && seen[seen.length - 1] <= 1);
});
test('a change writes its page alone, and it is read back', async () => {
  const r = stock(), c = await connectCps(r, quick), have = await c.read(), want = { ...have, bytes: have.bytes.slice() }; want.bytes[0x5010] = 0x58;
  const before = r.data.slice(); assert.equal(await c.write(want, have), 1); assert.deepEqual(r.writes, [0x5000]);
  before[0x5010] = 0x58; assert.ok(same(r.data, before)); assert.equal(await c.write(want, want), 0);
});
test('nothing is written over the calibration, onto another page, or where the radio has changed since', async () => {
  const r = stock(), c = await connectCps(r, quick), have = await c.read();
  const page = { ...have, bytes: have.bytes.slice() }; page.bytes[0x5fff] = 0x13; await assert.rejects(c.write(page, have), CpsError);
  const cal = { ...have, pages: [...have.pages, CAL_PAGE], bytes: have.bytes.slice() }, was = { ...cal, bytes: have.bytes.slice() }; cal.bytes[CAL_PAGE] = 1; cal.bytes[CAL_PAGE + 4095] = was.bytes[CAL_PAGE + 4095] = 2; await assert.rejects(c.write(cal, was), CpsError);
  const want = { ...have, bytes: have.bytes.slice() }; want.bytes[0x5010] = 0x58; r.data[0x5020] ^= 1; await assert.rejects(c.write(want, have), /changed since/);
  assert.deepEqual(r.writes, []);
});
test('RadioFoundry\u2019s codeplug is read and written in its own regions', async () => {
  const r = open(), c = await connectCps(r, quick), have = await c.read(), want = { ...have, bytes: have.bytes.slice() };
  assert.ok(same(have.bytes.subarray(0x3780, 0x3900), r.data.subarray(0x703780, 0x703900)));
  want.bytes.fill(0x41, 0x37a0, 0x37a4); want.bytes[0xa7625] = 0x42; want.bytes[0xe010] ^= 0; want.bytes[0x6050] = 0; want.bytes[0x15000] = 0;   // the last two are not the codeplug's
  const before = r.data.slice(); assert.equal(await c.write(want, have), 2); await c.finish();
  before.fill(0x41, 0x7037a0, 0x7037a4); before[0x7a7625] = 0x42; assert.ok(same(r.data, before)); assert.ok(r.events.includes('reload'));
});
test('a codeplug file opens again, a damaged one does not', async () => {
  for (const r of [stock(), open()]) {
    const c = await connectCps(r, quick), have = await c.read(), f = await packCodeplug(have, 1_700_000_000_000), got = await openCodeplug(f);
    assert.equal(got.firmware, have.firmware); assert.deepEqual(got.pages, have.pages); assert.ok(same(got.bytes, have.bytes));
    const s = new TextDecoder().decode(f); await assert.rejects(openCodeplug(new TextEncoder().encode(s.replace(/"data":"(.)/, (_, x) => `"data":"${x === 'A' ? 'B' : 'A'}`))), /damaged/);
  }
  await assert.rejects(openCodeplug(new TextEncoder().encode('{}')), /not a DM-32 codeplug/);
});
test('a saved codeplug goes back page by page, wherever the radio keeps each page now', async () => {
  const r = stock(), c = await connectCps(r, quick), file = await c.read();
  // the radio has since moved its channel page, and lost one
  r.data.copyWithin(0x20000, 0x5000, 0x6000); r.data[0x20010] = 0x5a; r.data.fill(0, 0x5000, 0x6000); r.data.fill(0xff, 0xe000, 0xf000);
  const now = await c.read(), back = restored(file, now); assert.deepEqual(back.missing, [0x11]);
  await c.write(back.want, now); assert.ok(same(r.data.subarray(0x20000, 0x21000), file.bytes.subarray(0x5000, 0x6000)));
  await assert.rejects(async () => restored(file, await (await connectCps(open(), quick)).read()), /other firmware/);
});
test('a whole-radio backup holds the codeplug of either firmware', async () => {
  const r = open(), b = { at: 0, program: r.progmem, data: [[0, r.data.slice(0, 0xc9000)], [0x700000, r.data.slice(0x700000, 0x7af000)]] as [number, Uint8Array][] };
  const o = codeplugOf(b, 'original')!, f = codeplugOf(b, 'open')!; assert.equal(o.pages.length, 10); assert.ok(!o.pages.includes(CAL_PAGE));
  const c = await (await connectCps(r, quick)).read(); assert.deepEqual(f.pages, c.pages); assert.ok(same(f.bytes, c.bytes));
});
