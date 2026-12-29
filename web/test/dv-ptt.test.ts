/** Push to talk in a digital mode (dsp/dvtx/ptt.ts): the rules checked before sending, the microphone's pace, the ending. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dvMode } from '../src/dsp/dvtx/modulator.js';
import { DvPtt, dvProblem, inUsAmateurBand } from '../src/dsp/dvtx/ptt.js';
import type { CallSetup } from '../src/dsp/dvtx/frames.js';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';
import { madeUpVoice, dbOf, pitchOf } from './lib/voice.js';

const S: CallSetup = { src: 7001, dst: 1201, group: true, code: 1, call: 'N0CALL', to: '', rpt1: '', rpt2: '', text: '', cipher: null };
const enc = { ...S, cipher: { alg: 0x84, kid: 1, key: new Uint8Array(32).fill(7), iv: new Uint8Array(8).fill(9) } };

test('encrypted voice is refused anywhere a US amateur band reaches, and only there', () => {
  for (const mhz of [50.1, 146.52, 222.1, 446, 927.5, 1294.5, 28.4, 2304.1, 5760.1]) { assert.ok(inUsAmateurBand(mhz * 1e6), `${mhz}`); assert.match(dvProblem(dvMode('p25')!, enc, mhz * 1e6), /amateur/i, `${mhz}`); assert.equal(dvProblem(dvMode('p25')!, S, mhz * 1e6), ''); }
  for (const mhz of [155.1, 460.1, 462.6, 851, 419.9, 27.1]) { assert.ok(!inUsAmateurBand(mhz * 1e6), `${mhz}`); assert.equal(dvProblem(dvMode('p25')!, enc, mhz * 1e6), '', `${mhz}`); }
  assert.match(dvProblem(dvMode('p25')!, enc, 419_995_000), /amateur/i, 'the signal would reach into 70 cm'); assert.match(dvProblem(dvMode('p25')!, enc, 450_004_000), /amateur/i);
});
test('what is missing or out of range is said before anything is sent', () => {
  const p = (id: string, o: Partial<CallSetup>) => dvProblem(dvMode(id)!, { ...S, ...o }, 446e6);
  assert.match(p('dmr', { src: 0 }), /radio ID/i); assert.match(p('nxdn48', { src: 70000 }), /65535/); assert.match(p('p25', { dst: 0 }), /talkgroup/i); assert.match(p('p25', { code: 5000 }), /NAC/);
  assert.match(p('m17', { call: '' }), /callsign/i); assert.equal(p('m17', { src: 0, dst: 0 }), ''); assert.match(p('ysf-dn', { cipher: enc.cipher }), /encrypt/i);
  assert.equal(p('p25', { group: false, dst: 100_000 }), ''); assert.match(p('p25', { dst: 100_000 }), /65535/);
  assert.match(dvProblem(dvMode('nxdn48')!, { ...enc, cipher: { ...enc.cipher!, alg: 3, kid: -1 } }, 460e6), /key ID/i);
});

/** A microphone at real time: [lag] samples behind what the radio has asked for. */
function talk(id: string, hold: number, primed: number): { iq: Int8Array; fills: number } {
  const v = madeUpVoice(), mic48 = new Float32Array(v.length * 6); for (let i = 0; i < mic48.length; i++) { const t = i / 6, k = Math.floor(t); mic48[i] = v[k] + ((v[k + 1] ?? 0) - v[k]) * (t - k); }
  let got = 0, at = 0; const mic = { available: () => got - at, read: () => at < got ? mic48[at++] ?? 0 : 0 }, ptt = new DvPtt(dvMode(id)!, S, mic), N = 65_536, out: Int8Array[] = [];
  for (let k = 0; ; k++) {
    // the radio asks for [primed] buffers at once, then one as each goes out
    const t = Math.max(0, k - primed) * N / 1_920_000; got = Math.min(Math.floor(48_000 * Math.min(t, hold)), mic48.length); if (t > hold) ptt.release();
    const b = new Int8Array(2 * N), n = ptt.fill(b, 100_000, 100); out.push(b.slice(0, n)); if (!n) break; assert.ok(k < 400, 'it ends');
  }
  const iq = new Int8Array(out.reduce((s, b) => s + b.length, 0)); let o = 0; for (const b of out) { iq.set(b, o); o += b.length; } return { iq, fills: out.length };
}
test('the microphone feeds it at its own pace, the call is whole and heard, and it ends by itself after the button is up', () => {
  const { iq } = talk('p25', 2.3, 6), n = iq.length / 2, D = 40, f = new FleetProcessor(null), out: number[] = []; let ms = 1e6; f.now = () => ms; f.calls.onAudio = p => { for (const x of p) out.push(x); };
  assert.ok(n / 1.92e6 < 3.6, `${(n / 1.92e6).toFixed(2)} s on the air`);
  const zi = new Float32Array(480), zq = new Float32Array(480); let k = 0;
  for (let i = 0; i + D <= n; i += D) { let a = 0, b = 0; for (let j = 0; j < D; j++) { const p = -2 * Math.PI * 100_000 * (i + j) / 1.92e6, c = Math.cos(p), s = Math.sin(p), x = iq[2 * (i + j)] / 100, y = iq[2 * (i + j) + 1] / 100; a += x * c - y * s; b += x * s + y * c; } zi[k] = a / D; zq[k++] = b / D; if (k === 480) { k = 0; ms += 10; f.feedBaseband(155e6, 48_000, zi, zq, 480); } }
  f.flush(); const c = f.snapshot().calls[0]; assert.equal(c.tg, 1201); assert.equal(c.end, 'terminator');
  const pcm = Float32Array.from(out); let near = 0; for (let i = 0; i + 1200 < pcm.length; i += 400) { const s = pcm.subarray(i, i + 1200); if (dbOf(s) > -45 && Math.abs(pitchOf(s) - 210) < 10) near++; } assert.ok(near >= 5, `${near}`);
});
test('a press let go at once sends a call that opens and closes, and nothing is sent after it', () => {
  const p = new DvPtt(dvMode('dmr')!, S, { available: () => 0, read: () => 0 }); p.release(); const b = new Int8Array(1 << 20); let n = 0, k = 0; for (let g = p.fill(b, 0, 100); g; g = p.fill(b, 0, 100)) { n += g; k++; assert.ok(k < 5); } assert.ok(n > 0); assert.equal(p.fill(b, 0, 100), 0);
});
test('no transmission runs for ever: three minutes, then it ends itself', () => {
  const p = new DvPtt(dvMode('dstar')!, S, { available: () => 1e9, read: () => 0 }, 2); const b = new Int8Array(1 << 20); let n = 0; for (let g = p.fill(b, 0, 100); g; g = p.fill(b, 0, 100)) { n += g / 2; assert.ok(n < 5 * 1.92e6); } assert.ok(n / 1.92e6 > 1.9 && n / 1.92e6 < 2.6, `${n / 1.92e6}`);
});
