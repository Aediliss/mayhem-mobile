// FORK: PiRadio: the app's side of a radio on a Raspberry Pi (pi/test_mayhem_pi.py covers the Pi's side).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PI_FAILED, PI_TAKEN, PiRadio, piDevice, piHost, type PiSettings, type SocketLike } from '../src/piradio.js';
import type { Gap } from '../src/delivery.js';

class Sock {
  binaryType: BinaryType = 'blob'; sent: (PiSettings & { type: string })[] = []; closed = false;
  onmessage: ((e: MessageEvent) => void) | null = null; onclose: ((e: CloseEvent) => void) | null = null; onerror = null;
  send(s: string): void { this.sent.push(JSON.parse(s)); }
  close(): void { this.closed = true; }
  say(m: unknown): void { this.onmessage?.({ data: JSON.stringify(m) } as MessageEvent); }
  iq(...b: number[]): void { this.onmessage?.({ data: new Uint8Array(b).buffer } as MessageEvent); }
  drop(code: number, reason = ''): void { this.onclose?.({ code, reason } as CloseEvent); }
}
const HELLO = { type: 'hello', name: 'RTL-SDR on mayhem', tuner: 'R820T/R820T2' };
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

function rig() {
  const socks: Sock[] = [], iq: number[][] = [], logs: string[] = [], status: string[] = [], gaps: Gap[] = [];
  const r = new PiRadio({} as USBDevice, { onIq: b => iq.push([...b]), onLog: l => logs.push(l), onStatus: s => status.push(s), onGap: g => gaps.push(g) },
    () => { const s = new Sock(); socks.push(s); return s as unknown as SocketLike; });
  r.retryMs = 5; r.targetFreqHz = 98_100_000; r.targetRateHz = 2_400_000; r.setGain(0, 30, false);
  const up = async () => { const o = r.open(); socks.at(-1)!.say(HELLO); await o; };
  return { r, socks, iq, logs, status, gaps, up };
}

test('a page that did not come from a Pi has no Pi radio', () => {
  assert.equal(piHost(), null);
  assert.equal(piDevice(), null);
});

test('settings go up once each, samples come down signed, and what the Pi says of them is passed on', async () => {
  const { r, socks, iq, status, gaps, up } = rig();
  await up();
  assert.equal(r.kind, 'rtlsdr'); assert.equal(r.label, 'RTL-SDR on mayhem');
  assert.equal(r.limits.minHz, 1_000_000);   // an R820T reaches HF by direct sampling
  const run = r.run(), s = socks[0];
  assert.deepEqual(s.sent, [{ type: 'set', rate: 2_400_000, freq: 98_100_000, ppm: 0, gain: 300, rtlAgc: false, bias: false, direct: false }]);
  s.iq(1, 2);
  assert.equal(iq.length, 0);                // of no known rate yet
  s.say({ type: 'rate', hz: 2_400_000 }); s.iq(0, 128, 255, 127);
  assert.deepEqual(iq, [[-128, 0, 127, -1]]);
  s.say({ type: 'tuned', hz: 98_100_000 });
  assert.equal(status.at(-1), 'RTL-SDR on mayhem · 98.100 MHz');
  s.say({ type: 'gap', samples: 4096 });
  assert.deepEqual(gaps, [{ lost: 4096, back: 0, slack: 0 }]);
  await tick(120);
  assert.equal(s.sent.length, 1);            // nothing changed, nothing said
  r.targetFreqHz = 7_100_000; r.tunerAgc = true; await r.setBiasTee(true);
  assert.deepEqual(s.sent[1], { type: 'set', rate: 2_400_000, freq: 7_100_000, ppm: 0, gain: -1, rtlAgc: false, bias: true, direct: true });
  r.setDirectSampling(false); await tick(80);
  assert.equal(s.sent[2].direct, false); assert.equal(r.limits.minHz, 24_000_000);
  r.stop(); await run;
  assert.equal(r.running, false); assert.equal(s.closed, true);
});

test('a lost connection is made again and told everything afresh', async () => {
  const { r, socks, up } = rig();
  await up(); const run = r.run();
  socks[0].drop(1006); await tick(30);
  assert.equal(socks.length, 2);
  socks[1].drop(1006); await tick(30);       // still out of reach: tried again
  assert.equal(socks.length, 3);
  socks[2].say(HELLO); await tick(5);
  assert.equal(socks[2].sent[0].freq, 98_100_000); assert.equal(r.running, true);
  r.stop(); await run;
});

test('taken by another device, or failed on the Pi: it stops and does not fight back', async () => {
  for (const [code, says] of [[PI_TAKEN, /another phone or computer/], [PI_FAILED, /unplugged/]] as const) {
    const { r, socks, logs, up } = rig();
    await up(); const run = r.run();
    socks[0].drop(code, 'unplugged'); await run; await tick(30);
    assert.equal(socks.length, 1); assert.match(logs.join('\n'), says);
  }
});

test('no radio on the Pi: open() says why; stop() ends a wait for an answer at once', async () => {
  const a = rig(); const o = a.r.open(); a.socks[0].drop(PI_FAILED, 'no RTL-SDR found on the Pi');
  await assert.rejects(o, /no RTL-SDR found/);
  const b = rig(); const p = b.r.open(); b.r.stop();
  await assert.rejects(p, /stopped/);
});
