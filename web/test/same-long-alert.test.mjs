import test from 'node:test';
import assert from 'node:assert/strict';
import { SAME_EVENTS, SameDecoder } from '../dist/dsp/same.js';

const RATE = 24_000, BAUD = 520 + 5 / 6;
/** One copy of a header as sent: sixteen preamble bytes, then the text, LSB first, mark 2083.3 Hz and space 1562.5 Hz. */
function copy(text) {
  const bytes = [...Array(16).fill(0xab), ...Array.from(text, c => c.charCodeAt(0))];
  const bits = bytes.flatMap(v => Array.from({ length: 8 }, (_, i) => (v >> i) & 1));
  const out = new Float32Array(Math.ceil(bits.length * RATE / BAUD)); let ph = 0;
  for (let i = 0; i < out.length; i++) { ph += 2 * Math.PI * (bits[Math.min(bits.length - 1, Math.floor(i * BAUD / RATE))] ? 2083.33 : 1562.5) / RATE; out[i] = Math.sin(ph); }
  return out;
}

for (const n of [3, 31]) test(`an alert for ${n} counties is voted from its three copies and told once`, () => {
  const counties = Array.from({ length: n }, (_, i) => `0201${String(2 * i + 1).padStart(2, '0')}`).join('-');
  const head = `ZCZC-WXR-TOR-${counties}+0045-3580123-KICT/NWS-`, quiet = new Float32Array(RATE), parts = [quiet];
  // each copy with a different letter spoilt: only all three together give the text back
  for (const f of [0.3, 0.5, 0.8]) { const at = Math.floor(f * head.length); parts.push(copy(head.slice(0, at) + '#' + head.slice(at + 1)), quiet); }
  parts.push(quiet, quiet, quiet);
  const out = [], d = new SameDecoder(m => { if (m.type === 'same' && m.event === 'header') out.push(m); });
  for (const p of parts) for (let i = 0; i < p.length; i += 1000) { const c = p.slice(i, i + 1000); d.onFm(c, c.length, RATE); }
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].raw, out[0].repeats], [head, 3]);
});

test('the event codes added since 2017 have names', () => {
  for (const c of ['SQW', 'SSW', 'SSA', 'BLU', 'MEP']) assert.ok(SAME_EVENTS[c], c);
});
