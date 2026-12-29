import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PagerHunter } from '../src/dsp/pagerhunt.js';

const RATE = 480_000, CENTER = 930_500_000;
/** Seconds after page load until a pager keyed at 6 s gets a receiver, after four bursts of interference took them all. */
function waitFor(startMs: number): number {
  let now = startMs, got = Infinity, seed = 1;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  const pager = CENTER + 25_000, bursts = [-150_000, -90_000, 90_000, 150_000];
  const h = new PagerHunter(m => {
    if (m.type !== 'huntState') return;
    const c = (m.channels as { hz: number; listening: boolean }[]).find(x => Math.abs(x.hz - pager) < 10_000);
    if (c?.listening) got = Math.min(got, (now - startMs) / 1000);
  });
  h.centerHz = CENTER; h.clock = () => now;
  const n = 24_000, iq = new Int8Array(n * 2);   // 50 ms
  for (let b = 0; b < 320; b++) {
    const t0 = b * 0.05;
    for (let k = 0; k < n; k++) {
      const t = t0 + k / RATE;
      let i = rnd() * 6, q = rnd() * 6;
      if (t0 >= 1 && t0 < 1.1) for (const f of bursts) { i += 20 * Math.cos(2 * Math.PI * f * t); q += 20 * Math.sin(2 * Math.PI * f * t); }
      if (t0 >= 6) { const p = 2 * Math.PI * 25_000 * t + 4 * Math.sin(2 * Math.PI * 600 * t); i += 12 * Math.cos(p); q += 12 * Math.sin(p); }
      iq[2 * k] = Math.round(i); iq[2 * k + 1] = Math.round(q);
    }
    now += 50; h.onIq(iq, RATE);
  }
  return got;
}
test('pager hunter: bursts of interference give their receivers up to a pager, right after the page loads as well as later', () => {
  const later = waitFor(600_000), fresh = waitFor(100);
  assert.ok(later < 12, `later: ${later}`);
  assert.ok(Math.abs(fresh - later) < 0.5, `fresh ${fresh} s, later ${later} s`);
});
