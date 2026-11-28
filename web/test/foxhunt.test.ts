// FORK: fox hunt (dsp/foxhunt.ts, src/foxhunt.ts): the channel meter reads a carrier in its channel and not one beside
// it, keeps an on/off fox's on level; the bearing plot finds a lobe's direction (and a null's), and compass headings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FoxMeter } from '../src/dsp/foxhunt.js';
import { FoxPlot, headingOf } from '../src/foxhunt.js';

const RATE = 2_000_000;
function meter(toneHz: number, amp: number, keyed = false, seconds = 1): { lv: number[]; snr: number[] } {
  const m = new FoxMeter(); m.offsetHz = -250_000; m.bwHz = 25_000; m.reset(RATE);
  const lv: number[] = [], snr: number[] = []; m.onTick = (l, s) => { lv.push(l); snr.push(s); };
  const B = 50_000, buf = new Int8Array(2 * B); let s = 7;
  for (let o = 0; o < seconds * RATE; o += B) {
    for (let i = 0; i < B; i++) {
      const t = (o + i) / RATE, on = !keyed || Math.floor(t * 20) % 2 === 0;   // keyed: 25 ms on, 25 ms off
      s = (s * 1664525 + 1013904223) >>> 0; const nI = ((s >>> 24) - 128) / 32; s = (s * 1664525 + 1013904223) >>> 0; const nQ = ((s >>> 24) - 128) / 32;
      buf[2 * i] = Math.round(nI + (on ? amp * Math.cos(2 * Math.PI * toneHz * t) : 0)); buf[2 * i + 1] = Math.round(nQ + (on ? amp * Math.sin(2 * Math.PI * toneHz * t) : 0));
    }
    m.push(buf, B);
  }
  return { lv: lv.slice(2), snr: snr.slice(2) };
}
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

test('the meter: a carrier in the channel reads, one 100 kHz away does not; 20 dB less reads 20 dB less', () => {
  const inb = meter(-250_000 + 3000, 40), out = meter(-150_000, 40), weak = meter(-250_000 + 3000, 4);
  assert.ok(avg(inb.snr) > 25, `in ${avg(inb.snr)}`);
  assert.ok(avg(out.snr) < 6, `beside ${avg(out.snr)}`);
  assert.ok(Math.abs(avg(inb.lv) - avg(weak.lv) - 20) < 1.5, `${avg(inb.lv)} vs ${avg(weak.lv)}`);
  assert.ok(Math.abs(avg(inb.lv) - 20 * Math.log10(40 / 128)) < 1.5, `level ${avg(inb.lv)} dBFS`);   // about the tone's own power
});

test('an on/off fox reads at its on level', () => {
  const steady = meter(-248_000, 30), keyed = meter(-248_000, 30, true);
  assert.ok(Math.abs(avg(steady.lv) - avg(keyed.lv)) < 1, `${avg(steady.lv)} vs ${avg(keyed.lv)}`);
});

test('the plot: a lobe toward 70° is found from a full turn; a null toward 250° in NULL mode; too few sectors gives nothing', () => {
  const lobe = (deg: number, at: number) => -60 + 15 * Math.cos((deg - at) * Math.PI / 180) ** 2 * (Math.cos((deg - at) * Math.PI / 180) > 0 ? 1 : 0);
  const p = new FoxPlot(); for (let d = 0; d < 360; d += 3) p.add(d, lobe(d, 70), 1000);
  const b = p.best(1000)!; assert.ok(Math.abs(b.deg - 70) <= 8 && b.sectors === 36, JSON.stringify(b));
  const n = new FoxPlot(); n.mode = 'null'; for (let d = 0; d < 360; d += 5) n.add(d, -40 - 20 * (Math.abs(Math.cos((d - 250) * Math.PI / 360)) ** 40), 1000);
  const nb = n.best(1000)!; assert.ok(Math.abs(nb.deg - 250) <= 8, JSON.stringify(nb));
  const few = new FoxPlot(); few.add(10, -50, 0); few.add(20, -40, 0); assert.equal(few.best(0), null);
  assert.equal(p.best(1000 + 200_000), null);   // aged out
});

test('compass headings: iOS, Android absolute, and none', () => {
  assert.equal(headingOf({ webkitCompassHeading: 123 }), 123);
  assert.equal(headingOf({ absolute: true, alpha: 90 }), 270);
  assert.equal(headingOf({ absolute: false, alpha: 90 }), null);
});
