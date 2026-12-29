// FORK: JS8 in plain words, and messages kept to the band they were heard on (js8-words.ts, js8-ui.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCheckIn, js8Country, js8Strength, js8Words } from '../src/js8-words.js';
import { unpackFrame, type Js8Meaning } from '../src/dsp/js8/message.js';
import { buildMessageFrames, setJsc } from '../src/dsp/js8/varicode.js';

const m = (x: Partial<Js8Meaning>): Js8Meaning => ({ kind: 'directed', from: 'K1ABC', to: 'W5XYZ', body: '', ...x } as Js8Meaning);

test('messages in plain words', () => {
  assert.equal(js8Words(m({ kind: 'heartbeat', to: '@HB', grid: 'fn42' }), 'N0CALL', () => '820 mi NE'), 'On the air, grid FN42, 820 mi NE');
  assert.equal(js8Words(m({ kind: 'snr', snr: -7 }), 'W5XYZ'), 'Hears you at -7 dB, good');
  assert.equal(js8Words(m({ kind: 'snr', snr: 3 })), 'Hears W5XYZ at +3 dB, strong');
  assert.equal(js8Words(m({ kind: 'query', command: 'SNR?', to: '@ALLCALL' })), 'Asks everyone how well they are heard');
  assert.equal(js8Words(m({ kind: 'msg', body: 'CALL HOME' }), 'W5XYZ'), 'For you: CALL HOME');
});
test('what it cannot put in words, and what already is words, keeps its own text', () => {
  assert.equal(js8Words(m({ body: 'GOOD EVENING' })), null);
  assert.equal(js8Words(m({ kind: 'query', command: 'XYZ?' })), null);
  assert.equal(js8Words(m({ kind: 'snr' })), null);
});
test('check-ins are the automatic traffic only', () => {
  assert.deepEqual(['heartbeat', 'hbsnr', 'cq', 'msg', 'directed'].map(kind => isCheckIn(m({ kind } as Partial<Js8Meaning>))), [true, true, false, false, false]);
});
test('strength and country', () => {
  assert.deepEqual([-5, -15, -16].map(js8Strength), ['strong', 'good', 'weak']);
  assert.equal(js8Country('VE3QRP'), 'Canada');
});

test('two halves heard on two bands are not joined, and each keeps the band it was heard on', async () => {
  (globalThis as { window?: unknown }).window ??= { matchMedia: () => ({ matches: false, addEventListener: () => undefined }) };
  const { js8OnDecodes, js8SetDial, js8State } = await import('../src/js8-ui.js');
  setJsc(JSON.parse(readFileSync('assets/js8-jsc.json', 'utf8')) as Parameters<typeof setJsc>[0]);
  const frames = buildMessageFrames('K1ABC', 'FN42', 'W5XYZ', 'HELLO FROM THE OTHER SIDE OF THE WORLD TONIGHT', 'normal');
  assert.ok(frames.length > 2);
  const t0 = Math.ceil(Date.now() / 15_000) * 15_000;
  const put = (i: number): void => js8OnDecodes([{ mode: 'normal', slotMs: 0, hz: 900, snr: -8, dt: 0, drift: 0, frame: unpackFrame(frames[i]) } as unknown as Parameters<typeof js8OnDecodes>[0][0]], 'normal', t0 + i * 15_000);
  js8SetDial(7_078_000); put(0); put(1);
  js8SetDial(14_078_000); for (let i = 2; i < frames.length; i++) put(i);
  const mine = js8State.entries.filter(e => e.meaning.from === 'K1ABC' || /WORLD/.test(e.text));
  assert.ok(mine.length > 0);
  assert.ok(!mine.some(e => /HELLO.*TONIGHT/.test(e.text)), 'joined across bands');
  assert.equal(js8State.entries.find(e => /HELLO/.test(e.text))?.dial, 7_078_000);
  assert.equal(js8State.stations.get('K1ABC')?.dial, 7_078_000);
});
