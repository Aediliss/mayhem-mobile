// FORK (learn): the license-aware band plan. The privilege table against the ARRL band chart's own numbers (the facts
// the Technician exam asks), class parsing from Settings' free-text field, lookups at band edges, and the panel's HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS } from '../src/bands.js';
import { CLASSES, PRIVILEGES, grantAt, parseClass, powerNote } from '../src/learn/privileges.js';
import { privilegesHtml } from '../src/learn/bandplan-privileges.js';

const MHz = (v: number) => Math.round(v * 1e6);

test('every amateur band in bands.ts has a privilege table, and every table names a band', () => {
  for (const b of BANDS) assert.ok(PRIVILEGES[b.id], `no privileges for ${b.id}`);
  for (const id of Object.keys(PRIVILEGES)) assert.ok(BANDS.some(b => b.id === id), `${id} is not a band`);
});

test('every grant sits inside its band and runs low to high', () => {
  for (const b of BANDS) for (const cls of CLASSES) for (const [lo, hi] of PRIVILEGES[b.id][cls]) {
    assert.ok(lo < hi, `${b.id} ${cls}: ${lo}–${hi}`);
    assert.ok(lo >= b.lo && hi <= b.hi, `${b.id} ${cls}: ${lo}–${hi} outside ${b.lo}–${b.hi}`);
  }
});

test('each class may do everything the class below it may', () => {
  for (const b of BANDS) for (const [lower, higher] of [['tech', 'general'], ['general', 'extra']] as const) {
    for (const [lo, hi] of PRIVILEGES[b.id][lower]) for (const hz of [lo, (lo + hi) / 2, hi]) {
      assert.ok(grantAt(b.id, higher, hz), `${b.id}: ${higher} may not use ${hz} where ${lower} may`);
    }
  }
});

test('Technician HF: CW only on 80, 40 and 15 m; data and voice only on 10 m; nothing on 160, 30, 20, 17, 12 m', () => {
  assert.equal(grantAt('80m', 'tech', MHz(3.55))?.[2], 'cw');
  assert.equal(grantAt('40m', 'tech', MHz(7.03))?.[2], 'cw');
  assert.equal(grantAt('15m', 'tech', MHz(21.1))?.[2], 'cw');
  assert.equal(grantAt('10m', 'tech', MHz(28.074))?.[2], 'data');
  assert.equal(grantAt('10m', 'tech', MHz(28.4))?.[2], 'phone');
  assert.equal(grantAt('10m', 'tech', MHz(28.6)), null);
  assert.equal(grantAt('40m', 'tech', MHz(7.2)), null);
  for (const id of ['160m', '30m', '20m', '17m', '12m']) assert.deepEqual(PRIVILEGES[id].tech, []);
});

test('General and Extra phone edges: 3.800 / 3.600, 7.175 / 7.125, 14.225 / 14.150, 21.275 / 21.200 MHz', () => {
  const cases: [string, number, number][] = [['80m', 3.8, 3.6], ['40m', 7.175, 7.125], ['20m', 14.225, 14.15], ['15m', 21.275, 21.2]];
  for (const [id, gen, ext] of cases) {
    assert.equal(grantAt(id, 'general', MHz(gen + 0.001))?.[2], 'phone', `${id} General`);
    assert.equal(grantAt(id, 'general', MHz(gen - 0.01)), null, `${id} General below ${gen}`);
    assert.equal(grantAt(id, 'extra', MHz(ext + 0.001))?.[2], 'phone', `${id} Extra`);
  }
});

test('6 m and up: every class alike, with the CW-only bottoms of 6 m and 2 m', () => {
  for (const id of ['6m', '2m', '1.25m', '70cm', '33cm', '23cm']) {
    assert.deepEqual(PRIVILEGES[id].tech, PRIVILEGES[id].extra, id);
    assert.deepEqual(PRIVILEGES[id].general, PRIVILEGES[id].extra, id);
  }
  assert.equal(grantAt('6m', 'tech', MHz(50.05))?.[2], 'cw');
  assert.equal(grantAt('2m', 'tech', MHz(144.05))?.[2], 'cw');
  assert.equal(grantAt('2m', 'tech', MHz(146.52))?.[2], 'all');
});

test('the class is read from whatever was typed in Settings', () => {
  assert.equal(parseClass('Technician'), 'tech');
  assert.equal(parseClass(' tech '), 'tech');
  assert.equal(parseClass('T'), 'tech');
  assert.equal(parseClass('General'), 'general');
  assert.equal(parseClass('Amateur Extra'), 'extra');
  assert.equal(parseClass('extra class'), 'extra');
  assert.equal(parseClass(''), null);
  assert.equal(parseClass('studying'), null);
  assert.equal(parseClass(undefined), null);
});

test('power: 200 W for a Technician on HF, 200 W for everyone on 30 m', () => {
  assert.match(powerNote('40m', MHz(7.3)), /Technician .*200 W/);
  assert.match(powerNote('30m', MHz(10.15)), /200 W PEP for every class/);
  assert.match(powerNote('2m', MHz(148)), /1500 W/);
});

test('the panel: unlicensed shows Technician, a set class is marked as yours, outside the bands shows nothing', () => {
  const none = privilegesHtml(MHz(7.2), '');
  assert.match(none, /not licensed yet/);
  assert.match(none, /<b>Technician<\/b> <i class="lp-dot"><\/i>listen only/);
  assert.match(none, /<b>General<\/b> <i class="lp-dot lp-phone"><\/i>/);
  const gen = privilegesHtml(MHz(7.2), 'General');
  assert.match(gen, /you: General/);
  assert.match(gen, /class="lp-you"><b>General/);
  assert.equal(privilegesHtml(MHz(100), 'General'), '');
});

test('where two segments meet, the one starting there wins: Extra at 7.125 MHz may use voice', () => {
  assert.equal(grantAt('40m', 'extra', MHz(7.125))?.[2], 'phone');
  assert.equal(grantAt('40m', 'tech', MHz(7.125))?.[2], 'cw');
  assert.equal(grantAt('40m', 'general', MHz(7.3))?.[2], 'phone');
});
