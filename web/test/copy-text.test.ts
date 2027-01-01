import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageWords } from '../src/ui/copy-text.js';
import { FlexDecoder } from '../src/dsp/flex.js';

test('COPY on a logged page takes its words, not the capcode and rate before them', () => {
  assert.equal(pageWords('RIC 0001234 F3 1200bps ALPHA: ENGINE 5 RESPOND: 12 MAIN ST'), 'ENGINE 5 RESPOND: 12 MAIN ST');
  assert.equal(pageWords('RIC 0001234 F0  512bps NUM PARTIAL: 555-0134 '), '555-0134');
});

test('a FLEX line gives its words too', () => {
  const line = (FlexDecoder as unknown as { line(h: string, t: string, e: number): string }).line('FLEX 1600 ALPHA', 'CALL THE LAB', 1);
  assert.equal(pageWords(line), 'CALL THE LAB');
});

test('a page with no words gives its whole line', () => {
  assert.equal(pageWords('RIC 0001234 F1 1200bps TONE'), 'RIC 0001234 F1 1200bps TONE');
  assert.equal(pageWords('RIC 0001234 F1 1200bps NUM:  '), 'RIC 0001234 F1 1200bps NUM:');
});
