import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLEAN_APPS, agcWindow, openGains, proVga, readGainPref } from '../src/agc.js';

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

const PAGER = { lna: 32, vga: 40, amp: true };
test('saved gain: turning the AGC off and on in an app without the amp does not open Pagers with the amp off', () => {
  const saved = readGainPref({ lna: 8, vga: 20, amp: false, agc: true, ampSet: false });
  assert.deepEqual(openGains(PAGER, saved), PAGER);
  assert.deepEqual(openGains(PAGER, readGainPref({ lna: 40, vga: 60, amp: false, agc: true })), PAGER, 'a setting saved by an earlier version');
  assert.deepEqual(openGains(PAGER, null), PAGER);
});
test('saved gain: what was set by hand still wins', () => {
  assert.deepEqual(openGains(PAGER, readGainPref({ lna: 8, vga: 20, amp: false, agc: false })), { lna: 8, vga: 20, amp: false });
  assert.equal(openGains(PAGER, readGainPref({ lna: 8, vga: 20, amp: false, agc: true, ampSet: true })).amp, false);
  assert.equal(readGainPref({ amp: true }), null);
  assert.equal(readGainPref(null), null);
});

test('a HackRF Pro opens the voice-channel apps under the gain where false repeaters appear, the others as before', () => {
  for (const app of CLEAN_APPS) for (const amp of [true, false]) assert.ok(proVga(app, 32, amp) <= 38);
  assert.equal(proVga('pager', 40, true), 56);
  assert.equal(proVga('ais', 32, false), 60);
});
