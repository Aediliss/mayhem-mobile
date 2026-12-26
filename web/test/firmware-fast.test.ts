// FORK: the trial NetRF (tools/netrf-fast) is a whole chunk, and goes into a Mayhem image in place of the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NETRF_CHUNK, NETRF_FAST } from '../src/firmware.js';

/** An LZ4 block, unpacked. */
function unlz4(b: Uint8Array): Uint8Array {
  const out: number[] = []; let p = 0;
  const more = (n: number) => { if (n === 15) for (let x = 255; x === 255;) n += x = b[p++]; return n; };
  while (p < b.length) {
    const t = b[p++]; for (let n = more(t >> 4); n; n--) out.push(b[p++]);
    if (p >= b.length) break;
    const back = b[p] | b[p + 1] << 8; p += 2;
    for (let n = more(t & 15) + 4; n; n--) out.push(out[out.length - back]);
  }
  return new Uint8Array(out);
}
test('the faster NetRF is a whole HackRF mode image that names itself', () => {
  for (const [name, says] of [[NETRF_CHUNK.pro, /NetRF stage1 HackRF Pro NCM\0/], [NETRF_FAST, /NetRF stage1 HackRF Pro NCM, direct 1\0/]] as const) {
    const c = new Uint8Array(readFileSync(`assets/firmware/${name}`)), v = new DataView(c.buffer, c.byteOffset, c.length);
    assert.equal(String.fromCharCode(...c.subarray(0, 4)), 'HRF1');
    assert.equal(v.getUint32(4, true) + 12, c.length);
    const img = unlz4(c.subarray(12, 12 + v.getUint32(8, true))), i = new DataView(img.buffer);
    assert.equal(i.getUint32(0, true), 0x10087fe0);                                       // the stack, where Mayhem's loader expects it
    assert.ok(img.length < 0xf000, 'clear of the log NetRF keeps at 0x1000f000');
    assert.match(Buffer.from(img).toString('latin1'), says);
  }
});
