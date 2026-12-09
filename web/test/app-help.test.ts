import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_HELP, RADIO_START } from '../src/learn/app-help.js';
import { boxHtml } from '../src/learn/app-help-ui.js';

// node --test runs from web/ (npm test)
const main = readFileSync('src/main.ts', 'utf8');
const screens = main + readFileSync('src/js8-ui.ts', 'utf8');

test('help is written for apps that exist, each once', () => {
  const apps = APP_HELP.map(h => h.app);
  assert.deepEqual(apps.slice(0, 7), ['hamplus', 'aprs', 'sat', 'js8', 'fox', 'cb', 'gmrs']);
  assert.equal(new Set(apps).size, apps.length);
  for (const h of APP_HELP) if (h.go) assert.ok(main.includes(`id: '${h.go.app}'`), `go to unknown app ${h.go.app}`);
  for (const a of apps) assert.ok(main.includes(`id: '${a}'`), `no app '${a}' in main.ts`);
  for (const h of APP_HELP) {
    assert.ok(h.lines.length >= 1 && h.lines.length <= 4, h.app);
    for (const l of h.lines) assert.ok(l.length < 260 && /[.!?)]$/.test(l), `${h.app}: ${l.slice(0, 40)}…`);
  }
  assert.match(RADIO_START, /AGC on and the amp off/);
});

test('the controls the help names are on those screens', () => {
  const spec = readFileSync('src/spectrum-ui.ts', 'utf8');
  for (const word of ['MARKERS', 'NOISE', 'RBW']) assert.ok(spec.includes(word), word);
  assert.match(readFileSync('src/sat.ts', 'utf8'), /METEOR M2-3/);   // Meteor's button promises its passes there
  for (const word of ['>SQL<', '>SCAN<']) assert.ok(main.includes(word), word);
  for (const word of ['HEARTBEAT', 'TRACK DOPPLER', 'HEADING', 'WIDTH', 'UP NOW &amp; NEXT', 'PUSH TO TALK · UPLINK'])
    assert.ok(screens.includes(word) || screens.includes(word.replace('&amp;', '&')), word);
  assert.match(boxHtml(APP_HELP[0]), /data-ahshut="hamplus"/);
});
