// FORK: decoders and exports: cases that used to come out wrong (see docs/ROADMAP.md, "Bug hunt, December 2026").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdsbDecoder, type Aircraft } from '../src/dsp/adsb.js';
import { syndrome } from '../src/dsp/modes.js';
import { AprsDecoder, type AprsStation } from '../src/dsp/aprs.js';
import { parseMetar } from '../src/dsp/uat/fisb.js';
import { SAME_EVENTS } from '../src/dsp/same.js';
import { DmrDecoder } from '../src/dsp/ham/dmr.js';
import { aprsPosition } from '../src/aprs-text.js';
import { ax25ToTnc2 } from '../src/export/formats.js';
import { EventAdapter, type DecodeEvent } from '../src/export/event.js';
import { formatEvent, WS_FORMATS } from '../src/export/sinks.js';
import { MqttSink } from '../src/export/mqtt.js';
import { ax25Aprs } from '../src/tx-encoders.js';
import { ChatClient, ChatError } from '../src/chat.js';

// ---- ADS-B positions ----

const mod = (a: number, b: number) => ((a % b) + b) % b;
/** Longitude zones at a latitude (1090-WP-9-14, A.1.7.2 d). */
const NL = (lat: number) => Math.abs(lat) >= 87 ? 1 : Math.floor(2 * Math.PI / Math.acos(1 - (1 - Math.cos(Math.PI / 30)) / Math.cos(Math.PI / 180 * Math.abs(lat)) ** 2));
function cpr(lat: number, lon: number, odd: 0 | 1): [number, number] {
  const dLat = 360 / (60 - odd), yz = Math.floor(2 ** 17 * mod(lat, dLat) / dLat + 0.5);
  const rlat = dLat * (yz / 2 ** 17 + Math.floor(lat / dLat)), dLon = 360 / Math.max(1, NL(rlat) - odd);
  return [yz & 0x1ffff, Math.floor(2 ** 17 * mod(lon, dLon) / dLon + 0.5) & 0x1ffff];
}
/** An airborne position frame: type code, altitude in feet, place. */
function posFrame(icao: number, tc: number, ft: number, lat: number, lon: number, odd: 0 | 1): Uint8Array {
  const [yz, xz] = cpr(lat, lon, odd), n = (ft + 1000) / 25, alt = ((n >> 4) << 5) | 0x10 | (n & 15);
  const f = Uint8Array.from([0x8d, icao >> 16, (icao >> 8) & 255, icao & 255, tc << 3, alt >> 4, ((alt & 15) << 4) | (odd << 2) | (yz >> 15), (yz >> 7) & 255, ((yz & 127) << 1) | (xz >> 16), (xz >> 8) & 255, xz & 255, 0, 0, 0]);
  const s = syndrome(f, 112); f[11] = s >> 16; f[12] = (s >> 8) & 255; f[13] = s & 255; return f;
}
function rig(ref: { lat: number; lon: number } | null = null) {
  let list: Aircraft[] = [];
  const d = new AdsbDecoder(m => { if (m.type === 'aircraft') list = m.list as Aircraft[]; }); d.ref = ref;
  return { d, hear(...frames: Uint8Array[]): Aircraft[] {
    const s: number[] = Array(800).fill(0);
    for (const f of frames) {
      for (let i = 0; i < 16; i++) s.push([0, 2, 7, 9].includes(i) ? 100 : 0, 0);
      for (let k = 0; k < 112; k++) { const b = (f[k >> 3] >> (7 - (k & 7))) & 1; s.push(b ? 100 : 0, 0, b ? 0 : 100, 0); }
      for (let i = 0; i < 600; i++) s.push(0);
    }
    (d as unknown as { lastPublish: number }).lastPublish = 0;
    d.onIq(Int8Array.from(s)); return list;
  } };
}
const near = (a: Aircraft | undefined, lat: number, lon: number) => assert.ok(a?.lat !== undefined && Math.abs(a.lat - lat) < 0.01 && Math.abs(a.lon! - lon) < 0.01, `${a?.lat}, ${a?.lon}`);
const ICT: [number, number] = [37.65, -97.43];

test('ADS-B: a saved position from another part of the country does not move the aircraft', () => {
  const { hear } = rig({ lat: 43.4, lon: -97.4 });   // one latitude zone north of where the aircraft is
  const [la, lo] = ICT;
  near(hear(posFrame(0xa00001, 11, 9000, la, lo, 0), posFrame(0xa00001, 11, 9000, la, lo, 0), posFrame(0xa00001, 11, 9000, la, lo, 1))[0], la, lo);
  near(hear(posFrame(0xa00001, 11, 9000, la + 0.01, lo, 0))[0], la + 0.01, lo);
  // and once pairs have shown it wrong, a lone frame from the next aircraft waits for its own pair instead of using it
  const b = hear(posFrame(0xa00002, 11, 5000, la, lo + 0.3, 0), posFrame(0xa00002, 11, 5000, la, lo + 0.3, 0)).find(a => a.icao === 'a00002');
  assert.equal(b?.lat, undefined);
  near(hear(posFrame(0xa00002, 11, 5000, la, lo + 0.3, 1)).find(a => a.icao === 'a00002'), la, lo + 0.3);
});
test('ADS-B: with the right saved position one frame is still enough', () => {
  const { hear } = rig({ lat: 37.7, lon: -97.3 }), f = posFrame(0xa00003, 11, 9000, ICT[0], ICT[1], 1);
  near(hear(f, f)[0], ...ICT);
});
test('ADS-B: an aircraft already placed is followed on even frames alone, with no saved position', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const { hear } = rig(), [la, lo] = ICT;
  near(hear(posFrame(0xa00004, 11, 9000, la, lo, 0), posFrame(0xa00004, 11, 9000, la, lo, 0), posFrame(0xa00004, 11, 9000, la, lo, 1))[0], la, lo);
  t.mock.timers.tick(30_000);                           // the odd frame is too old to pair
  near(hear(posFrame(0xa00004, 11, 9000, la + 0.06, lo, 0))[0], la + 0.06, lo);
});
test('ADS-B: GNSS height never replaces a pressure altitude, and stands in when there is none', () => {
  const { hear } = rig(), [la, lo] = ICT;
  assert.equal(hear(posFrame(0xa00005, 21, 9600, la, lo, 0), posFrame(0xa00005, 21, 9600, la, lo, 0))[0].alt, 9600);
  assert.equal(hear(posFrame(0xa00005, 21, 9650, la, lo, 1))[0].alt, 9650);
  assert.equal(hear(posFrame(0xa00005, 11, 9000, la, lo, 0))[0].alt, 9000);
  assert.equal(hear(posFrame(0xa00005, 21, 9700, la, lo, 1))[0].alt, 9000);
});

// ---- weather ----

test('METAR: visibility in whole miles, fractions and both', () => {
  const vis = (s: string) => { const m = parseMetar(`METAR KICT 241753Z 18012G20KT ${s} OVC005 08/06 A2992`)!; return [m.visSm, m.category]; };
  assert.deepEqual(vis('10SM'), [10, 'IFR']); assert.equal(vis('1 1/2SM')[0], 1.5); assert.equal(vis('2 1/4SM')[0], 2.25);
  assert.deepEqual(vis('1/2SM'), [0.5, 'LIFR']); assert.deepEqual(vis('M1/4SM'), [0.25, 'LIFR']); assert.equal(vis('1/16SM')[0], 0.0625); assert.equal(vis('P6SM')[0], 6);
  assert.equal(parseMetar('METAR KICT 241753Z 18012KT 1 1/2SM OVC020')!.windKt, 12);
  assert.equal(vis('////SM')[0], undefined);
});
test('SAME: the newer event codes have names', () => { for (const c of ['SQW', 'SSW', 'SSA', 'BLU', 'MEP', 'NIC', 'TXB', 'TXF', 'TXO', 'TXP']) assert.ok(SAME_EVENTS[c], c); });

// ---- APRS ----

const aprs = () => new AprsDecoder(() => {}) as unknown as { micE(s: AprsStation, dest: string, body: string): void; position(s: AprsStation, body: string, now: number): void };
/** The payload after the data type byte: 28 + degrees, minutes, hundredths, speed and course at rest, symbol. */
const MICE = String.fromCharCode(28 + 97, 28 + 25, 28 + 80, 28, 28, 28) + '>/';
const mice = (rest: string) => { const s = {} as AprsStation; aprs().micE(s, 'SWSYPP', MICE + rest); return s; };
test('Mic-E: radio type bytes and model suffixes are not part of the comment', () => {
  assert.equal(mice('`"4T}Hello there_%').comment, 'Hello there'); assert.equal(mice('`"4T}Hello there_%').alt, 61);   // the altitude example of APRS 1.0.1 ch. 10
  assert.equal(mice("'\"4T}Tracker 73|3").comment, 'Tracker 73');
  assert.equal(mice(']"4T}On the road=').comment, 'On the road'); assert.equal(mice(']"4T}On the road=').alt, 61);
  assert.equal(mice('>In the truck^').comment, 'In the truck');
  assert.equal(mice('`_ ').comment, undefined);
  assert.equal(mice('`1A2B').comment, undefined);        // the old telemetry
  assert.equal(mice('`1234 Main St_"').comment, '1234 Main St');
});
test('APRS weather: s is the wind only after c, else it is snow', () => {
  const wx = (b: string) => { const s = {} as AprsStation; aprs().position(s, `4903.50N/07201.75W_${b}`, 0); return s.wx!; };
  const a = wx('220/004g005t077s012'); assert.deepEqual([a.windDir, a.windMph, a.gustMph, a.tempF], [220, 4, 5, 77]);
  const b = wx('c180s009g015t040'); assert.deepEqual([b.windDir, b.windMph], [180, 9]);
  const c = wx('c...s...g...t040'); assert.deepEqual([c.windDir, c.windMph, c.tempF], [undefined, undefined, 40]);
});
test('APRS: a position report to send', () => {
  assert.equal(aprsPosition(49.0583333, -72.0291667), '!4903.50N/07201.75W-');
  assert.equal(aprsPosition(-0.99999, 9.99999), '!0100.00S/01000.00E-');
});
test('TNC2: a line break inside a frame cannot forge a second line', () => {
  const f = (info: string) => ax25ToTnc2(ax25Aprs('N0CALL-9', info).slice(0, -2));
  assert.equal(f('>hi\r'), 'N0CALL-9>APZMHM:>hi');
  assert.equal(f('>hi\r\nW1AW>APRS:!forged'), 'N0CALL-9>APZMHM:>hi  W1AW>APRS:!forged');
  assert.equal(f('`\x1c\x7f'), 'N0CALL-9>APZMHM:`\x1c\x7f');   // Mic-E's own bytes stay
});

// ---- DMR ----

test('DMR: the next radio on the slot is not given the last one\'s name', () => {
  const d = new DmrDecoder(() => {}) as unknown as { slots: { setLc(l: object): boolean; status(): { alias: string; src: number } }[] } & Record<string, unknown>;
  const ts = (Object.values(d).find(v => Array.isArray(v) && typeof (v[0] as { setLc?: unknown })?.setLc === 'function') as typeof d.slots)[0];
  const voice = (src: number) => ts.setLc({ flco: 0, fid: 0, opts: 0, dst: 91, src });
  const name = (s: string) => { const b = [...s].map(c => c.charCodeAt(0)); ts.setLc({ flco: 4, fid: 0, opts: 1 << 6, dst: b[0] << 16 | b[1] << 8 | b[2], src: b[3] << 16 | b[4] << 8 | b[5] }); };
  voice(1001); name('KD0ABC'); assert.equal(ts.status().alias, 'KD0ABC');
  voice(1001); assert.equal(ts.status().alias, 'KD0ABC');
  voice(2002); assert.equal(ts.status().alias, '');
});

// ---- exports ----

test('a recording being played is marked, and never sent where the mark has no place', () => {
  const [ev] = new EventAdapter().map({ type: 'modes', hex: '8da05629ea21485cbf3f8cadaeeb', ts: 1, sig: 9 }, { app: 'adsb', centerHz: 1_090_000_000, recorded: true });
  assert.equal(ev.recorded, true);
  for (const [f] of WS_FORMATS) assert.equal(formatEvent(f, ev).length, f === 'jsonl' ? 1 : 0, f);
  assert.equal(formatEvent('beast', { ...ev, recorded: undefined }).length, 1);
  const [live] = new EventAdapter().map({ type: 'packet', line: 'x' }, { app: 'adsb', centerHz: 0, recorded: false });
  assert.ok(!('recorded' in live));
});

class Broker {
  static all: Broker[] = []; readyState = 0; binaryType = ''; got: Uint8Array[] = []; closed = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror = null; onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  constructor() { Broker.all.push(this); }
  send(d: Uint8Array): void { this.got.push(d); }
  close(): void { this.closed++; this.readyState = 3; }
  accept(rc = 0): void { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: Uint8Array.from([0x20, 2, 0, rc]).buffer }); }
}
const OPTS = { url: 'ws://x', topic: 'm', user: '', pass: '', ha: true, clientId: 'c', keepAlive: 60 };
test('MQTT: a recording does not become a sensor\'s present state', () => {
  Broker.all = []; const s = new MqttSink(OPTS, Broker as never); Broker.all[0].accept();
  const ev: DecodeEvent = { t: '2026-12-24T00:00:00Z', app: 'devices', kind: 'device', data: { model: 'F007', id: 1, temperature_C: 20 } };
  s.handle({ ...ev, recorded: true }); assert.equal(s.sent, 1);
  s.handle(ev); assert.equal(s.sent, 4);                    // the event, its discovery and its state
  s.close();
});
test('MQTT: a busy broker is tried again, a refused password is not', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  for (const [rc, tries] of [[3, 2], [4, 1]]) {
    Broker.all = []; const s = new MqttSink(OPTS, Broker as never), b = Broker.all[0]; b.accept(rc); b.onclose?.();
    t.mock.timers.tick(1100); assert.equal(Broker.all.length, tries, `code ${rc}`); s.close();
  }
});
test('MQTT: a broker that stops answering is dropped and dialled again; one that answers is kept', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  Broker.all = []; const s = new MqttSink(OPTS, Broker as never), b = Broker.all[0]; b.accept();
  t.mock.timers.tick(30_000); b.onmessage?.({ data: Uint8Array.from([0xd0, 0]).buffer });
  t.mock.timers.tick(30_000); assert.equal(b.closed, 0);
  t.mock.timers.tick(30_000); assert.equal(b.closed, 1); assert.match(s.status(), /stopped answering/);
  t.mock.timers.tick(1000); assert.equal(Broker.all.length, 2);
  b.onclose?.(); t.mock.timers.tick(60_000); assert.equal(Broker.all.length, 2);   // the old socket's late close changes nothing
  s.close();
});

// ---- chat ----

test('chat: "too many requests" does not sign anyone out', async t => {
  const reply = (status: number, message: string) => t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: { message } }), { status }));
  const c = new ChatClient({ apiKey: 'k' } as never, null as never) as unknown as { post(u: string, b: unknown): Promise<unknown> };
  const kind = async (status: number, message: string) => { reply(status, message); try { await c.post('https://x', {}); } catch (e) { return (e as ChatError).kind; } return ''; };
  assert.equal(await kind(429, ''), 'net'); assert.equal(await kind(400, 'TOO_MANY_ATTEMPTS_TRY_LATER'), 'net');
  assert.equal(await kind(400, 'TOKEN_EXPIRED'), 'auth'); assert.equal(await kind(503, ''), 'net');
});
