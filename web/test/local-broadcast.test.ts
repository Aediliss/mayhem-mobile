import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FM, TV, fmAt } from '../src/local/broadcast.js';
import { fmHtml, tvHtml } from '../src/local/broadcast-ui.js';

test('every FM station fits the FCC rules (catches typos)', () => {
  const calls = new Set<string>();
  let last = 0;
  for (const s of FM) {
    assert.ok(s.mhz >= 88.1 && s.mhz <= 107.9, `${s.call}: ${s.mhz} outside the FM band`);
    assert.equal(Math.round(s.mhz * 10) % 2, 1, `${s.call}: US FM channels are on odd tenths`);
    assert.match(s.call, /^K[A-Z]{2,3}(-FM)?$/, `${s.call}: a Kansas station's call starts with K`);
    assert.ok(!calls.has(s.call), `duplicate ${s.call}`); calls.add(s.call);
    assert.ok(['A', 'C3', 'C2', 'C1', 'C0', 'C'].includes(s.cls), `${s.call}: class ${s.cls}`);
    assert.ok(s.kw > 0 && s.kw <= 100, `${s.call}: ${s.kw} kW`);
    assert.ok(s.mi >= 0 && s.mi <= 50, `${s.call}: ${s.mi} mi is outside the 80 km search`);
    assert.ok(s.mhz >= last, 'sorted by frequency'); last = s.mhz;
  }
  assert.equal(FM.length, 34);
  assert.equal(fmAt(95_100_000)?.call, 'KICT-FM');
  assert.equal(fmAt(95_900_000)?.call, 'KWHK');                     // two on 95.9: the nearer
  assert.equal(fmAt(95_200_000), undefined);
});

test('every TV station fits the FCC rules', () => {
  let last = 0;
  for (const t of TV) {
    assert.ok(Number.isInteger(t.rf) && t.rf >= 2 && t.rf <= 36, `${t.call}: RF ${t.rf} is not a US TV channel`);
    assert.match(t.call, /^K[A-Z0-9]{2,4}(-(TV|DT|LD|CD|D))?$/, t.call);
    assert.ok(t.rf > last, `RF ${t.rf} listed twice or out of order`); last = t.rf;
    if (t.service === 'fill-in') assert.ok(TV.some(o => o.call === t.call && o.service === 'full'), `${t.call} fill-in without its main`);
    if (/-(LD|D)$/.test(t.call)) assert.equal(t.service, 'low power', t.call);
    if (/-CD$/.test(t.call)) assert.equal(t.service, 'class A', t.call);
  }
});

test('the cards and the hook they use', () => {
  assert.doesNotMatch(fmHtml(false, null), /lb-grid/);
  assert.match(fmHtml(true, 95_100_000), /class="on"[^>]*>95\.1 KICT-FM/);
  assert.match(tvHtml(), /RF 15 KSNW/);
  const main = readFileSync('src/main.ts', 'utf8');
  assert.match(main, /function atscHoldOn\(ch: number\)/);
  assert.match(main, /atscHold: ch => atscHoldOn\(ch\)/);
});
