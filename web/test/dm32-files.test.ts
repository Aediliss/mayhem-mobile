import test from 'node:test'; import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { identify, installImage, readZip, makeBackup, openBackup, belongsTo, WrongFile, DATA_AREAS, type Backup } from '../src/dm32/files.js';
import { findVoice, readSlot, buildSlot, SLOT_AT, type VoiceCodec } from '../src/dm32/voice.js';
import { FakeDm32, noise, openImage, stockFile, stockProgram, stockData, CAL_PAGE } from './lib/dm32.js';
import { ascii, concat, crc32, le32, sha256, same, u32 } from '../src/dm32/bytes.js';

/** A made-up voice codec in the shape of the real one: the signature, one address word, its tables. */
async function voice(): Promise<{ known: VoiceCodec; code: Uint8Array; tables: Uint8Array; program: Uint8Array }> {
  const code = noise(0x1400, 21), tables = noise(0x300, 22); code.set(concat(le32(354751704), le32(1959229133)));
  const program = stockProgram(); program.set(code, 0x40000); program.set(tables, 0x30010);
  return { code, tables, program, known: { name: 'made up', tag: 49, code: { len: code.length, run: 93404, sha: await sha256(code) }, tables: { len: tables.length, ram: 402656936, sha: await sha256(tables), head: crc32(tables.subarray(0, 64)) }, entries: [0, 608, 180, 132, 788, 740, 7160], moves: [0x40] } };
}
test('a DM-32 firmware is known by its maker\u2019s header or the board name inside it', async () => {
  const app = stockProgram().slice(0xc000, 0x60000);
  assert.deepEqual([(await identify(stockFile(app))).kind, (await identify(openImage())).kind, (await identify(stockProgram())).kind], ['original', 'open', 'program']);
  assert.ok(same((await identify(stockFile(app))).app!, app));
});
test('a file for another radio, or no firmware at all, is refused with what it is', async () => {
  const other = stockFile(noise(0x20000, 1)); other.set(ascii('BF1801-V1'));
  const cases: [Uint8Array, RegExp][] = [[openImage('DB25-D'), /DB25-D/], [openImage('DM-1801 Pro'), /DM-1801 Pro/], [openImage('RT-9'), /does not name the DM-32/], [other, /BF1801-V1/], [noise(0x20000, 4), /not a firmware/], [ascii('hello'), /too small/], [new Uint8Array(0x100000), /another radio|not a firmware/], [concat(openImage(), openImage('DM-32UV', 0xd5000)), /too big/]];
  for (const [f, why] of cases) await assert.rejects(identify(f), e => e instanceof WrongFile && why.test(e.message), String(why));
});
test('a zip is opened and its one DM-32 firmware taken', async () => {
  const app = openImage(), packed = deflateRawSync(app), name = ascii('fw/dm32.bin');
  const lh = new Uint8Array(30), v = new DataView(lh.buffer); v.setUint32(0, 0x04034b50, true); v.setUint16(8, 8, true); v.setUint32(18, packed.length, true); v.setUint32(22, app.length, true); v.setUint16(26, name.length, true);
  const ch = new Uint8Array(46), c = new DataView(ch.buffer); c.setUint32(0, 0x02014b50, true); c.setUint16(10, 8, true); c.setUint32(16, crc32(app), true); c.setUint32(20, packed.length, true); c.setUint32(24, app.length, true); c.setUint16(28, name.length, true);
  const e = new Uint8Array(22), ev = new DataView(e.buffer), body = concat(lh, name, packed); ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true); ev.setUint32(12, 46 + name.length, true); ev.setUint32(16, body.length, true);
  const zip = concat(body, ch, name, e);
  assert.ok(same((await readZip(zip)).get('fw/dm32.bin')!, app)); assert.equal((await identify(zip)).kind, 'open');
  const hurt = zip.slice(); hurt[60] ^= 1; await assert.rejects(readZip(hurt));
});
const backupOf = async (r: FakeDm32): Promise<Uint8Array> => makeBackup({ at: 1_700_000_000_000, program: r.progmem, data: DATA_AREAS.codeplug.map(([a, b]) => [a, r.data.slice(a, b)] as [number, Uint8Array]) });
test('a backup file opens again whole, and a damaged one does not', async () => {
  const r = new FakeDm32(), z = await backupOf(r), b = await openBackup(z);
  assert.ok(same(b.program, r.progmem)); assert.equal(b.data.length, 2); assert.ok(same(b.data[0][1], r.data.subarray(0, 0xc9000)));
  assert.equal((await identify(z)).kind, 'backup');
  const hurt = z.slice(); hurt[5000] ^= 1; await assert.rejects(openBackup(hurt), /damaged/);
  const other = new FakeDm32(); other.progmem.fill(0, 0x5000, 0x5009); await assert.rejects(async () => openBackup(await backupOf(other)), /DM-32/);
});
test('a backup belongs to the radio with the same factory calibration', async () => {
  const b: Backup = await openBackup(await backupOf(new FakeDm32())), mine = stockData(), theirs = stockData(); theirs[CAL_PAGE + 5] ^= 1;
  const sums = (d: Uint8Array) => async (at: number, n: number) => Array.from({ length: n }, (_, i) => ({ crc: crc32(d.subarray(at + i * 4096, at + i * 4096 + 4096)) }));
  assert.equal(await belongsTo(b, sums(mine)), true); assert.equal(await belongsTo(b, sums(theirs)), false);
  const none = { ...b, data: b.data.map(([a, d]) => { const c = d.slice(); if (a === 0) c[CAL_PAGE + 0xfff] = 0; return [a, c] as [number, Uint8Array]; }) };
  assert.equal(await belongsTo(none, sums(mine)), false, 'a backup without a calibration proves nothing');
});
test('the radio\u2019s own voice codec is found by its checksum and laid out for the open firmware', async () => {
  const v = await voice(), got = (await findVoice(v.program, [v.known]))!;
  assert.ok(got && same(got.code, v.code) && same(got.tables, v.tables));
  const s = buildSlot(got); assert.equal(u32(s, 0), 0x43524444); assert.ok(s.length <= 0x18000);
  assert.equal(readSlot(s)?.tag, 49); const bad = s.slice(); bad[500] ^= 1; assert.equal(readSlot(bad), null);
  const odd = v.program.slice(); odd[0x40100] ^= 1; assert.equal(await findVoice(odd, [v.known]), null);
});
test('an install is the image, blank up to the codec, then the codec; without one it leaves that area alone', async () => {
  const v = await voice(), img = openImage(), s = buildSlot((await findVoice(v.program, [v.known]))!), all = installImage(img, s);
  assert.equal(all.length, 0x100000 - 0xc000); assert.ok(same(all.subarray(0, img.length), img)); assert.ok(readSlot(all.subarray(SLOT_AT - 0xc000)));
  assert.equal(installImage(img, null).length, img.length); assert.throws(() => installImage(noise(0xdd000, 1), s), /too big/);
});
