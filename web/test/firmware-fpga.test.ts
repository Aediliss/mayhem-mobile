// FORK: a HackRF Pro image with an FPGA bitstream that hears nothing gets the working one (firmware-fpga.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkNetrfFpga, deafFpga, DEAF_TEXT, fpgaHash, GOOD_FPGA, MENDED_TEXT, mendFpga, withDeaf, withFpga } from '../src/firmware-fpga.js';
import { wordSum } from '../src/firmware.js';

const AT = 0x380000, good = new Uint8Array(readFileSync(`assets/firmware/${GOOD_FPGA}`));
const sumUp = (b: Uint8Array) => { new DataView(b.buffer).setUint32(b.length - 4, (0 - wordSum(b, b.length - 4)) >>> 0, true); return b; };
const pro = () => { const b = new Uint8Array(4 << 20); for (let i = 0; i < b.length; i += 997) b[i] = i; return sumUp(b); };
const sum = (b: Uint8Array) => createHash('sha256').update(b.subarray(AT, b.length - 4)).digest('hex');
const never = async (): Promise<Uint8Array> => { throw new Error('not needed'); };

test('known by the bitstream alone: another Mayhem around it and another checksum change nothing, one byte of it does', async () => {
  const a = pro(), bad = new Set([sum(a)]);
  assert.equal(await deafFpga(a, bad), true);
  a[100] ^= 1; a[a.length - 1] ^= 1; assert.equal(await deafFpga(a, bad), true);
  a[AT + 0x10] ^= 1; assert.equal(await deafFpga(a, bad), false);
});
test('the deaf one is replaced by the file shipped here, and nothing before it changes', async () => {
  const a = pro(), was = a.slice(), r = await mendFpga(a, async () => good, new Set([sum(a)]));
  assert.equal(r.mended, true); assert.equal(wordSum(r.img), 0); assert.deepEqual(a, was);
  assert.ok(Buffer.from(r.img.subarray(0, AT)).equals(Buffer.from(a.subarray(0, AT))));
  assert.ok(Buffer.from(r.img.subarray(AT, AT + good.length)).equals(Buffer.from(good)));
  assert.ok(r.img.subarray(AT + good.length, r.img.length - 4).every(b => b === 0xff));
  assert.equal(await fpgaHash(r.img), '13b72699c148728f4f1b476281d7fdf28d661e8b4880bf19a7ce20b242bcc01f');
  assert.equal((await mendFpga(r.img, never)).mended, false);
});
test('any other bitstream, and a HackRF One, are left alone and nothing is fetched', async () => {
  const a = pro(), one = new Uint8Array(1 << 20);
  assert.equal((await mendFpga(a, never)).img, a); assert.equal((await mendFpga(one, never, new Set([sum(a)]))).img, one);
});
test('a damaged download or a damaged image writes nothing', async () => {
  const a = pro(), bad = new Set([sum(a)]), g = good.slice(); g[1000] ^= 1;
  await assert.rejects(mendFpga(a, async () => g, bad), /damaged/);
  await assert.rejects(mendFpga(a, async () => new Uint8Array(0), bad), /does not fit/);
  a[50] ^= 1; assert.throws(() => withFpga(a, good), /checksum/);
});
test('NetRF is refused where the FPGA has the older registers, and nowhere else', async () => {
  const a = pro();
  await assert.rejects(checkNetrfFpga(a, new Set([sum(a)])), /v3\.0\.0 or newer/);
  await checkNetrfFpga(a); await checkNetrfFpga(withFpga(a, good)); await checkNetrfFpga(new Uint8Array(1 << 20));
});
test('the words before a write: mended, or none, and other words are kept', async () => {
  assert.equal(await withDeaf(pro()), undefined); assert.equal(await withDeaf(pro(), 'Else.'), 'Else.');
  assert.equal(await withDeaf(pro(), 'Else.', true), `${MENDED_TEXT} Else.`); assert.ok(!MENDED_TEXT.includes(DEAF_TEXT));
});
