// FORK: the warning before a HackRF Pro image with an FPGA bitstream that hears nothing (firmware-fpga.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deafFpga, withDeaf } from '../src/firmware-fpga.js';

const pro = () => { const b = new Uint8Array(4 << 20); for (let i = 0; i < b.length; i += 997) b[i] = i; return b; };
const sum = (b: Uint8Array) => createHash('sha256').update(b.subarray(0x380000, b.length - 4)).digest('hex');
test('known by the bitstream alone: another Mayhem around it and another checksum change nothing, one byte of it does', async () => {
  const a = pro(), bad = new Set([sum(a)]);
  assert.equal(await deafFpga(a, bad), true);
  a[100] ^= 1; a[a.length - 1] ^= 1; assert.equal(await deafFpga(a, bad), true);
  a[0x380010] ^= 1; assert.equal(await deafFpga(a, bad), false);
});
test('a HackRF One image has none, and other words before a write are kept', async () => {
  assert.equal(await deafFpga(new Uint8Array(1 << 20), new Set([sum(pro())])), false);
  assert.equal(await withDeaf(pro()), undefined); assert.equal(await withDeaf(pro(), 'Else.'), 'Else.');
});
