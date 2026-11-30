// FORK: Wi-Fi HaLow (dsp/halow): the S1G SIG CRC against the standard's own example; the 1 and 2 MHz rate tables and
// interleavers; S1G_SHORT and S1G_1M PPDUs (both halves of the window, MCS 0–8 and 10, short GI, frequency offsets,
// noise, multipath) decode with a good FCS; the S1G Beacon's fields; the processor names access points from int8 IQ,
// a short SSID resolved by a probe response; noise and a carrier give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HalowRx, BW1, BW2, rates, nSym, interleaver, sigCrc, type S1gPpdu } from '../src/dsp/halow/phy.js';
import { parseS1g, s1gInfo, shortSsidOf, s1gFreqMhz } from '../src/dsp/halow/mac.js';
import { HalowProcessor, type HalowAp } from '../src/dsp/halow/proc.js';
import { s1gPpdu, s1gBeacon, probeResponse } from './lib/halow.js';
import { gauss, rng } from './lib/iq.js';

test('the SIG CRC gives the standard\'s example (23.3.8.2.2.6); rates, symbols and interleavers', () => {
  assert.equal(sigCrc('11011001110110100111101111'.split('').map(Number), 26), 0b0101);
  assert.equal(rates(BW1, 0).ndbps, 12); assert.equal(rates(BW1, 10).ndbps, 6); assert.equal(rates(BW2, 0).ndbps, 26); assert.equal(rates(BW2, 7).ndbps, 260); assert.equal(rates(BW2, 8).ndbps, 312);
  assert.equal(nSym(BW1, 10, 10), Math.ceil((80 + 14) / 6));
  for (const [n, b, c] of [[24, 1, 8], [48, 2, 8], [52, 1, 13], [312, 6, 13], [416, 8, 13], [48, 1, 16]]) {
    const p = interleaver(n, b, c); assert.equal(new Set(p).size, n); assert.ok([...p].every(v => v >= 0 && v < n));
  }
});

/** The PPDU at 2 MS/s with a frequency offset, noise and an optional echo, decoded; what came out. */
function through(x: Float32Array, o: { cfo?: number; sd?: number; echo?: boolean; seed?: number; pad?: number } = {}): S1gPpdu[] {
  const pad = o.pad ?? 2500, n = x.length / 2 + 2 * pad, re = new Float32Array(n), im = new Float32Array(n), g = gauss(rng(o.seed ?? 1)), cfo = o.cfo ?? 0;
  for (let i = 0; i < x.length / 2; i++) {
    let a = x[2 * i], q = x[2 * i + 1];
    if (o.echo && i >= 3) { a += 0.5 * x[2 * (i - 3)] - 0.3 * x[2 * (i - 3) + 1]; q += 0.5 * x[2 * (i - 3) + 1] + 0.3 * x[2 * (i - 3)]; }
    const ph = 2 * Math.PI * cfo * i / 2e6, c = Math.cos(ph), s = Math.sin(ph); re[pad + i] = a * c - q * s; im[pad + i] = a * s + q * c;
  }
  for (let i = 0; i < n; i++) { re[i] += (o.sd ?? 0) * g(); im[i] += (o.sd ?? 0) * g(); }
  const rx = new HalowRx(), out: S1gPpdu[] = []; rx.onPpdu = p => out.push(p);
  for (let i = 0; i < n; i += 4096) rx.push(re.subarray(i, i + 4096), im.subarray(i, i + 4096));
  return out;
}

test('S1G_SHORT (2 MHz) and S1G_1M (either half) PPDUs: MCS 0–8 and 10, short GI, offsets, noise, an echo; the beacon parses', () => {
  const b = s1gBeacon('02:11:22:33:44:55', 'HaLowNet', { rsn: true, opClass: 1, primaryCh: 37, centerCh: 38, width: 0b11 });
  const cases: [1 | 2, number, number, number, number, boolean, boolean][] = [   // bw, mcs, offset, cfo, noise, sgi, echo
    [2, 0, 0, 0, 0, false, false], [2, 2, 0, 3000, 0.05, false, false], [2, 4, 0, -1500, 0.03, true, true], [2, 7, 0, 1000, 0.01, false, false], [2, 8, 0, 0, 0.005, false, false],
    [1, 0, -0.5, -2500, 0.1, false, false], [1, 10, 0.5, 2500, 0.1, false, true], [1, 1, -0.5, 500, 0.05, true, false], [1, 3, 0.5, 0, 0.02, false, false],
  ];
  for (const [bw, mcs, off, cfo, sd, sgi, echo] of cases) {
    const got = through(s1gPpdu(bw, b, { mcs, offsetMhz: off, sgi }), { cfo, sd, echo, seed: mcs + 7 * bw });
    const p = got.find(x => x.fcsOk), what = `${bw} MHz MCS ${mcs} at ${off} MHz, ${cfo} Hz, noise ${sd}`;
    assert.ok(p, `${what}: ${JSON.stringify(got.map(x => ({ ...x, psdu: undefined })))}`);
    assert.equal(p.bw, bw, what); if (bw === 1) assert.equal(p.offsetMhz, off, what);
    assert.equal(p.sig.mcs, mcs); assert.ok(Math.abs(p.cfoHz - cfo) < 300, `${what}: cfo ${p.cfoHz}`);
    assert.deepEqual([...p.psdu!], [...b], what);
    assert.equal(got.filter(x => x.fcsOk).length, 1, `${what}: once`);
  }
  const f = parseS1g(b)!; assert.equal(f.kind, 's1g-beacon');
  if (f.kind !== 's1g-beacon') return;
  assert.equal(f.sa, '02:11:22:33:44:55'); assert.equal(f.shortSsid, shortSsidOf('HaLowNet')); assert.equal(f.timestamp, 0x12345678); assert.equal(f.changeSeq, 7); assert.ok(f.secure);
  const i = s1gInfo(f.ies, f.secure);
  assert.deepEqual(i, { ssid: 'HaLowNet', beaconTu: 100, primaryMhz: 1, widthMhz: 2, opClass: 1, primaryCh: 37, centerCh: 38, security: 'WPA3' });
  assert.equal(s1gFreqMhz(i.opClass, i.primaryCh), 920.5);
});

test('weak signals: 2 MHz MCS 0 at about 4 dB SNR, 1 MHz MCS 10 at about 4 dB in its megahertz', () => {
  const b = s1gBeacon('02:aa:bb:cc:dd:ee', 'far');
  let ok2 = 0, ok1 = 0;
  for (let t = 0; t < 8; t++) {
    if (through(s1gPpdu(2, b), { sd: 0.45, cfo: 1200, seed: 100 + t, pad: 2000 + 13 * t }).some(p => p.fcsOk)) ok2++;
    if (through(s1gPpdu(1, b, { mcs: 10, offsetMhz: 0.5 }), { sd: 0.6, cfo: -800, seed: 200 + t, pad: 2000 + 13 * t }).some(p => p.fcsOk)) ok1++;
  }
  assert.ok(ok2 >= 7, `2 MHz ${ok2}/8`); assert.ok(ok1 >= 7, `1 MHz ${ok1}/8`);
});

test('the processor on int8: access points with their names, a short SSID named by a probe response', () => {
  const quiet = (n: number) => new Float32Array(2 * n);
  const parts = [quiet(3000), s1gPpdu(2, s1gBeacon('02:00:00:00:00:01', 'Barn sensors', { rsn: true })), quiet(4000),
    s1gPpdu(1, s1gBeacon('02:00:00:00:00:02', 'Gate', { noSsid: true, primaryCh: 3, centerCh: 3, width: 0b01 }), { offsetMhz: 0.5, mcs: 10 }), quiet(4000),
    s1gPpdu(1, probeResponse('02:00:00:00:00:02', '02:00:00:00:00:99', 'Gate'), { offsetMhz: 0.5 }), quiet(4000)];
  const total = parts.reduce((a, p) => a + p.length, 0), x = new Float32Array(total); let at = 0; for (const p of parts) { x.set(p, at); at += p.length; }
  const g = gauss(rng(5)), q = Int8Array.from(x, v => Math.max(-127, Math.min(127, Math.round((v * 0.25 + 0.01 * g()) * 128))));
  const msgs: Record<string, unknown>[] = [], p = new HalowProcessor(m => msgs.push(m)); p.centerHz = 921e6; p.reset(2e6);
  for (let i = 0; i < q.length; i += 16384) p.onIq(q.subarray(i, i + 16384), 2e6);
  (p as unknown as { post(): void }).post();
  const last = msgs.filter(m => m.type === 'halow').at(-1)!, aps = last.aps as HalowAp[];
  const a = aps.find(x => x.bssid === '02:00:00:00:00:01'), c = aps.find(x => x.bssid === '02:00:00:00:00:02');
  assert.ok(a && c, JSON.stringify(aps));
  assert.equal(a.ssid, 'Barn sensors'); assert.equal(a.security, 'WPA3'); assert.equal(a.bw, 2);
  assert.equal(c.ssid, 'Gate'); assert.equal(c.primaryCh, 3); assert.equal(c.freqMhz, 903.5); assert.equal(c.bw, 1); assert.equal(c.beacons, 1);
  assert.ok(msgs.some(m => m.type === 'packet' && String(m.line).includes('S1G beacon · 02:00:00:00:00:01')));
});

test('noise and a carrier: no PPDU', () => {
  const g = gauss(rng(9)), n = 1_000_000, re = new Float32Array(n), im = new Float32Array(n);
  for (let i = 0; i < n; i++) { re[i] = 0.3 * g(); im[i] = 0.3 * g(); }
  let k = 0; const a = new HalowRx(); a.onPpdu = () => k++; for (let i = 0; i < n; i += 4096) a.push(re.subarray(i, i + 4096), im.subarray(i, i + 4096));
  for (let i = 0; i < n; i++) { re[i] = Math.cos(2 * Math.PI * 0.11 * i) + 0.01 * g(); im[i] = Math.sin(2 * Math.PI * 0.11 * i) + 0.01 * g(); }
  const b = new HalowRx(); b.onPpdu = () => k++; for (let i = 0; i < n; i += 4096) b.push(re.subarray(i, i + 4096), im.subarray(i, i + 4096));
  assert.equal(k, 0);
});
