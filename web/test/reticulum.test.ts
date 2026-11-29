// FORK: Reticulum over RNode (dsp/lora/reticulum.ts): an LXMF announce built as Reticulum builds it verifies (destination
// hash from the name hash and the identity) and gives the aspect and display name; a data packet to it is then read; a
// tampered announce, an unknown destination and random bytes are not Reticulum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, nameHash } from '../src/dsp/lora/reticulum.js';
import { Sha256 } from '../src/dsp/lora/sha256.js';

let s = 11; const rnd = (n: number) => Array.from({ length: n }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 24; });
const pub = rnd(64), nh = Array.from(nameHash('lxmf.delivery')), idh = Array.from(Sha256.hash(pub).subarray(0, 16));
const dest = Array.from(Sha256.hash([...nh, ...idh]).subarray(0, 16)), hex = (a: number[]) => a.map(b => b.toString(16).padStart(2, '0')).join('');
const name = [...'Alice'].map(c => c.charCodeAt(0)), app = [0x92, 0xc4, name.length, ...name, 0x00];
const announce = Uint8Array.from([0x40, 0x01, 2, ...dest, 0x00, ...pub, ...nh, ...rnd(10), ...rnd(64), ...app]);

test('an LXMF announce verifies and names itself', () => {
  const known = new Set<string>(), p = parse(announce, known);
  assert.ok(p); assert.equal(p!.type, 'ANNOUNCE'); assert.equal(p!.dest, hex(dest));
  assert.equal(p!.announce!.aspect, 'lxmf.delivery'); assert.equal(p!.announce!.name, 'Alice'); assert.equal(p!.announce!.identity, hex(idh)); assert.equal(p!.hops, 2);
});
test('a data packet to an announced destination is read; to another it is not', () => {
  const data = Uint8Array.from([0x10, 0x00, 1, ...dest, 0x00, ...rnd(60)]);
  assert.equal(parse(data, new Set()), null);
  const p = parse(data, new Set([hex(dest)]));
  assert.ok(p); assert.equal(p!.type, 'DATA'); assert.ok(p!.fields.some(([k, v]) => k === 'DATA' && v === '60 bytes (encrypted)'));
});
test('a tampered announce and random frames are not Reticulum', () => {
  const bad = announce.slice(); bad[40] ^= 1;   // inside the public key: the destination no longer follows
  assert.equal(parse(bad, new Set()), null);
  for (let k = 0; k < 2000; k++) { const r = Uint8Array.from(rnd(20 + (k % 200))); r[1] = (r[1] & 0xfc) | 1; assert.equal(parse(r, new Set()), null); }
});
