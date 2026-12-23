// FORK: several radios at once: who may open which radio, where a found signal goes, the combined list, saved settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HeardList, comesBack, familyOf, heard, heldBy, listenerFor, openingPanels, radioIds, readPanels, runnerFor, scopedKey, type DeckState, type Panel, type Peer } from '../src/multi/plan.js';
import { APP_NEEDS, type RadioLimits } from '../src/radio.js';
import { HACKRF_LIMITS } from '../src/hackrf.js';

const H = '1d50:6089:AAAA', S = '1d50:6018:0', R = 'bda:2838:00000001';
const rtl: RadioLimits = { minHz: 24e6, maxHz: 1766e6, rates: [[900_001, 3_200_000]], canTransmit: false };
const peer = (n: number, limits: RadioLimits | null, app: string | null = null, running = true): Peer => ({ n, state: { app, title: '', hz: 1e8, mode: 'NFM', label: '', running, limits } as DeckState });

test('two dongles with the same serial number are two radios', () => {
  const d = { vendorId: 0x0bda, productId: 0x2838, serialNumber: '00000001' };
  assert.deepEqual(radioIds([d, { ...d }, { vendorId: 0x1d50, productId: 0x6089, serialNumber: 'AAAA' }]), [R, `${R}#2`, H]);
  assert.equal(familyOf(R), 'rtlsdr'); assert.equal(familyOf(H), 'hackrf'); assert.equal(familyOf('456:b673:'), 'pluto');
});
test('a radio belongs to one panel', () => {
  const p: Panel[] = [{ n: 1, radio: H, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(heldBy(p, 1, R), 2); assert.equal(heldBy(p, 2, R), ''); assert.equal(heldBy(p, 1, `${R}#2`), '');
});
test('a panel reconnects to its own radio only', () => {
  const p: Panel[] = [{ n: 1, radio: H, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(comesBack(p, 1, H, false), true); assert.equal(comesBack(p, 2, H, false), false); assert.equal(comesBack(p, 2, H, true), false);
});
test('the HackRF a PortaPack comes back as goes to the panel that switched it', () => {
  const p: Panel[] = [{ n: 1, radio: S, app: null }, { n: 2, radio: R, app: null }];
  assert.equal(comesBack(p, 1, H, true), true); assert.equal(comesBack(p, 1, H, false), false); assert.equal(comesBack(p, 2, H, true), false);
  assert.equal(comesBack([...p, { n: 3, radio: H, app: null }], 1, H, true), false, 'not one another panel has');
});
test('opening: last time\'s panels whose radios are here, then one for each other radio', () => {
  assert.deepEqual(openingPanels([{ n: 4, radio: R, app: 'adsb' }, { n: 5, radio: 'gone', app: 'ais' }], [H, R], 4), [{ n: 1, radio: R, app: 'adsb' }, { n: 2, radio: H, app: null }]);
  assert.equal(openingPanels([], [H, R, 'a', 'b', 'c'], 4).length, 4);
  assert.deepEqual(readPanels('{"x":1}'), []); assert.deepEqual(readPanels('nonsense'), []); assert.deepEqual(readPanels(null), []);
});
test('a found signal goes to a running radio that reaches it, not one that is searching', () => {
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS, 'search'), peer(2, rtl)], 1, 162.55e6), 2);
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS, 'search'), peer(2, rtl)], 1, 2.45e9), null, 'past the dongle');
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS), peer(2, rtl, null, false)], 1, 162.55e6), null, 'not running');
  assert.equal(listenerFor([peer(1, HACKRF_LIMITS), peer(2, rtl, 'search'), peer(3, rtl)], 1, 162.55e6), 3);
});
test('an app the dongle cannot run is offered to the HackRF', () => {
  assert.equal(runnerFor([peer(1, HACKRF_LIMITS), peer(2, rtl)], 2, APP_NEEDS.btle), 1);
  assert.equal(runnerFor([peer(2, rtl), peer(3, rtl)], 2, APP_NEEDS.btle), null);
});
test('gain is kept per radio, bookmarks are shared', () => {
  assert.equal(scopedKey('mayhem.gain', 'rtlsdr'), 'mayhem.gain@rtlsdr'); assert.equal(scopedKey('mayhem.bookmarks', 'rtlsdr'), 'mayhem.bookmarks');
});
test('the list: one line per aircraft, newest first, raw frames left out', () => {
  const l = new HeardList(3), t = '2026-12-22T00:00:00Z';
  const plane = (alt: number) => ({ t, app: 'adsb', kind: 'adsb.aircraft', data: { icao: 'a1b2c3', flight: 'SWA12  ', alt, gs: 410.4 } });
  assert.equal(l.add(1, { t, app: 'adsb', kind: 'adsb.frame', hex: '8d' }), false);
  l.add(1, plane(3000), 1); l.add(2, { t, app: 'aprs', kind: 'line', text: 'N0CALL>APRS' }, 2); l.add(1, plane(3100), 3);
  const r = l.list();
  assert.equal(r.length, 2); assert.equal(r[0].text, 'SWA12 · 3100 ft · 410 kt'); assert.equal(r[0].times, 2); assert.equal(r[1].panel, 2);
  l.add(2, plane(3100), 4); assert.equal(l.list().length, 3, 'the same aircraft on another radio is its own line');
  for (let i = 0; i < 9; i++) l.add(1, { t, app: 'x', kind: 'line', text: `n${i}` }); assert.equal(l.list().length, 3);
  l.drop(1); assert.equal(l.list().every(x => x.panel === 2), true);
  assert.equal(heard({ t, app: 'devices', kind: 'device', data: { model: 'Acurite', id: 7, temperature_C: 21 } })!.text, 'Acurite 7 · temperature C 21');
});
