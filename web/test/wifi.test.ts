import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OfdmRx, OfdmFrame, viterbi, convEncode, puncture } from '../src/dsp/wifi/ofdm.js';
import { ofdmPpdu, withFcs } from './lib/wifi.js';
import { rng, gauss } from './lib/iq.js';

function air(ppdus: Float32Array[], snrDb: number, cfoHz: number, seed: number): Float32Array {
  const gap = 2000, n = ppdus.reduce((a, p) => a + p.length / 2 + gap, gap), x = new Float32Array(2 * n);
  let at = gap; for (const p of ppdus) { x.set(p, 2 * at); at += p.length / 2 + gap; }
  let pw = 0, c = 0; for (const p of ppdus) for (const v of p) { pw += v * v; c++; } pw /= c;
  const s = Math.sqrt(pw / 10 ** (snrDb / 10)), g = gauss(rng(seed)), w = 2 * Math.PI * cfoHz / 20e6;
  for (let i = 0; i < n; i++) { const re = x[2 * i], im = x[2 * i + 1], cs = Math.cos(w * i), sn = Math.sin(w * i); x[2 * i] = re * cs - im * sn + s * g(); x[2 * i + 1] = re * sn + im * cs + s * g(); }
  return x;
}
function rx(x: Float32Array): OfdmFrame[] { const r = new OfdmRx(), got: OfdmFrame[] = []; r.onFrame = f => got.push(f); for (let i = 0; i < x.length; i += 8192) r.push(x.subarray(i, i + 8192)); return got; }

test('802.11 OFDM coding: punctured Viterbi round trips', () => {
  for (const p of ['1/2', '2/3', '3/4'] as const) {
    const bits = Array.from({ length: 120 }, (_, i) => ((i * 7) >> 2) & 1).concat(Array(6).fill(0));
    const c = puncture(convEncode(bits), p).map(b => (b ? 1 : -1));
    assert.deepEqual(Array.from(viterbi(c, bits.length, p)), bits, p);
  }
});

for (const mbps of [6, 9, 12, 18, 24, 36, 48, 54]) test(`802.11 OFDM ${mbps} Mbit/s: a frame through noise and a 40 kHz offset, FCS good`, () => {
  const body = Array.from({ length: 120 }, (_, i) => (i * 29 + mbps) & 255), psdu = withFcs(body);
  const snr = mbps >= 48 ? 28 : mbps >= 24 ? 20 : 12;
  const got = rx(air([ofdmPpdu(psdu, mbps)], snr, 40_000, mbps));
  assert.equal(got.length, 1, `${got.length} frames`);
  assert.equal(got[0].mbps, mbps); assert.ok(got[0].fcsOk); assert.deepEqual(Array.from(got[0].psdu), psdu);
  assert.ok(Math.abs(got[0].cfoHz - 40_000) < 5000, `${got[0].cfoHz}`);
});

test('802.11 OFDM: noise gives no frame', () => {
  const g = gauss(rng(3)), x = new Float32Array(2 * 400_000); for (let i = 0; i < x.length; i++) x[i] = g();
  assert.equal(rx(x).length, 0);
});

test('Wi-Fi processor: an access point, and Remote ID by beacon and by NAN, from 20 MS/s int8', async () => {
  const { WifiProcessor } = await import('../src/dsp/wifi/proc.js');
  const { beacon, nanRid } = await import('./lib/wifi.js');
  const { ridEncode } = await import('../src/dsp/remoteid.js');
  const pack = ridEncode.pack([ridEncode.basicId(1, 2, '1581F5FKD229400B0JZM'), ridEncode.location({ status: 2, dir: 90, speed: 5, vspeed: 0, lat: 52.3671, lon: 4.9035, altBaro: 100, altGeo: 102, height: 50, tenths: 1200 })]);
  const frames = [beacon({ bssid: 'AA:BB:CC:00:11:22', ssid: 'Cafe Wifi', channel: 6, rsn: true }), beacon({ bssid: '60:60:1F:00:00:01', ssid: 'DRONE-1', channel: 6, rid: { counter: 3, pack } }),
    nanRid('60:60:1F:00:00:02', 4, ridEncode.pack([ridEncode.basicId(1, 2, 'NANDRONE00000000001'), ridEncode.operatorId('NLD87astrdge12k8-xyz')]))];
  const x = air(frames.map(f => ofdmPpdu(withFcs(f), 6)), 15, -25_000, 7);
  let mx = 0; for (const v of x) mx = Math.max(mx, Math.abs(v));
  const iq = Int8Array.from(x, v => Math.round(v / mx * 100));
  const msgs: Record<string, unknown>[] = [], p = new WifiProcessor(m => msgs.push(m)); p.reset(20e6);
  for (let i = 0; i < iq.length; i += 262144) p.onIq(iq.subarray(i, i + 262144));
  (p as unknown as { postAt: number }).postAt = 0; p.onIq(new Int8Array(2));
  const t = msgs.filter(m => m.type === 'wifi').pop() as { aps: { bssid: string; ssid: string; channel: number; security: string }[]; drones: { mac: string; via: string; fields: { name: string; value: string }[] }[] };
  assert.deepEqual(t.aps.map(a => [a.bssid, a.ssid, a.channel, a.security]), [['AA:BB:CC:00:11:22', 'Cafe Wifi', 6, 'WPA2/3']]);
  const byMac = new Map(t.drones.map(d => [d.mac, d]));
  assert.equal(byMac.get('60:60:1F:00:00:01')?.via, 'beacon');
  assert.ok(byMac.get('60:60:1F:00:00:01')!.fields.some(f => f.value.includes('1581F5FKD229400B0JZM')));
  assert.ok(byMac.get('60:60:1F:00:00:01')!.fields.some(f => f.name === 'Drone position' && f.value.startsWith('52.367100')));
  assert.equal(byMac.get('60:60:1F:00:00:02')?.via, 'NAN');
  assert.ok(byMac.get('60:60:1F:00:00:02')!.fields.some(f => f.value.includes('NLD87astrdge12k8-xyz')));
});

test('Wi-Fi processor keeps up: 1 s of 20 MS/s noise', async () => {
  const { WifiProcessor } = await import('../src/dsp/wifi/proc.js');
  const iq = new Int8Array(2 * 20_000_000); let s = 1; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] = (s >> 24) / 4; }
  const p = new WifiProcessor(() => {}); p.reset(20e6); const t0 = performance.now();
  for (let i = 0; i < iq.length; i += 262144) p.onIq(iq.subarray(i, i + 262144));
  const secs = (performance.now() - t0) / 1000; console.log(`  1 s of 20 MS/s in ${secs.toFixed(2)} s`);
  assert.ok(secs < 3);
});

for (const [mbps, pre] of [[1, 'long'], [2, 'long'], [2, 'short']] as const) test(`802.11b DSSS ${mbps} Mbit/s, ${pre} preamble: a beacon through noise and a 50 kHz offset`, async () => {
  const { DsssRx } = await import('../src/dsp/wifi/dsss.js');
  const { dsssPpdu, beacon } = await import('./lib/wifi.js');
  const { parseFrame } = await import('../src/dsp/wifi/mac.js');
  const psdu = withFcs(beacon({ bssid: '00:11:22:33:44:55', ssid: 'Home 2.4', channel: 11, rsn: true }));
  const x = air([dsssPpdu(psdu, mbps, pre), dsssPpdu(psdu, mbps, pre)], 6, 50_000, 5);
  const r = new DsssRx(); const got: { psdu: Uint8Array; fcsOk: boolean; mbps: number; preamble: string }[] = []; r.onFrame = f => got.push(f);
  for (let i = 0; i < x.length; i += 8192) r.push(x.subarray(i, i + 8192));
  assert.equal(got.length, 2, `${got.length} frames, ${r.headers} headers`);
  for (const g of got) { assert.ok(g.fcsOk); assert.equal(g.mbps, mbps); assert.equal(g.preamble, pre); assert.equal(parseFrame(g.psdu)?.ssid, 'Home 2.4'); }
});
test('802.11b DSSS: noise and an OFDM frame give nothing', async () => {
  const { DsssRx } = await import('../src/dsp/wifi/dsss.js');
  const x = air([ofdmPpdu(withFcs(Array.from({ length: 200 }, (_, i) => i & 255)), 6)], 20, 0, 9);
  const r = new DsssRx(); let n = 0; r.onFrame = () => n++; r.push(x);
  const g = gauss(rng(2)), y = new Float32Array(2 * 300_000); for (let i = 0; i < y.length; i++) y[i] = g(); r.push(y);
  assert.equal(n, 0);
});
