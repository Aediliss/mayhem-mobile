import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HamDrmRx } from '../src/dsp/hamdrm/rx.js';
import { cellTable } from '../src/dsp/hamdrm/tables.js';
import { facEncode, facDecode, makeFac, parseFac, mscParams, mlcEncode, mlcDecode, convEncode, viterbi, puncTable } from '../src/dsp/hamdrm/coding.js';
import { hamdrmAudio } from './lib/hamdrm.js';
import { rng, gauss } from './lib/iq.js';

function noisy(x: Float32Array, snrDb: number, seed: number): Float32Array {
  let p = 0; for (const v of x) p += v * v; p /= x.length;
  const s = Math.sqrt(p / 10 ** (snrDb / 10) * 8), g = gauss(rng(seed)), y = new Float32Array(x.length + 4800);   // SNR in 3 kHz of 24
  for (let i = 0; i < y.length; i++) y[i] = (i >= 2400 && i - 2400 < x.length ? x[i - 2400] : 0) + s * g();
  return y;
}

test('HamDRM coding: FAC and MLC round trips, Viterbi corrects errors', () => {
  const f = makeFac({ frame: 1, so: 1, longInterleave: false, qam: 16, prot: 1, packetId: 2, label: 'ON4QZ' });
  const c = facEncode(f), llr = c.map(b => (b ? 1 : -1)); llr[5] = -llr[5]; llr[40] = -llr[40];
  const b = facDecode(llr); assert.ok(b); const p = parseFac(b!);
  assert.deepEqual([p.identity, p.so, p.longInterleave, p.qam, p.prot, p.packetId, p.label], [1, 1, false, 16, 1, 2, 'QZ']);
  const pat = puncTable(100, 3, 300, false), bits = Uint8Array.from({ length: 100 }, (_, i) => (i * 7) % 3 === 0 ? 1 : 0);
  assert.deepEqual(Array.from(viterbi(convEncode(bits, pat).map(x => (x ? 1 : -1)), pat, 100)), Array.from(bits));
  for (const qam of [4, 16, 64] as const) for (const prot of [0, 1]) {
    const m = mscParams(qam, prot, cellTable('A', 0).nMux), d = Uint8Array.from({ length: m.total }, (_, i) => (i * 13 + qam) % 5 > 2 ? 1 : 0);
    const y = mlcEncode(m, d), g = gauss(rng(qam + prot)); for (let i = 0; i < y.length; i++) y[i] += 0.03 * g();
    assert.deepEqual(Array.from(mlcDecode(m, y, new Float32Array(y.length).fill(100))), Array.from(d), `${qam}/${prot}`);
  }
});

for (const [mode, so, qam, long, snr] of [['A', 0, 16, false, 20], ['B', 1, 64, false, 22], ['E', 0, 4, false, 12], ['A', 1, 16, true, 18]] as const) {
  test(`HamDRM ${mode} SO${so}: FAC (callsign, ${qam}-QAM${long ? ', long interleaving' : ''}) and the MSC at ${snr} dB`, () => {
    const opts = { mode, so, qam, prot: 1, longInterleave: long, label: 'ON4QZ-12' } as const;
    const m = mscParams(qam, 1, cellTable(mode, so).nMux);
    const blocks = Array.from({ length: long ? 15 : 9 }, (_, f) => Uint8Array.from({ length: m.total }, (_, i) => ((i * 31 + f * 7) >> 2) & 1));
    const x = noisy(hamdrmAudio(opts, blocks), snr, 3);
    const rx = new HamDrmRx(); const got: number[][] = []; const facs: string[] = [];
    rx.onFrame = f => { if (f.fac) facs.push(`${f.fac.identity}:${f.fac.qam}`); };
    rx.onMsc = (y, w, j, t, fac) => { const mm = mscParams(fac.qam, fac.prot, t.nMux); got.push(Array.from(mlcDecode(mm, y, w))); void j; };
    for (let i = 0; i < x.length; i += 4800) rx.push(x.subarray(i, i + 4800), Math.min(4800, x.length - i));
    assert.equal(rx.status.mode, mode);
    assert.ok(rx.status.facOk >= 5, `${rx.status.facOk} FACs ok, ${rx.status.facBad} bad: ${facs}`);
    assert.equal(rx.status.label, 'ON4QZ-12');
    assert.ok(got.length >= 3, `${got.length} MSC frames`);
    // each decoded block is one of the sent ones, bit for bit
    // each decoded block is one of the sent ones, bit for bit (the last may lack the pilots after it: the signal stops)
    const exact = got.filter(g => blocks.some(b => b.every((v, i) => v === g[i]))).length;
    assert.ok(exact >= got.length - 1 && exact >= 3, `${exact} of ${got.length} exact`);
  });
}

test('HamDRM: noise alone gives no frames', () => {
  const g = gauss(rng(4)), x = new Float32Array(48000 * 8); for (let i = 0; i < x.length; i++) x[i] = 0.1 * g();
  const rx = new HamDrmRx(); rx.push(x, x.length);
  assert.equal(rx.status.facOk, 0);
});

test('HamDRM: a JPEG through MOT, packets and the whole chain (mode A, 16-QAM, long interleaving)', async () => {
  const { MotRx, parseHeader } = await import('../src/dsp/hamdrm/mot.js');
  const { motGroups, packetFrames } = await import('./lib/hamdrm.js');
  const t = cellTable('A', 1), m = mscParams(16, 0, t.nMux);
  const file = Uint8Array.from({ length: 1800 }, (_, i) => (i * 37 + (i >> 5)) & 255); file[0] = 0xff; file[1] = 0xd8;
  const groups = motGroups('pic01.jpg', file, m.total >> 3);
  assert.equal(parseHeader(groups[0].subarray(9, groups[0].length - 2))?.name, 'pic01.jpg');
  const frames = packetFrames([...groups, ...groups.slice(0, 1)], m.total);
  // pad: frames before the file starts, and the interleaver's latency after it
  const all = [...Array(3).fill(null), ...frames, ...Array(6).fill(null)];
  const x = noisy(hamdrmAudio({ mode: 'A', so: 1, qam: 16, prot: 0, longInterleave: true, label: 'PA0MBO' }, all), 20, 8);
  const rx = new HamDrmRx(), mot = new MotRx(); const got: { name: string; mime: string; body: Uint8Array }[] = [];
  mot.onObject = o => got.push(o);
  rx.onMsc = (y, w, _j, tt, fac) => mot.pushFrame(mlcDecode(mscParams(fac.qam, fac.prot, tt.nMux), y, w));
  for (let i = 0; i < x.length; i += 4800) rx.push(x.subarray(i, i + 4800), Math.min(4800, x.length - i));
  assert.equal(rx.status.label, 'PA0MBO');
  assert.equal(got.length, 1, `${mot.packets} packets, ${mot.badPackets} bad, ${mot.groups} groups`);
  assert.equal(got[0].name, 'pic01.jpg'); assert.equal(got[0].mime, 'image/jpeg');
  assert.deepEqual(Array.from(got[0].body), Array.from(file));
});

test('HamDRM DIGITAL decoder: status line, file and info from 48 kHz audio (mode B, 4-QAM)', async () => {
  const { HamDrmDecoder } = await import('../src/dsp/hamdrm/decoder.js');
  const { motGroups, packetFrames } = await import('./lib/hamdrm.js');
  const t = cellTable('B', 0), m = mscParams(4, 1, t.nMux);
  const file = Uint8Array.from({ length: 300 }, (_, i) => (i * 11) & 255);
  const frames = packetFrames(motGroups('x.png', file, m.total >> 3, 77), m.total);
  const x = noisy(hamdrmAudio({ mode: 'B', so: 0, qam: 4, prot: 1, longInterleave: false, label: 'K1ABC' }, [null, null, null, ...frames, null, null, null]), 15, 2);
  const d = new HamDrmDecoder(); const lines: string[] = []; const files: { name: string; mime: string }[] = []; let info: { callsign: string } | null = null;
  d.onText = l => lines.push(l); d.onFile = o => files.push(o); d.onInfo = i => { info = i; };
  for (let i = 0; i < x.length; i += 4800) d.push(x.subarray(i, i + 4800), Math.min(4800, x.length - i));
  assert.ok(lines.some(l => l.includes('K1ABC') && l.includes('mode B')), lines.join('|'));
  assert.deepEqual(files.map(f => [f.name, f.mime]), [['x.png', 'image/png']]);
  assert.equal(info!.callsign, 'K1ABC');
});
