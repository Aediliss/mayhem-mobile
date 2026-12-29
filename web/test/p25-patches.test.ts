// FORK: Motorola patches (supergroups) on P25: the manufacturer's trunking blocks and Phase 2 MAC messages give the
// patch, its calls and its members, a followed talkgroup is heard on its supergroup, and a patch is forgotten when it is
// deleted or no longer announced. Messages built from the published layouts; no recording holds one yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';
import { parseTsbk } from '../src/dsp/fleet/tsbk.js';
import { crc12Fill } from './lib/p25.js';
import { PATCH_MS, patchText } from '../src/dsp/fleet/patches.js';
import { tgTiles } from '../src/dsp/fleet/view.js';

const CC = 851_012_500, VC = 852_000_000, NAC = 0x293;
const u16 = (v: number) => [v >> 8, v & 255], u24 = (v: number) => [v >> 16, (v >> 8) & 255, v & 255];
/** A trunking block: opcode, manufacturer, eight octets, and its CRC. */
const tsbk = (op: number, mfid: number, p: number[]) => crc12Fill([0x80 | op, mfid, ...p]);
/** The channel table: identifier 1, 12.5 kHz steps from 851 MHz (base / 5 Hz); and TDMA identifier 2, two slots. */
const iden = (id: number, tdma: boolean) => {
  const sp = 12_500 / 125, base = 851_000_000 / 5;
  const v = tdma ? (BigInt(id) << 60n) | (3n << 56n) | (BigInt(sp) << 32n) | BigInt(base) : (BigInt(id) << 60n) | (100n << 51n) | (BigInt(sp) << 32n) | BigInt(base);
  return tsbk(tdma ? 0x33 : 0x3d, 0, Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(56 - 8 * i)) & 255n)));
};
const CH = 0x1000 | 80, CH2 = 0x1000 | 90;            // 852.0 and 852.125 MHz
const SYS = 'P25 BEE00.123';
function fleet(hold = '') {
  const f = new FleetProcessor(null); let ms = 1_000_000; f.now = () => ms;
  f.setPrefs({ mute: [], hold: hold ? `${SYS}/${hold}` : '', prio: [], lock: null });
  const rx = (b: Uint8Array) => f.feedP25(CC, NAC, b);
  rx(tsbk(0x3b, 0, [0, 0xbe, 0xe0, 0x01, 0x23, ...u16(0x1000), 0])); rx(tsbk(0x3a, 0, [0, 0x01, 0x23, 1, 2, ...u16(0x1000), 0]));
  rx(iden(1, false)); rx(iden(2, true));
  return { f, rx, wait: (d: number) => { ms += d; }, call: (tg: number) => f.snapshot().calls.find(c => c.tg === tg) };
}
const ADD = tsbk(0x00, 0x90, [...u16(5001), ...u16(101), ...u16(102), ...u16(102)]);
const GRANT = tsbk(0x02, 0x90, [0, ...u16(CH), ...u16(5001), ...u24(7001)]);

test('a patch call is granted like any other call, and names the talkgroups patched into it', () => {
  const { rx, call } = fleet();
  rx(ADD); rx(GRANT);
  const c = call(5001);
  assert.ok(c, 'the supergroup call shows');
  assert.equal(c.hz, VC); assert.equal(c.src, 7001); assert.equal(c.sys, SYS); assert.deepEqual(c.patch, [101, 102]);
});

test('a grant update carries two supergroup calls; the same call twice, or an empty half, is one', () => {
  const { rx, f } = fleet();
  rx(tsbk(0x03, 0x90, [...u16(CH), ...u16(5001), ...u16(CH2), ...u16(5002)]));
  assert.deepEqual(f.snapshot().calls.map(c => [c.tg, c.hz]).sort(), [[5001, VC], [5002, VC + 125_000]]);
  const b = fleet();
  b.rx(tsbk(0x03, 0x90, [...u16(CH), ...u16(5001), ...u16(CH), ...u16(5001)])); b.rx(tsbk(0x03, 0x90, [...u16(CH), ...u16(5001), 0, 0, 0, 0]));
  assert.deepEqual(b.f.snapshot().calls.map(c => c.tg), [5001]);
});

test('following a talkgroup also hears the patch it is in, and no other patch', () => {
  const a = fleet('101'); a.rx(ADD); a.rx(GRANT);
  assert.equal(a.call(5001)!.muted, false);
  const b = fleet('300'); b.rx(ADD); b.rx(GRANT);
  assert.equal(b.call(5001)!.muted, true);
});

test('a patch announced after its call has started opens the call to the follower', () => {
  const { rx, call } = fleet('102');
  rx(GRANT); assert.equal(call(5001)!.muted, true);
  rx(ADD); assert.equal(call(5001)!.muted, false);
});

test('a priority talkgroup keeps its priority on its patch', () => {
  const { f, rx, call } = fleet();
  f.setPrefs({ mute: [], hold: '', prio: [`${SYS}/102`], lock: null });
  rx(ADD); rx(GRANT);
  assert.equal(call(5001)!.prio, true);
});

test('a muted patch stays muted', () => {
  const { f, rx, call } = fleet();
  f.setPrefs({ mute: [`${SYS}/5001`], hold: '', prio: [], lock: null });
  rx(ADD); rx(GRANT);
  assert.equal(call(5001)!.muted, true);
});

test('a deleted patch and one no longer announced are forgotten', () => {
  const a = fleet('101'); a.rx(ADD); a.rx(tsbk(0x01, 0x90, [...u16(5001), ...u16(5001), ...u16(5001), ...u16(5001)])); a.rx(GRANT);
  assert.deepEqual(a.call(5001)!.patch, []); assert.equal(a.call(5001)!.muted, true);
  // one member taken out leaves the others
  const m = fleet('101'); m.rx(ADD); m.rx(tsbk(0x01, 0x90, [...u16(5001), ...u16(101), ...u16(101), ...u16(101)])); m.rx(GRANT);
  assert.deepEqual(m.call(5001)!.patch, [102]);
  const b = fleet('101'); b.rx(ADD); b.wait(PATCH_MS + 1000); b.rx(GRANT);
  assert.deepEqual(b.call(5001)!.patch, []); assert.equal(b.call(5001)!.muted, true);
});

test('a talkgroup moved to another patch leaves the first', () => {
  const { rx, call } = fleet();
  rx(ADD); rx(tsbk(0x00, 0x90, [...u16(5002), ...u16(101), ...u16(101), ...u16(101)])); rx(GRANT);
  assert.deepEqual(call(5001)!.patch, [102]);
});

test('another manufacturer, a protected block and other Motorola opcodes make no patch and no call', () => {
  const { rx, f } = fleet();
  rx(tsbk(0x02, 0xa4, [0, ...u16(CH), ...u16(5001), ...u24(7001)]));
  rx(crc12Fill([0x40 | 0x02, 0x90, 0, ...u16(CH), ...u16(5001), ...u24(7001)]));
  rx(tsbk(0x05, 0x90, [0, ...u16(CH), ...u16(5001), ...u24(7001)]));
  assert.equal(f.snapshot().calls.length, 0);
  assert.equal(parseTsbk(tsbk(0x05, 0x90, [1, 2, 3, 4, 5, 6, 7, 8])).kind, 'vendor');
});

test('Phase 2: the MAC messages give the patch, its grants and who is talking', () => {
  const { f, rx, call } = fleet('101');
  const mac = (op: number, ...m: number[]) => f.feedP2Mac(CC, 0, Uint8Array.from([op << 5, ...m, ...new Array(8).fill(0)]));
  // on the control channel's system: add (0x81), then the grant on a TDMA channel (0xA3), channel 160 of identifier 2 = 852.0 slot 1
  mac(4, 0x81, 0x90, 9, ...u16(5001), ...u16(101), ...u16(102));
  mac(4, 0xa3, 0x90, 11, 0, ...u16(0x2000 | 161), ...u16(5001), ...u24(7001));
  const c = call(5001)!;
  assert.ok(c); assert.equal(c.hz, VC); assert.equal(c.slot, 1); assert.equal(c.tdma, true); assert.deepEqual(c.patch, [101, 102]); assert.equal(c.muted, false);
  // the voice channel itself: the user message (0x80, eight octets, no length octet) and the message packed after it
  const v = fleet(); v.rx(ADD); v.rx(tsbk(0x02, 0x90, [0, ...u16(0x2000 | 160), ...u16(5001), ...u24(7001)]));
  v.f.feedP2Mac(VC, 0, Uint8Array.from([4 << 5, 0x80, 0x90, 0x80, ...u16(5001), ...u24(7009), 0x89, 0x90, 7, ...u16(5001), ...u16(5001), 0, 0, 0, 0]));
  const w = v.call(5001)!;
  assert.equal(w.src, 7009); assert.equal(w.emergency, true);
  v.wait(5_000); v.rx(tsbk(0x02, 0x90, [0, ...u16(CH2), ...u16(5001), ...u24(7001)]));
  assert.deepEqual(v.f.snapshot().calls.find(x => x.hz === VC + 125_000)!.patch, [], 'the delete packed behind it was read');
  // the update (0xA5) with two calls, and the extended user (0xA0)
  const u = fleet(); u.f.feedP2Mac(CC, 0, Uint8Array.from([4 << 5, 0xa5, 0x90, 11, ...u16(CH), ...u16(5001), ...u16(CH2), ...u16(5002), 0, 0, 0]));
  assert.deepEqual(u.f.snapshot().calls.map(x => x.tg).sort(), [5001, 5002]);
  assert.equal(rx.length, 1);
});

test('the talkgroup tiles light for a patched talkgroup, and the patch reads in words', () => {
  const { f, rx } = fleet(); rx(ADD); rx(GRANT);
  const s = f.snapshot(), t = tgTiles(s.tgs, s.calls, { hold: '', mute: [] }, 1_000_000);
  assert.deepEqual(t.filter(x => x.live).map(x => x.tg).sort((a, b) => a - b), [101, 102, 5001]);
  assert.equal(patchText([101, 102], tg => tg === 101 ? 'FIRE DISPATCH' : `TG ${tg}`), 'patch of FIRE DISPATCH, TG 102');
  assert.equal(patchText([1, 2, 3, 4, 5], tg => `TG ${tg}`), 'patch of TG 1, TG 2, TG 3 and 2 more');
  assert.equal(patchText([], String), '');
});
