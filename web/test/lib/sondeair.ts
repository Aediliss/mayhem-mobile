// FORK: what a weather balloon sounds like on the air, for the tests: Gaussian-shaped, continuous-phase FSK as the real ones
// send it (BT 0.5 unless said), at a given strength, off tune, with the sonde's clock a little out. Every place is made up.
import { Prng, rs41CalTable, rs41Frame, rs41Symbols, type FlightPoint } from '../../src/dsp/sonde/synth.js';
import { DfmTx, dfmSymbols, m10Frame, m10Symbols, m20Frame, mts01Frame, mts01Symbols, type DfmKind } from '../../src/dsp/sonde/synth-a.js';
import { lms6Blocks, lms6Frame, lmsSymbols, lmsxFrame, lmsxUnits, mrzFrame, mrzSymbols, rs92CalTable, rs92Frame, rs92PtuCounts, rs92Symbols } from '../../src/dsp/sonde/synth-b.js';
import { imet54Frame, imet54Symbols } from '../../src/dsp/sonde/synth-c.js';

export const HERE: FlightPoint = { lat: 10.25, lon: -150.5, alt: 12_345, vN: 6, vE: 21, vU: 5 };
export const START = Date.UTC(2030, 5, 1, 11, 30, 0);

/** Symbols are 0 or 1; a 2 is the bare carrier, `idle` times as strong as the rest (0 = the transmitter is off). */
export interface Signal { syms: number[]; baud: number; dev: number; bt?: number; idle?: number }
export interface Air { rate?: number; off?: number; ppm?: number; ebn0?: number; seed?: number; flip?: boolean }

/** Chunks of complex samples. `ebn0`: signal power over the noise in one symbol rate's width, dB. */
export function* air(s: Signal, a: Air = {}): Generator<{ i: Float32Array; q: Float32Array; n: number }> {
  const rate = a.rate ?? 48_000, OS = Math.max(1, Math.round(192_000 / rate)), R = rate * OS, sps = R / (s.baud * (1 + (a.ppm ?? 0) * 1e-6));
  const g = new Prng(a.seed ?? 7), sigma = a.ebn0 === undefined ? 0 : Math.pow(10, -a.ebn0 / 20) * Math.sqrt(rate / s.baud) / Math.SQRT2;
  // the frequency pulse of one symbol: a rectangle through a Gaussian; two symbols either side is all of it at BT 0.5
  const k = 2 * Math.PI * (s.bt ?? 0.5) / Math.sqrt(2 * Math.LN2), M = 256, pulse = new Float32Array(5 * M + 1);
  const erf = (x: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y; };
  for (let j = 0; j <= 5 * M; j++) { const t = j / M - 2; pulse[j] = (erf(k * t) - erf(k * (t - 1))) / 2; }
  const v = (n: number) => (n < 0 || n >= s.syms.length || s.syms[n] === 2 ? 0 : (s.syms[n] ? 1 : -1) * (a.flip ? -1 : 1)), idle = s.idle ?? 0;
  const N = 480, i = new Float32Array(N), q = new Float32Array(N), total = Math.floor(s.syms.length * sps / OS); let ph = 0.3, o = 0;
  for (let n = 0; n < total; n++) {
    let si = 0, sq = 0;
    for (let j = 0; j < OS; j++) {
      const t = (n * OS + j) / sps, c = Math.floor(t), f = t - c; let x = 0;
      for (let d = -2; d <= 2; d++) x += v(c + d) * pulse[Math.round((f - d + 2) * M)];
      ph += 2 * Math.PI * ((a.off ?? 0) + s.dev * x) / R; const g = s.syms[c] === 2 ? idle : 1; si += g * Math.cos(ph); sq += g * Math.sin(ph);
    }
    if (ph > 100) ph -= 32 * Math.PI; else if (ph < -100) ph += 32 * Math.PI;
    i[o] = si / OS + (sigma ? sigma * g.gauss() : 0); q[o] = sq / OS + (sigma ? sigma * g.gauss() : 0);
    if (++o === N) { yield { i, q, n: N }; o = 0; }
  }
}

/** One frame a second, idle in between, as an RS41 sends them. */
export function rs41(secs: number, serial = 'T1234567', at: (k: number) => FlightPoint = () => HERE): Signal {
  const cal = rs41CalTable(), syms: number[] = [];
  for (let k = 0; k < secs; k++) { for (let i = 0; i < 320; i++) syms.push(i & 1); syms.push(...rs41Symbols(rs41Frame(serial, 100 + k, at(k), cal, -40, { week: 2630, towMs: 41_400_000 + 1000 * k }))); while (syms.length < (k + 1) * 4800) syms.push(syms.length & 1); }
  return { syms, baud: 4800, dev: 2400 };   // the data sheet: 4.8 kHz from peak to peak
}
/** Back to back frames, 280 bits each. */
export function dfm(secs: number, kind: DfmKind = 'DFM-17', serial = 23_038_743): Signal {
  const tx = new DfmTx({ kind, serial, tempC: -40, startMs: START, flight: () => HERE }), fr: number[][] = [];
  for (let k = 0; k < secs * 2500 / 560; k++) fr.push(tx.next());
  return { syms: dfmSymbols(fr, kind !== 'DFM-09'), baud: 2500, dev: 3000 };
}
const METEO = { p: HERE, week: 2630, tempC: -40, rh: 30, tHumC: -35, battV: 3 };
/** A burst a second: a short run-in, the frame, then nothing or (a real M20 does it) a bare carrier until the next. */
const bursts = (secs: number, frame: (k: number) => ArrayLike<number>): number[] => {
  const syms: number[] = [];
  for (let k = 0; k < secs; k++) { for (let i = 0; i < 2400; i++) syms.push(2); for (let i = 0; i < 64; i++) syms.push((i >> 1) & 1); syms.push(...m10Symbols(frame(k))); while (syms.length < (k + 1) * 9600) syms.push(2); }
  return syms;
};
/** `idleDb`: the carrier between bursts, dB against the burst (left out = the transmitter is off). */
const idle = (db?: number) => (db === undefined ? 0 : Math.pow(10, db / 20));
export const m10 = (secs: number, idleDb?: number): Signal => ({ syms: bursts(secs, k => m10Frame({ ...METEO, counter: k, serial: '906-2-12345', towMs: 41_400_000 + 1000 * k })), baud: 9615, dev: 5500, bt: 1.8, idle: idle(idleDb) });
export const m20 = (secs: number, idleDb?: number): Signal => ({ syms: bursts(secs, k => m20Frame({ ...METEO, counter: k, serial: '906-2-01234', towS: 41_400 + k })), baud: 9600, dev: 5500, bt: 1.8, idle: idle(idleDb) });
const LMS = (k: number) => ({ sn: 8_123_456, frame: 50 + k, towMs: 41_400_000 + 1000 * k, p: HERE });
const upTo = (n: number) => Array.from({ length: n }, (_, k) => k);
export const lms6 = (secs: number): Signal => ({ syms: lmsSymbols(lms6Blocks(upTo(secs).map(k => lms6Frame(LMS(k))))), baud: 4800, dev: 2200, bt: 1.2 });
export const lmsx = (secs: number): Signal => ({ syms: lmsSymbols(lmsxUnits(upTo(secs).map(k => lmsxFrame(LMS(k))))), baud: 4797.8, dev: 2200, bt: 1.2 });
export const mrz = (secs: number): Signal => ({ syms: mrzSymbols(upTo(secs).map(k => mrzFrame({ slot: k % 16, word: 0x01234567, h: 11, m: 30, s: k, p: HERE, sats: 9, tempC: -40, rh: 30 })), 2), baud: 2399, dev: 2400 });
export const mts01 = (n: number): Signal => ({ syms: upTo(n).flatMap(k => [...mts01Symbols(mts01Frame({ id: '5012345', counter: 44 + k, startMs: START, battMv: 3000, lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, heading: 74, speed: 21, rawT: 40 })), ...new Array(80).fill(0)]), baud: 1200, dev: 2400 });
export const rs92 = (secs: number): Signal => { const cal = rs92CalTable(), ptu = rs92PtuCounts(-40, 20, 22, 200); return { syms: upTo(secs).flatMap(k => rs92Symbols(rs92Frame({ serial: 'M1234567', frame: 600 + k, cal, ptu, towMs: 41_400_000 + 1000 * k, prns: [1, 4, 7, 9, 12, 17, 22, 28] }))), baud: 4800, dev: 2400 }; };
/** A burst a second, off in between. */
export const imet54 = (secs: number): Signal => {
  const syms: number[] = [];
  for (let k = 0; k < secs; k++) { for (let i = 0; i < 480; i++) syms.push(2); syms.push(...imet54Symbols(imet54Frame({ serial: 55_067_890, timeS: 41_400 + k, lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, tempC: -50, rh: 12, tRh: -48 }))); while (syms.length < (k + 1) * 4800) syms.push(2); }
  return { syms, baud: 4800, dev: 1920, bt: 1 };
};
