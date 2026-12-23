// FORK: Ham Radio: the squelch and the "over noise" figure measure from the span's noise (dsp/ham/noise.ts, demod.ts); the 2 m step
// holds every US channel; what goes in the log from a decoded FT8-family line (ftx-line.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { HamDemod, type HamMode } from '../src/dsp/ham/demod.js';
import { noisePerHz } from '../src/dsp/ham/noise.js';
import { fft, hann, loadIqAt, accumulatePower, powerDbFrom } from '../src/fft.js';
import { BANDS } from '../src/bands.js';
import { REPEATERS } from '../src/local/repeaters.js';
import { ftxContact } from '../src/ftx-line.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const FS = 1_920_000, OFF = -250_000, N = 2048, BINS = 1024, READ = FS / 100;
const g = new Prng(4), NOISE = Float32Array.from({ length: 1 << 19 }, () => g.gauss());
/** The receiver as the worker runs it: 10 ms of samples to every reading of the meter (100 ms on its clock). */
class Rig {
  clock = 0; got: { db: number; floor: number; open: boolean } = { db: -200, floor: -200, open: false };
  private at = 0; private ph = 0; private fm = 0; private readonly win = hann(N);
  readonly demod = new HamDemod(m => { if (m.type === 'ham') this.got = m as unknown as typeof this.got; }, () => {});
  constructor(mode: HamMode, lo: number, hi: number, squelchDb = 0) { this.demod.reset(FS); this.demod.set({ mode, lo, hi, squelchDb, offsetHz: OFF }); }
  /** `snr`: the station's strength over the noise in 12.5 kHz, dB (null = nobody); `gain`: the radio's, dB. */
  read(snr: number | null, gain = 0): typeof this.got {
    const rms = 8 * Math.pow(10, gain / 20), a = snr === null ? 0 : rms * Math.SQRT2 * Math.sqrt(12_500 / FS) * Math.pow(10, snr / 20), iq = new Int8Array(2 * READ);
    this.at = Math.floor(g.next() * NOISE.length);
    for (let k = 0; k < READ; k++) {
      this.fm += 2 * Math.PI * 1000 / FS; this.ph += 2 * Math.PI * (OFF + 3000 * Math.sin(this.fm)) / FS;
      iq[2 * k] = Math.max(-127, Math.min(127, Math.round(rms * NOISE[(this.at + 2 * k) & (NOISE.length - 1)] + a * Math.cos(this.ph))));
      iq[2 * k + 1] = Math.max(-127, Math.min(127, Math.round(rms * NOISE[(this.at + 2 * k + 1) & (NOISE.length - 1)] + a * Math.sin(this.ph))));
    }
    const re = new Float32Array(N), im = new Float32Array(N), acc = new Float32Array(N), row = new Float32Array(BINS); let n = 0;
    for (let o = 0; o + N <= READ; o += N, n++) { loadIqAt(iq, o, re, im, this.win); fft(re, im); accumulatePower(re, im, acc); }
    powerDbFrom(acc, n, row); this.demod.noise = noisePerHz(row.sort()[BINS >> 1], this.win, FS);
    this.clock += 101; const real = performance.now; performance.now = () => this.clock; try { this.demod.onIq(iq, FS); } finally { performance.now = real; }
    return this.got;
  }
}

test('the noise worked out from the span is the noise in the channel, in every mode and width, whatever the gain', () => {
  for (const [mode, lo, hi] of [['NFM', 0, 4000], ['NFM', 0, 6250], ['NFM', 0, 12_500], ['AM', 0, 3000], ['USB', 100, 2800], ['LSB', 100, 2800], ['CW', 0, 500], ['WFM', 0, 100_000]] as [HamMode, number, number][]) for (const gain of [-6, 8]) {
    const r = new Rig(mode, lo, hi); let d = 0; for (let k = 0; k < 60; k++) { const m = r.read(null, gain); if (k >= 10) d += (m.db - m.floor) / 50; }
    assert.ok(Math.abs(d) < 1, `${mode} ${lo}-${hi}, gain ${gain}: ${d.toFixed(2)} dB apart`);
  }
});

test('the squelch stays open while a station talks, opens on one already talking, and stays shut on noise', () => {
  for (const [sql, snr] of [[6, 12], [6, 30], [10, 20]]) {
    const r = new Rig('NFM', 0, 6250, sql); for (let k = 0; k < 20; k++) r.read(null); assert.equal(r.got.open, false, 'shut on noise');
    let shut = 0; for (let k = 0; k < 900; k++) if (!r.read(snr).open && k > 1) shut++;   // a minute and a half
    assert.equal(shut, 0, `SQL ${sql}, ${snr} dB: shut on ${shut} of 900 readings`); assert.ok(Math.abs(r.got.db - r.got.floor - snr) < 2, `reads ${(r.got.db - r.got.floor).toFixed(1)} dB for ${snr}`);
    for (let k = 0; k < 3; k++) r.read(null); assert.equal(r.got.open, false, 'shuts when they stop');
  }
  const late = new Rig('NFM', 0, 6250, 6); for (let k = 0; k < 3; k++) late.read(20); assert.equal(late.got.open, true, 'already talking');
  for (const sql of [3, 6, 10]) { const r = new Rig('NFM', 0, 6250, sql); let open = 0; for (let k = 0; k < 300; k++) if (r.read(null, k > 100 && k < 200 ? 8 : 0).open && k > 1) open++; assert.equal(open, 0, `SQL ${sql}: opened on noise ${open} times, a gain step included`); }
});

test('2 m tunes in steps that reach every US channel, and every repeater of the built-in list sits on its band\'s step', () => {
  const step = BANDS.find(b => b.id === '2m')!.step;
  for (let hz = 146_610_000; hz <= 147_390_000; hz += 15_000) assert.equal(hz % step, 0);
  for (let hz = 146_620_000; hz <= 147_380_000; hz += 20_000) assert.equal(hz % step, 0);
  for (const hz of [144_390_000, 145_825_000, 146_520_000]) assert.equal(hz % step, 0);
  for (const r of REPEATERS) { const b = BANDS.find(x => r.hz >= x.lo && r.hz <= x.hi); if (b) assert.equal(r.hz % b.step, 0, `${r.hz} on a ${b.step} step`); }
});

test('an FT8 line to the log: who sent it, their grid, the report for them and theirs for you', () => {
  const c = (t: string, snr = -7, beacon = false) => Object.values(ftxContact(t, snr, beacon, 'W1ME')).join('|');
  assert.equal(c('CQ K9XYZ EN37'), 'K9XYZ|EN37|-07|'); assert.equal(c('CQ TEST K9XYZ EN37'), 'K9XYZ|EN37|-07|'); assert.equal(c('CQ 290 K9XYZ EN37', 4), 'K9XYZ|EN37|+04|');
  assert.equal(c('CQ DX VE3/K9XYZ'), 'VE3/K9XYZ||-07|'); assert.equal(c('W1ABC K9XYZ RR73'), 'K9XYZ||-07|'); assert.equal(c('W1ABC K9XYZ -12'), 'K9XYZ||-07|');
  assert.equal(c('W1ME K9XYZ R-12'), 'K9XYZ||-07|-12'); assert.equal(c('W1ME K9XYZ +03'), 'K9XYZ||-07|+03'); assert.equal(c('<W1ABC> PJ4/K1ABC 73'), 'PJ4/K1ABC||-07|');
  assert.equal(c('K9XYZ EN37 23', -21, true), 'K9XYZ|EN37|-21|');
});
