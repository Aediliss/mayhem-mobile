// FORK: every Ham Radio DIGITAL tile leaves the receiver in a mode its decoder can work in (ui/digi-groups.ts, upstream's
// handler for its own), and a balloon lookup sends no more than a tenth of a degree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DIGI_GROUPS, LIST_MODES, digiRxMode, digiShows } from '../src/ui/digi-groups.js';
import { hubSondes } from '../src/sondehub.js';

const main = readFileSync(new URL('../src/main.ts', import.meta.url).pathname.replace('/.test-build/', '/'), 'utf8');

test('the fork\'s modes set sideband (AM for WWV) from FM, and leave a mode that works alone', () => {
  const upstream = new Set(['auto', 'off', 'ft8', 'cw', 'rtty', 'psk31', 'dmr', 'p25', 'sstv']);   // set by its own handler, or meant for any mode
  for (const id of DIGI_GROUPS.flatMap(g => g[1])) {
    const m = digiRxMode(id, 'NFM');
    if (upstream.has(id)) assert.equal(m, null, id); else assert.equal(m, id === 'wwv' ? 'AM' : 'USB', id);
    if (m) assert.equal(digiRxMode(id, m), null, id);
  }
  assert.equal(digiRxMode('psk63', 'LSB'), null); assert.equal(digiRxMode('ft4', 'LSB'), 'USB');
});

test('main.ts still draws and wires what a merge once dropped', () => {
  assert.match(main, /digiRxMode\(b\.dataset\.digi!/);
  assert.match(main, /<button class="chip" data-blewide/);
});

test('SondeHub is asked with the position rounded to 0.1 degree', async () => {
  const real = globalThis.fetch; let url = '';
  globalThis.fetch = (async (u: string) => { url = String(u); return new Response('{}'); }) as typeof fetch;
  try { await hubSondes(12.34567, -98.76543); } finally { globalThis.fetch = real; }
  assert.match(url, /lat=12\.3&lon=-98\.8&/);
});

test('a wide screen shows a mode the options it uses and no others', () => {
  const rows = (m: string) => ['pskhz', 'olivia', 'ifk', 'afsk', 'rtty', 'text'].filter(p => digiShows(p, m)).join(' ');
  assert.equal(rows('ft8'), ''); assert.equal(rows('wspr'), '');
  assert.equal(rows('psk31'), 'pskhz text'); assert.equal(rows('olivia'), 'pskhz olivia text'); assert.equal(rows('thor'), 'pskhz ifk text');
  assert.equal(rows('rtty'), 'rtty text'); assert.equal(rows('afsk'), 'afsk text'); assert.equal(rows('cw'), 'text');
  assert.equal(rows('auto'), 'pskhz rtty text');
  // every weak-signal mode fills the list: a new one has to be named there too
  assert.deepEqual([...LIST_MODES].sort(), [...DIGI_GROUPS.find(g => g[0] === 'WEAK SIGNAL')![1]].sort());
});
