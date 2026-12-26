// FORK: what the wide FT8 list says about each station (ftx-row.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compass, ftxRowHtml, whoIs, workedIn } from '../src/ftx-row.js';
import { offlineInfo, type Qso } from '../src/callsign.js';

const row = (text: string) => ({ utc: '121915', snr: -4, dt: 0.6, hz: 1291, text });
const qso = (call: string, freq: number, country?: string): Qso => ({ id: call, call, ts: 0, freq, mode: 'FT8', rstS: '', rstR: '', name: '', qth: '', grid: '', notes: '', country });
const base = { beacon: false, dial: 14_074_000, me: { lat: 40, lon: -100 }, worked: workedIn([]), gridOf: () => '' };

test('country from the prefix, distance and direction from the grid', () => {
  const w = whoIs(row('CQ K1ABC FN42'), base)!;
  assert.equal(w.call, 'K1ABC'); assert.equal(w.country, 'United States'); assert.ok(w.km! > 2300 && w.km! < 2500, String(w.km)); assert.equal(compass(w.deg), 'E');
  assert.equal(whoIs(row('CQ DX R6WA LN32'), base)!.call, 'R6WA');
  assert.equal(whoIs(row('OH3NIV ZS6S -03'), base)!.call, 'ZS6S');       // the sender, not the one called
  assert.equal(whoIs(row('OH3NIV ZS6S -03'), base)!.km, null);
  assert.ok(whoIs(row('OH3NIV ZS6S -03'), { ...base, gridOf: c => c === 'ZS6S' ? 'KG33' : '' })!.km! > 10_000);   // sent earlier
  assert.equal(whoIs(row('OH3NIV ZS6S RR73'), base)!.km, null);
  assert.equal(whoIs(row('K1ABC FN42 37'), { ...base, beacon: true })!.call, 'K1ABC');
});

test('nothing is made up for a line without a callsign', () => {
  for (const t of ['TNX BOB 73 GL', 'RY8CAA <...> RR73', '<...>', 'CQ <...>', 'CQ', '']) assert.equal(whoIs(row(t), base), null, t);
});

test('the logbook: worked is per band, a new country only against a log that has any', () => {
  const worked = workedIn([qso('K1ABC', 14_074_000, 'UNITED STATES OF AMERICA')]);
  assert.equal(whoIs(row('CQ K1ABC FN42'), { ...base, worked })!.note, 'worked');
  assert.equal(whoIs(row('CQ K1ABC FN42'), { ...base, worked, dial: 7_074_000 })!.note, '');
  assert.equal(whoIs(row('CQ R6WA LN32'), { ...base, worked })!.note, 'new country');
  assert.equal(whoIs(row('CQ R6WA LN32'), base)!.note, '');
});

test('a call that is still a hash hides the one called, not the sender', () => {
  assert.equal(whoIs(row('<...> KW8CW EM75'), base)!.call, 'KW8CW');
  assert.ok(whoIs(row('<...> KW8CW EM75'), base)!.km! > 1000);
  assert.equal(whoIs(row('<...> 37'), { ...base, beacon: true }), null);
});

test('W1AW on tour: the call area and state after the slash is not a foreign prefix', () => {
  for (const c of ['W1AW/2NJ', 'W1AW/4SC', 'W1AW/2MD', 'W1AW/0NE', 'W1AW/9WI']) assert.equal(whoIs(row(`CQ ${c}`), base)!.country, 'United States', c);
  assert.match(offlineInfo('W1AW/2NJ').qth!, /call area 2 .*\/2NJ/);
  assert.equal(offlineInfo('W1AW/KH6').country, 'Hawaii'); assert.equal(offlineInfo('MM/W1AW').country, 'Scotland'); assert.equal(offlineInfo('W1AW/6').country, 'United States');
  assert.equal(offlineInfo('4S7AB').country, 'Sri Lanka'); assert.equal(offlineInfo('G4ABC/4S7').country, 'Sri Lanka');
  const worked = workedIn([qso('W1AW/2NJ', 14_074_000)]);   // each state is its own contact
  assert.equal(whoIs(row('CQ W1AW/2NJ'), { ...base, worked })!.note, 'worked');
  assert.equal(whoIs(row('CQ W1AW/0NE'), { ...base, worked })!.note, '');
});

test('text off the air is never markup', () => {
  assert.ok(!ftxRowHtml(row('<img src=x> A1A 73'), 0, null, String).includes('<img'));
});
