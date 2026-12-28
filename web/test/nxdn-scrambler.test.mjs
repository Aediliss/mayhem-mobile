import test from 'node:test';
import assert from 'node:assert/strict';
import { nxdnSacch, nxdnScrambler } from '../dist/dsp/fleet/nxdn.js';

// The first 38 symbols after the frame sync of one frame each of the Signal Identification Wiki's NXDN48 and NXDN96
// recordings. Symbol levels: 1 = +1, 3 = +3, 2 = -1, 4 = -3. The LICH is 8 symbols, then the SACCH is 30.
const FRAMES = [
  ['43334334424432212132332322433244422114', '10101110', 1],
  ['43333444112141212411112211242311124223', '10100000', 0],
];
const LEVEL = { 1: 1, 2: -1, 3: 3, 4: -3 };

test('the scrambler is X^9 + X^4 + 1: each output is the sum of those nine and five before it', () => {
  const s = nxdnScrambler(182);
  for (let n = 0; n + 9 < 182; n++) assert.equal(s[n + 9], s[n + 4] ^ s[n]);
});

test('frames recorded off the air: the LICH reads and the SACCH passes its CRC', () => {
  const s = nxdnScrambler(182);
  for (const [frame, lich, ran] of FRAMES) {
    const v = Array.from(frame, (c, i) => LEVEL[c] * (s[i] ? -1 : 1));
    assert.equal(v.slice(0, 8).map(x => (x < 0 ? 1 : 0)).join(''), lich);
    const { sacch } = nxdnSacch(v.slice(8).flatMap(x => [x < 0 ? 1 : 0, Math.abs(x) > 2 ? 1 : 0]));
    assert.ok(sacch, 'the SACCH fails its CRC');
    assert.equal(parseInt(sacch.slice(2, 8).join(''), 2), ran);
  }
});
