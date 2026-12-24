// FORK: Flights: what the crew has selected (ADS-B type 29) and TCAS collision advisories (type 28 subtype 2, BDS 3,0, DF16).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AdsbDecoder, type Aircraft } from '../src/dsp/adsb.js';
import { Advisories, advisory, advisoryText, target, dialFt } from '../src/dsp/adsb-intent.js';
import { classifyNotable } from '../src/dsp/adsb-notable.js';
import { syndrome } from '../src/dsp/modes.js';

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(x => parseInt(x, 16)));
/** A frame heard on the air: the example of The 1090 Megahertz Riddle (J. Sun) and pyModeS's own test. */
const TSS = hex('8DA05629EA21485CBF3F8CADAEEB');

/** 7 bytes from [first bit, length, value] fields. */
function reg(fields: [number, number, number][]): Uint8Array {
  const r = new Uint8Array(7);
  for (const [at, n, v] of fields) for (let k = 0; k < n; k++) if (Math.floor(v / 2 ** (n - 1 - k)) & 1) r[(at - 1 + k) >> 3] |= 0x80 >> ((at - 1 + k) & 7);
  return r;
}
/** The 14 bits that say what to do, by their numbers. */
const ara = (...on: number[]): [number, number, number][] => on.map(k => [8 + k, 1, 1]);
const frame = (head: number[], body: Uint8Array, address: number): Uint8Array => { const f = Uint8Array.from([...head, ...body, 0, 0, 0]), s = syndrome(f, 112) ^ address; f[11] = s >> 16; f[12] = (s >> 8) & 255; f[13] = s & 255; return f; };
const es = (icao: number, body: Uint8Array) => frame([0x8d, icao >> 16, (icao >> 8) & 255, icao & 255], body, 0);
function hear(frames: Uint8Array[]): Aircraft[] {
  const s: number[] = Array(800).fill(0); let last: Aircraft[] = [];
  for (const f of frames) {
    for (let i = 0; i < 16; i++) s.push([0, 2, 7, 9].includes(i) ? 100 : 0, 0);
    for (let k = 0; k < 112; k++) { const b = (f[k >> 3] >> (7 - (k & 7))) & 1; s.push(b ? 100 : 0, 0, b ? 0 : 100, 0); }
    for (let i = 0; i < 600; i++) s.push(0);
  }
  new AdsbDecoder(m => { if (m.type === 'aircraft') last = m.list as Aircraft[]; }).onIq(Int8Array.from(s));
  return last;
}

test('type 29: a real frame gives the values published for it', () => {
  const t = target(TSS.subarray(4, 11))!;
  assert.deepEqual([t.selAlt, t.fms, t.qnh, t.tcas], [16_992, false, 1012.8, true]);
  assert.equal(t.selHdg!.toFixed(1), '66.8'); assert.deepEqual(t.modes, ['autopilot', 'VNAV', 'LNAV']);
  const a = hear([TSS, TSS])[0];
  assert.deepEqual([a.icao, a.selAlt, a.qnh, Math.round(a.selHdg!), a.apModes], ['a05629', 16_992, 1012.8, 67, ['autopilot', 'VNAV', 'LNAV']]);
});

test('type 29: fields not sent are left out, the older layout is not guessed at', () => {
  assert.deepEqual(target(reg([[1, 5, 29], [6, 2, 1]])), { tcas: false });
  assert.equal(target(reg([[1, 5, 29], [6, 2, 0], [10, 11, 500]])), null);
  assert.equal(target(reg([[1, 5, 29], [6, 2, 1], [30, 1, 1], [31, 9, 384]]))!.selHdg, 270);
});

test('advisories: what the crew is told, and about whom', () => {
  const says = (...f: [number, number, number][]) => { const a = advisory(reg(f)); return a && advisoryText(a); };
  assert.equal(says(...ara(1, 2, 7)), 'TCAS CLIMB');
  assert.equal(says(...ara(1, 2, 3, 7), [29, 2, 1], [31, 24, 0xabc123]), 'TCAS DESCEND · other aircraft ABC123');
  assert.equal(says(...ara(1, 2, 3, 4, 7)), 'TCAS INCREASE DESCEND');
  assert.equal(says(...ara(1, 2, 5, 6, 7)), 'TCAS CROSSING CLIMB NOW (REVERSED)');
  assert.equal(says(...ara(1, 2)), 'TCAS LIMIT DESCENT'); assert.equal(says(...ara(1, 3)), 'TCAS PREVENTIVE: LIMIT CLIMB');
  assert.equal(says(...ara(1, 2, 7), [27, 1, 1], [29, 2, 2], [44, 7, 26], [51, 6, 16]), 'TCAS CLIMB · other aircraft 2.5 nmi off, 93° from its nose · clear of conflict');
  assert.equal(says(...ara(3, 4), [28, 1, 1]), 'TCAS CLIMB, LIMIT CLIMB · several aircraft');
});

test('advisories: an empty message, and bits that fit no advisory, are none', () => {
  assert.equal(advisory(new Uint8Array(7)), null);
  assert.equal(advisory(reg([[23, 4, 5]])), null);
  assert.equal(advisory(reg([...ara(1, 2, 7), [29, 2, 3]])), null);
  assert.equal(advisory(reg([...ara(1, 2, 7), [31, 26, 77]])), null);
  const one = new Advisories(), a = advisory(reg(ara(1, 2, 7)));
  assert.equal(one.heard('a', a, 0), undefined); assert.equal(one.heard('b', a, 500), undefined); assert.equal(one.heard('a', a, 11_000), undefined);
  assert.equal(one.heard('a', a, 12_000)!.ms, 12_000);
});

test('advisories end to end: by ADS-B, by Comm-B, by the coordination reply; once is not enough', () => {
  const id = 0xa05629, climb = ara(1, 2, 7), tc28 = es(id, reg([[1, 5, 28], [6, 3, 2], ...climb, [29, 2, 1], [31, 24, 0x4840d6]]));
  assert.equal(advisoryText(hear([TSS, TSS, tc28, tc28])[0].ra!), 'TCAS CLIMB · other aircraft 4840D6');
  assert.equal(hear([TSS, TSS, tc28])[0].ra, undefined);
  const df20 = frame([0xa0, 0, 0, 0], reg([[1, 8, 0x30], ...climb]), id), df16 = frame([0x80, 0, 0, 0], reg([[1, 8, 0x30], ...climb, [31, 26, 99]]), id);
  assert.equal(hear([TSS, TSS, df20, df20])[0].ra!.text, 'CLIMB'); assert.equal(hear([TSS, TSS, df16, df16])[0].ra!.text, 'CLIMB');
  const none = es(id, reg([[1, 5, 28], [6, 3, 2]])); assert.equal(hear([TSS, TSS, none, none])[0].ra, undefined);
  assert.equal(classifyNotable('a05629', 'DAL1', '1200', undefined, undefined), null);
});

test('selected altitude: shown as the crew dials it', () => {
  for (let ft = 0; ft <= 60_000; ft += 100) assert.equal(dialFt(Math.round(ft / 32) * 32), ft);
  assert.equal(dialFt(39_008), 39_000); assert.equal(dialFt(34_448), 34_448);   // 10 500 m
});
