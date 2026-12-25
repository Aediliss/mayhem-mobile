// FORK: the Mesh screen's count of signals checked: the always-on channels are not signals, and noise is none either
// (live, the count opened at 4 and was called "LoRa bursts").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoraHub } from '../src/dsp/lora/hub.js';
import { rng } from './lib/iq.js';

test('noise on the wide US span: always-on channels run, and nothing is counted as a signal', () => {
  const h = new LoraHub(() => {}), r = rng(3), iq = new Int8Array(2 * 1_048_576);
  h.setCenter(910_000_000); h.reset(10_000_000);
  for (let i = 0; i < iq.length; i++) iq[i] = Math.round((r() + r() - 1) * 8);
  for (let k = 0; k < 6; k++) h.onIq(iq, 10_000_000);
  assert.ok(h.snapshot().channels.some(c => c.standing)); assert.equal(h.burstCount, 0); assert.equal(h.frameCount, 0);
});
