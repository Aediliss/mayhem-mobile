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
