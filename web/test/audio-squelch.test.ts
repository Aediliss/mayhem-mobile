// FORK: Audio's squelch (dsp/squelch.ts), run through the real worker: it stays open while a station talks and shut on an empty
// channel, the radio's own spike and a strong neighbor included; and what SCAN's stops are made from (scanner.test.ts has the stops).
import test from 'node:test';
import assert from 'node:assert/strict';
import { noiseBeside } from '../src/dsp/squelch.js';
import { Prng } from '../src/dsp/sonde/synth.js';

type Msg = Record<string, unknown> & { type: string };
const FS = 2_400_000, BUF = 32_768, BUF_MS = 1000 * BUF / FS;   // a HackRF transfer
let clock = 1000, got: Msg[] = [];
// the worker's surroundings: its clock follows the samples, and its timers and queue must not keep the test alive
performance.now = () => clock;
const MC = globalThis.MessageChannel, every = globalThis.setInterval, ports: MessagePort[] = [];
globalThis.MessageChannel = class extends MC { constructor() { super(); ports.push(this.port1, this.port2); } } as typeof MC;
globalThis.setInterval = ((f: () => void, ms: number) => every(f, ms).unref()) as unknown as typeof setInterval;
const self_ = { postMessage: (m: Msg) => { got.push(m); }, onmessage: null as ((e: { data: unknown }) => void) | null, location: { href: 'http://localhost/' }, addEventListener() {} };
(globalThis as unknown as { self: unknown }).self = self_;
await import('../src/dsp.worker.js');
globalThis.MessageChannel = MC; globalThis.setInterval = every; for (const p of ports) (p as unknown as { unref(): void }).unref();
const send = (data: Record<string, unknown>) => self_.onmessage!({ data });

const g = new Prng(9), NOISE = Float32Array.from({ length: 1 << 20 }, () => g.gauss());
interface Sig { hz: number; snr: number; dev?: number }   // snr: over the noise in 12.5 kHz, dB; dev 0 = a bare carrier
/** What the antenna hears: a loop of 0.16 s, made once for each `Air`. */
class Air {
  private readonly loop: Int8Array[] = []; private at = 0;
  constructor(sigs: Sig[] = [], spike = 0) {
    const M = 12 * BUF, rms = 6, re = new Float32Array(M).fill(spike), im = new Float32Array(M), n0 = Math.floor(g.next() * NOISE.length);
    sigs.forEach((s, n) => {
      const a = rms * Math.SQRT2 * Math.sqrt(12_500 / FS) * Math.pow(10, s.snr / 20); let p = n, f = 0;
      for (let k = 0; k < M; k++) { f += 2 * Math.PI * 1000 / FS; p += 2 * Math.PI * (s.hz + (s.dev ?? 3000) * Math.sin(f)) / FS; re[k] += a * Math.cos(p); im[k] += a * Math.sin(p); }
    });
    const q = (v: number, k: number) => Math.max(-127, Math.min(127, Math.round(v + rms * NOISE[(n0 + k) & (NOISE.length - 1)])));
    for (let o = 0; o < M; o += BUF) { const iq = new Int8Array(2 * BUF); for (let k = 0; k < BUF; k++) { iq[2 * k] = q(re[o + k], 2 * (o + k)); iq[2 * k + 1] = q(im[o + k], 2 * (o + k) + 1); } this.loop.push(iq); }
  }
  buffer(): Int8Array { return this.loop[this.at++ % this.loop.length].slice(); }
}
let isOpen = true;
/** `secs` on the air; what the squelch did: the times it changed, and the share of the time it was open. */
function run(air: Air, secs: number): { open: number; changes: { t: number; open: boolean }[] } {
  const n = Math.round(secs * 1000 / BUF_MS), changes: { t: number; open: boolean }[] = []; let open = 0;
  for (let k = 0; k < n; k++) {
    clock += BUF_MS; got = []; send({ type: 'iq', buf: air.buffer().buffer });
    for (const m of got) if (m.type === 'sq' && m.open !== isOpen) { isOpen = m.open as boolean; changes.push({ t: k * BUF_MS / 1000, open: isOpen }); }
    if (isOpen) open++;
  }
  return { open: open / n, changes };
}
const OFF = -400_000;

const tuneTo = (mode: string, squelch: number, offsetHz = OFF, scanning = false) => send({ type: 'config', rate: FS, mode, squelch, offsetHz, centreHz: 162_000_000, scanning });

test('SCAN: every channel in the span is measured at once, and nothing is heard while it looks', () => {
  const chans = [300_000, OFF, -700_000, 600_000, 5_000_000].map(o => ({ hz: 162_000_000 + o, mode: 'NFM' }));
  tuneTo('NFM', 12, OFF, true); send({ type: 'scanWatch', id: 7, chans });
  const air = new Air([{ hz: OFF, snr: 30 }, { hz: 600_000, snr: 20, dev: 0 }]); let rows = 0, heard = 0, last: Float32Array | null = null;
  for (let k = 0; k < 80; k++) {
    clock += BUF_MS; got = []; send({ type: 'iq', buf: air.buffer().buffer });
    for (const m of got) { if (m.type === 'scan') { assert.equal(m.id, 7); last = m.over as Float32Array; rows++; if (k > 4) { assert.ok(last[1] > 25 && last[1] < 33 && last[3] > 15 && last[3] < 23, `${last}`); assert.ok(last[0] < 6 && last[2] < 6, `${last}`); assert.ok(Number.isNaN(last[4])); } } if (m.type === 'sq' && m.open) heard++; }
  }
  assert.ok(rows > 25, `${rows} readings in a second`); assert.equal(heard, 0, 'silent while looking');
  send({ type: 'config', scanning: false }); isOpen = false; assert.ok(run(air, 0.5).open > 0.8, 'heard once it stops there');
  send({ type: 'scanWatch', id: 8, chans: [] }); clock += 100; got = []; send({ type: 'iq', buf: air.buffer().buffer }); assert.ok(!got.some(m => m.type === 'scan'));
});

test('a station that keeps talking stays open, and it shuts when they stop', () => {
  for (const [mode, sql, snr, dev, secs] of [['NFM', 6, 12, 3000, 40], ['NFM', 12, 30, 3000, 15], ['AM', 12, 25, 0, 15], ['USB', 12, 25, 0, 15], ['WFM', 12, 40, 50_000, 15]] as const) {
    const quiet = new Air(), talk = new Air([{ hz: OFF + (mode === 'USB' ? 1500 : 0), snr, dev }]);
    tuneTo(mode, sql); run(quiet, 1); assert.equal(isOpen, false, `${mode}: shut before`);
    const r = run(talk, secs); assert.ok(r.open > 0.99, `${mode} SQL ${sql}, ${snr} dB: open ${(100 * r.open).toFixed(0)} % of ${secs} s, first shut at ${r.changes.find(c => !c.open)?.t.toFixed(1)} s`);
    run(quiet, 0.3); assert.equal(isOpen, false, `${mode}: shuts when they stop`);
  }
});

test('an empty channel stays shut: noise, a strong neighbor, and the radio\'s own spike right under it', () => {
  const noise = new Air(), spike = new Air([], 25), beside = (hz: number) => new Air([{ hz: OFF + hz, snr: 35 }, { hz: OFF - hz, snr: 35 }]), near = beside(20_000), far = beside(400_000);
  const shut = (air: Air, what: string) => { run(air, 0.3); assert.equal(run(air, 1.5).open, 0, what); };
  for (const mode of ['NFM', 'AM', 'USB', 'WFM']) for (const sql of [6, 12]) {
    tuneTo(mode, sql); shut(noise, `${mode} SQL ${sql}: noise`); shut(mode === 'WFM' ? far : near, `${mode} SQL ${sql}: neighbors`);
    tuneTo(mode, sql, 0); shut(spike, `${mode} SQL ${sql}: the spike`);
  }
  tuneTo('NFM', 12, 0); const r = run(new Air([{ hz: 200, snr: 25 }], 25), 10); assert.ok(r.open > 0.99, `a station on the spike: open ${r.open}`);
});

test('a span too narrow to show noise beside the channel keeps the older rule', () => {
  tuneTo('WFM', 12, 0); send({ type: 'config', rate: 480_000 }); run(new Air(), 3); assert.equal(isOpen, false);
  run(new Air([{ hz: 0, snr: 40, dev: 50_000 }]), 0.2); assert.equal(isOpen, true);
});

test('noise that is higher around the channel is still noise; a station on it, and one between busy channels, still come through', () => {
  // the hump a power supply left around 161.6 MHz on a real antenna: 28 dB over the span's median at its top, 8 dB half a megahertz off
  const n = 2048, rate = FS, row = new Float32Array(n), hz = (k: number) => (k / n - 0.5) * rate;
  const g2 = new Prng(4), hump = (f: number) => 9 * Math.exp(-((f / 500_000) ** 2)) + 19 / (1 + (f / 25_000) ** 2);
  for (let k = 0; k < n; k++) row[k] = 40 + hump(hz(k) - 300_000) + g2.gauss() * 0.6;
  const at = (r: Float32Array, off: number, mode = 'NFM') => noiseBeside(r, Float32Array.from(r).sort()[n >> 1], rate, mode, off);
  assert.ok(Math.abs(at(row, 0) - row[n / 2]) < 2.5, `on the slope: ${at(row, 0)} against ${row[n / 2]}`);
  const put = (r: Float32Array, off: number, db: number) => { for (let k = 0; k < n; k++) if (Math.abs(hz(k) - off) < 6000) r[k] += db; };
  const busy = Float32Array.from(row); for (const off of [-500_000, -475_000, -525_000, -450_000]) put(busy, off, 30);
  assert.ok(Math.abs(at(busy, -500_000) - at(row, -500_000)) < 1.5, 'stations on the next channels are not noise');
  assert.equal(at(row, 1_180_000), Float32Array.from(row).sort()[n >> 1], 'nothing beside it on one side: never under the median');
  assert.equal(at(row, 0, 'WFM'), Float32Array.from(row).sort()[n >> 1]);
});
