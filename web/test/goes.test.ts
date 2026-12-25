// FORK: GOES HRIT (dsp/goes): Rice (CCSDS 121.0) round trips; the dual-basis RS; a downlink (a Rice-compressed image in
// two segments, an administrative text file, an EMWIN ZIP) through NRZ-M, the K=7 code and the packet layers into the
// processor; BPSK at 2.4 MS/s through noise and an offset on int8; noise gives nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riceDecode } from '../src/dsp/goes/rice.js';
import { TAL, TAL1, rsFixDual, HritDecoder, type LritFile } from '../src/dsp/goes/hrit.js';
import { GoesProcessor, GOES_RATE } from '../src/dsp/goes/proc.js';
import { riceEncode, lritImage, lritText, packets, vcdus, cadu, symbols, bpskIq } from './lib/goes.js';
import { gauss, rng } from './lib/iq.js';

const pix = (x: number, y: number) => Math.round(128 + 90 * Math.sin(x / 17) * Math.cos(y / 9)) & 255;

test('Rice: lines with smooth runs, flat runs and noise round trip; truncated data gives null', () => {
  const r = rng(5);
  const lines = [
    Array.from({ length: 500 }, (_, x) => pix(x, 3)),
    Array.from({ length: 333 }, (_, x) => (x > 50 && x < 250 ? 77 : (x * 3) & 255)),
    Array.from({ length: 256 }, () => Math.floor(r() * 256)),
  ];
  for (const l of lines) { const e = riceEncode(l, 8, 16), d = riceDecode(e, l.length, 8, 16, 49); assert.ok(d); assert.deepEqual([...d], l); }
  const e = riceEncode(lines[0], 8, 16); assert.equal(riceDecode(e.subarray(0, 20), 500, 8, 16, 49), null);
  assert.ok(riceEncode(lines[1], 8, 16).length < 333 * 0.6);   // it compresses
});

test('RS (255,223) ×4 in the dual basis: the basis tables invert; 16 byte errors a codeword are fixed, 17 are not', () => {
  for (let i = 0; i < 256; i++) assert.equal(TAL1[TAL[i]], i);
  const v = Uint8Array.from({ length: 892 }, (_, i) => (i * 37 + 11) & 255), c = cadu(v);
  // derandomised: an all-zero VCDU's CADU is the PN sequence itself
  const pn = cadu(new Uint8Array(892)); // all-zero VCDU → zero codewords → the CADU is the PN itself
  const plain = Uint8Array.from(c, (b, i) => (i < 4 ? b : b ^ pn[i]));
  const bad = plain.slice(); for (let k = 0; k < 16; k++) for (let i = 0; i < 4; i++) bad[4 + (k * 13 % 255) * 4 + i] ^= 0x5a;
  assert.equal(rsFixDual(bad), 64); assert.deepEqual([...bad.subarray(4, 896)], [...v]);
  const worse = plain.slice(); for (let k = 0; k < 17; k++) worse[4 + (k * 13 % 255) * 4] ^= 0x5a;
  assert.equal(rsFixDual(worse), -1);
});

async function downlink(): Promise<Int8Array> {
  const zipBody = new TextEncoder().encode('ZCZC WEATHER STATEMENT\nNational Weather Service\nNNNN\n');
  const comp = new Uint8Array(await new Response(new Blob([zipBody]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const name = 'A_FPUS51KWBC.TXT', zip = Uint8Array.from([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, comp.length & 255, comp.length >> 8, 0, 0, zipBody.length & 255, zipBody.length >> 8, 0, 0, name.length, 0, 0, 0, ...Array.from(name, c => c.charCodeAt(0)), ...comp]);
  const em = lritText('Z_EMWIN_A_FPUS51KWBC.ZIP', '', 2, 9);
  const emHeaders = em.headers.slice(); emHeaders[emHeaders.length - 1] = 10;   // NOAA compression 10: ZIP
  const bits = zip.length * 8; for (let i = 0; i < 4; i++) emHeaders[12 + i] = (bits >>> (8 * (3 - i))) & 255;
  const seg = (n: number) => lritImage(`OR_ABI-L2-CMIPF-M6C13_G16_s2024_seg${n}`, { columns: 400, lines: 20, pixel: (x, y) => pix(x, y + 20 * (n - 1)), rice: true, segment: [42, n, 20 * (n - 1), 2] });   // [image, segment, start line, segments]
  const s2 = seg(2);
  const pk = [...packets(seg(1), 100, 1), ...packets(lritText('ADMIN_MESSAGE.TXT', 'GOES-19 is GOES-East as of April 7.\n'), 200, 2), ...packets(s2, 100, 3), ...packets({ headers: emHeaders, chunks: [zip] }, 300, 4)];
  return symbols(vcdus(pk, 2).map(cadu));
}

test('a downlink through the link layers: the image from two Rice segments, the admin text, the EMWIN ZIP inflated', async () => {
  const sym = await downlink(), msgs: Record<string, unknown>[] = [], p = new GoesProcessor(m => msgs.push(m));
  const g = gauss(rng(1));
  for (let i = 0; i < 3000; i++) p.dec.pushSymbol(Math.round(60 * g()));
  for (const s of sym) p.dec.pushSymbol(Math.max(-127, Math.min(127, Math.round(s * 70 + 25 * g()))));
  for (let i = 0; i < 40000; i++) p.dec.pushSymbol(Math.round(60 * g()));
  await new Promise(r => setTimeout(r, 50));
  assert.equal(p.dec.st.crcBad, 0); assert.equal(p.dec.st.files, 4);   // (the noise after it fails RS until the lock drops)
  const img = msgs.filter(m => m.type === 'goesImage').pop() as { w: number; h: number; px: Uint8Array; segs: number; maxSeg: number };
  assert.equal(img.segs, 2); assert.equal(img.w, 400); assert.equal(img.h, 40);
  for (const [x, y] of [[0, 0], [123, 7], [399, 19], [10, 20], [250, 39]]) assert.equal(img.px[y * 400 + x], pix(x, y), `${x},${y}`);
  const texts = msgs.filter(m => m.type === 'goesText').map(m => `${m.name}|${m.text}`);
  assert.ok(texts.some(t => t.startsWith('ADMIN_MESSAGE.TXT|GOES-19')));
  assert.ok(texts.some(t => t.includes('A_FPUS51KWBC.TXT') && t.includes('ZCZC WEATHER STATEMENT')), texts.join(' / '));
});

test('BPSK at 2.4 MS/s (2.59 samples a symbol) through noise and a 9 kHz offset, int8, into the processor', async () => {
  const sym = await downlink(), iq = bpskIq(sym, 927_000, GOES_RATE, 9000), g = gauss(rng(2));
  const q = Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round((v + 0.3 * g()) * 40))));
  const files: LritFile[] = [], p = new GoesProcessor(() => undefined); p.reset(GOES_RATE);
  const f0 = p.file.bind(p); p.file = f => { files.push(f); f0(f); };
  for (let i = 0; i < q.length; i += 65536) p.onIq(q.subarray(i, i + 65536));
  for (let i = 0; i < 40000; i++) p.dec.pushSymbol(0);
  assert.ok(files.length >= 3, `${files.length} files · ${JSON.stringify(p.dec.st)}`);
  assert.ok(files.some(f => f.name === 'ADMIN_MESSAGE.TXT'));
});

test('noise: no sync, no frame, no file', () => {
  const d = new HritDecoder(), r = rng(9), log: string[] = []; let n = 0; d.onFile = () => n++; d.onLog = l => log.push(l);
  for (let i = 0; i < 6_000_000; i++) d.pushSymbol(Math.round((r() - 0.5) * 200));
  assert.equal(n, 0); assert.equal(d.st.files, 0); assert.equal(d.st.frames, 0); assert.deepEqual(log, []);   // live on empty air it said "HRIT sync" every 2 s
});
