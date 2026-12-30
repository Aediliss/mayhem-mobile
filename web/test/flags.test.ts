// FORK: flags from callsigns, MMSIs and aircraft addresses (flags.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callFlag, countryFlag, flagEmoji, flagHtml, icaoFlag, mmsiFlag } from '../src/flags.js';
import { callCountries } from '../src/callsign.js';
import { MID } from '../src/ais-info.js';
import { ft8RowHtml } from '../src/ham-rows.js';

test('every place the callsign and MMSI tables name has a flag', () => {
  const real = new Set(['AC', 'TA', 'XK']), names = new Intl.DisplayNames(['en'], { type: 'region' });
  const none = ['Spratly Islands', 'Order of Malta'];   // several countries claim the first; Unicode has no flag for the second
  for (const n of none) assert.equal(countryFlag(n), null);
  for (const n of [...callCountries(), ...Object.values(MID)]) {
    if (none.includes(n)) continue;
    const f = countryFlag(n); assert.ok(f, n); assert.equal(f.name, n);
    const cp = [...f.emoji].map(c => c.codePointAt(0)!);
    if (cp[0] === 0x1f3f4) continue;
    assert.equal(cp.length, 2, n);
    const iso = cp.map(c => String.fromCharCode(c - 0x1f1e6 + 65)).join('');
    assert.ok(real.has(iso) || names.of(iso) !== iso, `${n}: ${iso} is no region`);
  }
});

test('a callsign flies the flag of where it is used from', () => {
  const is = (call: string, cc: string) => assert.equal(callFlag(call)?.emoji, flagEmoji(cc), call);
  is('W1AW', 'us'); is('JA1ABC', 'jp'); is('DL1ABC', 'de'); is('GM4ABC', 'sct'); is('G4ABC', 'eng'); is('9A1A', 'hr'); is('G4ABC/4S7', 'lk'); is('K1ABC-9', 'us'); is('k1abc/p', 'us');
  is('KH6ABC', 'us'); assert.equal(callFlag('KH6ABC')!.name, 'Hawaii'); is('KP4AA', 'pr'); is('VK2ABC', 'au');
});

test('what does not say gets no flag', () => {
  for (const c of ['', undefined, 'WINLINK', 'CW1234', 'N0CALL', '@ALLCALL', '<...>', 'TNX', 'RR73', 'Q0ABC']) assert.equal(callFlag(c), null, String(c));
  assert.equal(mmsiFlag(970_123_456), null); assert.equal(mmsiFlag(999), null);
  for (const a of ['', undefined, '~A12345', 'F00001', '000001', 'FFFFFF', 'zzzzzz']) assert.equal(icaoFlag(a), null, String(a));
  assert.equal(flagHtml(null), '');
});

test('ships, coast stations and aircraft', () => {
  assert.equal(mmsiFlag(366_123_456)?.emoji, flagEmoji('us')); assert.equal(mmsiFlag(2_320_001)?.emoji, flagEmoji('gb')); assert.equal(mmsiFlag(351_000_000)?.emoji, flagEmoji('pa'));
  const is = (a: string, cc: string) => assert.equal(icaoFlag(a)?.emoji, flagEmoji(cc), a);
  is('A19E43', 'us'); is('c01234', 'ca'); is('3C6444', 'de'); is('406B90', 'gb'); is('4840D6', 'nl'); is('789012', 'hk'); is('780012', 'cn'); is('43EA00', 'im'); is('4001C5', 'ky');
  assert.equal(icaoFlag('4840D6')!.name, 'Netherlands');
});

test('a phone row flags the sender, not the station called', () => {
  const row = (text: string, mode = 'FT8') => ft8RowHtml({ utc: '121915', snr: -4, dt: 0.6, hz: 1291, text, mode }, 0);
  assert.ok(row('JA1ABC DL1ABC -03').includes(flagEmoji('de'))); assert.ok(!row('JA1ABC DL1ABC -03').includes(flagEmoji('jp')));
  assert.ok(row('CQ DX JA1ABC PM95').includes(flagEmoji('jp'))); assert.ok(row('K1ABC FN42 37', 'WSPR').includes(flagEmoji('us')));
  assert.ok(!row('TNX BOB 73 GL').includes('cflag'));
});
