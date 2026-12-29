// FORK: NXDN Type-C sites that name frequencies instead of channel numbers (direct frequency assignment): a grant is on
// its frequency at once, on the base and step the site announces; sites with channel numbers stay as they were.
// Messages built from the published layouts (a control channel's 18 octets); no recording of such a site yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';

const u16 = (v: number) => [v >> 8, v & 255], fill = (o: number[]) => Uint8Array.from([...o, ...new Array(18).fill(0)].slice(0, 18));
/** Location ID: regional, system 1234, a site. */
const loc = (site: number) => { const v = ((2 << 22) | (1234 << 8) | site) >>> 0; return [v >> 16, (v >> 8) & 255, v & 255]; };
/** SITE_INFO: octet 11 is DFA (80), the step (60) and the base (1C); octets 15 to 17 the adjacent sites and two channel numbers. */
const siteInfo = (access: number, ch = 0) => fill([0x18, ...loc(1), 0, 0, 0, 0, 0, 0, 0, access, 0, 0, 1, 0x10 | (ch >> 6), (ch & 63) << 2, 0]);
const DFA = (step: number, base: number) => 0x80 | (step << 5) | (base << 2);
/** VCALL_ASSGN, conference call: with a 16-bit outbound number, or a 10-bit channel. */
const assign = (n: number, dfa: boolean, tg = 300, src = 77) => fill([0x04, 0, 0x20, ...u16(src), ...u16(tg), ...(dfa ? [0, ...u16(n), ...u16(n + 4000)] : u16(n))]);
const run = (cc: number, ...msgs: Uint8Array[]) => { const f = new FleetProcessor(null); f.now = () => 1_000_000; for (const m of msgs) f.feedNxdnCac(cc, m); return f.snapshot(); };

test('a grant with a direct frequency is on it at once', () => {
  // the firmware's own test values: step 1.25 kHz, base 400 MHz, number 40000
  const s = run(450_500_000, siteInfo(DFA(2, 3)), assign(40_000, true));
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].hz, 450_000_000); assert.equal(s.calls[0].tg, 300); assert.equal(s.calls[0].src, 77); assert.equal(s.calls[0].chDerived, false);
  assert.equal(s.calls[0].lpcn, -1, 'no channel number to show');
});

test('every base and step', () => {
  const at = (cc: number, step: number, base: number, n: number) => run(cc, siteInfo(DFA(step, base)), assign(n, true)).calls[0]?.hz;
  assert.equal(at(155e6, 2, 1, 44_000), 155_000_000);
  assert.equal(at(340e6, 3, 2, 4_000), 342_500_000);
  // the sources differ on base 4 (450 or 750 MHz): the control channel's own band says which
  assert.equal(at(460e6, 2, 4, 8_000), 460_000_000);
  assert.equal(at(855e6, 3, 4, 33_600), 855_000_000);
  // a base or a step nobody has published gives no frequency, and a call that says so
  assert.equal(at(460e6, 2, 5, 8_000), 0); assert.equal(at(460e6, 1, 3, 8_000), 0);
});

test('a site with channel numbers is read as before', () => {
  const s = run(451_000_000, siteInfo(0, 100), siteInfo(0, 100), assign(100, false));
  assert.equal(s.calls[0].hz, 451_000_000); assert.equal(s.calls[0].lpcn, 100);
  assert.deepEqual(s.systems[0].sites[0].lcns.map(x => x.lcn), [100]);
});

test('a direct-frequency site learns no channel numbers, and says what it is', () => {
  const s = run(450_500_000, siteInfo(DFA(2, 3), 100), siteInfo(DFA(2, 3), 100), assign(40_000, true)), st = s.systems[0].sites[0];
  assert.deepEqual(st.lcns, []); assert.match(st.time, /names frequencies/); assert.doesNotMatch(st.time, /control channel/);
});

test('its neighbor sites come with their frequencies, six octets each', () => {
  const adj = fill([0x1b, ...loc(2), 1 << 2, ...u16(40_400), ...loc(3), 2 << 2, ...u16(40_800)]);
  const s = run(450_500_000, siteInfo(DFA(2, 3)), adj);
  assert.deepEqual(s.systems[0].sites[0].neighbors.map(n => [n.label, n.hz]), [['site 2', 450_500_000], ['site 3', 451_000_000]]);
});

test('an assignment cut short before its frequency gives no call on a made-up one', () => {
  const s = run(450_500_000, siteInfo(DFA(2, 3)), assign(40_000, true).slice(0, 9));
  assert.ok(s.calls.every(c => c.hz === 0));
});
