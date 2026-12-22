// FORK: the antenna strip (src/antenna.ts): quarter waves as cut, the band's polarization, the app's special needs,
// and what the radio adds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antennaFor, quarterWave } from '../src/antenna.js';

test('quarter waves: 0.95 velocity factor, units that read well', () => {
  assert.equal(quarterWave(146), '49 cm');
  assert.equal(quarterWave(1090), '6.5 cm');
  assert.equal(quarterWave(27), '2.64 m');
  assert.equal(quarterWave(433.92), '16 cm');
});

test('the band picks the antenna and its polarization', () => {
  assert.match(antennaFor(146_520_000).short, /49 cm vertical whip \(2 m\)/);
  assert.match(antennaFor(98_100_000).short, /dipole.*horizontal/);
  assert.match(antennaFor(162_550_000).short, /weather radio/);
  assert.match(antennaFor(121_500_000).detail, /FM band-stop filter/);
  assert.match(antennaFor(7_100_000).short, /long wire/);
  assert.match(antennaFor(600_000_000).short, /UHF TV antenna.*horizontal/);
  assert.match(antennaFor(2_440_000_000).short, /2\.4 GHz/);
  assert.match(antennaFor(5_800_000_000).short, /5\.8 GHz/);
  // every frequency from 100 kHz to 6 GHz gets something
  for (let hz = 1e5; hz <= 6e9; hz *= 1.07) { const t = antennaFor(hz); assert.ok(t.short && t.detail, String(hz)); }
});

test('the app goes first where the frequency alone is wrong', () => {
  assert.match(antennaFor(1_694_100_000, 'goes').short, /dish/);
  assert.match(antennaFor(1_537_700_000, 'satcom').short, /patch/);
  assert.match(antennaFor(137_900_000, 'sat').short, /V-dipole/);
  assert.match(antennaFor(145_800_000, 'sat').short, /Yagi/);
  assert.match(antennaFor(1_090_000_000, 'adsb').short, /6\.5 cm ground-plane/);
  assert.match(antennaFor(5_740_000_000, 'fpv').short, /cloverleaf/);
  assert.match(antennaFor(433_920_000, 'devices').short, /16 cm vertical whip \(433 MHz\)/);   // the band decides
  assert.match(antennaFor(57_000_000, 'atsc').short, /TV antenna.*horizontal/);
});

test('the radio adds its limits and the bias tee', () => {
  assert.match(antennaFor(2_440_000_000, 'btle', 'rtlsdr').detail, /needs a HackRF/);
  assert.match(antennaFor(7_100_000, 'ham', 'rtlsdr').detail, /direct sampling/);
  assert.doesNotMatch(antennaFor(146_520_000, 'ham', 'rtlsdr').detail, /HackRF/);
  assert.match(antennaFor(1_575_420_000, 'gps', 'hackrf').detail, /bias tee is in RADIO/);
  assert.doesNotMatch(antennaFor(1_575_420_000, 'gps').detail, /bias tee is in RADIO/);   // no radio, no advice about its menu
});

import { pickAntenna, loadAntennas, inches, STARTER_ANTENNAS, H4M_WHIPS, COMET_W100RX2, addComet, type MyAntenna } from '../src/antenna.js';

test('your antennas: the H4M Pro whips at a quarter wave, or three quarters when a quarter is shorter than collapsed', () => {
  const p = (mhz: number) => pickAntenna(mhz, H4M_WHIPS)!;
  assert.equal(p(98.1).ant.name, 'Black whip'); assert.equal(Math.round(p(98.1).cm!), 73); assert.equal(p(98.1).quarters, 1);
  assert.equal(p(146.52).quarters, 1); assert.equal(Math.round(p(146.52).cm!), 49);
  assert.equal(p(433.92).ant.name, 'Silver whip'); assert.equal(Math.round(p(433.92).cm!), 16);
  assert.equal(p(1090).quarters, 3); assert.ok(Math.abs(p(1090).cm! - 19.6) < 1.1);   // collapsed black / silver near 20 cm
  assert.equal(p(7.1).quarters, 0); assert.equal(p(7.1).cm, 88); assert.equal(p(7.1).ant.name, 'Black whip');   // HF: longest, fully out
});

test('a fixed antenna made for the band wins; the narrowest one first', () => {
  const mine: MyAntenna[] = [...H4M_WHIPS, { name: 'Discone', kind: 'fixed', loMhz: 25, hiMhz: 1300 }, { name: 'ADS-B', kind: 'fixed', loMhz: 1085, hiMhz: 1095 }];
  assert.equal(pickAntenna(1090, mine)!.ant.name, 'ADS-B');
  assert.equal(pickAntenna(162.55, mine)!.ant.name, 'Discone');
  assert.equal(pickAntenna(7.1, mine)!.ant.name, 'Black whip');
  assert.match(antennaFor(1_090_000_000, 'adsb', 'hackrf', mine).short, /^your ADS-B$/);
});

test('the strip names your whip and its length; no whip for a dish or patch job', () => {
  assert.match(antennaFor(146_520_000, 'ham', 'hackrf', H4M_WHIPS).short, /^your Black whip at 49 cm \(19¼ in\), vertical$/);
  assert.match(antennaFor(98_100_000, null, 'hackrf', H4M_WHIPS).short, /horizontal$/);
  assert.match(antennaFor(1_694_100_000, 'goes', 'hackrf', H4M_WHIPS).short, /^none of yours: a dish/);
});

test('storage: nothing stored is the starter pair; junk is dropped; inches to the quarter', () => {
  assert.deepEqual(loadAntennas(null), STARTER_ANTENNAS);
  assert.deepEqual(loadAntennas('[{"name":"x","kind":"whip","minCm":"5","maxCm":2},{"name":"y","kind":"fixed","loMhz":1,"hiMhz":2},7]'), [{ name: 'y', kind: 'fixed', loMhz: 1, hiMhz: 2 }]);
  assert.deepEqual(loadAntennas('[]'), []);
  assert.equal(inches(49), '19¼'); assert.equal(inches(2.54), '1'); assert.equal(inches(0.5), '¼');
});

test('the Comet SMA-W100RX2 is the main antenna: picked first wherever it is rated and can be set', () => {
  const p = (mhz: number) => pickAntenna(mhz, STARTER_ANTENNAS)!;
  assert.equal(p(146.52).ant.name, 'Comet W100RX2'); assert.equal(Math.round(p(146.52).cm!), 53);   // its own 2m/70cm mark (test/whip-chart.test.ts)
  assert.equal(p(98.1).ant.name, 'Comet W100RX2'); assert.equal(p(98.1).quarters, 1);
  assert.equal(p(162.55).ant.name, 'Comet W100RX2');
  assert.equal(p(433.92).ant.name, 'Comet W100RX2'); assert.equal(p(433.92).cm, 23.5);   // 16 cm is shorter than it goes: its 70cm mark
  assert.equal(p(1090).ant.name, 'Comet W100RX2'); assert.equal(p(1090).quarters, 3);
  assert.equal(p(27.185).ant.name, 'Comet W100RX2'); assert.equal(p(27.185).quarters, 0);  // CB: fully out, still short
  assert.match(antennaFor(146_520_000, 'ham', 'hackrf', STARTER_ANTENNAS).short, /^your Comet W100RX2 at 53 cm \(20¾ in\), vertical$/);
  // outside its 25-1300 MHz rating it says so
  assert.match(antennaFor(1_420_000_000, null, 'hackrf', [COMET_W100RX2]).detail, /outside the 25–1300 MHz/);
  // a fixed antenna made for the band is not overridden by the main whip when the whip is out of its rating
  assert.equal(pickAntenna(1090, [COMET_W100RX2, { name: 'ADS-B', kind: 'fixed', loMhz: 1085, hiMhz: 1095 }])!.ant.name, 'ADS-B');
  assert.equal(pickAntenna(162.55, [COMET_W100RX2, { name: 'Discone', kind: 'fixed', loMhz: 25, hiMhz: 1300 }])!.ant.name, 'Comet W100RX2');
  assert.equal(pickAntenna(1575.42, [COMET_W100RX2, { name: 'GPS puck', kind: 'fixed', loMhz: 1570, hiMhz: 1580 }])!.ant.name, 'GPS puck');
});

test('storage keeps the rating and the main flag; an old list gets the Comet once', () => {
  assert.deepEqual(loadAntennas(JSON.stringify([COMET_W100RX2])), [COMET_W100RX2]);
  const old = addComet(H4M_WHIPS.map(a => ({ ...a })));
  assert.equal(old[0].name, 'Comet W100RX2'); assert.equal(old[0].main, true); assert.equal(old.length, 3);
  assert.equal(addComet(old).length, 3);
  assert.equal(addComet([{ name: 'Discone', kind: 'fixed', loMhz: 25, hiMhz: 1300, main: true }])[0].main, false);
});
