import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SYSTEM, ENCRYPTION, KSICS } from '../src/local/dispatch.js';
import { cardHtml } from '../src/local/dispatch-ui.js';
import { FLEET_BANDS_NA } from '../src/dsp/fleet/bands.js';

test('sources are the county\'s own', () => {
  for (const u of [SYSTEM.source, ENCRYPTION.source]) {
    assert.match(u, /^https:\/\/(www\.)?sedgwickcounty\.org\//);
    assert.doesNotMatch(u, /radioreference|broadcastify/);
  }
  assert.equal(ENCRYPTION.since, '2026-04-28');
});

test('the band button names a real Dispatch band', () => {
  const b = FLEET_BANDS_NA.find(x => x[0] === SYSTEM.band);
  assert.ok(b, 'Dispatch has an 800 band');
  assert.ok(b![2] <= 851_000_000 && b![3] >= 869_000_000);
  assert.match(readFileSync('src/main.ts', 'utf8'), /data-flband="\$\{k\}"/, 'Dispatch still names its band buttons data-flband');
});

test('the card', () => {
  const open = cardHtml(false);
  assert.match(open, /encrypted/);
  assert.match(open, /Fire and EMS/);
  assert.match(open, /data-lxband="800"/);
  assert.doesNotMatch(open, /\b8[56]\d\.\d{3,4}\b/, 'no frequencies');
  const folded = cardHtml(true);
  assert.match(folded, /WICHITA-AREA DISPATCH/);
  assert.doesNotMatch(folded, /encrypted/);
});

test('KSICS: from KDOT, no frequencies', () => {
  assert.match(KSICS.source, /^https:\/\/www\.ksdot\.gov\//);
  assert.ok(KSICS.facts.some(f => /76 towers/.test(f) && /14 radio zones/.test(f)));
  const html = cardHtml(false);
  assert.match(html, /KSICS/);
  assert.match(html, /ksdot\.gov/);
  assert.doesNotMatch(html, /\b[78]\d\d\.\d{3,4}\b/, 'no frequencies');
  assert.doesNotMatch(cardHtml(true), /KSICS/);
});

test('KSICS bands come from the FAQ and match Dispatch\'s buttons', () => {
  for (const k of KSICS.bands) assert.ok(FLEET_BANDS_NA.some(b => b[0] === k), `Dispatch has a ${k} band`);
  assert.match(KSICS.faq, /^https:\/\/ksdot\.gov\//);
  const html = cardHtml(false);
  assert.match(html, /700 and 800 MHz/);
  assert.match(html, /data-lxband="700"/);
  assert.match(html, /cannot play their voice yet/);
  assert.match(readFileSync('src/dsp/fleet/fleet.ts', 'utf8'), /its voice is not built yet/, 'if upstream adds Phase 2 voice, drop phase2Note');
});
