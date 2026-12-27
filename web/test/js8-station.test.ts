// FORK: a station first heard by its heartbeat goes on the JS8 map from that one message (js8-ui.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { unpackFrame } from '../src/dsp/js8/message.js';
import { buildMessageFrames } from '../src/dsp/js8/varicode.js';

test('the first heartbeat of a station puts its grid on the map', async () => {
  (globalThis as { window?: unknown }).window ??= { matchMedia: () => ({ matches: false, addEventListener: () => undefined }) };
  const { js8OnDecodes, js8State } = await import('../src/js8-ui.js');
  const frames = buildMessageFrames('K1ABC', 'FN42', '', '@HB HEARTBEAT FN42', 'normal');
  assert.equal(frames.length, 1);
  js8OnDecodes([{ mode: 'normal', slotMs: 0, hz: 506, snr: -18, dt: 0, drift: 0, frame: unpackFrame(frames[0]) } as unknown as Parameters<typeof js8OnDecodes>[0][0]], 'normal', Date.UTC(2026, 11, 26, 21, 41, 45));
  assert.equal(js8State.stations.get('K1ABC')?.grid, 'FN42');
});
