// FORK: Drones takes 15.36 MS/s, more than a slower device can work off. What it cannot keep up with is dropped, not kept: a
// backlog used to hold up the app opened next (18 s of it, measured). Run through the real worker.
import test from 'node:test';
import assert from 'node:assert/strict';

type Msg = Record<string, unknown> & { type: string };
let got: Msg[] = [];
const MC = globalThis.MessageChannel, every = globalThis.setInterval, ports: MessagePort[] = [];
globalThis.MessageChannel = class extends MC { constructor() { super(); ports.push(this.port1, this.port2); } } as typeof MC;
globalThis.setInterval = ((f: () => void, ms: number) => every(f, ms).unref()) as unknown as typeof setInterval;
const self_ = { postMessage: (m: Msg) => { got.push(m); }, onmessage: null as ((e: { data: unknown }) => void) | null, location: { href: 'http://localhost/' }, addEventListener() {} };
(globalThis as unknown as { self: unknown }).self = self_;
await import('../src/dsp.worker.js');
globalThis.MessageChannel = MC; globalThis.setInterval = every; for (const p of ports) (p as unknown as { unref(): void }).unref();
const send = (data: Record<string, unknown>) => self_.onmessage!({ data });

const RATE = 15_360_000, SIZE = 262_144;   // bytes in a radio buffer: 8.5 ms
/** Quiet noise with a loud 1 ms burst in every buffer, so each one worked off says so (droneidStats). */
function buffer(seed: number): ArrayBuffer {
  let s = seed + 1; const iq = new Int8Array(SIZE);
  for (let k = 0; k < SIZE; k++) { s = (s * 1664525 + 1013904223) >>> 0; iq[k] = Math.round((s / 2 ** 31 - 1) * (k > 60_000 && k < 90_000 ? 90 : 3)); }
  return iq.buffer;
}
const worked = () => got.filter(m => m.type === 'droneidStats').length;
const settle = (ms: number) => new Promise(r => setTimeout(r, ms));
const drones = () => { send({ type: 'config', rate: RATE, mode: 'NONE', centreHz: 2_444_500_000 }); send({ type: 'app', app: 'droneid' }); got = []; };

test('buffers that come faster than they are worked off: the newest 0.2 s are kept, the rest dropped', async () => {
  drones();
  for (let k = 0; k < 60; k++) send({ type: 'iq', buf: buffer(k) });   // half a second at once
  assert.equal(worked(), 0, 'taking a buffer in does not wait for the work');
  for (let was = -1, t = 0; (worked() < 15 || worked() !== was) && t < 100; t++) { was = worked(); await settle(300); }   // until it is done, however slow the machine
  assert.ok(worked() >= 15 && worked() <= 24, `${worked()} of 60 buffers worked off`);
});

test('the next app starts at once, and hears none of the drone band', async () => {
  drones();
  for (let k = 0; k < 60; k++) send({ type: 'iq', buf: buffer(k) });
  send({ type: 'config', centreHz: 1_694_100_000 }); send({ type: 'app', app: 'goes' }); got = [];
  await settle(300);
  assert.deepEqual(got.filter(m => m.type === 'droneidStats' || m.type === 'spectrum').map(m => m.type), []);
});

test('leaving Drones on the same frequency and rate drops its samples too', async () => {
  drones();
  for (let k = 0; k < 20; k++) send({ type: 'iq', buf: buffer(k) });
  send({ type: 'app', app: 'goes' }); got = [];
  await settle(300);
  assert.deepEqual(got.filter(m => m.type === 'droneidStats' || m.type === 'spectrum').map(m => m.type), []);
});

test('a recording waits for its buffers: every one is acknowledged, dropped or not', async () => {
  drones();
  for (let k = 0; k < 30; k++) send({ type: 'iq', buf: buffer(k), ack: true });
  send({ type: 'app', app: 'goes' });
  await settle(100);
  assert.equal(got.filter(m => m.type === 'iqAck').length, 30);
});
