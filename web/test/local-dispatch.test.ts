import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SYSTEM, ENCRYPTION } from '../src/local/dispatch.js';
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
