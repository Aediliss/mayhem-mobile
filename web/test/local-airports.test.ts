import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AIRPORTS, AIRBAND, MILAIR } from '../src/local/airports.js';
import { cardHtml } from '../src/local/airports-ui.js';

test('every frequency is airband on its raster (catches typos)', () => {
  const ids = new Set<string>();
  for (const a of AIRPORTS) {
    assert.match(a.id, /^[A-Z0-9]{3}$/, a.id);
    assert.ok(!ids.has(a.id), `duplicate ${a.id}`); ids.add(a.id);
    assert.equal(a.source, `https://adip.faa.gov/agis/public/#/airportData/${a.id}`, `${a.id}: source is the FAA's page for it`);
    assert.ok(a.freqs.length, a.id);
    const seen = new Set<string>();
    for (const f of a.freqs) {
      const id = `${a.id} ${f.what} ${f.hz / 1e6}`;
      const band = f.uhf ? MILAIR : AIRBAND;
      assert.ok(f.hz >= band.lo && f.hz <= band.hi, `${id}: outside ${f.uhf ? 'military UHF' : 'civil airband'}`);
      assert.equal(f.hz % 25_000, 0, `${id}: off the 25 kHz raster`);
      assert.ok(!seen.has(`${f.hz}`), `${id}: listed twice`); seen.add(`${f.hz}`);
    }
    if (!a.towered) assert.ok(a.freqs.some(f => f.what === 'CTAF'), `${a.id}: a field with no tower needs its CTAF`);
    else assert.ok(a.freqs.some(f => f.what === 'TOWER'), `${a.id}: a towered field needs its tower`);
  }
  const ict = AIRPORTS.find(a => a.id === 'ICT')!;
  assert.equal(ict.freqs.find(f => f.what === 'TOWER' && !f.uhf)!.hz, 118_200_000);
  assert.equal(ict.freqs.find(f => f.what === 'ATIS')!.hz, 125_150_000);
});

test('the card folds the small fields and military UHF away', () => {
  const short = cardHtml(false), long = cardHtml(true);
  assert.match(short, /ICT · EISENHOWER NATIONAL/);
  assert.doesNotMatch(short, /AAO ·|· UHF/);
  assert.match(long, /AAO · COLONEL JAMES JABARA[\s\S]*?122\.700<small>CTAF/);
  assert.match(long, /291\.775<small>TOWER · UHF/);
  // the apps it attaches to still exist
  const main = readFileSync('src/main.ts', 'utf8');
  for (const id of ['adsb', 'uat', 'audio']) assert.ok(main.includes(`id: '${id}'`), id);
});

test('the card shows in Flights, Flight UAT and Airband, all real apps', async () => {
  const { CARD_APPS } = await import('../src/local/airports-ui.js');
  const main = readFileSync('src/main.ts', 'utf8');
  assert.deepEqual(CARD_APPS, ['adsb', 'uat', 'airband']);
  for (const id of CARD_APPS) assert.ok(main.includes(`id: '${id}'`), id);
});
