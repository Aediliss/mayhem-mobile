import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, PHONETIC, searchCards, spellCallsign } from '../src/learn/reference.js';

test('a callsign is spelled the way it is said on the air', () => {
  assert.equal(spellCallsign('KE0ABC'), 'Kilo Echo Zero Alfa Bravo Charlie');
  assert.equal(spellCallsign('w1aw/9'), 'Whiskey One Alfa Whiskey Stroke Nine');
  assert.equal(spellCallsign(''), '');
  assert.equal(PHONETIC.length, 26);
  assert.deepEqual(PHONETIC.map(([l]) => l).join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
});

test('the cards hold the numbers the exam asks', () => {
  const text = (id: string) => JSON.stringify(CARDS.find(c => c.id === id));
  assert.match(text('twometer'), /146\.520/);       // T2A02
  assert.match(text('twometer'), /±600 kHz/);       // T2A01
  assert.match(text('seventy'), /±5 MHz/);          // T2A03
  assert.match(text('formulas'), /300 ÷ f \(MHz\)/); // T3B06
  assert.match(text('formulas'), /13\.8 V at 10 A is 138 W/); // T5C09
  assert.match(text('repeater'), /10 minutes/);     // T1F02
  assert.match(text('qcodes'), /QSY/);
});

test('search finds a card by any word on it', () => {
  assert.equal(searchCards('').length, CARDS.length);
  assert.deepEqual(searchCards('qsy').map(c => c.id), ['qcodes']);
  assert.ok(searchCards('ohm').some(c => c.id === 'formulas'));
  assert.ok(searchCards('146.52').some(c => c.id === 'twometer'));
  assert.deepEqual(searchCards('zzzz'), []);
  assert.equal(new Set(CARDS.map(c => c.id)).size, CARDS.length);
});
