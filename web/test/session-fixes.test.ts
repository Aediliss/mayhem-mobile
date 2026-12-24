// FORK: what happens around a session: recording, antenna power, a radio that goes away, offline copy, kept backups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IqRecorder } from '../src/dsp/capture.js';
import { toDrop } from '../src/firmware-store.js';
import { Tx } from '../src/tx.js';
import { HackRf } from '../src/hackrf.js';
import { RtlSdr } from '../src/rtlsdr.js';
import { PiRadio, type SocketLike } from '../src/piradio.js';
import { APP_NEEDS } from '../src/radio.js';

const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));
const EV = { onIq() {}, onLog() {}, onStatus() {} };

// ---- Capture ----

function storage(room = Infinity) {
  const files = new Map<string, number[]>(); const slow = { ms: 0 };
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(name: string) {
      if (!files.has(name)) files.set(name, []);
      return { kind: 'file', getFile: async () => new File([new Uint8Array(files.get(name)!)], name),
        async createWritable() { files.set(name, []); return { async write(s: string) { files.get(name)!.push(...new TextEncoder().encode(s)); }, async close() {} }; },
        async createSyncAccessHandle() { await wait(slow.ms); files.set(name, []); return { flush() {}, close() {}, write(b: Int8Array) { const f = files.get(name)!, n = Math.min(b.length, room - f.length); f.push(...new Uint8Array(b.buffer, b.byteOffset, n)); return n; } }; } };
    },
    async *entries() { for (const n of files.keys()) yield [n, await dir.getFileHandle(n)]; },
  };
  Object.defineProperty(globalThis.navigator, 'storage', { value: { getDirectory: async () => dir }, configurable: true });
  const msgs: Record<string, unknown>[] = [], rec = new IqRecorder(m => msgs.push(m));
  return { files, slow, rec, msgs, c8: () => [...files.keys()].filter(n => n.endsWith('.c8')), last: () => msgs.filter(m => m.type === 'capture').at(-1)!, text: (n: string) => new TextDecoder().decode(new Uint8Array(files.get(n.replace(/c8$/, 'txt'))!)) };
}
const IQ = new Int8Array(1000).fill(5);

test('Capture: STOP pressed while the file is still being made stops it', async () => {
  const s = storage(); s.slow.ms = 20;
  const a = s.rec.start(100e6, 2e6), b = s.rec.stop(); await a; await b;
  assert.equal(s.rec.recording, false); assert.equal(s.last().recording, false);
});
test('Capture: two starts leave one recording, which one STOP ends', async () => {
  const s = storage(); s.slow.ms = 5; void s.rec.start(100e6, 2e6); await s.rec.start(100e6, 2e6);
  assert.equal(s.c8().length, 2); await s.rec.stop(); s.rec.onIq(IQ); assert.equal(s.files.get(s.c8()[1])!.length, 0);
});
test('Capture: full storage ends the recording and says so', async () => {
  const s = storage(1500); await s.rec.start(100e6, 2e6); s.rec.onIq(IQ); s.rec.onIq(IQ); await wait(5);
  assert.equal(s.last().recording, false); assert.match(String(s.last().error), /no more room/); assert.equal(s.last().bytes, 1500);
});
test('Capture: a retune ends the file, and a new one named for the new frequency follows', async () => {
  const s = storage(); await s.rec.start(100e6, 2e6); s.rec.onIq(IQ);
  s.rec.moved(100e6, 2e6); assert.equal(s.rec.recording, true);              // the same settings again: nothing moved
  s.rec.moved(101e6, 2e6); s.rec.onIq(IQ); s.rec.moved(102e6, 1e6);          // samples while it settles go nowhere
  await wait(850); s.rec.onIq(IQ); await s.rec.stop();
  const [a, b] = s.c8(); assert.equal(s.c8().length, 2);
  assert.match(a, /100\.000MHz_2000k/); assert.match(b, /102\.000MHz_1000k/);
  assert.equal(s.files.get(a)!.length, 1000); assert.equal(s.files.get(b)!.length, 1000);
  assert.match(s.text(b), /sample_rate=1000000\ncenter_frequency=102000000/);
});
test('Capture: STOP between two files does not let the second one start', async () => {
  const s = storage(); await s.rec.start(100e6, 2e6); s.rec.moved(101e6, 2e6); await s.rec.stop(); await wait(850);
  assert.equal(s.c8().length, 1); assert.equal(s.last().recording, false);
});
test('Capture: samples that never arrived are written beside the recording', async () => {
  const s = storage(); await s.rec.start(100e6, 2e6); s.rec.onIq(IQ); s.rec.gap(262_144); await s.rec.stop();
  assert.match(s.text(s.c8()[0]), /lost_samples=262144/); assert.ok(s.msgs.some(m => /262,144 samples never arrived/.test(String(m.line))));
});

// ---- radios ----

test('HackRF: whatever was queued to go out is told when the radio stops first', async () => {
  const r = new HackRf({ async releaseInterface() {}, async close() {}, async controlTransferIn() { throw new Error('unplugged'); }, async controlTransferOut() { throw new Error('unplugged'); } } as unknown as USBDevice, EV);
  let told: string | null = null; const run = r.run();
  assert.equal(r.transmit({ label: '', freqHz: 1, rateHz: 1, txVgaDb: 0, amp: false, fill: () => 0, onDone: e => { told = e; } }), true);
  await run; assert.match(told!, /stopped before/);
});

/** A dongle as far as its GPIO registers go. */
function dongle(stuck = false) {
  const regs = new Map<number, number>(); let sent = 0;
  const dev = { opened: true,
    async controlTransferIn(s: USBControlTransferParameters, n: number) { const d = new DataView(new ArrayBuffer(n)); d.setUint8(0, regs.get(s.value) ?? 0); return { status: 'ok', data: d }; },
    async controlTransferOut(s: USBControlTransferParameters, b: BufferSource) { sent++; if (stuck) return { status: 'stall' }; regs.set(s.value, new Uint8Array(b as ArrayBuffer)[0]); return { status: 'ok' }; },
    async releaseInterface() {}, async close() {}, async clearHalt() {}, async transferIn() { throw new Error('gone'); } };
  return { r: new RtlSdr(dev as unknown as USBDevice, EV), pin: () => (regs.get(0x3001) ?? 0) & 1, sent: () => sent };
}
test('RTL-SDR: antenna power goes off when the page leaves, and when a session ends', async () => {
  const a = dongle(); await a.r.setBiasTee(true); assert.equal(a.pin(), 1); a.r.releaseNow(); await wait(); assert.equal(a.pin(), 0);
  const b = dongle(); await b.r.setBiasTee(true); await (b.r as unknown as { biasOffNow(): Promise<void> }).biasOffNow(); assert.equal(b.pin(), 0);
  const c = dongle(); c.r.releaseNow(); await wait(); assert.equal(c.sent(), 0);   // never on: the pin is not touched
});
test('RTL-SDR: antenna power the dongle refuses is an error, not a lit switch', async () => { await assert.rejects(dongle(true).r.setBiasTee(true), /refused/); });

test('Pi: a page coming back by itself says so, and keeps its name', async () => {
  const asked: string[] = []; const socks: { onmessage?: (e: unknown) => void }[] = [];
  const r = new PiRadio({} as USBDevice, EV, q => { asked.push(q); const s = { binaryType: '', send() {}, close() {} }; socks.push(s); return s as unknown as SocketLike; });
  for (let i = 0; i < 2; i++) { const o = r.open(); socks[i].onmessage!({ data: JSON.stringify({ type: 'hello', name: 'x', tuner: 'R820T' }) }); await o; }
  assert.match(asked[0], /^\?id=[a-z0-9]{4,}$/); assert.equal(asked[1], `${asked[0]}&again=1`);
});
test('AM HD: a HackRF, which starts at 1 MHz, is allowed', () => { assert.ok(APP_NEEDS.amhd!.freqHz! >= 1_000_000); });

// ---- transmit ----

test('a page that may not transmit never reaches the radio', () => {
  let sends = 0, said = ''; const tx = new Tx(() => ({ running: true, transmit: () => { sends++; return true; }, abortTx() {} }) as never);
  tx.enabled = true; tx.acknowledgeSafety(); tx.blocked = 'not from this page'; tx.onStatus = s => { said = s; };
  tx.js8('x', 7_078_000, new Float32Array(10), 12_000, 5); assert.equal(sends, 0); assert.equal(said, 'not from this page');
});

// ---- kept backups ----

test('firmware backups: damaged ones make room first, so the last good one stays', () => {
  const b = (at: number, sumOk: boolean, serial = 'A') => ({ serial, at, sumOk });
  assert.deepEqual(toDrop([b(4, false), b(3, false), b(2, true)], 'A').map(x => x.at), [3]);
  assert.deepEqual(toDrop([b(4, true), b(3, true), b(2, true), b(1, true, 'B')], 'A').map(x => x.at), [2]);
  assert.deepEqual(toDrop([b(1, true)], 'A'), []);
});

// ---- offline copy ----

async function precache(answer: (f: string) => number): Promise<string[]> {
  const src = readFileSync(new URL('../sw.js', import.meta.url).pathname.replace('/.test-build/', '/'), 'utf8'), put: string[] = [];
  const cache = { async match() { return undefined; }, async put(f: string) { put.push(f); } };
  const get = async (f: string) => { const s = answer(f); if (!s) throw new TypeError('offline'); return new Response(f === './precache.json' ? JSON.stringify({ commit: 'c', files: ['a.js', 'b.js'] }) : 'x', { status: s }); };
  await (new Function('self', 'caches', 'fetch', `${src}\nreturn precache();`))({ addEventListener() {}, location: { origin: '' } }, { open: async () => cache }, get);
  return put;
}
test('offline copy: marked as saved only when every file arrived', async () => {
  assert.ok((await precache(() => 200)).includes('./precache.json'));
  const cut = await precache(f => f === 'b.js' ? 0 : 200); assert.ok(cut.includes('a.js') && !cut.includes('./precache.json'));
  assert.ok(!(await precache(f => f === 'b.js' ? 503 : 200)).includes('./precache.json'));
  assert.ok((await precache(f => f === 'b.js' ? 404 : 200)).includes('./precache.json'));   // a file the site does not have never will arrive
});
