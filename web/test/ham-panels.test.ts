import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepChart, wefaxDialHz, wefaxTilesHtml } from '../src/ui/ham-panels.js';

test('a fax station is tuned 1.9 kHz below its published carrier', () => {
  assert.equal(wefaxDialHz(8503.9), 8_502_000);
  const h = wefaxTilesHtml();
  assert.equal(h.match(/data-wefaxf=/g)!.length, 19);
  assert.match(h, /data-wefaxf="8502000"><b>8503\.9/);
});
test('main.ts still draws the panels an upstream merge dropped once (WEFAX, HAMDRM, weak-signal options)', () => {
  const main = readFileSync('src/main.ts', 'utf8');
  assert.match(main, /\$\{wefaxTilesHtml\(\) \+ hamdrmPanelHtml\(\) \+ '<div id="ft-opts">/);
  const an = readFileSync('src/analyzer-ui.ts', 'utf8');
  assert.match(an, /this\.importLibrary\(await f\.text\(\)/);
  assert.match(an, /data-ando="protoexport"/);
  assert.match(an, /file\.accept \+= ',\.json'/);
});

test('a finished fax chart is not wiped by the noise after it, but a new chart replaces it', () => {
  assert.equal(keepChart('WEFAX 120/576 #1', 'WEFAX (free-running) 120/576 #2'), true);
  assert.equal(keepChart('WEFAX 120/576 #1', 'WEFAX 120/576 #3'), false);
  assert.equal(keepChart('', 'WEFAX (free-running) 120/576 #2'), false);
  assert.equal(keepChart('WEFAX (free-running) 120/576 #2', 'WEFAX (free-running) 120/576 #2'), false);
});
