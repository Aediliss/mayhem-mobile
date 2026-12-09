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
  assert.deepEqual(apps, ['hamplus', 'aprs', 'sat', 'js8', 'fox', 'cb', 'gmrs']);
  for (const a of apps) assert.ok(main.includes(`id: '${a}'`), `no app '${a}' in main.ts`);
  for (const h of APP_HELP) {
    assert.ok(h.lines.length >= 1 && h.lines.length <= 4, h.app);
    for (const l of h.lines) assert.ok(l.length < 260 && /[.!?)]$/.test(l), `${h.app}: ${l.slice(0, 40)}…`);
  }
  assert.match(RADIO_START, /AGC on and the amp off/);
});

test('the controls the help names are on those screens', () => {
  for (const word of ['HEARTBEAT', 'TRACK DOPPLER', 'HEADING', 'WIDTH', 'UP NOW &amp; NEXT', 'PUSH TO TALK · UPLINK'])
    assert.ok(screens.includes(word) || screens.includes(word.replace('&amp;', '&')), word);
  assert.match(boxHtml(APP_HELP[0]), /data-ahshut="hamplus"/);
});
