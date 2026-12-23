// FORK: push-to-talk sends only while the button is held (learn/ptt-hold.ts), and a HackRF send cancelled before it began
// never switches the radio to transmit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PttHold, type MicOpened } from '../src/learn/ptt-hold.js';
import { HackRf } from '../src/hackrf.js';

function rig() {
  const waiting: ((m: MicOpened) => void)[] = []; let closed = 0;
  const p = new PttHold(() => new Promise<MicOpened>(r => waiting.push(r)), () => { closed++; });
  return { p, waiting, closed: () => closed };
}

test('held until the microphone is open: go', async () => {
  const { p, waiting } = rig(); const r = p.press(); waiting[0]('open'); assert.equal(await r, 'go'); assert.ok(p.held);
});

test('a quick tap, up before the microphone opens, sends nothing and closes the microphone', async () => {
  const { p, waiting, closed } = rig(); const r = p.press(); p.release(); assert.equal(closed(), 0, 'closed while still opening');
  waiting[0]('open'); assert.equal(await r, 'released'); assert.equal(closed(), 1); assert.equal(p.held, false);
});

test('tap then hold: the tap sends nothing, the hold goes, on one microphone left open', async () => {
  const { p, waiting, closed } = rig(); const tap = p.press(); p.release(); const hold = p.press();
  assert.equal(waiting.length, 1); waiting[0]('open');
  assert.equal(await tap, 'released'); assert.equal(await hold, 'go'); assert.equal(closed(), 0);
  p.release(); assert.equal(closed(), 1);
});

test('the press that only answered the browser\'s question is not sent, even if its release was never seen', async () => {
  const { p, waiting, closed } = rig(); const r = p.press(); waiting[0]('asked');
  assert.equal(await r, 'asked'); assert.equal(p.held, false); assert.equal(closed(), 1);
  const again = p.press(); waiting[1]('open'); assert.equal(await again, 'go');
});

test('no microphone: said so, and the next press can try again', async () => {
  let n = 0; const p = new PttHold(async () => { if (n++ === 0) throw new Error('denied'); return 'open'; }, () => {});
  assert.equal(await p.press(), 'nomic'); assert.equal(p.held, false); assert.equal(await p.press(), 'go');
});

/** The class around a fake USB device: only what doTransmit touches. */
async function hackrfSend(cancel: boolean) {
  const modes: number[] = []; let out = 0, done: string | null | undefined;
  const r = Object.create(HackRf.prototype) as Record<string, unknown>;
  Object.assign(r, { ev: { onLog() {}, onStatus() {} }, ppm: 0, epOut: 2, stopFlag: false, txCancel: cancel, txHops: [], txFilled: 0,
    setTransceiverMode: async (m: number) => { modes.push(m); }, setSampleRate: async () => {}, setBasebandFilter: async () => {}, setFreq: async () => {}, ctrlOut: async () => {}, ctrlIn: async () => {},
    dev: { transferOut: async () => { out++; return { status: 'ok' }; } } });
  let left = 6;
  await (r.doTransmit as (j: object) => Promise<void>).call(r, { label: 't', freqHz: 146e6, rateHz: 2e6, txVgaDb: 0, amp: false, fill: (b: Int8Array) => left-- > 0 ? b.length : 0, onDone: (e: string | null) => { done = e; } });
  return { modes, out, done, active: r.txActive };
}

test('a send stopped before it began never reaches the antenna; one that was not does', async () => {
  const off = await hackrfSend(true); assert.deepEqual(off.modes, [0, 0]); assert.equal(off.out, 0); assert.equal(off.done, null); assert.equal(off.active, false);
  const on = await hackrfSend(false); assert.ok(on.modes.includes(2)); assert.ok(on.out >= 6); assert.equal(on.modes.at(-1), 0);
});
