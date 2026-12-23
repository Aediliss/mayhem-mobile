// FORK: weather balloons (dsp/sonde/): every type upstream decodes, from a synthetic frame through FSK and the FM
// discriminator back to serial and position; the whole front end (carrier search, channel, decoder, tracker) on wide IQ;
// noise decodes nothing. Frames come from upstream's own signal generators (dsp/sonde/synth*.ts); all places are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDecoders } from '../src/dsp/sonde/bank.js';
import { SondeProcessor, SONDE_BANDS, narrowWindows } from '../src/dsp/sonde/front.js';
import type { SondeFrame } from '../src/dsp/sonde/types.js';
import { Prng, fskIq, noiseIq, rs41CalTable, rs41Frame, rs41Symbols, type FlightPoint } from '../src/dsp/sonde/synth.js';
import { DfmTx, dfmSymbols, fskMix, m10Frame, m10Symbols, m20Frame, mts01Frame, mts01Symbols, type DfmKind } from '../src/dsp/sonde/synth-a.js';
import { lms6Blocks, lms6Frame, lmsSymbols, lmsxFrame, lmsxUnits, mrzFrame, mrzSymbols } from '../src/dsp/sonde/synth-b.js';
import { afskFmIq, BiphaseS, imet54Frame, imet54Symbols, imetBurst, imetLineBits, meiseiCfg, meiseiFrame, meiseiTRaw } from '../src/dsp/sonde/synth-c.js';
import type { WorkerMessage } from '../src/dsp/core.js';
import { feed } from './lib/iq.js';

const RATE = 48_000;                                    // the rate every sonde decoder works at
const HERE: FlightPoint = { lat: 10.25, lon: -150.5, alt: 12_345, vN: 6, vE: 21, vU: 5 };
const START = Date.UTC(2030, 5, 1, 11, 30, 0);

/** Narrow IQ → discriminator → every decoder the app runs side by side. */
function decode(iq: Int8Array): SondeFrame[] {
  const got: SondeFrame[] = [], bank = makeDecoders(RATE, f => got.push(f));
  let pi = 0, pq = 0;
  for (let i = 0; i < iq.length; i += 2) {
    const a = iq[i], b = iq[i + 1], d = Math.atan2(b * pi - a * pq, a * pi + b * pq);
    pi = a; pq = b;
    for (const dec of bank) dec.push(d);
  }
  return got;
}
const near = (f: SondeFrame, p = HERE, m = 60) => {
  assert.ok(f.lat !== undefined && f.lon !== undefined && f.alt !== undefined, `${f.type} has a position`);
  assert.ok(Math.abs(f.lat - p.lat) < 0.001 && Math.abs(f.lon - p.lon) < 0.001 && Math.abs(f.alt - p.alt) < m, `${f.type} at ${f.lat}, ${f.lon}, ${f.alt}`);
};

const rs41 = (n: number, serial = 'T1234567') => {
  const cal = rs41CalTable(), out: number[] = [];
  for (let k = 0; k < n; k++) { for (let i = 0; i < 40; i++) out.push(i & 1); out.push(...rs41Symbols(rs41Frame(serial, 100 + k, HERE, cal, -40, { week: 2630, towMs: 41_400_000 + 1000 * k }))); while (out.length < (k + 1) * 4800) out.push(out.length & 1); }
  return out;
};

test('RS41 (Vaisala): serial, position and battery, in either FM polarity', () => {
  for (const flip of [false, true]) {
    const s = rs41(2), got = decode(fskIq(flip ? s.map(x => 1 - x) : s, 4800, RATE, 0, 2400, 40));
    assert.equal(got.length, 2); assert.equal(got[0].type, 'RS41'); assert.equal(got[0].serial, 'T1234567');
    near(got[0]); assert.ok(Math.abs(got[0].battV! - 2.9) < 0.06); assert.ok(Math.abs(got[0].climb! - 5) < 0.1);
  }
});

test('DFM-06/09/17 and PS-15 (Graw)', () => {
  for (const [kind, serial, invert] of [['DFM-09', 21_012_345, false], ['DFM-17', 23_038_743, true], ['DFM-06', 0x123456, true]] as [DfmKind, number, boolean][]) {
    const tx = new DfmTx({ kind, serial, tempC: -40, startMs: START, flight: () => HERE }), frames: number[][] = [];
    for (let i = 0; i < 90; i++) frames.push(tx.next());
    const got = decode(fskIq(dfmSymbols(frames, invert), 2500, RATE, 0, 2400, 40)).filter(f => f.lat !== undefined);
    assert.ok(got.length > 5, `${kind}: ${got.length} positions`); near(got[got.length - 1]);
    assert.ok(got[got.length - 1].serial.includes(kind === 'DFM-06' ? '123456' : String(serial)), `${kind}: ${got[got.length - 1].serial}`);
  }
});

test('M10 and M20 (Meteomodem)', () => {
  const base = { counter: 7, p: HERE, week: 2630, tempC: -40, rh: 30, tHumC: -35, battV: 3 };
  // a second of air each: idle symbols that settle the slicer, the frame, idle again
  const air = (frame: Uint8Array) => { const s = Array.from({ length: 800 }, (_, i) => (i >> 1) & 1); s.push(...m10Symbols(frame)); while (s.length < 9600) s.push((s.length >> 1) & 1); return s; };
  const m10 = decode(fskIq([1, 2].flatMap(() => air(m10Frame({ ...base, serial: '906-2-12345', towMs: 41_400_000 }))), 9608, RATE, 0, 9000, 40));
  assert.ok(m10.some(f => f.type.startsWith('M10') && f.serial.includes('906-2-12345')), JSON.stringify(m10.map(f => f.serial))); near(m10[0]);
  const m20 = decode(fskIq([1, 2].flatMap(() => air(m20Frame({ ...base, serial: '906-2-01234', towS: 41_400 }))), 9600, RATE, 0, 9000, 40));
  assert.ok(m20.some(f => f.type === 'M20'), JSON.stringify(m20.map(f => `${f.type} ${f.serial}`))); near(m20[0]);
});

test('iMet-4 and iMet-54 (InterMet)', () => {
  const d = { frame: 321, hPa: 190, tempC: -50, rh: 12, battV: 6, lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, sats: 9, timeS: 41_400 };
  const bits: number[] = []; for (let k = 0; k < 3; k++) bits.push(...imetLineBits(imetBurst({ ...d, frame: 321 + k, timeS: 41_400 + k }), 200, 200));
  const a = decode(afskFmIq(bits, RATE, 0, 4000, 40)).filter(f => f.lat !== undefined);
  assert.ok(a.length >= 2, `iMet: ${a.length}`); near(a[0]);
  const s: number[] = []; for (let k = 0; k < 2; k++) s.push(...imet54Symbols(imet54Frame({ serial: 55_067_890, timeS: 41_400 + k, lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, tempC: -50, rh: 12, tRh: -48 })));
  const b = decode(fskIq(s, 4800, RATE, 0, 2400, 40)).filter(f => f.lat !== undefined);
  assert.ok(b.length >= 1, 'iMet-54'); near(b[0]); assert.ok(b[0].serial.includes('55067890'));
});

test('LMS6, LMSX (Lockheed Martin) and MRZ (Meteo-Radiy)', () => {
  const o = (k: number) => ({ sn: 8_123_456, frame: 50 + k, towMs: 41_400_000 + 1000 * k, p: HERE });
  const l = decode(fskIq(lmsSymbols(lms6Blocks([0, 1, 2, 3].map(k => lms6Frame(o(k))))), 4800, RATE, 0, 2400, 40));
  assert.ok(l.some(f => f.type.startsWith('LMS6') && f.serial.includes('8123456')), JSON.stringify(l.map(f => `${f.type} ${f.serial}`))); near(l.find(f => f.lat !== undefined)!);
  const x = decode(fskIq(lmsSymbols(lmsxUnits([0, 1, 2, 3].map(k => lmsxFrame(o(k))))), 4797.8, RATE, 0, 2400, 40));
  assert.ok(x.some(f => f.type.startsWith('LMS') && f.serial.includes('8123456')), JSON.stringify(x.map(f => `${f.type} ${f.serial}`))); near(x.find(f => f.lat !== undefined)!);
  const m = decode(fskIq(mrzSymbols(Array.from({ length: 16 }, (_, k) => mrzFrame({ slot: k % 16, word: 0x01234567, h: 11, m: 30, s: k, p: HERE, sats: 9, tempC: -40, rh: 30 })), 2), 2399, RATE, 0, 2400, 40)).filter(f => f.lat !== undefined);
  assert.ok(m.length >= 1, 'MRZ'); near(m[0]);
});

test('MTS01 (Meteosis) and iMS-100 / RS-11G (Meisei)', () => {
  const t = decode(fskIq([...mts01Symbols(mts01Frame({ id: '5012345', counter: 44, startMs: START, battMv: 3000, lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, heading: 74, speed: 21, rawT: 40 })), ...new Array(80).fill(0)], 1200, RATE, 0, 2400, 40));
  assert.ok(t.some(f => f.type === 'MTS01'), JSON.stringify(t)); near(t[0]);
  for (const model of ['iMS-100', 'RS-11G'] as const) {
    const cfg = meiseiCfg(model, 4_123_456, 404_500), code = new BiphaseS(), s: number[] = [], fRef = 30_000;
    for (let c = 0; c < 130; c++) s.push(...code.encode(meiseiFrame(model, c, { lat: HERE.lat, lon: HERE.lon, alt: HERE.alt, vH: 21, heading: 74, climb: 5, timeS: 41_400 + Math.floor(c / 2), year: 2030, month: 6, day: 1, tRaw: meiseiTRaw(model, cfg, -40, fRef), uRaw: 9000, fRef }, cfg)));
    const got = decode(fskIq(s, 2400, RATE, 0, 2400, 40)).filter(f => f.lat !== undefined);
    assert.ok(got.length > 5, `${model}: ${got.length}`); near(got[got.length - 1]);
  }
});

test('noise and a plain carrier decode nothing', () => {
  assert.equal(decode(noiseIq(RATE * 20, 30, new Prng(5))).length, 0);
  assert.equal(decode(fskIq(new Array(4800 * 5).fill(1), 4800, RATE, 300, 0, 20)).length, 0);
});

/** The app's own chain on raw IQ from a 2.4 Msps radio parked on a window; returns what the page is told. */
function listen(iq: Int8Array, rate: number, centerHz: number) {
  const msgs: WorkerMessage[] = [], p = new SondeProcessor(m => msgs.push(m));
  p.reset(rate); p.setCenter(centerHz);
  feed(p, iq, rate);
  const rows = p.tracker.rows(p.now());
  return { rows, msgs };
}

test('the whole receiver finds the carriers, opens channels and follows two balloons at once', () => {
  const rate = 2_400_000, win = narrowWindows(SONDE_BANDS[0], rate), center = win[1], A = 210_000, B = -340_000, secs = 5;
  const iq = fskMix(rate, rate * secs, [
    { syms: rs41(secs, 'T1234567'), baud: 4800, offsetHz: A, dev: 2400, amp: 18 },
    { syms: rs41(secs, 'T7654321'), baud: 4800, offsetHz: B, dev: 2400, amp: 9 },
  ], 6);
  const { rows, msgs } = listen(iq, rate, center);
  assert.deepEqual(rows.map(r => r.serial).sort(), ['T1234567', 'T7654321']);
  const a = rows.find(r => r.serial === 'T1234567')!;
  assert.ok(a.frames >= 3, `${a.frames} frames`); assert.ok(Math.abs(a.hz - (center + A)) < 1500, `${a.hz}`);
  assert.ok(Math.abs(a.lat! - HERE.lat) < 0.001 && Math.abs(a.alt! - HERE.alt) < 60);
  assert.ok(msgs.some(m => m.type === 'packet') && msgs.some(m => m.type === 'sonde'));
  assert.equal(listen(noiseIq(rate * 3, 6, new Prng(3)), rate, center).rows.length, 0);
});
