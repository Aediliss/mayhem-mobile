// FORK: your own repeater list: a CHIRP CSV file in, checked cell by cell, kept in the browser, and never trusted as HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChirp, loadMine, saveMine, clearMine, mineName, MAX_ROWS } from '../src/local/my-repeaters.js';
import { mineHtml } from '../src/local/my-repeaters-ui.js';
import { hpName } from '../src/hamplus-ui.js';

const HEAD = 'Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE';
const row = (o: { name?: string; f?: string; dup?: string; off?: string; tone?: string; r?: string; c?: string; dtcs?: string; cross?: string; mode?: string; note?: string }) =>
  ['1', o.name ?? 'TEST', o.f ?? '146.940000', o.dup ?? '', o.off ?? '0.600000', o.tone ?? '', o.r ?? '88.5', o.c ?? '91.5', o.dtcs ?? '023', 'NN', '023', o.cross ?? 'Tone->Tone', o.mode ?? 'FM', '5.00', '', '5.0W', o.note ?? '', '', '', '', ''].join(',');
const csv = (...rows: string[]) => [HEAD, ...rows].join('\r\n') + '\r\n';
const one = (o: Parameters<typeof row>[0]) => parseChirp(csv(row(o))).list[0];
const evil = '<img src=x onerror=alert(1)>';

/** Run with a localStorage of our own; [full] refuses to write, as a full or blocked one does. */
function withStore(fn: (kept: Map<string, string>) => void, full = false): void {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('QuotaExceededError'); kept.set(k, v); }, removeItem: (k: string) => void kept.delete(k) } });
  try { fn(kept); } finally { clearMine(); if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete (globalThis as Record<string, unknown>).localStorage; }
}

test('a repeater reads as CHIRP wrote it: frequency, shift, tone, name and note', () => {
  assert.deepEqual(one({ name: 'W1TEST', dup: '-', tone: 'Tone', r: '103.5', note: '"Hill, north side"' }),
    { hz: 146_940_000, shift: -600_000, tone: 103.5, dcs: 0, mode: 'FM', name: 'W1TEST', note: 'Hill, north side' });
});
test('duplex: plus, minus, simplex, a split as the difference, and transmit off', () => {
  assert.equal(one({ f: '444.000000', dup: '+', off: '5.000000' }).shift, 5_000_000);
  assert.equal(one({ dup: '' }).shift, 0);                                        // the offset cell is filled in but unused
  assert.equal(one({ dup: 'split', off: '147.940000' }).shift, 1_000_000);
  assert.equal(one({ dup: 'off' }).shift, null);
});
test('the tone is the one the repeater wants to hear', () => {
  assert.deepEqual([one({ tone: 'TSQL', r: '88.5', c: '123.0' }).tone, one({ tone: '' }).tone], [123, 0]);
  assert.deepEqual([one({ tone: 'DTCS', dtcs: '023' }).dcs, one({ tone: 'DTCS', dtcs: '023' }).tone], [23, 0]);
  assert.equal(one({ tone: 'Cross', cross: 'Tone->DTCS', r: '100.0' }).tone, 100);
  assert.equal(one({ tone: 'Cross', cross: 'DTCS->Tone', dtcs: '754' }).dcs, 754);
  assert.deepEqual([one({ tone: 'Cross', cross: '->Tone' }).tone, one({ tone: 'Cross', cross: '->Tone' }).dcs], [0, 0]);
});
test('columns are found by name: other orders, a byte order mark, and older files without the late columns', () => {
  assert.equal(parseChirp('\uFEFFName,Mode,Frequency\nHILL,NFM,146.52\n').list[0].hz, 146_520_000);
});
test('bad rows are left out and counted, good ones stay; the same repeater twice is kept once', () => {
  const got = parseChirp(csv(row({ name: 'GOOD' }), row({ f: 'abc' }), row({ f: '-5' }), row({ f: '1e3' }), row({ f: '99999' }), row({ name: 'GOOD' }), ''));
  assert.deepEqual([got.list.length, got.skipped, got.twice], [1, 4, 1]);
});
test('a bad file says what is wrong', () => {
  assert.throws(() => parseChirp(''), /empty/i);
  assert.throws(() => parseChirp('<html><body>Not found</body></html>'), /CHIRP CSV/);
  assert.throws(() => parseChirp('\u0000\u0001PNG\r\n\u001a'), /CHIRP CSV/);
  assert.throws(() => parseChirp('Name;Frequency;Mode\nX;146.52;FM\n'), /semicolon/i);
  assert.throws(() => parseChirp(csv()), /no repeaters/i);
  assert.throws(() => parseChirp(csv(row({ f: 'x' }), row({ f: 'y' }))), /none of the 2 rows/i);
  assert.throws(() => parseChirp(csv(...Array.from({ length: MAX_ROWS + 1 }, (_, i) => row({ f: (146 + i / 1e4).toFixed(6) })))), /too many/i);
});
test('words from the file cannot run as script, hide text or run on forever', () => {
  const r = one({ name: evil, note: `a\u0007b\u202Ec${'x'.repeat(5000)}` });
  assert.ok(r.name.length <= 40 && r.note.length <= 120);
  assert.doesNotMatch(r.note, /[\u0000-\u001f\u202e]/);
  const html = mineHtml([r, { ...r, mode: evil }], true, evil);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});
test('the list is kept between visits, and removed', () => withStore(kept => {
  assert.deepEqual(loadMine(), []);
  const list = parseChirp(csv(row({ name: 'W1TEST' }))).list;
  assert.equal(saveMine(list), true);
  assert.deepEqual(loadMine(), list);
  assert.equal(mineName(146_941_000), 'W1TEST');                                // within 2.5 kHz
  clearMine();
  assert.deepEqual([loadMine(), mineName(146_940_000), kept.size], [[], '', 0]);
}));
test('a store that is full says so, and the list still works for this visit', () => withStore(() => {
  assert.equal(saveMine(parseChirp(csv(row({ name: 'W1TEST' }))).list), false);
  assert.equal(mineName(146_940_000), 'W1TEST');
}, true));
test('what was kept is checked again: junk in the store is not a repeater', () => withStore(kept => {
  for (const junk of ['{', '5', 'null', '[1,null,{"hz":"x"},{"hz":146940000,"name":{}}]']) { kept.set('mm.repeaters.mine.v1', junk); assert.deepEqual(loadMine(), [], junk); }
}));
test('a Repeaters tile takes the name from your list, before the built-in one; a CW ID still wins', () => withStore(() => {
  const tile = { hz: 146_940_000, callsign: '', label: '2M REPEATER OUTPUTS', tone: 0 } as unknown as Parameters<typeof hpName>[0];
  assert.equal(hpName(tile), 'WA0RJE COLWICH');
  saveMine(parseChirp(csv(row({ name: 'Mine' }))).list);
  assert.equal(hpName(tile), 'MINE');
  assert.equal(hpName({ ...tile, callsign: 'W0XYZ' } as typeof tile), 'W0XYZ');
}));
test('two of yours on one frequency: the tone heard says which, else both are owned up to', () => withStore(() => {
  saveMine(parseChirp(csv(row({ name: 'NORTH', tone: 'Tone', r: '88.5' }), row({ name: 'SOUTH', tone: 'Tone', r: '103.5' }))).list);
  assert.equal(mineName(146_940_000, 103.5), 'SOUTH');
  assert.equal(mineName(146_940_000), 'NORTH OR 1 MORE');
}));
