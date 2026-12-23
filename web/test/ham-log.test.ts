// FORK: what a LOG button sends to the logbook: the frequency, the mode and the time of what was heard, and the caller when known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hpContact, dialContact, clockMs } from '../src/ham-log.js';
import { hpCardHtml, hpLogHtml, hpLiveHtml, HAM_NAMER } from '../src/hamplus-ui.js';
import { toAdif, fromAdif, type Qso } from '../src/callsign.js';
import type { HpSnap } from '../src/dsp/hamplus/engine.js';

const T = Date.UTC(2026, 11, 23, 6, 53, 23);
const ident = (o: object) => ({ mode: 'DMR', callsign: '', radioId: 0, alias: '', tg: 0, group: true, dest: '', repeater: '', network: '', code: -1, slot: 0, encrypted: false, emergency: false, activity: '', text: '', position: null, signaling: [], ...o });
const tx = (o: object) => ({ id: 1, hz: 146_940_000, heardHz: 146_940_100, startMs: T, endMs: T + 4000, live: false, tone: 0, dcs: 0, offsetHz: 0, peakDb: 20, station: '', stationLabel: 'A', color: 0, callsign: '', direct: false, conv: 0, recorded: true, cw: '', ident: null, ...o });
const tile = (o: object) => ({ key: '146940000', hz: 146_940_000, label: '', use: '', kind: '', offset: '', inputHz: 0, nearMs: 0, tone: 0, dcs: 0, live: false, snrDb: 0, levelDb: 0, openMs: 0, lastMs: T, talkMs: 0, txs: 1, spark: [], callsign: '', stations: [], net: null, link: 0, unrecorded: 0, linkWith: 0, followed: false, muted: false, prio: false, mode: '', code: -1, idRepeater: '', idNetwork: '', talkers: [], liveIdent: null, ...o });
const snap = (rows: object[], tiles: object[] = [tile({})]) => ({ now: T + 60_000, rows, tiles, convs: [], playing: ['146940000'], stats: {}, replay: { active: false }, flood: null }) as unknown as HpSnap;

test('a transmission in the log: its channel, FM, and when it was heard, not when LOG was pressed', () => {
  const c = hpContact(snap([tx({ tone: 103.5 })]), 'tx:1')!;
  assert.deepEqual([c.freq, c.mode, c.ts, c.call], [146_940_000, 'FM', T, '']);
  assert.match(c.notes, /WA0RJE COLWICH/);
  assert.match(c.notes, /PL 103\.5/);
});
test('a channel: its latest transmission', () => {
  const s = snap([tx({ id: 1 }), tx({ id: 3, startMs: T + 9000 }), tx({ id: 4, hz: 146_520_000, startMs: T + 12_000 })]);
  assert.equal(hpContact(s, 'ch:146940000')!.ts, T + 9000);
});
test('a digital caller: the callsign and the mode as the logbook writes it', () => {
  const by = (mode: string, callsign: string) => { const c = hpContact(snap([tx({ callsign, ident: ident({ mode, callsign }) })]), 'tx:1')!; return [c.call, c.mode]; };
  assert.deepEqual(by('DMR', 'W1TEST'), ['W1TEST', 'DMR']);
  assert.deepEqual(by('D-STAR', 'W1TEST'), ['W1TEST', 'DSTAR']);
  assert.deepEqual(by('YSF', 'W1TEST-9'), ['W1TEST', 'C4FM']);
  assert.deepEqual(by('P25P2', ''), ['', 'P25']);
  assert.deepEqual(by('analog', ''), ['', 'FM']);
  assert.equal(by('DMR', '<b>X1</b>')[0], '');                                    // off the air: only a callsign is a callsign
});
test('the repeater\'s own CW ID is not the station worked', () => {
  const c = hpContact(snap([tx({ cw: 'W1RPT' })], [tile({ callsign: 'W1RPT' })]), 'tx:1')!;
  assert.equal(c.call, ''); assert.match(c.notes, /W1RPT/);
});
test('nothing to log: gone, or not a ham band', () => {
  assert.equal(hpContact(null, 'tx:1'), null);
  assert.equal(hpContact(snap([]), 'tx:1'), null);
  assert.equal(hpContact(snap([]), 'ch:146940000'), null);
  assert.equal(hpContact(snap([tx({ hz: 462_550_000 })]), 'tx:1'), null);
});
test('LOG is on the log, the card and the live bar of the ham bands, and not on CB', () => {
  const s = snap([tx({ live: true })]), html = [hpLogHtml(s), hpCardHtml(s, '146940000', T, { hold: '', mute: [], prio: [] }, new Set()), hpLiveHtml(s, T + 1000, true, '').html];
  for (const h of html) assert.match(h, /data-hplog="(tx:1|ch:146940000)"/);
  assert.doesNotMatch(hpLogHtml(s, { ...HAM_NAMER }), /data-hplog/);
  assert.doesNotMatch(hpLogHtml(snap([tx({ hz: 462_550_000 })])), /data-hplog/);
});
test('the dial: where it is, in the mode it is in, now, with the tone heard', () => {
  assert.deepEqual(dialContact(146_520_000, 'FM', T, 0), { call: '', freq: 146_520_000, mode: 'FM', ts: T, notes: '' });
  assert.equal(dialContact(146_940_000, 'FM', T, 103.5).notes, 'via WA0RJE COLWICH · PL 103.5');
  assert.equal(dialContact(14_074_000, 'FT8', T, 0, 'ISS').notes, 'via ISS');
});
test('a row\'s clock time is the last time it was that time', () => {
  const now = new Date(2026, 11, 23, 0, 5, 0).getTime();
  assert.equal(clockMs('00:04:30', now), now - 30_000);
  assert.equal(clockMs('23:59:00', now), now - 6 * 60_000);
  assert.equal(clockMs('soon', now), now);
});
test('digital voice goes out as ADIF names it and comes back the same', () => {
  for (const mode of ['DSTAR', 'C4FM', 'M17', 'DMR']) {
    const q: Qso = { id: '1', call: 'W1TEST', ts: T, freq: 146_940_000, mode, rstS: '59', rstR: '59', name: '', qth: '', grid: '', notes: '' };
    const adif = toAdif([q], '', '');
    assert.match(adif, /<MODE:12>DIGITALVOICE/); assert.equal(fromAdif(adif)[0].mode, mode);
  }
});
