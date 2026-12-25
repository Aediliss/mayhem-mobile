// FORK: Airband on a real antenna beside a switching power supply: its noise lies in humps about 50 kHz wide with a whistling
// carrier in some, and each opened and logged two or three channels. An AM station still opens, beside a hump and on one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AirbandEngine } from '../src/dsp/airband/engine.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const FS = 2_400_000, CENTER = 124_012_500, BUF = 65_536, HUMP = 124_350_000;
/** The channels opened in 4 s of flat noise with a hump 14 dB over it, and an AM station `snr` over the noise in 8 kHz. */
function opened(hump: boolean, station: { hz: number; snr: number } | null): number[] {
  const g = new Prng(9), e = new AirbandEngine(() => {}, () => {}) as unknown as AirbandEngine & { followClock: boolean; fixedCap: number; opens: Map<number, { hz: number }> };
  e.followClock = false; e.centerHz = CENTER; e.fixedCap = 4;
  const chans: { hz: number; label: string }[] = []; for (let hz = 123_000_000; hz <= 125_000_000; hz += 25_000) chans.push({ hz, label: '' });
  e.setChannels(chans as never, true); e.reset(FS);
  // a 2^20-sample loop of noise, and one of hump noise through two one-pole low-passes, strengthened to 14 dB over the flat noise and wandering
  const L = 1 << 20, rms = 5, flat = Float32Array.from({ length: 2 * L }, () => rms * g.gauss()), hr = new Float32Array(2 * L), a = 1 - Math.exp(-Math.PI * 45_000 / FS), k0 = rms * Math.pow(10, 14 / 20);
  let r1 = 0, i1 = 0, r2 = 0, i2 = 0;
  if (hump) for (let k = 0; k < L; k++) { r1 += a * (g.gauss() - r1); i1 += a * (g.gauss() - i1); r2 += a * (r1 - r2); i2 += a * (i1 - i2); hr[2 * k] = k0 * r2; hr[2 * k + 1] = k0 * i2; }
  const wh = 2 * Math.PI * (HUMP - CENTER) / FS, ws = station ? 2 * Math.PI * (station.hz - CENTER) / FS : 0, A = station ? rms * Math.SQRT2 * Math.sqrt(8_000 / FS) * Math.pow(10, station.snr / 20) : 0, seen = new Set<number>();
  for (let b = 0, n = 0; b < 4 * FS / BUF; b++) {
    const iq = new Int8Array(2 * BUF);
    for (let k = 0; k < BUF; k++, n++) {
      const j = 2 * (n % L), c = Math.cos(wh * n), s = Math.sin(wh * n), t = n / FS, lift = 1 + 0.3 * Math.sin(2 * Math.PI * 1.3 * t);
      let re = flat[j] + lift * (hr[j] * c - hr[j + 1] * s), im = flat[j + 1] + lift * (hr[j] * s + hr[j + 1] * c);
      // words of a few tones, on from 1 s
      if (station && t > 1) { const m = A * (1 + 0.8 * (t % 0.5 < 0.35 ? (Math.sin(2 * Math.PI * 430 * t) + Math.sin(2 * Math.PI * 910 * t) + Math.sin(2 * Math.PI * 1_700 * t)) / 3 : 0)); re += m * Math.cos(ws * n); im += m * Math.sin(ws * n); }
      iq[2 * k] = Math.max(-127, Math.min(127, Math.round(re))); iq[2 * k + 1] = Math.max(-127, Math.min(127, Math.round(im)));
    }
    e.onIq(iq, FS);
    for (const o of e.opens.values()) seen.add(o.hz);
  }
  return [...seen].sort();
}

test('a hump of interference opens no channel', () => assert.deepEqual(opened(true, null), []));
test('an AM station opens its channel: on flat noise, beside the hump and on it', () => {
  assert.deepEqual(opened(false, { hz: HUMP, snr: 28 }), [HUMP], 'flat');
  assert.ok(opened(true, { hz: 123_500_000, snr: 28 }).includes(123_500_000), 'elsewhere');
  assert.ok(opened(true, { hz: HUMP, snr: 38 }).includes(HUMP), 'on the hump');
});
test('three channels keyed with one demodulator: only the one listened to is on the air, the others are not claimed', () => {
  const g = new Prng(4), e = new AirbandEngine(() => {}, () => {}) as unknown as AirbandEngine & { followClock: boolean; fixedCap: number; opens: Map<number, { hz: number; probe: unknown }> };
  e.followClock = false; e.centerHz = CENTER; e.fixedCap = 1;
  const hz = [123_500_000, 123_700_000, 124_500_000], chans: { hz: number; label: string }[] = []; for (let f = 123_000_000; f <= 125_000_000; f += 25_000) chans.push({ hz: f, label: '' });
  e.setChannels(chans as never, true); e.reset(FS);
  const L = 1 << 20, flat = Float32Array.from({ length: 2 * L }, () => 5 * g.gauss()), w = hz.map(f => 2 * Math.PI * (f - CENTER) / FS); let waiting = 0;
  for (let b = 0, n = 0; b < 4 * FS / BUF; b++) {
    const iq = new Int8Array(2 * BUF);
    for (let k = 0; k < BUF; k++, n++) {
      const j = 2 * (n % L), t = n / FS; let re = flat[j], im = flat[j + 1];
      if (t > 1) { const m = 10 * (1 + 0.8 * (t % 0.5 < 0.35 ? (Math.sin(2 * Math.PI * 430 * t) + Math.sin(2 * Math.PI * 910 * t) + Math.sin(2 * Math.PI * 1_700 * t)) / 3 : 0)); for (const x of w) { re += m * Math.cos(x * n); im += m * Math.sin(x * n); } }
      iq[2 * k] = Math.max(-127, Math.min(127, Math.round(re))); iq[2 * k + 1] = Math.max(-127, Math.min(127, Math.round(im)));
    }
    e.onIq(iq, FS);
    const unheard = [...e.opens.values()].filter(o => !o.probe).map(o => o.hz); waiting = Math.max(waiting, unheard.length);
    const s = e.snapshot();
    for (const f of unheard) { assert.ok(!s.chans.some(c => c.hz === f && c.open), `${f} on the air`); assert.ok(!s.rows.some(r => r.hz === f), `${f} in the log`); }
  }
  assert.ok(waiting >= 2, `${waiting} waiting`);
});
