// FORK: the logbook keeps what it says it kept, takes contacts that name only a band, and finds an old one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storeLog, mergeUnsaved, uniqueIds, importContacts, searchLog, qsoBand, qsoFreq, readTyped, whenText, LOG_KEY } from '../src/logbook.js';
import { fromAdif, toAdif, type Qso } from '../src/callsign.js';

const T = Date.UTC(2026, 11, 23, 6, 53, 23);
const qso = (o: Partial<Qso> = {}): Qso => ({ id: '1', call: 'W1TEST', ts: T, freq: 14_074_000, mode: 'FT8', rstS: '', rstR: '', name: '', qth: '', grid: '', notes: '', ...o });
const rec = (call: string, more = '', time = '065323') => `<CALL:${call.length}>${call}<QSO_DATE:8>20261223<TIME_ON:6>${time}${more}<MODE:2>CW<EOR>`;

test('a save that fails says so, and why', () => {
  const fails = (name: string) => ({ setItem: () => { throw Object.assign(new Error('no'), { name }); } });
  assert.equal(storeLog([qso()], fails('QuotaExceededError')), 'full');
  assert.equal(storeLog([qso()], fails('NS_ERROR_DOM_QUOTA_REACHED')), 'full');
  assert.equal(storeLog([qso()], fails('SecurityError')), 'blocked');
  const kept: string[] = [];
  assert.equal(storeLog([qso()], { setItem: (k, v) => { kept.push(k, v); } }), '');
  assert.equal(kept[0], LOG_KEY); assert.deepEqual(JSON.parse(kept[1]), [qso()]);
});
test('another tab\'s copy does not drop a contact still waiting to be saved', () => {
  const old = qso({ id: 'old', ts: T - 1000 }), waiting = qso({ id: 'new' }), theirs = qso({ id: 'theirs', ts: T - 500 });
  assert.deepEqual(mergeUnsaved([theirs, old], [waiting, old], new Set(['new'])).map(q => q.id), ['new', 'theirs', 'old']);
  assert.deepEqual(mergeUnsaved([old], [{ ...old, name: 'Ann' }], new Set(['old'])).map(q => q.name), ['Ann']);   // an edit
  assert.deepEqual(mergeUnsaved([theirs], [waiting, old], new Set()).map(q => q.id), ['theirs']);
  assert.deepEqual(mergeUnsaved([theirs, old], [waiting], new Set(['new']), new Set(['old'])).map(q => q.id), ['new', 'theirs']);   // a deletion not saved yet
});
test('a band without a frequency stays a band, in and out', () => {
  const [q] = fromAdif(rec('W1TEST', '<BAND:3>20M'));
  assert.deepEqual([q.freq, q.band, qsoBand(q), qsoFreq(q)], [0, '20m', '20m', '20m']);
  const adif = toAdif([q], '', '');
  assert.match(adif, /<BAND:3>20m/); assert.doesNotMatch(adif, /<FREQ:/);
  assert.equal(fromAdif(adif)[0].band, '20m');
});
test('a frequency gives the band; a band outside the table is kept beside it; neither is said', () => {
  const [a, b, c, d] = fromAdif(rec('W1A', '<BAND:3>20m<FREQ:6>14.074') + rec('W1B', '<BAND:4>630m<FREQ:5>0.475') + rec('W1C') + rec('W1D', '<BAND:3>40m<FREQ:3>abc'));
  assert.deepEqual([a.freq, a.band, qsoBand(a), qsoFreq(a)], [14_074_000, undefined, '20m', '14.0740']);
  assert.deepEqual([b.freq, qsoBand(b)], [475_000, '630m']);
  assert.equal(qsoFreq(c), 'no frequency');
  assert.deepEqual([d.freq, qsoFreq(d)], [0, '40m']);
});
test('a date nobody can read does not break the list', () => {
  const [q] = fromAdif('<CALL:5>W1BAD<QSO_DATE:8>notadate<EOR>');
  assert.ok(Number.isFinite(q.ts)); assert.equal(searchLog([q], 'w1bad').length, 1);
});
test('importing: once each, both bands of one minute, and the log given is not changed', () => {
  const file = fromAdif(rec('W1TEST', '<BAND:3>20m') + rec('W1TEST', '<BAND:3>40m') + rec('W1TEST', '<BAND:3>20m'));
  const have = [qso()], r = importContacts(have, file);                       // 14.074 in the log is the file's 20m
  assert.deepEqual([r.added, r.entries.length, have.length], [1, 2, 1]);
  assert.equal(importContacts(r.entries, file).added, 0);
  const both = importContacts([], file).entries;
  assert.equal(new Set(both.map(q => q.id)).size, 2);                         // deleting one leaves the other
});
test('contacts imported before the band was kept get it from the same file', () => {
  const file = fromAdif(rec('W1TEST', '<BAND:3>20m') + rec('W1TEST', '<BAND:3>40m'));
  const have = file.map(({ band, ...q }, i) => ({ ...q, id: `x${i}`, notes: 'mine' }));
  const r = importContacts(have, file);
  assert.deepEqual([r.added, r.filled, r.entries.map(qsoBand).sort()], [0, 2, ['20m', '40m']]);
  assert.ok(r.entries.every(q => q.notes === 'mine')); assert.equal(have[0].freq, 0); assert.ok(!('band' in have[0]));
});
test('ids already shared in a saved log are told apart', () => {
  assert.deepEqual(uniqueIds([qso(), qso(), qso({ id: '1-2' })]).map(q => q.id), ['1', '1-2', '1-2-2']);
});
test('search: every word, anywhere in the contact, the oldest too', () => {
  const log = Array.from({ length: 5000 }, (_, i) => qso({ id: String(i), call: `K${i % 10}A${String.fromCharCode(65 + i % 26)}`, ts: T - i * 86_400_000 }));
  log.push(qso({ id: 'z', call: 'JA1XYZ', name: 'José', qth: 'Tokyo', grid: 'PM95', notes: 'first DX', freq: 0, band: '15m', mode: 'CW', ts: Date.UTC(1999, 4, 1) }));
  for (const s of ['ja1', 'jose tokyo', '1999-05', 'PM95', '15m cw', 'japan', ' first  dx ']) assert.deepEqual(searchLog(log, s).map(q => q.id), ['z'], s);
  assert.equal(searchLog(log, 'ja1 40m').length, 0);
  assert.equal(searchLog(log, '  '), log);
});
test('a contact\'s time, frequency and mode typed by hand: only what changed, and only what can be read', () => {
  const was = { when: whenText(T), mhz: '14.074', mode: 'FT8' }; assert.equal(was.when, '2026-12-23 06:53');
  assert.deepEqual(readTyped(was, { ...was }), { set: {}, bad: '' });                       // the seconds of an untouched time stay
  assert.deepEqual(readTyped(was, { when: '2026-12-24 1:05z', mhz: '7,185 MHz', mode: 'ssb' }).set, { ts: Date.UTC(2026, 11, 24, 1, 5), freq: 7_185_000, mode: 'SSB' });
  assert.deepEqual(readTyped(was, { ...was, when: '2026-12-24 0105' }).set, { ts: Date.UTC(2026, 11, 24, 1, 5) });
  for (const when of ['', 'yesterday', '2026-02-30 10:00', '2026-13-01 10:00', '2026-12-24 25:00', '2026-12-24 10:75']) assert.match(readTyped(was, { ...was, when }).bad, /UTC/, when);
  for (const mhz of ['', '0', '-7', 'abc', '14.0.7']) assert.match(readTyped(was, { ...was, mhz }).bad, /MHz/, mhz);
  assert.match(readTyped(was, { ...was, mode: ' ' }).bad, /mode/);
});
