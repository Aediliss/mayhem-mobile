// FORK: several radios at once: who may open which radio, where a found signal goes, the combined list, saved settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HeardList, comesBack, familyOf, heard, heldBy, listenerFor, openingPanels, radioIds, readPanels, runnerFor, scopedKey, type DeckState, type Panel, type Peer } from '../src/multi/plan.js';
import { APP_NEEDS, type RadioLimits } from '../src/radio.js';
import { HACKRF_LIMITS } from '../src/hackrf.js';

const H = '1d50:6089:AAAA', S = '1d50:6018:0', R = 'bda:2838:00000001';
const rtl: RadioLimits = { minHz: 24e6, maxHz: 1766e6, rates: [[900_001, 3_200_000]], canTransmit: false };
const peer = (n: number, limits: RadioLimits | null, app: string | null = null, running = true): Peer => ({ n, state: { app, title: '', hz: 1e8, mode: 'NFM', label: '', running, limits } as DeckState });

test('two dongles with the same serial number are two radios', () => {
  const d = { vendorId: 0x0bda, productId: 0x2838, serialNumber: '00000001' };
  assert.deepEqual(radioIds([d, { ...d }, { vendorId: 0x1d50, productId: 0x6089, serialNumber: 'AAAA' }]), [R, `${R}#2`, H]);
  assert.equal(familyOf(R), 'rtlsdr'); assert.equal(familyOf(H), 'hackrf'); assert.equal(familyOf('456:b673:'), 'pluto');
});
test('a radio belongs to one panel', () => {
  const p: Panel[] = [{ n: 1, radio: H, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(heldBy(p, 1, R), 2); assert.equal(heldBy(p, 2, R), ''); assert.equal(heldBy(p, 1, `${R}#2`), '');
});
test('a panel reconnects to its own radio only', () => {
  const p: Panel[] = [{ n: 1, radio: H, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(comesBack(p, 1, H, false), true); assert.equal(comesBack(p, 2, H, false), false); assert.equal(comesBack(p, 2, H, true), false);
});
test('the HackRF a PortaPack comes back as goes to the panel that switched it', () => {
  const p: Panel[] = [{ n: 1, radio: S, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(comesBack(p, 1, H, true), true); assert.equal(comesBack(p, 1, H, false), false); assert.equal(comesBack(p, 2, H, true), false);
  assert.equal(comesBack([...p, { n: 3, radio: H, app: null }], 1, H, true), false, 'not one another panel has');
});
test('a PortaPack plugged in again goes back to its panel, and keeps its app after a reload', () => {
  const p: Panel[] = [{ n: 1, radio: H, app: 'search' }, { n: 2, radio: R, app: null }];
  assert.equal(comesBack(p, 1, S, false, [1]), true); assert.equal(comesBack(p, 2, S, false, [1, 2]), false); assert.equal(comesBack(p, 1, S, false, []), false, 'its HackRF still runs: another PortaPack');
  assert.deepEqual(openingPanels(p, [S, R], 4), [{ n: 1, radio: S, app: 'search' }, { n: 2, radio: R, app: null }]);
});
test('opening: last time\'s panels whose radios are here, then one for each other radio', () => {
  assert.deepEqual(openingPanels([{ n: 4, radio: R, app: 'adsb' }, { n: 5, radio: 'gone', app: 'ais' }], [H, R], 4), [{ n: 1, radio: R, app: 'adsb' }, { n: 2, radio: H, app: null }]);
  assert.equal(openingPanels([], [H, R, 'a', 'b', 'c'], 4).length, 4);
  assert.deepEqual(readPanels('{"x":1}'), []); assert.deepEqual(readPanels('nonsense'), []); assert.deepEqual(readPanels(null), []);
});
test('a found signal goes to a running radio that reaches it, not one that is searching', () => {
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS, 'search'), peer(2, rtl)], 1, 162.55e6), 2);
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS, 'search'), peer(2, rtl)], 1, 2.45e9), null, 'past the dongle');
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS), peer(2, rtl, null, false)], 1, 162.55e6), null, 'not running');
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS), peer(2, rtl, 'search'), peer(3, rtl)], 1, 162.55e6), 3);
});
test('an app the dongle cannot run is offered to the HackRF', () => {
  assert.equal(runnerFor([peer(1, HACKRF_LIMITS), peer(2, rtl)], 2, APP_NEEDS.btle), 1);
  assert.equal(runnerFor([peer(2, rtl), peer(3, rtl)], 2, APP_NEEDS.btle), null);
});
test('gain is kept per radio, bookmarks are shared', () => {
  assert.equal(scopedKey('mayhem.gain', 'rtlsdr'), 'mayhem.gain@rtlsdr'); assert.equal(scopedKey('mayhem.bookmarks', 'rtlsdr'), 'mayhem.bookmarks');
});
test('the list: one line per aircraft, newest first, raw frames left out', () => {
  const l = new HeardList(3), t = '2026-12-22T00:00:00Z';
  const plane = (alt: number) => ({ t, app: 'adsb', kind: 'adsb.aircraft', data: { icao: 'a1b2c3', flight: 'SWA12  ', alt, gs: 410.4 } });
  assert.equal(l.add(1, { t, app: 'adsb', kind: 'adsb.frame', hex: '8d' }), false);
  l.add(1, plane(3000), 1); l.add(2, { t, app: 'aprs', kind: 'line', text: 'N0CALL>APRS' }, 2); l.add(1, plane(3100), 3);
  const r = l.list();
  assert.equal(r.length, 2); assert.equal(r[0].text, 'SWA12 · 3100 ft · 410 kt'); assert.equal(r[0].times, 2); assert.equal(r[1].panel, 2);
  l.add(2, plane(3100), 4); assert.equal(l.list().length, 3, 'the same aircraft on another radio is its own line');
  for (let i = 0; i < 9; i++) l.add(1, { t, app: 'x', kind: 'line', text: `n${i}` }); assert.equal(l.list().length, 3);
  l.drop(1); assert.equal(l.list().every(x => x.panel === 2), true);
  assert.equal(heard({ t, app: 'devices', kind: 'device', data: { model: 'Acurite', id: 7, temperature_C: 21 } })!.text, 'Acurite 7 · temperature C 21');
});

// --- the ESP32 watcher: a pretend board on both ends of the serial protocol ---
import { EspBoard, SpectrumFrames, crc32, strongest, whatIs, type SerialLike } from '../src/multi/espsdr.js';
const END = 'SPECEND 0 0 2 512 10000 0 0 2 0 0 2 1\n', enc = (s: string) => new TextEncoder().encode(s);
/** One frame with a carrier `up` bins above the centre. The board's bins are mirrored, so it sits at n - up. */
function frame(n: number, up: number): Uint8Array {
  const b = new Uint8Array(n + 32), v = new DataView(b.buffer);
  b.set(enc('SPC1')); v.setUint16(20, 1, true); b[26] = Math.log2(n); b[27] = 2; b.fill(40, 28, 28 + n);
  for (let i = -2; i <= 2; i++) b[28 + ((n - up + i + n) % n)] = 140;
  v.setUint32(n + 28, crc32(b.subarray(0, n + 28)), true); return b;
}
class FakeEsp implements SerialLike {
  readable: ReadableStream<Uint8Array> | null = null; writable: WritableStream<Uint8Array> | null = null; got: string[] = []; opened = 0;
  private c!: ReadableStreamDefaultController<Uint8Array>; private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly talks = true) {}
  getInfo() { return { usbVendorId: 0x303a, usbProductId: 0x4001 }; }
  async open() { this.opened++; this.readable = new ReadableStream({ start: c => { this.c = c; } }); this.writable = new WritableStream({ write: b => this.on(new TextDecoder().decode(b)) }); }
  async close() { clearInterval(this.timer); this.readable = null; }
  private out(b: Uint8Array) { for (let i = 0; i < b.length; i += 100) this.c.enqueue(b.slice(i, i + 100)); }
  private on(text: string) {
    if (!this.talks) return;
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; this.out(frame(256, 32).slice(0, 90)); this.out(enc(END)); return; }
    for (const l of text.split('\n').filter(Boolean)) {
      this.got.push(l);
      const w = l.split(' ');
      if (w[0] === 'SYNC') this.out(enc(`boot noise\r\n${l}\n`)); else if (l === 'INFO') this.out(enc('C5SDR 6 burst 16380\n'));
      else if (l === 'CAPS') this.out(enc('CAPS SPEC SPECN SPECCAPS UARTBAUD TUNEEXT GAIN HWAGC SERIALLEASE\n')); else if (l === 'TRANSPORT?') this.out(enc('TRANSPORT USB 0\n'));
      else if (l === 'RANGE?') this.out(enc('RANGE 100 6000 1\n')); else if (l === 'SPECINFO?') this.out(enc('SPECINFO {"continuous":false,"transports":["USB"],"profiles":[[20000000,2,256,1,1],[80000000,0,256,1,1]]}\n'));
      else if (w[0] === 'SPEC') { this.out(enc('SPEC 256 80000000 1 2442\n')); this.timer = setInterval(() => this.out(frame(256, 32)), 5); } else this.out(enc('OK\n'));
    }
  }
}
test('an ESP32 connects, shows its spectrum the right way round, and stops when asked', async () => {
  const p = new FakeEsp(), b = new EspBoard(p); await b.connect();
  assert.equal(b.chip, 'ESP32-C5'); assert.deepEqual(b.rates(), [20e6, 80e6]); assert.equal(b.canTune(5210), true); assert.equal(b.canTune(6100), false);
  let rows = 0, s: ReturnType<typeof strongest> = null;
  await b.watch(2442, 80e6, r => { rows++; s = strongest(r.db, 2442, 80e6); }, () => rows >= 3);
  assert.ok(Math.abs(s!.mhz - 2452) < 1, `carrier 10 MHz up, seen at ${s!.mhz}`);
  await b.watch(2437, 80e6, () => { rows++; }, () => rows >= 6);     // a second look: the stream was left clean
  await b.close();
  assert.deepEqual(p.got.filter(l => /FREQ|SPEC |RELEASE/.test(l)), ['FREQ 2442', 'SPEC 0 1 1 1 0 256', 'FREQ 2437', 'SPEC 0 1 1 1 0 256', 'RELEASE']);
});
test('a board without the firmware is told apart in plain words', async () => {
  await assert.rejects(new EspBoard(new FakeEsp(false)).connect(), /needs the ESP-SDR firmware/);
});
test('damaged frames are dropped, in any split', () => {
  const bad = frame(256, 32); bad[70] ^= 1;
  const all = Uint8Array.from([...enc('boot\r\n'), ...bad, ...frame(256, 32), ...frame(256, 5).slice(0, 65), ...enc(END)]);
  for (const step of [1, 13, 999]) {
    const f = new SpectrumFrames(256); let rows = 0, end = '';
    for (let i = 0; i < all.length; i += step) { const r = f.feed(all.subarray(i, i + step)); rows += r.rows.length; end ||= r.end ?? ''; }
    assert.equal(rows, 1); assert.match(end, /^SPECEND/); assert.ok(f.bad >= 2);
  }
});
test('a quiet band has no strongest signal; places have names', () => {
  assert.equal(strongest(new Float32Array(256).fill(-70), 2442, 80e6), null);
  const w = (mhz: number, wide = 18) => whatIs({ mhz, wide });
  assert.equal(w(2437), 'Wi-Fi channel 6'); assert.equal(w(5180), 'Wi-Fi channel 36'); assert.equal(w(5745), 'Wi-Fi channel 149'); assert.equal(w(2426, 2), '2426 MHz, a narrow signal');
  // a flat 18 MHz signal on channel 6, seen 80 and 20 MHz wide: its middle, not whichever spot is loudest
  for (const rate of [80e6, 20e6]) {
    const row = Float32Array.from({ length: 1024 }, (_, i) => Math.abs((i - 512) * rate / 1024e6 + 2440 - 2437 - (rate === 20e6 ? 3 : 0)) < 9 ? -30 + (i * 7 % 5) : -70 + (i * 3 % 4));
    assert.equal(whatIs(strongest(row, rate === 20e6 ? 2437 : 2440, rate)!), 'Wi-Fi channel 6');
  }
});
