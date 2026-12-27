// FORK: Audio's scanner (scanner/scan.ts): the views it cuts a list into, and when it stops, stays and moves on, against a
// made-up band whose transmissions are known. What the worker measures for it is in audio-squelch.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guessMode, planViews, Scanner, type ScanChannel, type ScanMode, type ScanMove, type ScanPrefs } from '../src/scanner/scan.js';
import { scanChannels } from '../src/scanner/ui.js';

const ch = (mhz: number, mode: ScanMode = 'NFM'): ScanChannel => ({ key: `${Math.round(mhz * 1e6)}|${mode}`, hz: Math.round(mhz * 1e6), mode, name: `${mhz}` });
const REACH = 860_000, P: ScanPrefs = { waitMs: 2000, stayMs: 30_000, squelch: 12 };
const plan = (c: ScanChannel[], reach = REACH) => planViews(c, reach, 1e6, 6e9);

test('views: every channel is in one, inside the reach and off the radio\'s spike', () => {
  const lists = [
    [146.52, 146.94, 147.12, 162.55, 162.4, 462.5625, 462.7125, 154.28].map(m => ch(m)),
    Array.from({ length: 400 }, (_, i) => ch(450 + i * 0.0125)),               // packed: no room for the center between them
    Array.from({ length: 20 }, (_, i) => ch(88.1 + i * 0.4, 'WFM')), [ch(0.54, 'AM'), ch(1.13, 'AM')], [ch(100)],
  ];
  for (const c of lists) {
    const views = plan(c), seen = views.flatMap(v => v.chans);
    assert.deepEqual([...seen].sort((a, b) => a - b), c.map((_, i) => i));
    for (const v of views) for (const i of v.chans) {
      const d = Math.abs(c[i].hz - v.center);
      assert.ok(d <= REACH && d >= 35_000, `${c[i].name} is ${d} Hz from ${v.center}`); assert.ok(v.center >= 1e6);
    }
  }
  assert.equal(plan(lists[0]).length, 4);
  assert.equal(plan([ch(100)])[0].center, 100_250_000);
  assert.equal(planViews([ch(5000), ch(100)], REACH, 1e6, 1.7e9).length, 1, 'out of the radio\'s range');
  const t = performance.now(); plan(Array.from({ length: 5000 }, (_, i) => ch(100 + i * 0.05)), 8e6); assert.ok(performance.now() - t < 500, 'a long list is planned at once');
});

/** The scan over `secs`, 33 ms a reading, the radio slow to follow; `air(channel, t)` is its level. Returns the stops. */
function drive(s: Scanner, chans: ScanChannel[], air: (i: number, t: number) => number, secs: number, p = P, from = 0, each?: (t: number) => ScanMove | null | void) {
  const stops: { t: number; ch: number }[] = []; let was = s.ch;
  for (let t = from; t < from + secs * 1000; t += 33) {
    const inView = new Set(s.views[s.view].chans);
    s.step(chans.map((_, i) => inView.has(i) ? air(i, t) : NaN), t, p); each?.(t);
    if (s.ch !== was && s.ch !== null) stops.push({ t: t / 1000, ch: s.ch });
    was = s.ch;
  }
  return stops;
}
const scanner = (c: ScanChannel[], locked = new Set<string>()) => new Scanner(c, plan(c), k => locked.has(k), 0);

test('stops on a transmission within a round, waits for the reply, then goes on', () => {
  const c = [146.52, 146.94, 162.55, 462.5625].map(m => ch(m)), s = scanner(c);
  const on = (i: number, t: number) => i === 1 && ((t > 5000 && t < 9000) || (t > 10_000 && t < 12_000)) ? 25 : i === 3 && t > 13_000 && t < 20_000 ? 30 : 1;
  const stops = drive(s, c, on, 25);
  assert.deepEqual(stops.map(x => x.ch), [1, 3], 'the reply after 1 s is not a new stop');
  assert.ok(stops[0].t < 5 + 3 * 0.5 + 0.2, `heard at ${stops[0].t}`);
  assert.ok(stops[1].t >= 14 && stops[1].t < 15.8, `left 2 s after they stopped: ${stops[1].t}`);
  assert.equal(s.phase, 'look');
});

test('noise and one odd reading stop nothing; a click is not waited on', () => {
  const c = [146.52, 146.94].map(m => ch(m)), s = scanner(c); let n = 0;
  assert.equal(drive(s, c, () => (++n % 7 === 0 ? 20 : 3), 10).length, 0);
  const s2 = scanner(c), at: number[] = [];
  drive(s2, c, (i, t) => i === 0 && t > 1000 && t < 1130 ? 25 : 0, 4, P, 0, t => { if (s2.ch !== null) at.push(t); });
  assert.ok(at.length && at[at.length - 1] - at[0] < 200, 'gone right after the click');
});

test('a carrier that never stops is left after the limit and does not keep the scan from the rest', () => {
  const c = [162.4, 162.55, 162.475].map(m => ch(m)), s = scanner(c);
  const stops = drive(s, c, (i, t) => i === 1 ? 40 : i === 0 && t > 40_000 && t < 45_000 ? 25 : 0, 80);
  assert.deepEqual(stops.map(x => x.ch), [1, 0]);
  assert.equal(drive(s, c, i => i === 1 ? 40 : 0, 60, P, 80_000)[0].ch, 1, 'and it comes round again');
  assert.equal(drive(scanner(c), c, i => i === 1 ? 40 : 0, 120, { ...P, stayMs: 0 }).length, 1, 'no limit: it stays');
});

test('a list of stations that are always on goes round all of them, in one view or several', () => {
  for (const c of [[162.4, 162.55, 162.475].map(m => ch(m)), [88.1, 95.1, 101.3, 107.3].map(m => ch(m, 'WFM'))]) {
    const stops = drive(scanner(c), c, () => 30, 100, { ...P, stayMs: 10_000 }).map(x => x.ch);
    assert.ok(stops.length >= 9, `${stops}`);
    for (let k = c.length; k < stops.length; k++) assert.equal(stops[k], stops[k - c.length], `${stops}`);
    assert.equal(new Set(stops).size, c.length);
  }
});

test('skip passes a busy channel over until it goes quiet; locked out is never stopped on; hold stays', () => {
  const c = [146.52, 146.94, 162.55].map(m => ch(m)), locked = new Set<string>([c[2].key]), s = scanner(c, locked);
  const air = (i: number, t: number) => i === 2 || (i === 0 && (t < 10_000 || t > 20_000)) || (i === 1 && t > 4000 && t < 5000) ? 30 : 0;
  assert.deepEqual(drive(s, c, air, 2).map(x => x.ch), [0]);
  s.skip(2000); assert.equal(s.ch, null);
  assert.deepEqual(drive(s, c, air, 23, P, 2000).map(x => x.ch), [1, 0]);
  s.hold(true, 25_000); drive(s, c, () => 0, 60, P, 25_000); assert.equal(s.ch, 0); assert.equal(s.phase, 'hold');
  s.hold(false, 85_000); drive(s, c, () => 0, 5, P, 85_000); assert.equal(s.ch, null);
  const m = s.goTo(2, 90_000)!; assert.equal(m.ch, 2); drive(s, c, () => 0, 5, P, 90_000); assert.equal(s.ch, 2, 'picked by hand: held, locked out or not');
});

test('readings from before the radio arrived are not believed, and it is quicker when the radio says so', () => {
  const c = [ch(146.52), ch(462.5625)], s = scanner(c); let moved = -1;
  // the old view's strong carrier keeps showing for 80 ms after every move
  const stops = drive(s, c, (_, t) => { if (s.center !== moved) { moved = s.center; at = t; } return t - at < 80 ? 40 : 0; }, 10); assert.equal(stops.length, 0);
  const rounds = (ack: boolean) => { const x = scanner(c); let n = 0, v = 0; drive(x, c, () => 0, 10, P, 0, t => { if (x.view !== v) { v = x.view; n++; } else if (ack) x.tuned(t); }); return n; };
  assert.ok(rounds(true) > 1.4 * rounds(false), `${rounds(true)} against ${rounds(false)} views in 10 s`);
});
let at = 0;

test('a wider or narrower span replans without losing the channel being heard', () => {
  const c = [146.52, 146.94, 147.9].map(m => ch(m)), s = scanner(c);
  drive(s, c, i => i === 1 ? 30 : 0, 2); assert.equal(s.ch, 1);
  const wide = plan(c, 3e6); assert.equal(wide.length, 1);
  assert.equal(s.replan(wide, 2000)!.ch, 1); drive(s, c, i => i === 1 ? 30 : 0, 3, P, 2000); assert.equal(s.ch, 1); assert.equal(s.stops[1], 1);
});

test('a channel saved without a mode gets the usual one for its band', () => {
  for (const [mhz, m] of [[98.1, 'WFM'], [121.5, 'AM'], [243, 'AM'], [162.55, 'NFM'], [27.185, 'AM'], [14.2, 'USB'], [7.2, 'LSB'], [1.13, 'AM'], [29.6, 'NFM']] as const) assert.equal(guessMode(mhz * 1e6), m);
});

test('lists: each channel once, the modes Audio plays, and digital ones left out and counted', () => {
  const lists = [{ id: 'a', name: 'A', channels: [{ hz: 146_520_000, name: 'Calling', mode: 'NFM' as const }, { hz: 462_600_000, name: 'Shop', mode: '' as const, note: 'DMR · slot 1' }, { hz: 121_500_000, name: 'Guard', mode: '' as const, note: 'tower · DMR later' }] },
    { id: 'b', name: 'B', channels: [{ hz: 146_520_000, name: 'Same', mode: 'NFM' as const }, { hz: 7_200_000, name: 'Net', mode: '' as const }] }];
  const r = scanChannels(lists, ['a', 'b']);
  assert.deepEqual(r.chans.map(c => [c.name, c.mode]), [['Calling', 'NFM'], ['Guard', 'AM'], ['Net', 'LSB']]); assert.equal(r.digital, 1);
  assert.equal(scanChannels(lists, ['b']).chans.length, 2);
});
