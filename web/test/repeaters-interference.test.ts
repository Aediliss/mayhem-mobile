// FORK: Repeaters on a real antenna beside a switching power supply (measured in the 2 m band): its noise lies in humps far
// wider than a channel, and its carriers whistle. Neither is a transmission; a station and a callsign in Morse still are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HamPlusEngine } from '../src/dsp/hamplus/engine.js';
import { FmSpeech, SPEECH_N } from '../src/dsp/hamplus/speech.js';
import { HamTracker } from '../src/dsp/hamplus/tracker.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const FS = 2_400_000, CENTER = 146_000_000, BUF = 32_768, g = new Prng(4);
interface Hump { hz: number; width: number; over: number }   // over: dB over the flat noise, at its middle
interface Voice { hz: number; snr: number }                  // snr in 12.5 kHz, dB
/** The channels opened in `secs` of flat noise, one hump and one FM station. */
function opened(secs: number, hump: Hump | null, voice: Voice | null): number[] {
  const e = new HamPlusEngine(() => {}, () => {}) as unknown as { followClock: boolean; centerHz: number; fixedCap: number; reset(r: number): void; onIq(iq: Int8Array, r: number): void; opens: Map<number, { id: number; hz: number }> };
  e.followClock = false; e.centerHz = CENTER; e.fixedCap = 4; e.reset(FS);
  const rms = 6, seen = new Set<number>(), M = Math.round(secs * FS / BUF), w = hump ? 2 * Math.PI * hump.hz / FS : 0;
  // a hump: noise through two one-pole low-passes, moved to its place
  const a = hump ? 1 - Math.exp(-Math.PI * hump.width / FS) : 0, hg = hump ? rms * Math.pow(10, hump.over / 20) : 0;
  const amp = voice ? rms * Math.SQRT2 * Math.sqrt(12_500 / FS) * Math.pow(10, voice.snr / 20) : 0;
  let r1 = 0, i1 = 0, r2 = 0, i2 = 0, ph = 0, vp = 0, n = 0;
  for (let b = 0; b < M; b++) {
    const iq = new Int8Array(2 * BUF);
    for (let k = 0; k < BUF; k++, n++) {
      let re = rms * g.gauss(), im = rms * g.gauss();
      if (hump) { r1 += a * (g.gauss() - r1); i1 += a * (g.gauss() - i1); r2 += a * (r1 - r2); i2 += a * (i1 - i2); ph += w; const c = Math.cos(ph), s = Math.sin(ph); re += hg * (r2 * c - i2 * s); im += hg * (r2 * s + i2 * c); }
      if (voice) { vp += 2 * Math.PI * (voice.hz + 2_500 * Math.sin(2 * Math.PI * 700 * n / FS)) / FS; re += amp * Math.cos(vp); im += amp * Math.sin(vp); }
      iq[2 * k] = Math.max(-127, Math.min(127, Math.round(re))); iq[2 * k + 1] = Math.max(-127, Math.min(127, Math.round(im)));
    }
    e.onIq(iq, FS);
    for (const o of e.opens.values()) seen.add(o.hz);
  }
  return [...seen];
}

test('a wide hump of noise opens no channels', () => {
  assert.deepEqual(opened(1.5, { hz: 400_000, width: 150_000, over: 16 }, null), []);
});
test('a station opens its channel, on flat noise and on the hump', () => {
  assert.ok(opened(1, null, { hz: 400_000, snr: 20 }).some(hz => Math.abs(hz - CENTER - 400_000) <= 2_500), 'flat');
  assert.ok(opened(1, { hz: 400_000, width: 150_000, over: 16 }, { hz: 400_000, snr: 36 }).some(hz => Math.abs(hz - CENTER - 400_000) <= 2_500), 'on the hump');
});

test('fewer demodulators than carriers: each takes its turn, none counts unheard, a voice on the last one is found', () => {
  const e = new HamPlusEngine(() => {}, () => {}) as unknown as { followClock: boolean; centerHz: number; fixedCap: number; reset(r: number): void; onIq(iq: Int8Array, r: number): void; opens: Map<number, { hz: number; talk: boolean; startMs: number }>; nowMs(): number };
  e.followClock = false; e.centerHz = CENTER; e.fixedCap = 1; e.reset(FS);
  const at = [300_000, 500_000, 700_000], ph = [0, 0, 0], t0 = 3, secs = 12, noise = Float32Array.from({ length: 1 << 20 }, () => 4 * g.gauss()),
    chord = Float32Array.from({ length: FS / 10 }, (_, k) => 700 * [500, 740, 1_130, 1_900, 2_600].reduce((a, f) => a + Math.sin(2 * Math.PI * f * k / FS), 0)); let n = 0, early = 0, unheard = 0;
  for (let b = 0; b < secs * FS / BUF; b++) {
    const iq = new Int8Array(2 * BUF), t = b * BUF / FS;
    for (let k = 0; k < BUF; k++, n++) {
      let re = noise[2 * n & 0xfffff], im = noise[2 * n + 7 & 0xfffff];
      for (let c = 0; c < 3; c++) {
        // the last one starts talking at 3 s, on and off
        const v = c === 2 && t > t0 && t % 0.9 < 0.6 ? chord[n % chord.length] : 0;
        ph[c] += 2 * Math.PI * (at[c] + v) / FS; re += 5 * Math.cos(ph[c]); im += 5 * Math.sin(ph[c]);
      }
      iq[2 * k] = Math.round(re); iq[2 * k + 1] = Math.round(im);
    }
    e.onIq(iq, FS);
    const os = [...e.opens.values()], talk = os.filter(o => o.talk);
    if (t > t0 + 4 && os.length === 3) { early++; if (talk.some(o => Math.abs(o.hz - CENTER - at[2]) > 2_500)) unheard++; }
  }
  const os = [...e.opens.values()];
  assert.equal(os.length, 3); assert.ok(early > 0); assert.equal(unheard, 0, 'a bare carrier counted');
  assert.deepEqual(os.filter(o => o.talk).map(o => Math.round((o.hz - CENTER) / 100_000)), [7]);
});

const AF = 24_000;
/** FM audio of `blocks` blocks: noise, and a tone at `level(block)` dB over the noise's own median bin. */
function meter(blocks: number, hz: number, level: (b: number) => number): FmSpeech {
  const m = new FmSpeech(AF, () => 1), x = new Float32Array(SPEECH_N);
  // a Hann-windowed bin: a tone of amplitude A holds (A N / 4)^2, noise of variance 1 0.375 N, its median ln 2 of that
  for (let b = 0; b < blocks; b++) {
    const l = level(b), A = l > -99 ? 4 / SPEECH_N * Math.sqrt(0.375 * SPEECH_N * Math.LN2 * Math.pow(10, l / 10)) : 0;
    for (let k = 0; k < SPEECH_N; k++) x[k] = g.gauss() + A * Math.sin(2 * Math.PI * hz * (b * SPEECH_N + k) / AF);
    m.push(x, SPEECH_N);
  }
  return m;
}
test('a whistle that wavers across the mark is not talk; a tone keyed on and off is', () => {
  const wavers = meter(120, 975, b => b % 6 < 3 ? 24 : 18);
  assert.ok(wavers.tone.some(t => t >= 20) && wavers.tone.some(t => t < 20), 'it does cross 20 dB');
  assert.equal(wavers.heard, false);
  assert.equal(meter(120, 975, b => b < 6 ? -100 : 26).heard, false, 'there once the gain has settled');
  assert.equal(meter(120, 975, b => b % 6 < 3 ? 26 : -100).heard, true);
});
test('a callsign in Morse at 20 words a minute is heard', () => {
  const code: Record<string, string> = { N: '-.', '0': '-----', C: '-.-.', A: '.-', L: '.-..' }, dit = 0.06, on: [number, number][] = []; let t = 0.5;
  for (const c of 'N0CALL') { for (const e of code[c]) { const d = e === '.' ? dit : 3 * dit; on.push([t, t + d]); t += d + dit; } t += 2 * dit; }
  const m = new FmSpeech(AF, () => 1), n = Math.ceil((t + 0.5) * AF), x = new Float32Array(n);
  for (let k = 0; k < n; k++) x[k] = 0.1 * g.gauss() + (on.some(([a, b]) => k / AF >= a && k / AF < b) ? 0.6 * Math.sin(2 * Math.PI * 800 * k / AF) : 0);
  m.push(x, n);
  assert.equal(m.heard, true, m.tone.join(' '));
});
test('a carrier that wobbles all the time is not talk; a voice that comes and goes is', () => {
  // band noise at 400 to 3000 Hz on top of flat noise: the carrier's oscillator, or a voice
  const say = (level: (b: number) => number) => {
    const m = new FmSpeech(AF, () => 1), x = new Float32Array(SPEECH_N), tones = Array.from({ length: 200 }, (_, i) => 420 + 12.8 * i);
    for (let b = 0; b < 100; b++) {
      const v = Math.sqrt(Math.max(0, Math.pow(10, level(b) / 10) - 1) * 2 * (2 * 2_600 / AF) / tones.length), ph = tones.map(() => 2 * Math.PI * g.next());
      for (let k = 0; k < SPEECH_N; k++) { let y = g.gauss(); for (let i = 0; i < tones.length; i++) y += v * Math.sin(2 * Math.PI * tones[i] * k / AF + ph[i]); x[k] = y; }
      m.push(x, SPEECH_N);
    }
    return m;
  };
  const wobble = say(() => 6.3), voice = say(b => b % 10 < 6 ? 16 : 0);
  assert.ok(wobble.speech > 20, `it does pass the block mark (${wobble.speech})`);
  assert.equal(wobble.heard, false); assert.equal(voice.heard, true);
});
test('opening the page again does not count its channels twice', () => {
  const t = new HamTracker(() => 1_000_000), saved = { chans: [{ hz: 146_940_000, callsign: '', tone: 0, dcs: 0, talkMs: 9_000, txs: 3, lastMs: 5, firstMs: 1 }], pairs: [], links: [], heat: { bands: [], cover: [] } };
  t.restore(saved); t.restore(t.save()); t.restore(t.save());
  assert.deepEqual(t.save().chans.map(c => [c.txs, c.talkMs]), [[3, 9_000]]);
});
