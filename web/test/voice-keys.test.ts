/**
 * The listener's own keys (dsp/voicekey/keyring.ts) and the state a call's cipher keeps from superframe to superframe
 * (dsp/voicekey/call.ts): which key opens what, when a call that is joined late starts, what a lost frame costs, and why a
 * call stays silent. The keys here are made up.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanKeys, findKey, keyLabel, KEY_KINDS, parseKey, redact, type VoiceKey } from '../src/dsp/voicekey/keyring.js';
import { DmrCipher, NxdnCipher, P25Cipher, P25HalfCipher, sbField, sbInfo } from '../src/dsp/voicekey/call.js';
import { basicMask, dmrMiNext, dmrStream, lateNibbles, LATE_AT, maskBits, miNext64, nxdnScrambleMask, nxdnStream, p25Mask, p25Stream, p2Mask } from '../src/dsp/voicekey/stream.js';

const K32 = '0123456789ABCDEF'.repeat(4), un = (s: string) => Uint8Array.from(s.match(/../g)!.map(x => parseInt(x, 16)));
const hx = (b: ArrayLike<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const key = (kind: string, kid: string, hex: string) => { const k = parseKey(kind, kid, hex); assert.ok(!('error' in k), JSON.stringify(k)); return k as VoiceKey; };

test('typing a key: the right number of digits, a key ID that fits, spaces and 0x allowed', () => {
  assert.deepEqual(parseKey('p25-aes', '1234', K32), { kind: 'p25-aes', kid: 0x1234, hex: K32 });
  assert.deepEqual(parseKey('dmr-aes256', '14', K32.toLowerCase().replace(/(.{8})/g, '$1 ')), { kind: 'dmr-aes256', kid: 14, hex: K32 });
  assert.deepEqual(parseKey('dmr-basic', '', '179'), { kind: 'dmr-basic', kid: 179, hex: '' });
  assert.match((parseKey('p25-aes', '1', K32.slice(1)) as { error: string }).error, /64/);
  assert.match((parseKey('p25-aes', 'xyz', K32) as { error: string }).error, /key ID/i);
  assert.match((parseKey('dmr-aes256', '256', K32) as { error: string }).error, /255/);
  assert.match((parseKey('nxdn-aes', '64', K32) as { error: string }).error, /63/);
  assert.match((parseKey('dmr-basic', '', '0') as { error: string }).error, /255/);
  assert.match((parseKey('p25-aes', '1', '0'.repeat(64)) as { error: string }).error, /zero/i);
  assert.ok('error' in parseKey('nope', '1', K32));
});
test('what storage gives back is checked again, and one key ID holds one key', () => {
  const k = key('p25-aes', '1', K32);
  assert.deepEqual(cleanKeys([k, { ...k, hex: 'zz' }, 5, null, { kind: 'x' }, { ...k, hex: 'F'.repeat(64) }]), [{ ...k, hex: 'F'.repeat(64) }]);
  assert.deepEqual(cleanKeys('{}'), []);
});
test('a key is found by system, algorithm and key ID only, and never shown whole', () => {
  const ks = [key('p25-aes', '1', K32), key('dmr-aes256', '1', 'AB'.repeat(32)), key('p25-des', '', '0123456789ABCDEF')];
  assert.equal(hx(findKey(ks, 'P25', 0x84, 1)!).toUpperCase(), K32);
  assert.equal(findKey(ks, 'P25', 0x84, 2), null);
  assert.equal(hx(findKey(ks, 'DMR', 0x25, 1)!), 'ab'.repeat(32));
  assert.equal(findKey(ks, 'DMR', 0x24, 1), null);
  assert.ok(findKey(ks, 'P25', 0x81, 0x99), 'a key typed with no ID is for any ID');
  assert.ok(!keyLabel(ks[0]).includes(K32.slice(0, 6)));
  assert.equal(KEY_KINDS.length, new Set(KEY_KINDS.map(k => k.id)).size);
  assert.deepEqual(redact({ a: 1, keys: ks, adpKey: 'x', desKey: 'y' }), { a: 1 });
});

const MI = '1234567890abcdef00';
const frames = (c: P25Cipher, duid: number) => { c.ldu(duid); return Array.from({ length: 9 }, () => c.frame()); };
test('P25: a header starts the first superframe, each LDU2 names the next one\'s, a lost one is stepped to', () => {
  const ks = [key('p25-aes', '4D2', K32)], c = new P25Cipher((a, k) => findKey(ks, 'P25', a, k)), s1 = p25Stream(0x84, un(K32), un(MI))!, m2 = miNext64(un(MI)), s2 = p25Stream(0x84, un(K32), m2)!;
  c.sync(0x84, 0x4d2, MI, true);
  assert.equal(c.open, true); assert.equal(c.why, '');
  frames(c, 5).forEach((m, f) => assert.deepEqual(m, p25Mask(s1, f)));
  frames(c, 10).forEach((m, f) => assert.deepEqual(m, p25Mask(s1, 9 + f)));
  c.sync(0x84, 0x4d2, hx(m2) + '00', false);
  frames(c, 5).forEach((m, f) => assert.deepEqual(m, p25Mask(s2, f)));
  frames(c, 10);                                                     // its encryption sync is lost
  assert.deepEqual(frames(c, 5)[0], p25Mask(p25Stream(0x84, un(K32), miNext64(m2))!, 0));
});
test('P25: joined late, the voice waits for the next superframe; with an LDU lost the count goes on', () => {
  const ks = [key('p25-aes', '1', K32)], c = new P25Cipher((a, k) => findKey(ks, 'P25', a, k));
  assert.deepEqual(frames(c, 10), new Array(9).fill(undefined));     // nothing said yet: the call itself decides
  c.sync(0x84, 1, MI, false);
  assert.equal(c.open, true);
  assert.deepEqual(frames(c, 5)[8], p25Mask(p25Stream(0x84, un(K32), un(MI))!, 8));
  assert.deepEqual(frames(c, 5)[0], p25Mask(p25Stream(0x84, un(K32), miNext64(un(MI)))!, 0));   // the LDU2 between was lost
  const d = new P25Cipher((a, k) => findKey(ks, 'P25', a, k)); frames(d, 5); d.sync(0x84, 1, MI, false);
  d.ldu(10); assert.equal(d.frame(), null, 'after its sync a superframe already under way stays silent'); assert.match(d.why, /waiting/);
});
test('P25: why a call stays silent: no key with that ID, an algorithm with no cipher here; clear is left alone', () => {
  const ks = [key('p25-aes', '1', K32)], c = new P25Cipher((a, k) => findKey(ks, 'P25', a, k));
  c.sync(0x84, 0x4d2, MI, true); assert.equal(c.open, false); assert.equal(c.why, 'no AES-256 key with ID 4D2'); assert.equal(frames(c, 5)[0], null);
  c.sync(0x83, 1, MI, true); assert.equal(c.why, '3DES can\'t be opened here'); assert.equal(c.open, false);
  c.sync(0x84, 1, '0'.repeat(18), true); assert.match(c.why, /waiting/); assert.equal(frames(c, 5)[0], null);
  c.sync(0x80, 0, '0'.repeat(18), true); assert.equal(c.why, ''); assert.equal(frames(c, 5)[0], undefined);
});
test('P25 Phase 2: frames counted by burst from the push to talk, over a lost burst and into the next superframe', () => {
  const ks = [key('p25-aes', '1', K32)], c = new P25HalfCipher((a, k) => findKey(ks, 'P25', a, k)), s = p25Stream(0x84, un(K32), un(MI))!, s2 = p25Stream(0x84, un(K32), miNext64(un(MI)))!;
  c.sync(0x84, 1, MI, true);
  c.burst(2, true); assert.deepEqual([0, 1, 2, 3].map(() => c.frame()), [0, 1, 2, 3].map(f => p2Mask(s, f)));
  c.burst(4, true); assert.deepEqual(c.frame(), p2Mask(s, 8));       // the one at 3 was lost
  c.burst(0, true);
  c.burst(1, false); assert.deepEqual([c.frame(), c.frame()], [p2Mask(s, 16), p2Mask(s, 17)]);
  c.burst(2, true); assert.deepEqual(c.frame(), p2Mask(s2, 0));
});

/** Three raw 72-bit frames whose last bits spell the late entry's nibbles of burst [n]. */
const raw = (n: number, mi = 0) => [0, 1, 2].map(f => { const b = new Uint8Array(72); if (mi) { const v = lateNibbles(mi)[3 * n + f]; LATE_AT.forEach((at, i) => { b[at] = (v >> (3 - i)) & 1; }); } return b; });
const dmr = (ks: VoiceKey[]) => new DmrCipher((a, k) => findKey(ks, 'DMR', a, k));
test('DMR: the privacy header starts burst A, the indicator steps each superframe, lost bursts keep their place', () => {
  const c = dmr([key('dmr-aes256', '14', K32)]), s1 = dmrStream(0x25, un(K32), 77)!, s2 = dmrStream(0x25, un(K32), dmrMiNext(0x25, 77))!;
  c.header(0x25, 0x10, 14, 77); assert.equal(c.open, true);
  assert.deepEqual(c.burst(0, raw(0)), [0, 1, 2].map(f => maskBits(s1, 56 * f, 49)));
  assert.deepEqual(c.burst(3, raw(3)), [9, 10, 11].map(f => maskBits(s1, 56 * f, 49)));
  assert.deepEqual(c.burst(1, raw(1)), [3, 4, 5].map(f => maskBits(s2, 56 * f, 49)));
});
test('DMR late entry: the voice names the next indicator and burst F the key, and the call opens at the next superframe', () => {
  const c = dmr([key('dmr-aes256', '14', K32)]), s = dmrStream(0x25, un(K32), 0xcafe1234)!;
  c.private(true);
  for (let n = 0; n < 6; n++) assert.deepEqual(c.burst(n, raw(n, 0xcafe1234), n === 5 ? sbField(14, 0x25) : null), [null, null, null]);
  assert.equal(c.open, true);
  assert.deepEqual(c.burst(0, raw(0))![0], maskBits(s, 0, 49));
  const d = dmr([key('dmr-aes256', '15', K32)]); d.private(true);
  for (let n = 0; n < 6; n++) d.burst(n, raw(n, 0xcafe1234), n === 5 ? sbField(14, 0x25) : null);
  assert.equal(d.open, false); assert.equal(d.why, 'no AES-256 key with ID 14');
});
test('DMR: the block in burst F reads back through one wrong bit, and a reverse channel command is not one', () => {
  const f = sbField(200, 0x21); assert.deepEqual(sbInfo(f), { kid: 200, alg: 1 });
  f[9] ^= 1; assert.deepEqual(sbInfo(f), { kid: 200, alg: 1 });
  const rc = sbField(200, 0x21).map((b, i) => b ^ ([...Array(16).keys()].some(j => ((2 * j + 1) * 17) % 32 === i) ? 1 : 0)); assert.equal(sbInfo(rc), null);
});
test('DMR: why a call stays silent: another maker, an unknown algorithm, no key, no header', () => {
  const c = dmr([key('dmr-aes256', '14', K32)]);
  c.header(0x25, 0x68, 14, 77); assert.match(c.why, /Hytera/); assert.deepEqual(c.burst(0, raw(0)), [null, null, null]);
  c.reset(); c.header(0x22, 0x10, 14, 77); assert.equal(c.why, 'DES can\'t be opened here');
  c.reset(); c.header(0x24, 0x10, 14, 77); assert.equal(c.why, 'no AES-128 key with ID 14');
  c.reset(); assert.equal(c.burst(0, raw(0)), undefined); c.private(true); assert.equal(c.why, 'its privacy header was missed');
});
test('DMR basic privacy: opens with the number typed, only when nothing in the call names another cipher', () => {
  const c = dmr([key('dmr-basic', '', '179'), key('dmr-aes256', '14', K32)]);
  c.private(true, true); assert.equal(c.open, true);
  assert.deepEqual(c.burst(0, raw(0)), new Array(3).fill(basicMask(179)));
  c.reset(); c.private(true, true); c.header(0x25, 0x10, 14, 77); assert.notDeepEqual(c.burst(0, raw(0))![0], basicMask(179));
  c.reset(); c.private(true); assert.equal(c.open, false, 'joined late: one whole superframe with no other cipher first');
  for (let n = 0; n < 6; n++) c.burst(n, raw(n)); assert.equal(c.open, true); assert.deepEqual(c.burst(0, raw(0))![0], basicMask(179));
});

const nx = (ks: VoiceKey[]) => new NxdnCipher((a, k) => findKey(ks, 'NXDN', a, k));
test('NXDN AES: the header\'s indicator starts a session of eight frames, the SACCH\'s names the next', () => {
  const c = nx([key('nxdn-aes', '5', K32)]), iv = un('ABCDEF1234567890'), s1 = nxdnStream(un(K32), iv)!, s2 = nxdnStream(un(K32), miNext64(iv))!;
  c.vcall(3, 5); c.iv(iv, 'head'); assert.equal(c.open, true);
  for (let f = 0; f < 8; f++) assert.deepEqual(c.frame(f & 3), [0, 1, 2, 3].map(v => maskBits(s1, 49 * (4 * f + v), 49)), `frame ${f}`);
  assert.deepEqual(c.frame(0)![0], maskBits(s2, 0, 49));
  assert.deepEqual(c.frame(2)![0], maskBits(s2, 49 * 8, 49), 'one frame lost');
});
test('NXDN AES joined late: silent until a SACCH has named a session, then from its first frame', () => {
  const c = nx([key('nxdn-aes', '5', K32)]), iv = un('ABCDEF1234567890');
  c.vcall(3, 5); assert.deepEqual(c.frame(2), [null, null, null, null]); assert.match(c.why, /waiting/);
  c.iv(iv, 'facch'); assert.deepEqual(c.frame(0), [null, null, null, null], 'a FACCH1 does not say where in the session it is');
  c.frame(1); c.frame(2); c.iv(iv, 'sacch'); assert.deepEqual(c.frame(3), [null, null, null, null]);
  assert.deepEqual(c.frame(0)![0], maskBits(nxdnStream(un(K32), iv)!, 0, 49));
});
test('NXDN scrambler: placed by the SACCH, over one lost SACCH and no more', () => {
  const c = nx([key('nxdn-scr', '', '12345')]);
  c.vcall(1, 0); assert.equal(c.open, true);
  assert.deepEqual(c.frame(2)![1], nxdnScrambleMask(12345, 9)); assert.deepEqual(c.frame(-1)![0], nxdnScrambleMask(12345, 12)); assert.deepEqual(c.frame(-1), [null, null, null, null]);
  const d = nx([]); d.vcall(2, 9); assert.equal(d.why, 'DES can\'t be opened here'); d.vcall(3, 9); assert.equal(d.why, 'no AES-256 key with ID 9'); d.vcall(0, 0); assert.equal(d.frame(0), undefined);
});
