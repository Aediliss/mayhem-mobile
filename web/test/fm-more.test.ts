// FORK: FM radio's additions: RBDS names and call signs, RadioText Plus, the station's clock (rds-more.ts), stereo (fm-stereo.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { callSign, clockOf, rbdsName } from '../src/dsp/rds-more.js';
import { FmStereo } from '../src/dsp/fm-stereo.js';
import { RdsDecoder, OFFSET_A, OFFSET_B, OFFSET_C, OFFSET_D, rdsSyndrome, type RdsState } from '../src/dsp/rds.js';
import { gauss, rng } from './lib/iq.js';

const FS = 240_000;

test('call signs: the K, W and three-letter codes of NRSC-4-B, the moved zeros, and what is not one', () => {
  assert.equal(callSign(0x1000), 'KAAA'); assert.equal(callSign(0x54a7), 'KZZZ');
  assert.equal(callSign(0x54a8), 'WAAA'); assert.equal(callSign(0x994f), 'WZZZ');
  assert.equal(callSign(0x21c7), 'KGTB');
  assert.equal(callSign(0x9950), 'KEX');
  assert.equal(callSign(0xa201), callSign(0x2001));   // a zero as the second digit is sent moved out
  assert.equal(callSign(0xaf20), callSign(0x2000)); assert.equal(callSign(0xafa3), callSign(0x3000));
  for (const pi of [0x0000, 0x0fff, 0xb205, 0xc123, 0xf001]) assert.equal(callSign(pi), '');
  assert.equal(rbdsName(1), 'News'); assert.notEqual(rbdsName(10), ''); assert.equal(rbdsName(99), '');
});

test('clock: the station time and its offset, out of range is nothing', () => {
  const g = (mjd: number, h: number, m: number, half: number): [number, number, number] => [mjd >> 15, ((mjd & 0x7fff) << 1) | (h >> 4), ((h & 15) << 12) | (m << 6) | (half < 0 ? 32 : 0) | Math.abs(half)];
  const mjd = 40_587 + Date.UTC(2026, 11, 24) / 86_400_000;
  assert.deepEqual(clockOf(...g(mjd, 3, 5, -12)), { hh: 21, mm: 5, utcMs: Date.UTC(2026, 11, 24, 3, 5) });
  assert.equal(clockOf(...g(mjd, 25, 5, 0)), null); assert.equal(clockOf(0, 0, 0), null);
});

// ---- a station's composite: groups -> blocks with their check words -> differential, biphase, 57 kHz, with sound and pilot
const word = (d: number, off: number): number => { const v = d * 1024; for (let c = 0; c < 1024; c++) if (rdsSyndrome((v + c) | 0) === off) return v + c; throw new Error('no check word'); };
type Group = [number, number, number, number];
function composite(groups: Group[], o: { sound?: (t: number) => [number, number]; pilot?: number; rds?: number } = {}): Float32Array {
  const bits: number[] = []; let last = 0;
  for (const g of groups) g.forEach((d, i) => { const w = word(d, [OFFSET_A, OFFSET_B, OFFSET_C, OFFSET_D][i]); for (let k = 25; k >= 0; k--) { last ^= Math.floor(w / 2 ** k) & 1; bits.push(last); } });
  const out = new Float32Array(Math.floor(bits.length * FS / 1187.5));
  for (let k = 0; k < out.length; k++) {
    const t = k / FS, b = t * 1187.5, i = Math.floor(b), w = 2 * Math.PI * 19_000 * t, [l, r] = o.sound?.(t) ?? [0, 0];
    const chip = (bits[i] ? 1 : -1) * Math.sin(2 * Math.PI * (b - i));
    out[k] = 2 * Math.PI * 75_000 / FS * (0.85 * ((l + r) / 2 + (l - r) / 2 * Math.sin(2 * w)) + (o.pilot ?? 0.1) * Math.sin(w) + (o.rds ?? 0.05) * chip * Math.sin(3 * w));
  }
  return out;
}
const PI = 0x243f, PTY = 10 << 5;
const rtGroups = (s: string): Group[] => { const t = s.padEnd(64); return Array.from({ length: 16 }, (_, i) => [PI, (2 << 12) | PTY | i, (t.charCodeAt(4 * i) << 8) | t.charCodeAt(4 * i + 1), (t.charCodeAt(4 * i + 2) << 8) | t.charCodeAt(4 * i + 3)] as Group); };
const plus = (toggle: number, running: number, a: [number, number, number], b: [number, number, number]): Group => [PI, (11 << 12) | PTY | (toggle << 4) | (running << 3) | (a[0] >> 3), ((a[0] & 7) << 13) | (a[1] << 7) | (a[2] << 1) | (b[0] >> 5), ((b[0] & 31) << 11) | (b[1] << 5) | b[2]];
const oda: Group = [PI, (3 << 12) | PTY | (11 << 1), 0, 0x4bd7];
const read = (groups: Group[], us = true): RdsState => { let st: RdsState | null = null; const d = new RdsDecoder(s => { st = s; }); d.us = us; const x = composite(groups); for (let i = 0; i < x.length; i += 8192) d.push(x.subarray(i, i + 8192), Math.min(8192, x.length - i), FS); assert.ok(st); return d.state; };

test('RadioText Plus: title and artist cut out of the text, with the US names for the station', () => {
  const text = 'Now playing: Mr. Blue Sky by ELO', cut = (s: string, type: number): [number, number, number] => [type, text.indexOf(s), s.length - 1];
  const groups = [...rtGroups(text), ...rtGroups(text), oda, plus(0, 1, cut('Mr. Blue Sky', 1), cut('ELO', 4)), ...rtGroups(text)];
  const st = read([...groups, ...groups]);
  assert.equal(st.title, 'Mr. Blue Sky'); assert.equal(st.artist, 'ELO'); assert.equal(st.call, 'KHRJ'); assert.equal(st.ptyName, rbdsName(10));
  const eu = read([...groups, ...groups], false);
  assert.equal(eu.call, ''); assert.equal(eu.ptyName, 'Pop Music');
});

test('RadioText Plus: nothing from a group nobody announced, nothing once the item stops', () => {
  const text = 'Now playing: Mr. Blue Sky by ELO', tag = (run: number): Group => plus(0, run, [1, 13, 11], [4, 29, 2]);
  assert.equal(read([...rtGroups(text), ...rtGroups(text), tag(1), ...rtGroups(text), tag(1)]).title, '');
  assert.equal(read([...rtGroups(text), ...rtGroups(text), oda, tag(1), ...rtGroups(text), tag(1), ...rtGroups(text), tag(0), oda]).title, '');
});

/** Demodulated sound after a second: left and right at 48 kHz. */
function stereo(x: Float32Array, noise = 0): { l: Float32Array; r: Float32Array; st: FmStereo } {
  const st = new FmStereo(), g = gauss(rng(5)), l: number[] = [], r: number[] = []; let ph = 0, pi = 1, pq = 0;
  for (let k = 0; k < x.length; k++) {
    ph += x[k]; const i = Math.cos(ph) + noise * g(), q = Math.sin(ph) + noise * g(); st.push(Math.atan2(q * pi - i * pq, i * pi + q * pq), FS); pi = i; pq = q;
    if (k % 5 === 4) { st.read(); if (k > 1.5 * FS) { l.push(st.mono + st.diff); r.push(st.mono - st.diff); } }
  }
  return { l: Float32Array.from(l), r: Float32Array.from(r), st };
}
const level = (a: Float32Array, hz: number): number => { let c = 0, s = 0; a.forEach((v, i) => { c += v * Math.cos(2 * Math.PI * hz * i / 48_000); s += v * Math.sin(2 * Math.PI * hz * i / 48_000); }); return 2 * Math.hypot(c, s) / a.length; };
const db = (a: number, b: number): number => 20 * Math.log10(a / b);
const twoTones = (t: number): [number, number] => [0.5 * Math.sin(2 * Math.PI * 1000 * t), 0.5 * Math.sin(2 * Math.PI * 3000 * t)];
const filler = Array.from({ length: 23 }, () => [PI, PTY, 0, 0] as Group);   // about two seconds

test('stereo: left and right come apart, the pilot stays out of the sound', () => {
  const { l, r, st } = stereo(composite(filler, { sound: twoTones }));
  assert.ok(st.blend > 0.97, `blend ${st.blend}`);
  assert.ok(db(level(l, 1000), level(r, 1000)) > 30); assert.ok(db(level(r, 3000), level(l, 3000)) > 30);
  assert.ok(db(level(l, 1000), level(l, 19_000)) > 45);
});

test('stereo: mono without a pilot, mono in noise, and a weak station fades to mono', () => {
  const none = stereo(composite(filler, { sound: twoTones, pilot: 0 }));
  assert.equal(none.st.blend, 0); assert.ok(Math.abs(db(level(none.l, 1000), level(none.r, 1000))) < 0.1);
  assert.equal(stereo(new Float32Array(2 * FS), 30).st.blend, 0);
  assert.ok(stereo(composite(filler, { sound: twoTones }), Math.sqrt(10 ** -0.4 / 2)).st.blend < 0.1);
});

test('tuning away, through the real worker: nothing of the last station stays, and a nudge of the dial keeps it', async () => {
  type Msg = Record<string, unknown> & { type: string };
  let got: Msg[] = []; const MC = globalThis.MessageChannel, every = globalThis.setInterval, ports: MessagePort[] = [];
  globalThis.MessageChannel = class extends MC { constructor() { super(); ports.push(this.port1, this.port2); } } as typeof MC;
  globalThis.setInterval = ((f: () => void, ms: number) => every(f, ms).unref()) as unknown as typeof setInterval;
  const self_ = { postMessage: (m: Msg) => { got.push(m); }, onmessage: null as ((e: { data: unknown }) => void) | null, location: { href: 'http://localhost/' }, addEventListener() {} };
  (globalThis as unknown as { self: unknown }).self = self_;
  await import('../src/dsp.worker.js');
  globalThis.MessageChannel = MC; globalThis.setInterval = every; for (const p of ports) (p as unknown as { unref(): void }).unref();
  const send = (data: Record<string, unknown>) => self_.onmessage!({ data }), last = () => got.filter(m => m.type === 'rds').at(-1);
  const RATE = 2_400_000, OFF = -400_000, text = rtGroups('Now playing: Mr. Blue Sky by ELO'), x = composite([...text, ...text, ...text]);
  send({ type: 'config', rate: RATE, mode: 'WFM', squelch: 0, offsetHz: OFF, centreHz: 98_000_000 }); send({ type: 'rds', on: true, us: true }); send({ type: 'stereo', on: true });
  let p = 0; for (let o = 0; o + 32_768 <= x.length * 10; o += 32_768) {
    const iq = new Int8Array(65_536);
    for (let k = 0; k < 32_768; k++) { const at = (o + k) / 10, i = Math.floor(at), v = x[i] + (x[Math.min(i + 1, x.length - 1)] - x[i]) * (at - i); p = (p + v / 10 + 2 * Math.PI * OFF / RATE) % (2 * Math.PI); iq[2 * k] = Math.round(90 * Math.cos(p)); iq[2 * k + 1] = Math.round(90 * Math.sin(p)); }
    send({ type: 'iq', buf: iq.buffer });
  }
  assert.equal(last()?.call, 'KHRJ'); assert.match(String(last()?.rt), /Mr\. Blue Sky/);
  got = []; send({ type: 'config', offsetHz: OFF + 10_000 }); assert.equal(last(), undefined, 'a nudge says nothing new');
  send({ type: 'config', offsetHz: OFF + 200_000 });
  assert.equal(last()?.call, ''); assert.equal(last()?.pi, null); assert.equal(String(last()?.rt).trim(), ''); assert.equal(got.filter(m => m.type === 'stereo').at(-1)?.blend, 0);
});
