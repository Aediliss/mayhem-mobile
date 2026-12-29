/**
 * The voice encoders behind the digital transmit modes (dsp/dvtx/): a made-up voice (a gliding pitch through three
 * formants, hiss between the vowels, pauses) goes through each encoder and the app's own decoder for that mode, and must
 * come out with its pitch, its level, its spectrum and its pauses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AmbeEncoder, Codec2Encoder, DstarEncoder, ImbeEncoder, MicLevel, dstarVoiceBits } from '../src/dsp/dvtx/vocoder.js';
import { AmbeDecoder } from '../src/dsp/ham/mbe.js';
import { AmbeDstarDecoder } from '../src/dsp/ham/ambe-dstar.js';
import { ImbeDecoder } from '../src/dsp/ham/imbe.js';
import { Codec2Decoder } from '../src/dsp/hamid/codec2.js';
import { ambeFrame } from '../src/dsp/voicekey/ambe.js';
import { imbeFrame } from '../src/dsp/voicekey/imbe.js';
import { rW, rX, rY, rZ } from '../src/dsp/ham/dmr.js';
import { rng } from './lib/iq.js';
import { bandsOf as bands, dbOf as db, madeUpVoice, pitchOf as pitch, slice } from './lib/voice.js';

const FS = 8000;
const run = (enc: { push(pcm: Float32Array): ArrayLike<number>; delay: number }, dec: (b: ArrayLike<number>) => Float32Array) => {
  const x = madeUpVoice(), out = new Float32Array(x.length);
  for (let i = 0; i + 160 <= x.length; i += 160) out.set(dec(enc.push(x.subarray(i, i + 160))), i);
  const y = new Float32Array(x.length); y.set(out.subarray(enc.delay)); return { x, y };
};
const check = (name: string, { x, y }: { x: Float32Array; y: Float32Array }, slack = 1) => {
  for (const [a, b, f] of [[0.2, 0.4, 122], [0.7, 0.9, 142], [1.8, 2.1, 210]]) {
    const u = slice(x, a, b), v = slice(y, a, b), p = pitch(v);
    assert.ok(Math.abs(p - f) < 0.05 * f, `${name}: pitch ${p.toFixed(0)} for ${f}`);
    assert.ok(Math.abs(db(u) - db(v)) < 3.5 * slack, `${name}: level ${db(v).toFixed(1)} for ${db(u).toFixed(1)}`);
    const bu = bands(u), bv = bands(v), top = Math.max(...bu); let e = 0, n = 0; /* the decoders deepen the valleys between formants on purpose, so only what is heard counts */ bu.forEach((w, i) => { if (w > top - 16) { e += Math.abs(w - bv[i]); n++; } });
    assert.ok(e / n < 4 * slack, `${name}: spectrum off by ${(e / n).toFixed(1)} dB on average at ${a} s: ${bu.map((w, i) => `${w.toFixed(0)}/${bv[i].toFixed(0)}`)}`);
  }
  assert.ok(db(slice(y, 1.1, 1.25)) < -45, `${name}: pause at ${db(slice(y, 1.1, 1.25)).toFixed(0)} dB`);
  assert.ok(Math.abs(db(slice(y, 1.38, 1.55)) - db(slice(x, 1.38, 1.55))) < 4.5 * slack, `${name}: hiss ${db(slice(y, 1.38, 1.55)).toFixed(1)}`);
  assert.ok(pitchStrength(slice(y, 1.38, 1.55)) < 0.6, `${name}: hiss is not a tone`);
};
function pitchStrength(x: Float32Array): number { let best = 0; for (let l = 25; l < 140; l++) { let c = 0, a = 1e-9, b = 1e-9; for (let i = 0; i + l < x.length; i++) { c += x[i] * x[i + l]; a += x[i] ** 2; b += x[i + l] ** 2; } best = Math.max(best, c / Math.sqrt(a * b)); } return best; }

test('IMBE (P25 Phase 1): 88 bits a frame', () => { const d = new ImbeDecoder(), e = new ImbeEncoder(); assert.equal(e.push(new Float32Array(160)).length, 88); check('IMBE', run(new ImbeEncoder(), b => d.decodeVoice(imbeFrame(b)))); });
test('AMBE+2 (DMR, NXDN, Fusion DN): 49 bits a frame', () => {
  const d = new AmbeDecoder(); assert.equal(new AmbeEncoder().push(new Float32Array(160)).length, 49);
  check('AMBE+2', run(new AmbeEncoder(), b => { const w = ambeFrame(b), fr = [0, 1, 2, 3].map(() => new Uint8Array(24)) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array]; for (let i = 0; i < 36; i++) { fr[rW[i]][rX[i]] = w[2 * i]; fr[rY[i]][rZ[i]] = w[2 * i + 1]; } return d.decode(fr); }));
});
test('AMBE (D-STAR): 49 bits a frame', () => { const d = new AmbeDstarDecoder(); check('D-STAR', run(new DstarEncoder(), b => d.decodeVoice(dstarVoiceBits(b)))); });
test('Codec 2 3200 (M17): 8 octets a frame', () => { const d = new Codec2Decoder(3200); check('Codec 2', run(new Codec2Encoder(), b => Float32Array.from(d.decode(b), v => v / 32768)), 1.4); });
test('an encoder never hands on a frame its decoder calls an erasure, a tone or a repeat, whatever it hears', () => {
  const r = rng(9), d = new ImbeDecoder(), e = new ImbeEncoder(), a = new AmbeEncoder(), t = new DstarEncoder();
  for (let n = 0; n < 300; n++) {
    const kind = n % 6, x = Float32Array.from({ length: 160 }, (_, i) => kind === 0 ? 2 * r() - 1 : kind === 1 ? Math.sign(Math.sin(i * n / 50)) : kind === 2 ? 0 : kind === 3 ? NaN : kind === 4 ? 1 : Math.sin(i * 2.6) * 5);
    d.decodeVoice(imbeFrame(e.push(x))); assert.equal(d.status, '', `IMBE frame ${n}`);
    const b = a.push(x), b0 = b[0] << 6 | b[1] << 5 | b[2] << 4 | b[3] << 3 | b[37] << 2 | b[38] << 1 | b[39]; assert.ok(b0 < 120 || b0 === 124, `AMBE+2 pitch ${b0}`);
    const c = t.push(x); assert.notEqual((c[0] << 5 | c[1] << 4 | c[2] << 3 | c[3] << 2 | c[4] << 1 | c[5]), 63);
  }
});
test('the microphone\'s level: a quiet and a loud voice come out alike, a pause is not raised, nothing passes full scale', () => {
  const at = (g: number) => { const m = new MicLevel(), x = madeUpVoice().map(v => v * g), out: number[] = []; for (let i = 0; i + 160 <= x.length; i += 160) out.push(...m.push(x.slice(i, i + 160))); return Float32Array.from(out); };
  const q = at(0.15), l = at(4); assert.ok(Math.abs(db(slice(q, 1.8, 2.3)) - db(slice(l, 1.8, 2.3))) < 4, `${db(slice(q, 1.8, 2.3))} ${db(slice(l, 1.8, 2.3))}`);
  assert.ok(Math.max(...l) <= 1); assert.ok(db(slice(q, 1.05, 1.28)) < -60);
});
