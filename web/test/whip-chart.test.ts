// FORK: the Comet SMA-W100RX2's own length chart (src/whip-chart.ts), what it does to the suggested lengths, and the
// words and widths its picture is drawn from (src/ui/whip-picture.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antennaFor, pickAntenna, loadAntennas, COMET_W100RX2, H4M_WHIPS, STARTER_ANTENNAS, type MyAntenna } from '../src/antenna.js';
import { COMET_CHART, chartOf, sectionsAt, byFeel, markName } from '../src/whip-chart.js';
import { rodWidths, whipHtml, whipLine } from '../src/ui/whip-picture.js';

const pick = (mhz: number, app?: string) => pickAntenna(mhz, STARTER_ANTENNAS, app)!;
const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
type Whip = Extract<MyAntenna, { kind: 'whip' }>;
const comet = COMET_W100RX2 as Whip;

test('the chart is the one printed on the antenna: seven marks in order, seven pull-out sections, the maker\'s two lengths', () => {
  assert.deepEqual(COMET_CHART.marks.map(m => m.label), ['70cm', 'U-Air', '2m/70cm', 'V-Air', 'U-Air', '70cm', '70-80MHz']);
  assert.equal(COMET_CHART.sections.length, 7);
  assert.equal(comet.minCm, 21.6); assert.equal(comet.maxCm, 100.2); assert.equal(COMET_CHART.sections[6], comet.maxCm);
  for (const list of [COMET_CHART.sections, COMET_CHART.marks.map(m => m.cm)]) for (let i = 1; i < list.length; i++) assert.ok(list[i] > list[i - 1]);
  // the scale printed on the tube, measured on two photos (it is the same chart, only smaller)
  [24.1, 31.8, 52.2, 71.5, 80.3, 87.1, 101.1].forEach((cm, i) => close(COMET_CHART.marks[i].cm, cm, 1, COMET_CHART.marks[i].label));
});

test('on a band the antenna is marked for, the mark is the suggestion (the shortest one if there are several)', () => {
  for (const [mhz, app, label, cm] of [[433.92, 'devices', '70cm', 23.5], [446, 'ham', '70cm', 23.5], [146.52, 'ham', '2m/70cm', 52.7],
    [118.3, 'airband', 'V-Air', 72], [127, undefined, 'V-Air', 72], [113.8, 'navaid', 'V-Air', 72], [75, undefined, '70-80MHz', 100.2], [311, 'military', 'U-Air', 31.6]] as const) {
    const p = pick(mhz, app);
    assert.equal(p.ant.name, 'Comet W100RX2'); assert.equal(p.mark?.label, label, `${mhz}`); assert.equal(p.cm, cm, `${mhz}`);
  }
});

test('anywhere else the length is worked out, and no mark is claimed even where it lands on one', () => {
  const p = (mhz: number, app?: string) => { const x = pick(mhz, app); assert.equal(x.mark, undefined, `${mhz}`); return x; };
  close(p(98.1).cm!, 74.6, 0.1, 'FM');                       // 2 cm from the V-Air mark, but FM is not the air band
  close(p(162.55).cm!, 45.8, 0.1, 'weather radio');
  close(p(315, 'devices').cm!, 24.6, 0.1, 'car keys');       // inside 225-400 MHz, but not aircraft: a quarter wave
  close(p(915, 'ert').cm!, 25.3, 0.1, 'meters'); assert.equal(p(915).quarters, 3);
  // the maker's sheet also puts 1.2 GHz at 30.7 cm (not printed on the antenna): the sum gives the same
  close(p(1240).cm!, 30.7, 0.1, '1.2 GHz'); assert.equal(p(1240).quarters, 5);
});

test('pushed all the way in also does for a quarter wave up to 510 MHz, not half a meter of whip', () => {
  for (const [mhz, app] of [[370, undefined], [390, 'devices'], [403, 'sondes'], [454, 'pager'], [462.5625, 'cb'], [509, undefined]] as const) {
    const p = pick(mhz, app); assert.equal(p.cm, comet.minCm, `${mhz}`); assert.equal(p.quarters, 1, `${mhz}`); assert.equal(p.mark, undefined);
    assert.match(antennaFor(mhz * 1e6, app, null, STARTER_ANTENNAS).detail, /pushed all the way in, 22 cm \(8½ in\): near enough to a quarter wave,/);
  }
  assert.equal(pick(520).quarters, 3); assert.ok(pick(520).cm! > 40);
  // another whip keeps the plain rule: the black one still goes to three quarter waves at 462 MHz
  assert.equal(pickAntenna(462.5625, [H4M_WHIPS[1]])!.quarters, 3);
});

test('1090 MHz: pushed all the way in is three quarter waves', () => {
  const p = pick(1090, 'adsb');
  assert.equal(p.quarters, 3); close(p.cm!, 21.6, 0.05, '1090');
  assert.equal(byFeel(comet, p.cm!), 'Push it all the way in.');
});

test('the picture and the words use one number, with or without a radio connected', () => {
  for (const radio of [null, 'hackrf', 'rtlsdr']) for (let mhz = 26; mhz < 1300; mhz *= 1.013) {
    const t = antennaFor(mhz * 1e6, null, radio, STARTER_ANTENNAS);
    assert.ok(t.pick?.cm, `${mhz} ${radio}`);
    assert.match(t.short, t.pick!.quarters === 0 ? /at full length/ : new RegExp(` at ${Math.round(t.pick!.cm!)} cm `), `${mhz} ${radio}`);
    assert.ok(t.pick!.cm! >= comet.minCm && t.pick!.cm! <= comet.maxCm);
  }
  // the line about the bias tee rebuilds the tip: the pick has to survive it
  const t = antennaFor(403_000_000, 'sondes', 'hackrf', STARTER_ANTENNAS);
  assert.match(t.detail, /bias tee is in RADIO/); assert.ok(t.pick?.cm);
  // nothing to draw where no whip will do, or where another antenna is used
  assert.equal(antennaFor(1_694_100_000, 'goes', 'hackrf', STARTER_ANTENNAS).pick, undefined);
  assert.equal(antennaFor(146_520_000).pick, undefined);
});

test('the words name the mark, and which way to hold it', () => {
  const t = antennaFor(121_500_000, 'airband', null, STARTER_ANTENNAS);
  assert.equal(t.short, 'your Comet W100RX2 at 72 cm (28¼ in), vertical'); assert.match(t.detail, /its own V-Air mark,/); assert.equal(t.level, false);
  const fm = antennaFor(98_100_000, 'audio', null, STARTER_ANTENNAS);
  assert.equal(fm.level, true); assert.match(fm.detail, /75 cm .* a quarter wave plus 2 cm of connector/); assert.match(fm.detail, /\nOther antennas and tips: FM broadcast/);
  // the line under the top bar: the length first, so a narrow phone cuts off the name and not the number
  assert.equal(whipLine(fm), '75 cm (29¼ in), level · Comet W100RX2'); assert.equal(whipLine(t), '72 cm (28¼ in), upright · Comet W100RX2');
  assert.equal(whipLine(antennaFor(27_185_000, 'cb', null, STARTER_ANTENNAS)), '100 cm (39½ in), upright · Comet W100RX2');
  for (const other of [antennaFor(121_500_000, 'airband'), antennaFor(1_090_000_000, 'adsb', null, [{ name: 'Roof stick', kind: 'fixed', loMhz: 1080, hiMhz: 1100 }])]) assert.equal(whipLine(other), other.short);
  // "70cm" is a band's name; beside "24 cm" it would read like a length
  assert.deepEqual(COMET_CHART.marks.map(markName), ['70cm mark (a band, not a length)', 'U-Air mark', '2m/70cm mark (a band, not a length)', 'V-Air mark', 'U-Air mark', '70cm mark (a band, not a length)', '70-80MHz mark']);
});

test('setting it by feel: whole sections from the thick end, then how much of the next', () => {
  const at = (cm: number) => byFeel(comet, cm);
  assert.equal(at(21.6), 'Push it all the way in.');
  assert.equal(at(23.5), 'Almost all the way in: pull the tip out just 2 cm (¾ in).');
  assert.equal(at(31.6), 'Push it all the way in, then pull the tip out 10 cm (4 in).');
  assert.equal(at(33.2), '1 section out.');
  assert.equal(at(52.7), '2 sections out, then two thirds of the 3rd.');
  assert.equal(at(72), '4 sections out, then not quite half of the 5th.');
  assert.equal(at(67.5), '4 sections out.'); assert.equal(at(67.2), '4 sections out.'); assert.equal(at(67.9), '4 sections out.');
  assert.equal(at(100.2), 'Pull it all the way out.'); assert.equal(at(99.9), 'Pull it all the way out.');
  // a whip whose sections are not known: how far of the way
  const black = H4M_WHIPS[1] as Whip;
  assert.equal(chartOf(black), null);
  assert.equal(byFeel(black, 88), 'Pull it all the way out.'); assert.equal(byFeel(black, 20), 'Push it all the way in.');
  assert.equal(byFeel(black, 54), 'Pull it half way out.'); assert.equal(byFeel(black, 50), 'Pull it not quite half way out.'); assert.equal(byFeel(black, 71), 'Pull it three quarters of the way out.'); assert.equal(byFeel(black, 23), 'Pull it out a little.');
  // never a gap in the words, and the count never runs backwards as it gets longer
  let was = -1;
  for (let cm = 21.6; cm <= 100.2; cm += 0.1) { assert.match(at(cm), /\.$/); const s = sectionsAt(COMET_CHART, comet.minCm, cm); const n = s.out + s.part; assert.ok(n >= was - 1e-9); was = n; }
  assert.deepEqual(sectionsAt(COMET_CHART, comet.minCm, 100.2), { out: 7, part: 0 });
});

test('the rod is drawn to length: the thick sections full, one partly out, the thin ones hidden', () => {
  for (const cm of [21.6, 23.5, 31.6, 52.7, 72, 87.1, 100.2]) {
    const w = rodWidths(comet, cm);
    assert.equal(w.length, 8);                                  // the fixed tube and the seven pull-out sections
    close(w.reduce((a, b) => a + b, 0), 100 * cm / 100.2, 0.05, `${cm} cm`);
    const partly = w.slice(1).filter((x, i) => { const full = 100 * (COMET_CHART.sections[i] - (i ? COMET_CHART.sections[i - 1] : comet.minCm)) / 100.2; return x > 0.01 && x < full - 0.01; });
    assert.ok(partly.length <= 1, `${cm} cm: ${partly.length} sections partly out`);
  }
  close(rodWidths(H4M_WHIPS[1] as Whip, 44)[0] + rodWidths(H4M_WHIPS[1] as Whip, 44)[1], 50, 0.05, 'a whip with no chart');
});

test('the picture has a button for each printed mark and says what each is for', () => {
  const html = whipHtml(comet);
  assert.equal(html.match(/class="wh-mark/g)!.length, 7);
  assert.match(html, /aria-label="V-Air mark, 72 cm \(28¼ in\): aircraft, 108 to 137 MHz\. 4 sections out, then not quite half of the 5th\."/);
  assert.equal(whipHtml(H4M_WHIPS[0] as Whip).match(/class="wh-mark/g), null);
});

test('the Comet only receives: never suggested for the transmit screens, and said so where you can do both', () => {
  for (const app of ['transmit', 'troll', 'duplex', 'doppler']) {
    assert.notEqual(pick(433.92, app).ant.name, 'Comet W100RX2'); assert.doesNotMatch(antennaFor(433_920_000, app, 'hackrf', STARTER_ANTENNAS).short, /Comet/);
    assert.equal(pickAntenna(433.92, [COMET_W100RX2], app), null);   // nothing else to offer: the general advice stays
  }
  assert.match(antennaFor(146_520_000, 'ham', 'hackrf', STARTER_ANTENNAS).detail, /only receives/);
  assert.doesNotMatch(antennaFor(121_500_000, 'airband', 'hackrf', STARTER_ANTENNAS).detail, /only receives/);
});

test('a saved Comet with the old shop figures gets the maker\'s; one you measured yourself is left alone', () => {
  const old = { ...COMET_W100RX2, minCm: 20.5, maxCm: 99 } as MyAntenna;
  assert.deepEqual(loadAntennas(JSON.stringify([old, ...H4M_WHIPS])), [COMET_W100RX2, ...H4M_WHIPS]);
  const mine = { ...COMET_W100RX2, minCm: 21, maxCm: 99.5 } as MyAntenna;
  assert.deepEqual(loadAntennas(JSON.stringify([mine])), [mine]);
  assert.equal(loadAntennas(JSON.stringify([{ name: 'Other whip', kind: 'whip', minCm: 20.5, maxCm: 99 }]))[0].kind === 'whip' && (loadAntennas(JSON.stringify([{ name: 'Other whip', kind: 'whip', minCm: 20.5, maxCm: 99 }]))[0] as Whip).maxCm, 99);
  // the chart follows the antenna, not the exact name or the exact number you typed
  assert.ok(chartOf(mine as Whip)); assert.ok(chartOf({ name: 'comet', kind: 'whip', minCm: 21.6, maxCm: 100 }));
  assert.equal(chartOf({ name: 'Comet SMA-24', kind: 'whip', minCm: 10, maxCm: 24 }), null); assert.equal(chartOf({ name: 'Comet', kind: 'whip', minCm: 60, maxCm: 100 }), null);
});

test('a Comet with other lengths typed in: still receive-only, and one instruction', () => {
  for (const [minCm, maxCm] of [[21.6, 96], [21.6, 103.2], [15, 50]]) assert.equal(pickAntenna(433.92, [{ ...comet, minCm, maxCm }], 'transmit'), null);
  assert.match(antennaFor(433_920_000, 'transmit', null, STARTER_ANTENNAS).detail, /^If your Comet W100RX2 is on the radio, take it off first/);
  assert.doesNotMatch(antennaFor(433_920_000, 'transmit', null, H4M_WHIPS).detail, /take it off/);
  for (const maxCm of [97.3, 98, 99]) for (const mhz of [27.185, 75]) {
    const p = pickAntenna(mhz, [{ ...comet, maxCm }])!; assert.equal(p.cm, maxCm); assert.equal(byFeel({ ...comet, maxCm }, p.cm!), 'Pull it all the way out.');
  }
  for (let cm = 21.6; cm < 100.2; cm += 0.01) assert.doesNotMatch(byFeel(comet, cm), /\b0 (cm|in)/);
  // typed the wrong way round: put right, not dropped
  const back = loadAntennas(JSON.stringify([{ ...comet, minCm: 100.2, maxCm: 21.6 }]))[0] as Whip; assert.equal(back.minCm, 21.6); assert.equal(back.maxCm, 100.2);
});

test('level where the signal is sent level: VOR, ILS, weather satellites; upright for aircraft voice, DME and phones', () => {
  const level = (mhz: number, app: string) => antennaFor(mhz * 1e6, app, null, STARTER_ANTENNAS).level;
  for (const [mhz, app] of [[113.9, 'navaid'], [110.3, 'navaid'], [335, 'navaid'], [137.9, 'sat'], [620, 'atsc']] as const) assert.equal(level(mhz, app), true, `${mhz}`);
  for (const [mhz, app] of [[118, 'airband'], [121.5, 'airband'], [1063, 'navaid'], [145.8, 'sat'], [630, 'cell']] as const) assert.equal(level(mhz, app), false, `${mhz}`);
});
