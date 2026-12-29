import test from 'node:test'; import assert from 'node:assert/strict';
import { decodePlug, encodePlug } from '../src/dm32/plug-io.js';
import { problems, newChannel, removeChannel, removeContact, removeList, setMode, freqText, parseFreq, parseTone, channelsCsv, readChannelsCsv, type Channel, type Plug } from '../src/dm32/plug.js';
import { codeplugOf, type Codeplug } from '../src/dm32/cps.js';
import { openData, stockData, stockProgram } from './lib/dm32.js';
import { crc32, same, u16, u32 } from '../src/dm32/bytes.js';

const FEATURES = 'FM,DMR,P25,P25_TRUNK,NXDN,YSF,M17,DSTAR,AM_RX,AUTO_DIGITAL'.split(',');
const from = (d: Uint8Array, f: 'original' | 'open') => codeplugOf({ at: 0, program: stockProgram(), data: [[0, d.subarray(0, 0xc9000)], [0x700000, d.subarray(0x700000, 0x7af000)]] }, f)!;
const stock = (d = stockData()) => from(d, 'original'), open = (d = openData()) => from(d, 'open');
const plug = (c: Codeplug) => decodePlug(c, FEATURES);
/** Where two codeplugs differ. */
const diff = (a: Codeplug, b: Codeplug) => { const o: number[] = []; for (let i = 0; i < a.bytes.length; i++) if (a.bytes[i] !== b.bytes[i]) o.push(i); return o; };
const within = (xs: number[], a: number, b: number) => xs.every(x => x >= a && x < b);
const ascii = (s: string) => [...new TextEncoder().encode(s)];
/** A channel without what a CSV leaves out: its place, its note, and a squelch only FM uses. */
const bare = ({ id: _i, note: _n, squelch, ...c }: Channel) => ({ ...c, squelch: c.mode === 'fm' ? squelch : 0 });
/** The settings area's records, read here on their own. */
function area(c: Codeplug): Map<number, Uint8Array> {
  const b = c.bytes.subarray(0xe000, 0xf000), n = u16(b, 6), d = b.subarray(b[5], b[5] + n), m = new Map<number, Uint8Array>();
  assert.equal(String.fromCharCode(...b.subarray(0, 4)), 'RFKV'); assert.equal(crc32(d), u32(b, 8));
  for (let o = 0; o < n;) { const l = u16(d, o + 2); assert.ok(!m.has(u16(d, o))); m.set(u16(d, o), d.slice(o + 4, o + 4 + l)); o += 4 + l; } return m;
}

test('both firmwares\u2019 channels, zones, contacts and lists read as they were laid down', () => {
  const s = plug(stock()), o = plug(open());
  assert.deepEqual(s.channels.map(c => [c.name, c.rx, c.tx, c.mode, c.power, c.wide, c.txTone]), [['Repeater', 443_100_000, 448_100_000, 'fm', 2, true, '103.5'], ['Local DMR', 441_000_000, 446_000_000, 'dmr', 1, false, '']]);
  assert.deepEqual(o.channels.map(c => [c.name, c.rx, c.tx, c.mode, c.power, c.wide, c.txTone]), [['Repeater', 443_100_000, 448_100_000, 'fm', 9, true, '103.5'], ['Local DMR', 441_000_000, 446_000_000, 'dmr', 0, false, ''], ['City P25', 460_100_000, 465_100_000, 'p25', 0, false, '']]);
  for (const p of [s, o]) {
    const d = p.channels[1]; assert.deepEqual([d.cc, d.slot, d.contact, d.list], [3, 2, p === s ? 2 : 1, 1]);
    assert.deepEqual(p.contacts.map(c => [c.name, c.dmr, c.type]), [['World', 91, 'group'], ['A friend', 3101234, 'private']]);
    assert.deepEqual(p.zones.map(z => [z.name, z.channels]), [['Home', p === s ? [1, 2] : [1, 2, 3]]]);
    assert.deepEqual(p.lists.map(l => [l.name, l.ids]), [['Talk', [91]]]);
    assert.equal(p.settings['boot1'], 'HELLO'); assert.equal(p.settings['boot2'], 'THERE');
  }
  assert.equal(s.settings['id'], 12345); assert.equal(o.settings['id'], 3101111); assert.equal(s.settings['timeout'], 9); assert.equal(o.settings['splash'], 4);
  assert.deepEqual(o.channels[2].params, { squelch: 1, rxNac: 0x123, txNac: 0x123 }); assert.equal(o.channels[2].rxOnly, false);
  assert.match(o.channels[1].note, /key/i);
});
test('a codeplug nobody edited is written back byte for byte', () => { for (const c of [stock(), open()]) assert.deepEqual(diff(encodePlug(c, plug(c), FEATURES), c), []); });
test('an edit touches its own fields and leaves the bytes nobody knows', () => {
  for (const [c, rec] of [[stock(), 0x5010], [open(), 0x3790]] as [Codeplug, number][]) {
    const p = plug(c); p.channels[0].rx = 443_250_000; p.channels[0].wide = false; p.channels[0].txTone = 'D023I';
    const n = encodePlug(c, p, FEATURES), d = diff(n, c); assert.ok(d.length && within(d, rec, rec + 56), String(d));
    const q = plug(n).channels[0]; assert.deepEqual([q.rx, q.wide, q.txTone, q.power], [443_250_000, false, 'D023I', p.channels[0].power]); assert.equal(n.bytes[rec + (rec === 0x5010 ? 0x2d : 0x35)], rec === 0x5010 ? 0x5a : 0x77);
  }
});
test('on the original firmware the channels stay without a gap, and all that names them follows', () => {
  const c = stock(), p = plug(c); p.channels.push({ ...newChannel(p), name: 'Third', rx: 446_000_000, tx: 446_000_000 }); p.zones[0].channels.push(p.channels[2].id);
  const n = encodePlug(c, p, FEATURES), q = plug(n); assert.deepEqual(q.channels.map(x => x.name), ['Repeater', 'Local DMR', 'Third']); assert.deepEqual(q.zones[0].channels, [1, 2, 3]); assert.equal(u16(n.bytes, 0x5000), 3);
  assert.ok(problems(q).some(x => /scan list/i.test(x.why)) === false);
  const d = plug(n); removeChannel(d, d.channels[0].id); const m = encodePlug(n, d, FEATURES), r = plug(m);
  assert.deepEqual(r.channels.map(x => [x.name, x.contact]), [['Local DMR', 2], ['Third', 0]]); assert.deepEqual(r.zones[0].channels, [1, 2]); assert.equal(u16(m.bytes, 0x5000), 2);
  assert.equal(m.bytes[0xe001 + 0x0b], 0, 'the scan list lost its only channel'); assert.ok(m.bytes.subarray(0x5010 + 96, 0x5010 + 144).every(x => x === 0xff));
});
test('the original firmware\u2019s contact index is made again when contacts change', () => {
  const c = stock(), p = plug(c); p.contacts.push({ id: 3, name: 'Kansas', dmr: 3120, type: 'group' }); const n = encodePlug(c, p, FEATURES), ix = n.bytes.subarray(0xa000, 0xafff);
  assert.deepEqual([u16(ix, 0), u16(ix, 2), u16(ix, 4)], [3, 2, 1]); assert.equal(ix[0x10], 0xf8);
  assert.deepEqual([0, 2, 4].map(i => u16(ix, 0x100 + i)), [0x4001, 0x3002, 0x4003]); assert.deepEqual([0, 2, 4, 6].map(i => u16(ix, 0x740 + i)), [0x4001, 0x4003, 0x3002, 0xffff]);   // by ID
  const d = plug(n); removeContact(d, 1); const m = plug(encodePlug(n, d, FEATURES)); assert.deepEqual(m.contacts.map(x => x.name), ['A friend', 'Kansas']); assert.equal(m.channels[1].contact, 1);
  const h = stockData(); h.fill(0xff, 0xb000, 0xb018); h[0xa000] = 1; h[0xa002] = 0; h[0xa010] = 0xfd; const hole = stock(h), hp = plug(hole); assert.deepEqual(hp.contacts.map(x => x.id), [2]); hp.channels[0].name = 'Other'; const hn = encodePlug(hole, hp, FEATURES); assert.equal(plug(hn).channels[1].contact, 2, 'a gap the radio left is not closed by an edit elsewhere');
  hp.contacts[0].name = 'Moved'; assert.equal(plug(encodePlug(hole, hp, FEATURES)).channels[1].contact, 1);
  removeList(d, 1); const e = encodePlug(n, d, FEATURES); assert.equal(e.bytes[0xc000], 0); assert.equal(plug(e).channels[1].list, 0);
});
test('a channel made P25, NXDN, Fusion, M17 or D-STAR is stored as RadioFoundry\u2019s tag over a receive-only stand-in', () => {
  const c = open(), p = plug(c), k = p.channels[0]; setMode(p, k, 'nxdn'); Object.assign(k.params, { rate: 4800, rxRan: 5, txRan: 7 }); k.name = 'Works';
  const n = encodePlug(c, p, FEATURES), t = area(n).get(0x400)!, r = n.bytes.subarray(0x3790, 0x3790 + 56);
  let h = 0x811c9dc5; for (const x of [...ascii('Works'), ...new Array(11).fill(0)]) h = Math.imul(h ^ x, 0x01000193) >>> 0;
  assert.deepEqual([...t], [4, 0xff, (h ^ (h >>> 16)) & 255, ((h ^ (h >>> 16)) >> 8) & 255, 1, 4, 5, 0x87, 0, 0]); assert.equal(r[0x18], 1); assert.ok(r[0x33] & 4);
  for (const [mode, params] of [['ysf', { data: 2, narrow: true, rxDgid: 1, txDgid: 2, dest: 'W0ABC' }], ['m17', { can: 3, dest: 'ALL' }], ['dstar', { ur: 'CQCQCQ', rpt1: 'W0ABC  B', rpt2: 'W0ABC  G' }], ['am', {}], ['auto', {}]] as [string, Record<string, number>][]) {
    const q = plug(n); setMode(q, q.channels[0], mode); Object.assign(q.channels[0].params, params); const back = plug(encodePlug(n, q, FEATURES)).channels[0];
    assert.equal(back.mode, mode); assert.deepEqual(back.params, params); assert.equal(back.rxOnly, mode === 'am' || mode === 'auto');
  }
  const b = plug(n); setMode(b, b.channels[0], 'fm'); const f = encodePlug(n, b, FEATURES); assert.equal(area(f).has(0x400), false); assert.equal(plug(f).channels[0].mode, 'fm'); assert.equal(plug(f).channels[0].rxOnly, false);
});
test('a rename keeps the tag alive, and a removed channel takes its records with it', () => {
  const c = open(), p = plug(c); p.channels[2].name = 'Metro P25'; const n = encodePlug(c, p, FEATURES); assert.equal(plug(n).channels[2].mode, 'p25'); assert.equal(plug(n).channels[2].params.rxNac, 0x123);
  const d = plug(n); removeChannel(d, 3); const m = encodePlug(n, d, FEATURES); assert.equal(area(m).has(0x402), false); assert.equal(m.bytes[0x3780], 3); assert.deepEqual(plug(m).zones[0].channels, [1, 2]);
});
test('trunked channels and the radio\u2019s own keys stay as the radio has them', () => {
  const d = openData(), c = open(d), p = plug(c), before = area(c).get(0x1900)!; p.channels[1].name = 'Renamed'; p.contacts[0].name = 'Worldwide'; p.settings['callEnd'] = 1;
  const n = encodePlug(c, p, FEATURES); assert.ok(same(area(n).get(0x1900)!, before)); assert.deepEqual([...n.bytes.subarray(0x37c8 + 0x34, 0x37c8 + 0x37)], [0xa5, 0x5a, 9]); assert.deepEqual([...area(n).get(3)!], [1]);
  const gone = plug(n); setMode(gone, gone.channels[1], 'fm'); assert.deepEqual([...encodePlug(n, gone, FEATURES).bytes.subarray(0x37c8 + 0x34, 0x37c8 + 0x37)], [0, 0, 0]);
  assert.ok(!JSON.stringify(plug(c)).includes(Buffer.from(before.subarray(5)).toString('hex')) && !('keys' in plug(c)));
  const t = open(); const kv = t.bytes.subarray(0xe000, 0xf000), at = 16 + 5 + 4; assert.equal(kv[at], 2); kv[at] = 3; const len = u16(kv, 6), crc = crc32(kv.subarray(16, 16 + len)); kv.set([crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, crc >>> 24], 8);
  const q = plug(t); assert.equal(q.channels[2].fixed, true); q.channels[0].name = 'Other'; assert.equal(area(encodePlug(t, q, FEATURES)).get(0x402)![0], 3);
});
test('settings of both firmwares go back where they came from', () => {
  const s = stock(), p = plug(s); Object.assign(p.settings, { boot1: 'GOOD DAY', brightness: 5, timeout: 0, keyTone: 0 }); const n = encodePlug(s, p, FEATURES), d = diff(n, s);
  assert.ok(within(d, 0x3000, 0x3fff)); assert.deepEqual([n.bytes[0x3030], n.bytes[0x30a0], n.bytes[0x3020]], [5, 0, 0x01]); assert.equal(plug(n).settings['boot1'], 'GOOD DAY');
  const o = open(), q = plug(o); Object.assign(q.settings, { boot2: 'KANSAS', id: 3155555, name: 'JOB', splash: -1, 'p25.unit': 4242 }); const m = encodePlug(o, q, FEATURES), r = plug(m);
  assert.deepEqual([r.settings['boot2'], r.settings['id'], r.settings['name'], r.settings['splash'], r.settings['p25.unit']], ['KANSAS', 3155555, 'JOB', -1, 4242]); assert.equal(area(m).has(13), false); assert.deepEqual([...area(m).get(0xa02)!], [0x92, 0x10, 0, 0]);
});
test('what a radio can\u2019t hold is told before anything is written', () => {
  const bad = (f: (p: Plug) => void, c = open()): string => { const p = plug(c); f(p); return problems(p).map(x => x.why).join('\n'); };
  assert.equal(bad(() => undefined), ''); assert.equal(bad(() => undefined, stock()), '');
  assert.match(bad(p => { p.channels[0].name = ''; }), /name/); assert.match(bad(p => { p.channels[0].name = 'x'.repeat(17); }), /16/); assert.match(bad(p => { p.channels[0].rx = 2e9; }), /MHz/);
  assert.match(bad(p => { p.channels[0].rxTone = '12'; }), /tone/); assert.match(bad(p => { p.contacts[0].dmr = 0; }), /ID/); assert.match(bad(p => { p.lists[0].ids = [4000]; }), /4000/);
  assert.match(bad(p => { p.channels[2].params.txNac = 0xf7e; }), /NAC/); assert.match(bad(p => { p.zones[0].name = 'Caf\u00e9 \u{1f600}'; }), /character/);
  assert.match(bad(p => { while (p.channels.length < 170) p.channels.push({ ...newChannel(p), name: 'n' }); }, stock()), /169/);   // two pages of channels are there: 84 + 85
  assert.throws(() => { const c = open(), p = plug(c); p.channels[0].name = ''; encodePlug(c, p, FEATURES); }, /name/);
});
test('a radio is offered only the modes it reports', () => {
  assert.deepEqual(decodePlug(open(), ['P25', 'YSF']).caps.modes.map(m => m.id), ['fm', 'dmr', 'p25', 'ysf']); assert.deepEqual(plug(stock()).caps.modes.map(m => m.id), ['fm', 'dmr']);
  assert.equal(decodePlug(open(), []).channels[2].mode, 'p25', 'one it already holds is still shown');
});
test('frequencies and tones are read as people write them', () => {
  assert.deepEqual([parseFreq('446.00625'), parseFreq('446006250'), parseFreq('abc'), parseFreq('')], [446_006_250, 446_006_250, null, null]); assert.equal(freqText(446_006_250), '446.00625'); assert.equal(freqText(443_100_000), '443.100');
  assert.deepEqual(['', 'none', '88.5', 'd23', 'D754i', '1', 'D888'].map(parseTone), ['', '', '88.5', 'D023N', 'D754I', null, null]);
});
test('channels go out as CSV and come back, without any key', () => {
  const o = plug(open()), csv = channelsCsv(o); assert.ok(csv.startsWith('Name,RX (MHz),TX (MHz),Mode')); assert.ok(!/key|aes/i.test(csv));
  const p = plug(open()); p.channels = []; p.zones = []; const got = readChannelsCsv(p, csv); assert.deepEqual(got.skipped, []); assert.equal(got.added, 3);
  assert.deepEqual(p.channels.map(bare), o.channels.map(bare)); assert.deepEqual(p.zones.map(z => [z.name, z.channels.length]), [['Home', 3]]);
  // onto the other firmware: what it can't hold is left out and named
  const s = plug(stock()); const r = readChannelsCsv(s, csv.replace('Local DMR', '"Say ""hi"", you"')); assert.equal(r.added, 2); assert.match(r.skipped.join(), /City P25.*P25/); assert.equal(s.channels[3].name, 'Say "hi", you'); assert.equal(s.channels[2].power, 2);
  const c = readChannelsCsv(plug(stock()), 'name,frequency\nSimplex,146.52\nBroken,x'); assert.equal(c.added, 1); assert.match(c.skipped.join(), /Broken/); assert.throws(() => readChannelsCsv(plug(stock()), 'a,b\n1,2'), /RX/);
});
