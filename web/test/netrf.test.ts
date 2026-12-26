// FORK: a HackRF on an iPhone's USB-C port (netrf.ts) under the ordinary HackRF driver, and the iPhone app's pipes (iosapp.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HackRf, isHackRf } from '../src/hackrf.js';
import { NETRF_LIMITS, NETRF_SILENT, NetRfDevice } from '../src/netrf.js';
import { APP_NEEDS, blockedBecause, inBursts } from '../src/radio.js';
import { Records, inIosApp, piAddress, unb64, type Datagrams } from '../src/iosapp.js';
import { isPiDevice, piNameOf } from '../src/piradio.js';

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
/** NetRF's end, as netrf_net.c answers. */
class Radio {
  /** Full: no room for an answer while it streams, as on a link at its limit. */
  full = false; name = 'NetRF';
  got: [string, number[]][] = []; deaf = 0; gone = false; seq = 0; on = false; port = 0; closed = 0;
  net: Datagrams | null = null;
  dial = async (host: string, port: number): Promise<Datagrams> => {
    assert.deepEqual([host, port], ['10.77.0.1', 7700]);
    const n: Datagrams = { port: 50123, onPacket: null, close: () => { this.closed++; }, send: b => {
      if (this.gone || this.deaf-- > 0) return;
      assert.deepEqual([...b.subarray(0, 3)], [0x4e, 0x52, 1]);
      const c = String.fromCharCode(b[3]), body = [...b.subarray(4)];
      this.got.push([c, body]);
      if (c === 'M') { this.on = body[0] === 1; this.port = body[1] << 8 | body[2]; if (this.on) this.seq = 0; }
      if (this.full && this.on && c !== 'M') return;
      const r = c === 'T' ? this.counts() : c === 'H' ? [...new TextEncoder().encode(this.name)] : c === 'M' ? [body[0]] : [1];
      queueMicrotask(() => n.onPacket?.(new Uint8Array([0x4e, 0x52, 1, b[3] | 0x80, ...r])));
    } };
    return this.net = n;
  };
  /** Command T: blocks sent [3], packets sent [4], the block size asked for [7]. */
  counts(): number[] { return [1]; }
  packet(fill: number, seq = this.seq++): void {
    const p = new Uint8Array(12 + 1400).fill(fill); p.set([0x4e, 0x52, 0x44, 0x31, seq >>> 24, seq >>> 16 & 255, seq >>> 8 & 255, seq & 255, 0, 0, 0, 0]);
    this.net!.onPacket?.(p);
  }
}
const device = (r: Radio, gone = () => {}) => { const d = new NetRfDevice('pro', r.dial, gone); d.answerMs = 15; d.quietMs = 40; return d; };

test('the HackRF driver runs over NetRF: tuned, set up, streaming, retuned and stopped', async () => {
  const air = new Radio(), dev = device(air), iq: Int8Array[] = [], logs: string[] = [];
  assert.ok(isHackRf(dev as unknown as USBDevice));
  const r = new HackRf(dev as unknown as USBDevice, { onIq: b => iq.push(b), onLog: l => logs.push(l), onStatus: () => {} });
  assert.equal(r.limits, NETRF_LIMITS); assert.equal(r.limits.canTransmit, false);
  r.targetFreqHz = 5_800_000_000; r.targetRateHz = 2_000_000; r.setGain(33, 21, true);
  await r.open();
  const run = r.run();
  while (!air.on) await tick(5);
  assert.equal(r.board, 'HackRF Pro');
  const last = (c: string) => air.got.filter(g => g[0] === c).at(-1)![1];
  assert.deepEqual(last('R'), [0, 0x1e, 0x84, 0x80, 0, 0, 0, 1]);
  assert.deepEqual(last('F'), [0, 0, 0, 1, 0x59, 0xb4, 0xfa, 0x00]);          // above 32 bits
  assert.deepEqual(last('W'), [0, 0x1a, 0xb3, 0xf0]);
  assert.deepEqual([last('L'), last('V'), last('A')], [[32], [20], [1]]);
  assert.deepEqual(last('M'), [1, 50123 >> 8, 50123 & 255, 1400 >> 8, 1400 & 255]);
  await tick(150);                                                               // the settling after RECEIVE
  for (let i = 0; i < 47; i++) air.packet(i + 1);
  await tick();
  assert.equal(iq.length, 1); assert.equal(iq[0].length, 65536);
  assert.deepEqual([iq[0][0], iq[0][1399], iq[0][1400], iq[0][65535]], [1, 1, 2, 47]);
  r.targetFreqHz = 98_100_000;
  for (let i = 0; i < 47; i++) air.packet(1);
  await tick(20);
  assert.deepEqual(last('F'), [0, 0, 0, 0, 0x05, 0xd8, 0xe3, 0x20]);
  r.stop();
  for (let i = 0; i < 400 && r.running; i++) { for (let k = 0; k < 10; k++) air.packet(1); await tick(5); }
  assert.equal(r.running, false);
  await run;
  assert.equal(air.on, false); assert.equal(dev.opened, false);
  assert.ok(!logs.some(l => / error: /.test(l)), logs.join('\n'));
});

test('it never transmits', async () => {
  const air = new Radio(), dev = device(air);
  await dev.open();
  assert.equal((await dev.controlTransferOut({ requestType: 'vendor', recipient: 'device', request: 1, value: 2, index: 0 })).status, 'stall');
  assert.ok(!air.got.some(g => g[0] === 'M'));
  assert.equal((await dev.transferOut()).status, 'stall');
  await dev.close();
});

test('lost packets leave their time, late ones are dropped, a long gap is not filled', async () => {
  const air = new Radio(), dev = device(air);
  await dev.open();
  await dev.controlTransferOut({ requestType: 'vendor', recipient: 'device', request: 1, value: 1, index: 0 });
  const read = dev.transferIn(1, 1400 * 5);
  air.packet(1, 0); air.packet(4, 3); air.packet(2, 1); air.packet(5, 5000);
  const b = new Uint8Array((await read).data!.buffer);
  assert.deepEqual([0, 1, 2, 3, 4].map(i => b[i * 1400]), [1, 0, 0, 4, 5]);
  assert.equal(dev.lost, 2 + 4996);
  await dev.close();
});

test('a lost answer is asked for again; no radio, and a cable pulled, are said so', async () => {
  const air = new Radio(); air.deaf = 2;
  const dev = device(air);
  await dev.open(); await dev.close();
  air.gone = true;
  assert.equal(await dev.answers(), false);
  await assert.rejects(dev.open(), new RegExp(NETRF_SILENT));
  assert.equal(dev.opened, false);
  const b = new Radio(); let left = 0; const d2 = device(b, () => left++);
  assert.equal(await d2.answers(), true);
  await d2.open();
  await d2.controlTransferOut({ requestType: 'vendor', recipient: 'device', request: 1, value: 1, index: 0 });
  const read = d2.transferIn(1, 65536);
  await tick(100); assert.equal(left, 0);     // quiet, but still answering
  b.gone = true;
  await assert.rejects(read, /disconnected/);
  assert.equal(left, 1); assert.equal(d2.opened, false);
  assert.equal(b.closed, 2);
});

test('a link with no room for answers: the stream pauses for one, and the radio stays', async () => {
  const air = new Radio(); let left = 0; const dev = device(air, () => left++);
  dev.quietMs = 5000; air.full = true;
  await dev.open();
  const cmd = (request: number, value: number) => dev.controlTransferOut({ requestType: 'vendor', recipient: 'device', request, value, index: 0 });
  await cmd(1, 1);
  const read = dev.transferIn(1, 2800);
  air.packet(1);
  assert.equal((await cmd(17, 1)).status, 'ok');
  assert.equal(air.on, true); assert.equal(dev.pauses, 1); assert.equal(left, 0);
  air.packet(2);                                         // counted from 0 again, and not taken for a late one
  const b = new Uint8Array((await read).data!.buffer);
  assert.deepEqual([b[0], b[1400]], [1, 2]);
  air.full = false; await cmd(17, 0); assert.equal(dev.pauses, 1);   // with room, no pause
  air.gone = true;
  await assert.rejects(cmd(17, 1), new RegExp(NETRF_SILENT));
  assert.equal(left, 1); assert.equal(dev.opened, false);            // so it is looked for again
});

/** A radio on a link that carries so many samples a second: it sends what fits and counts the rest, as the firmware does. */
class Link extends Radio {
  blocks = 5; rate = 0; short = 0; tried: [number, number][] = []; private timer: ReturnType<typeof setInterval> | undefined;
  constructor(readonly carries: (payload: number) => number) { super(); const plain = this.dial; this.dial = async (h, p) => { const n = await plain(h, p), send = n.send; n.send = b => { send(b); this.heard(b); }; return n; }; }
  override counts(): number[] { const v = new DataView(new ArrayBuffer(64)); v.setUint32(12, this.blocks); v.setUint32(16, this.blocks); v.setUint32(28, 2048); return [...new Uint8Array(v.buffer)]; }
  heard(b: Uint8Array): void {
    const c = String.fromCharCode(b[3]), u32 = (p: number) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
    if (c === 'R') this.rate = u32(4) / u32(8);
    if (c === 'S') {   // the test pattern, with no radio in it
      const size = b[6] << 8 | b[7]; let t0 = performance.now(), owed = 0;
      this.timer = setInterval(() => { const now = performance.now(); owed += 17_000_000 * 2 * (now - t0) / 1000; t0 = now; for (; owed >= size; owed -= size) { const p = new Uint8Array(8 + size); p.set([0x4e, 0x52, 0x44, 0x30]); this.blocks++; this.net!.onPacket?.(p); } }, 2);
      return;
    }
    if (c !== 'M' && c !== 'X') return;
    clearInterval(this.timer);
    if (c === 'X') return;
    if (b[4] !== 1) return;
    const size = b[7] << 8 | b[8]; this.tried.push([this.rate, size]);
    let t0 = performance.now(), owed = 0;
    this.timer = setInterval(() => {
      const now = performance.now(), s = (now - t0) / 1000; t0 = now;
      const made = this.rate * 2 * s, sent = Math.min(made, this.carries(size) * 2 * s);
      this.short += Math.round(made - sent); owed += sent;
      for (; owed >= size; owed -= size) {
        const p = new Uint8Array(12 + size), v = new DataView(p.buffer); p.set([0x4e, 0x52, 0x44, 0x31]);
        v.setUint32(4, this.seq++); v.setUint32(8, this.short); this.net!.onPacket?.(p);
      }
    }, 2);
  }
  end(): void { clearInterval(this.timer); }
}
const kept = (s: { rate: number; payload: number } | null = null) => { const k = { s, load: () => k.s, save: (x: { rate: number; payload: number }) => { k.s = x; } }; return k; };

test('the first connection finds the fastest rate the link carries whole, and keeps it', async () => {
  const air = new Link(p => p === 1294 ? 17_000_000 : 11_000_000), dev = device(air), k = kept();
  dev.speeds = k; dev.trialMs = 90;
  await dev.open();
  assert.deepEqual([k.s!.rate, k.s!.payload], [16_000_000, 1294]);
  assert.match((k.s as { note?: string }).note!, /At 18 Msps the HackRF could not send \d.*Without the radio, the cable and this device carry (1[4-9]|2\d)\.\d Msps\. Blocks of 2048 bytes, 1\.0 packets in each\./);
  assert.match(dev.tries[0], /10 Msps in packets of 1294: 0\.0% left out/); assert.match(dev.tries.at(-1)!, /At 18 Msps the HackRF could not send/);
  assert.deepEqual(dev.limits.rates, [[1_000_000, 16_000_000]]);
  assert.equal(air.on, false);
  await dev.close();
  const n = air.tried.length; await dev.open();
  assert.equal(air.tried.length, n);                     // known: not measured again
  await dev.close();
  air.name = 'NetRF, direct 1'; await dev.open();
  assert.ok(air.tried.length > n);                       // other firmware: measured afresh
  await dev.close(); air.end();
});

test('measured again while receiving: the rate is put back and the samples go on', async () => {
  const air = new Link(() => 13_000_000), dev = device(air), k = kept({ rate: 20_000_000, payload: 1294 });
  dev.speeds = k; dev.trialMs = 90;
  await dev.open();
  const cmd = (request: number, value: number, data?: ArrayBuffer) => dev.controlTransferOut({ requestType: 'vendor', recipient: 'device', request, value, index: 0 }, data);
  const two = new DataView(new ArrayBuffer(8)); two.setUint32(0, 2_000_000, true); two.setUint32(4, 1, true);
  await cmd(6, 0, two.buffer); await cmd(1, 1);
  const done = dev.measure(), later = cmd(17, 1);
  assert.equal(air.got.filter(g => g[0] === 'A').length, 0);
  const got = (await done)!; assert.deepEqual([got.rate, got.payload], [12_500_000, 1294]); await later;
  assert.equal(air.rate, 2_000_000); assert.equal(air.on, true);
  assert.equal(air.got.at(-1)![0], 'A');                 // the driver's command waited
  assert.equal((await dev.transferIn(1, 4096)).data!.byteLength, 4096);
  await dev.close(); air.end();
});

test('a link too poor for the slowest rate is used gently and measured again next time', async () => {
  const air = new Link(() => 9_000_000), dev = device(air), k = kept();
  dev.speeds = k; dev.trialMs = 60;
  await dev.open();
  assert.equal(k.s, null); assert.deepEqual(dev.limits.rates, [[1_000_000, 8_000_000]]);
  await dev.close(); air.end();
});

test('a radio that sends nothing is not given a speed', async () => {
  const dev = device(new Radio()), k = kept(); dev.speeds = k; dev.trialMs = 20;
  await dev.open();
  assert.equal(k.s, null); assert.equal(dev.limits, NETRF_LIMITS);
  await dev.close();
});

test('Wi-Fi and DroneID run in stretches on a slower link, analog video does not', () => {
  assert.equal(blockedBecause(APP_NEEDS.wlan, NETRF_LIMITS), ''); assert.equal(inBursts(APP_NEEDS.wlan, NETRF_LIMITS), true);
  assert.equal(inBursts(APP_NEEDS.droneid, NETRF_LIMITS), true);
  assert.match(blockedBecause(APP_NEEDS.fpv, NETRF_LIMITS), /20\.00 Msps/);
  assert.match(blockedBecause(APP_NEEDS.wlan, { ...NETRF_LIMITS, burstRate: undefined }), /20\.00 Msps/);   // an RTL-SDR
  assert.equal(inBursts(APP_NEEDS.wlan, { ...NETRF_LIMITS, rates: [[1e6, 20e6]] }), false);
});

test('records come out whole however the pipe cuts them', () => {
  assert.deepEqual([...unb64('AP+Afw==')], [0, 255, 128, 127]);
  const want: [number, number[]][] = [[1, [104, 105]], [0, []], [0, [...Array(300).keys()].map(x => x & 255)], [3, [1]]];
  const all = new Uint8Array(want.flatMap(([t, b]) => [0, 0, b.length >> 8, b.length & 255, t, ...b]));
  for (const step of [1, 3, 7, 311, all.length]) {
    const got: [number, number[]][] = [], cut = new Records((t, b) => got.push([t, [...b]]));
    for (let i = 0; i < all.length; i += step) cut.push(all.subarray(i, i + step));
    assert.deepEqual(got, want);
  }
});

test('the Pi is found by what people type, and only the app has these radios', () => {
  assert.equal(piAddress(' https://Mayhem.local/ '), 'mayhem.local');
  assert.equal(piAddress('mayhem'), 'mayhem.local');
  assert.equal(piAddress('192.168.1.20:8443'), '192.168.1.20:8443');
  for (const bad of ['', 'my pi', 'a@b', '-x-']) assert.equal(piAddress(bad), null);
  assert.equal(inIosApp(), false);
  const d = { piHost: 'mayhem.local' } as unknown as USBDevice;
  assert.equal(isPiDevice(d), true); assert.equal(piNameOf(d), 'mayhem.local'); assert.equal(isPiDevice({} as USBDevice), false);
});
