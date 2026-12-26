// FORK: ADIF files shaped as other programs write them (made-up contacts), and what comes back out (adif.ts, callsign.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adifMode, adifRecords } from '../src/adif.js';
import { fromAdif, toAdif } from '../src/callsign.js';

test('WSJT-X: lowercase tags, a header in one line', () => {
  const [a, b] = fromAdif(`WSJT-X ADIF Export<eoh>
<call:5>W1AAA <gridsquare:4>FN42 <mode:3>FT8 <rst_sent:3>-10 <rst_rcvd:3>-05 <qso_date:8>20261224 <time_on:6>013015 <qso_date_off:8>20261224 <time_off:6>013115 <band:3>20m <freq:9>14.075234 <station_callsign:6>N0CALL <my_gridsquare:6>FN31pr <eor>
<call:5>W1BBB <mode:4>MFSK <submode:3>FT4 <qso_date:8>20261224 <time_on:6>014000 <band:3>40m <freq:8>7.048500 <eor>`);
  assert.deepEqual([a.call, a.mode, a.freq, a.rstS, a.rstR, a.grid, new Date(a.ts).toISOString()], ['W1AAA', 'FT8', 14_075_234, '-10', '-05', 'FN42', '2026-12-24T01:30:15.000Z']);
  assert.deepEqual([b.mode, b.freq], ['FT4', 7_048_500]);
});
test('LoTW and QRZ: application fields, type letters, a header with fields of its own', () => {
  const [q, ...rest] = fromAdif(`ARRL Logbook of the World Status Report
<PROGRAMID:4>LoTW
<APP_LoTW_NUMREC:1>1
<eoh>
<APP_LoTW_OWNCALL:6>N0CALL
<CALL:7>VE3/W1A
<BAND:3>40M
<FREQ:7>7.18500
<MODE:3>SSB
<QSO_DATE:8>20261201 // the day
<TIME_ON:4>0215
<app_qrzlog_logid:9:N>123456789
<QSL_RCVD:1>Y
<eor>
<APP_LoTW_EOF>`);
  assert.equal(rest.length, 0);
  assert.deepEqual([q.call, q.mode, q.freq, new Date(q.ts).toISOString().slice(0, 16)], ['VE3/W1A', 'SSB', 7_185_000, '2026-12-01T02:15']);
  const back = toAdif([q], '', ''); assert.match(back, /<MODE:3>SSB/); assert.doesNotMatch(back, /SUBMODE|USB/);   // it was LSB, or nobody knows
});
test('lengths in characters or in bytes, with and without a space after', () => {
  for (const [n, gap] of [[4, ''], [5, ''], [4, ' '], [5, ' ']] as const) {
    const [q] = fromAdif(`<EOH><CALL:5>W1AAA<NAME:${n}>José${gap}<QTH:5>Paris<EOR>`);
    assert.deepEqual([q.name, q.qth], ['José', 'Paris'], `${n}${gap}`);
  }
});
test('a tag inside a comment is text', () => {
  const t = 'he said <EOR> and <CALL:5>', r = adifRecords(`<CALL:5>W1AAA<COMMENT:${t.length}>${t}<BAND:3>20m<EOR><CALL:5>W1BBB<EOR>`);
  assert.deepEqual(r.map(x => x.CALL), ['W1AAA', 'W1BBB']); assert.equal(r[0].COMMENT, t); assert.equal(r[0].BAND, '20m');
});
test('no header, a last record without its end, and things that are not ADIF', () => {
  assert.equal(fromAdif('<CALL:5>W1AAA<EOR><CALL:5>W1BBB<MODE:2>CW').length, 2);
  for (const t of ['', 'hello', '<html><body>no</body></html>', '<CALL:0><EOR>', '<CALL:999>W1']) assert.ok(fromAdif(t).length <= 1, t);
  assert.equal(fromAdif('<html><body>no</body></html>').length, 0);
});
test('modes go out under the names ADIF lists, and come back as they were', () => {
  const want: Record<string, string> = { FT4: 'MFSK/FT4', JS8: 'MFSK/JS8', Q65: 'MFSK/Q65', FST4W: 'MFSK/FST4W', MFSK32: 'MFSK/MFSK32', PSK31: 'PSK/PSK31', PSK125: 'PSK/PSK125', QPSK31: 'PSK/QPSK31', DOMINOEX: 'DOMINO/DOMINOEX',
    USB: 'SSB/USB', LSB: 'SSB/LSB', SSB: 'SSB/', FT8: 'FT8/', CW: 'CW/', FM: 'FM/', RTTY: 'RTTY/', MSK144: 'MSK144/', JT65: 'JT65/', OLIVIA: 'OLIVIA/', 'OLIVIA 8/250': 'OLIVIA/OLIVIA 8/250', DSTAR: 'DIGITALVOICE/DSTAR', P25: 'DIGITALVOICE/P25', THOR: 'THOR/', HELL: 'HELL/', PSK2K: 'PSK2K/' };
  for (const [m, w] of Object.entries(want)) {
    assert.equal(adifMode(m).join('/'), w, m);
    const q = { id: '1', call: 'W1AAA', ts: 0, freq: 14_074_000, mode: m, rstS: '', rstR: '', name: '', qth: '', grid: '', notes: '' };
    assert.equal(fromAdif(toAdif([q], '', ''))[0].mode, m);
  }
});
test('an imported contact goes out with the station that made it, a new one with yours', () => {
  const [old] = fromAdif('<CALL:5>W1AAA<STATION_CALLSIGN:6>N0CALL<MY_GRIDSQUARE:4>EM12<EOR>');
  const out = toAdif([old, { ...old, id: '2', call: 'W1BBB', stn: undefined, stnGrid: undefined }], 'N0NEW', 'FN31').split('\n').filter(l => l.includes('CALL:5'));
  assert.match(out[0], /<STATION_CALLSIGN:6>N0CALL<MY_GRIDSQUARE:4>EM12/); assert.match(out[1], /<STATION_CALLSIGN:5>N0NEW<MY_GRIDSQUARE:4>FN31/);
});
