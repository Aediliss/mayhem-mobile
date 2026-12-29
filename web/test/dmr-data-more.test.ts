/**
 * DMR data services read off the air beyond LIP, LRRP and TMS over a full IP header: compressed UDP/IP headers, ETSI IP
 * text, radio registration, UDT positions, zones shared by open DM-32 firmware, and the vendor alarm and radio check CSBKs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataHeader, dmrCrc32, dmrPduContent, DmrPduAssembler, type DmrPdu } from '../src/dsp/hamid/dmrpdu.js';
import { ZoneShareRx } from '../src/dsp/hamid/dmrzone.js';
import { csbkSignal } from '../src/dsp/hamid/dmrsignal.js';
import { DmrFramer } from '../src/dsp/dvtx/frames.js';
import { DvModulator, dvMode } from '../src/dsp/dvtx/modulator.js';
import { DmrDecoder } from '../src/dsp/ham/dmr.js';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';
import { crcCcitt } from '../src/dsp/fleet/codes.js';
import { gauss, rng } from './lib/iq.js';

const hex = (s: string) => Uint8Array.from(s.replace(/\s/g, '').match(/../g)!.map(x => parseInt(x, 16)));
const cat = (...p: ArrayLike<number>[]) => Uint8Array.from(p.flatMap(x => Array.from(x)));
/** A checked packet to a radio from 9996543, with a service access point. */
const pdu = (sap: number, data: Uint8Array, crcOk = true): DmrPdu => ({ hdr: dataHeader([0x02, sap << 4, 0, 0, 235, 0x98, 0x88, 0xff, 2, 0])!, data, bits: 8 * data.length, crcOk, size: 12 });
/** A UDP datagram in an IPv4 packet with a good header checksum. */
function ip(port: number, body: Uint8Array): Uint8Array {
  const n = 28 + body.length, h = [0x45, 0, n >> 8, n & 255, 0, 1, 0, 0, 64, 17, 0, 0, 12, 0x98, 0x88, 0xff, 12, 0, 0, 235];
  let s = 0; for (let i = 0; i < 20; i += 2) s += (h[i] << 8) | h[i + 1];
  while (s > 0xffff) s = (s & 0xffff) + (s >>> 16);
  s = ~s & 0xffff; h[10] = s >> 8; h[11] = s & 255;
  return cat(h, [port >> 8, port & 255, port >> 8, port & 255, (8 + body.length) >> 8, (8 + body.length) & 255, 0, 0], body);
}
const AHOJ = hex('000de0010195446100 68006f006a00');          // a text heard on the air ("ahoj"), from the firmware's tests

test('a text under a compressed UDP/IP header is read', () => {
  const x = dmrPduContent(pdu(3, cat([0, 1, 0, 98, 98], AHOJ)));
  assert.equal(x?.via, 'TMS'); assert.equal(x?.text, 'ahoj');
  // ports written out instead of the short codes
  const y = dmrPduContent(pdu(3, cat([0, 1, 0, 0, 0, 0x0f, 0xa7, 0x0f, 0xa7], AHOJ)));
  assert.equal(y?.text, 'ahoj');
  assert.equal(dmrPduContent(pdu(3, cat([0, 1, 0, 0x80 | 98, 98], AHOJ))), null, 'a reserved form is left alone');
  assert.equal(dmrPduContent(pdu(4, cat([0, 1, 0, 98, 98], AHOJ))), null, 'only where the header says it is compressed');
  assert.equal(dmrPduContent(pdu(3, cat([0, 1, 0, 98, 98], AHOJ), false)), null, 'nothing else checks it, so the message check must pass');
});

test('text over IP on the standard port is read', () => {
  const hi = hex('0048006900200077006f0072006c0064');
  assert.deepEqual([dmrPduContent(pdu(4, ip(5016, hi)))].map(x => [x?.kind, x?.via, x?.text])[0], ['text', 'IP TEXT', 'Hi world']);
  assert.equal(dmrPduContent(pdu(3, cat([0, 1, 0, 1, 1], hi)))?.text, 'Hi world');
  assert.equal(dmrPduContent(pdu(4, ip(5016, hex('fffe48006900'))))?.text, 'Hi', 'a byte order mark is honored');
  assert.equal(dmrPduContent(pdu(4, ip(5016, hi), false)), null);
});

test('a radio registering with its system is read', () => {
  const reg = dmrPduContent(pdu(4, ip(4005, hex('000cf0200739393936353433 0000'))));
  assert.deepEqual([reg?.kind, reg?.via, reg?.text], ['status', 'ARS', 'registering as 9996543']);
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('000131'))))?.text, 'signing off');
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('0002bf01'))))?.text, 'registration accepted, again in 30 min');
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('0002ff01'))))?.text, 'registration refused');
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('000134'))))?.text, 'asked to register again');
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('0005bf01')))), null, 'cut short');
  assert.equal(dmrPduContent(pdu(4, ip(4005, hex('00010f')))), null, 'not a control message');
});

test('a position sent as a unified data transport block is read', () => {
  const a = new DmrPduAssembler();
  a.header(hex('0005988f149888ff001aa761'));
  const p = a.block(hex('51886e13495171349c3b76a0'))!;
  assert.ok(p.crcOk);
  const x = dmrPduContent(p)!;
  assert.equal(x.via, 'UDT'); assert.ok(Math.abs(x.pos!.lat - 33.76872) < 1e-4 && Math.abs(x.pos!.lon + 84.38539) < 1e-4);
  assert.ok(Math.abs(x.speedKmh - 22.2) < 0.1);
  const noFix = { ...p, data: p.data.slice() }; noFix.data[0] &= ~0x10;
  assert.equal(dmrPduContent(noFix), null, 'the radio said its fix was no good');
});

// ------------------------------------------------------------------------------------------------ shared zones
const name = (s: string) => [s.length, ...[...s].map(c => c.charCodeAt(0))];
const u32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
/** A zone of three channels, and [more] plain ones after them. */
function record(more = 0): Uint8Array {
  const body = cat(u32(0xa1b2c3d4), [0, 3 + more, 1], name('Site Zone'),
    [0], [0, 0x0c, 0x1c], name('USA'),                                                              // group 3100
    [1 | 4 | 0xc0], u32(444012500), u32(5000000), [1 | 0x10, 1], name('Chan 01'),                   // DMR, repeater, color 1, slot 2
    [2 | 8 | 16 | 0x40], u32(146520000), [0x43, 0xe8], [0xc0, 19], name('Chan 02'),                 // FM, 100.0 Hz in, DCS 023 inverted out
    [1 | 32], u32(446000000), [3 | 0x20, 0], name('Chan 03'),
    ...Array.from({ length: more }, (_, i) => cat([0], u32(462562500 + 25000 * i), name(`More ${i}`))));
  return cat([1, (body.length + 3) >> 8, (body.length + 3) & 255], body);
}
const frag = (rec: Uint8Array, size: number, xfer = 9) => { const n = Math.ceil(rec.length / size); return Array.from({ length: n }, (_, i) => cat([1, 1, xfer, (i << 4) | n, (i * size) >> 8, (i * size) & 255], rec.subarray(i * size, (i + 1) * size))); };

test('a zone shared over the air is put together and listed', () => {
  const rec = record(), rx = new ZoneShareRx();
  const one = rx.push(frag(rec, 322)[0], 9996543, 0)!;
  assert.equal(one.name, 'Site Zone'); assert.equal(one.channels.length, 3);
  assert.deepEqual(one.lines, [
    'Chan 01 · 444.0125 MHz +5 MHz · DMR color 1 slot 2 · TG 3100 USA',
    'Chan 02 · 146.52 MHz · FM · hears 100.0 Hz · sends D023I',
    'Chan 03 · 446 MHz · DMR color 3 slot 1 direct · receive only',
  ]);
  // in pieces, out of order and with one repeated; another radio's pieces do not mix in
  const parts = frag(record(25), 128), got = [parts[1], parts[0], parts[1], ...parts.slice(2)];
  let z = null as ReturnType<ZoneShareRx['push']>;
  got.forEach((p, i) => { if (i < 2) assert.equal(rx.push(p, 77, 10 * i + 5), null); z = rx.push(p, 9996543, 10 * i) ?? z; if (i < got.length - 1) assert.equal(z, null); });
  assert.equal(z!.name, 'Site Zone'); assert.equal(z!.channels.length, 28); assert.equal(z!.lines[27], 'More 24 · 463.1625 MHz · FM narrow');
  const hurt = rec.slice(); hurt[8] = 4;
  assert.equal(new ZoneShareRx().push(frag(hurt, 322)[0], 1, 0), null, 'a record that does not add up is dropped whole');
  assert.equal(new ZoneShareRx().push(hex('02010911'), 1, 0), null);
  const x = dmrPduContent(pdu(4, ip(4100, frag(rec, 322)[0])))!;
  assert.equal(x.kind, 'zone'); assert.deepEqual(x.raw, frag(rec, 322)[0]);
});

// ------------------------------------------------------------------------------------------------ signaling
test('alarms, call alerts and radio checks are named, standard or Motorola', () => {
  assert.equal(csbkSignal(hex('a7100000 000c1c 9888ff'))?.text, 'EMERGENCY ALARM · TG 3100 ← 9996543');
  assert.equal(csbkSignal(hex('a7008000 0000eb 9888ff'))?.text, 'EMERGENCY ALARM · ID 235 ← 9996543');
  assert.equal(csbkSignal(hex('9f000000 0000eb 988ad0'))?.text, 'CALL ALERT · ID 235 ← 9997008');
  assert.equal(csbkSignal(hex('a4100080 0000eb 988ad0'))?.text, 'RADIO CHECK · ID 235 ← 9997008');
  assert.equal(csbkSignal(hex('a4100000 0000eb 988ad0'))?.text, 'RADIO CHECK ANSWERED · ID 235 → 9997008');
  assert.equal(csbkSignal(hex('be100000 0000eb 988ad0')), null, 'another vendor block is not one of these');
  assert.equal(csbkSignal(hex('a7680000 0000eb 988ad0')), null, 'nor another maker\'s');
  assert.equal(csbkSignal(hex('a7100000 000c1c 9888ff'))?.emergency, true);
});

// ------------------------------------------------------------------------------------------------ off the air
/** A packet and a signaling block as a radio sends them, off a discriminator at 48 kHz. */
function onAir(): { hz: Float32Array; on: Float32Array } {
  const f = new DmrFramer({ src: 9996543, dst: 235, group: false, code: 1, call: '', to: '', rpt1: '', rpt2: '', text: '', cipher: null }) as unknown as { data(dt: number, b: number[]): number[] };
  const crc = (b: number[], mask: number) => { const c = crcCcitt(b, 10) ^ (mask * 0x101); return [...b, c >> 8, c & 255]; };
  const body = [0, 1, 0, 98, 98, ...AHOJ, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 32), c = dmrCrc32(body, 32), whole = [...body, c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24];
  const alarm = f.data(3, crc([0xa7, 0x10, 0, 0, 0, 0x0c, 0x1c, 0x98, 0x88, 0xff], 0xa5));
  const l = [...alarm, ...alarm, ...alarm, ...f.data(6, crc([0x02, 0x30 | 12, 0, 0, 235, 0x98, 0x88, 0xff, 0x80 | 3, 0], 0xcc)), ...[0, 12, 24].flatMap(i => f.data(7, whole.slice(i, i + 12)))];
  return new DvModulator(dvMode('dmr')!).push([...new Array<number>(240).fill(NaN), ...l, ...new Array<number>(240).fill(NaN)]);
}
test('the HAM screen\'s receiver logs the alarm and the text', () => {
  const d = new DmrDecoder(), log: string[] = [], { hz } = onAir(); d.onLog = s => log.push(s);
  for (let a = 0; a + 960 <= hz.length; a += 960) d.push(Float32Array.from(hz.subarray(a, a + 960), v => 2 * Math.PI * v / 48_000), 960);
  assert.ok(log.some(l => l.includes('EMERGENCY ALARM · TG 3100 ← 9996543')), log.join('\n'));
  assert.ok(log.some(l => l.includes('TEXT "ahoj" · ID 235 ← 9996543')), log.join('\n'));
  assert.equal(d.status().slots.map(s => s.message).filter(Boolean).join(), 'text from 9996543: ahoj');
});
test('Dispatch logs them too, and marks the unit that raised the alarm', () => {
  const f = new FleetProcessor(null), { hz, on } = onAir(), g = gauss(rng(5)); let ms = 1_000_000, ph = 0; f.now = () => ms;
  for (let a = 0; a + 480 <= hz.length; a += 480) {
    const zi = new Float32Array(480), zq = new Float32Array(480);
    for (let i = 0; i < 480; i++) { ph += 2 * Math.PI * hz[a + i] / 48_000; zi[i] = on[a + i] * Math.cos(ph) + 0.02 * g(); zq[i] = on[a + i] * Math.sin(ph) + 0.02 * g(); }
    ms += 10; f.feedBaseband(446_000_000, 48_000, zi, zq, 480);
  }
  f.flush(); const s = f.snapshot(), log = f.log.map(l => l.text);
  assert.ok(log.some(t => t.includes('EMERGENCY ALARM')), 'log: ' + log.join('\n')); assert.ok(log.some(t => t.includes('"ahoj"')), log.join('\n'));
  const u = s.units.find(x => x.id === 9996543); assert.ok(u, 'the unit'); assert.ok(u.reports.some(r => r.kind === 'emergency alarm to TG 3100'), u.reports.map(r => r.kind).join());
});
