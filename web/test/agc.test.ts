import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLEAN_APPS, agcWindow } from '../src/agc.js';

test('automatic gain: the window widens with the span, but a HackRF Pro hunting voice channels stays under the level where it makes false signals', () => {
  assert.deepEqual(agcWindow(2e6, 2e6, false), [7, 22]);
  assert.deepEqual(agcWindow(8e6, 2e6, false), [14, 34]);
  for (const rate of [2e6, 8e6, 20e6]) {
    const [lo, hi] = agcWindow(rate, 2e6, true);
    assert.ok(hi < 12, 'false signals from 12 counts up'); assert.ok(lo >= 4, 'the noise floor needs 4');
    assert.ok(20 * Math.log10(hi / lo) > 2 * 2, 'wider than a 2 dB step, so the gain settles');
  }
  assert.ok(CLEAN_APPS.has('hamplus')); assert.ok(!CLEAN_APPS.has('atsc'));
});
