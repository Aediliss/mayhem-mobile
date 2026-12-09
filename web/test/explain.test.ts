import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXPLAIN, SUB_NAME } from '../src/learn/explain.js';
import { noteHtml } from '../src/learn/explain-ui.js';

// node --test runs from web/ (npm test)
const main = readFileSync('src/main.ts', 'utf8');

test('every explained control is still in upstream\'s Ham markup', () => {
  for (const e of EXPLAIN) {
    const id = /^#([\w-]+)$/.exec(e.sel), attr = /^\[(data-[\w-]+)\]$/.exec(e.sel), cls = /^\.([\w-]+)$/.exec(e.sel);
    if (id) assert.ok(main.includes(`id="${id[1]}"`), `${e.id}: no id="${id[1]}" in main.ts`);
    else if (attr) assert.ok(main.includes(`${attr[1]}="`), `${e.id}: no ${attr[1]}= in main.ts`);
    else if (cls) assert.ok(main.includes(`class="${cls[1]}"`), `${e.id}: no class="${cls[1]}" in main.ts`);
    else assert.fail(`${e.id}: selector ${e.sel} is not a plain id, data attribute or class`);
    if (e.text) assert.match(main, e.text, `${e.id}: no text ${e.text} in main.ts`);
  }
});

test('notes are short, unique, and link to a real subelement', () => {
  const ids = new Set<string>();
  for (const e of EXPLAIN) {
    assert.ok(!ids.has(e.id), `${e.id} twice`); ids.add(e.id);
    assert.ok(e.say.length > 20 && e.say.length < 240, `${e.id}: ${e.say.length} characters`);
    assert.match(e.say, /[.!?]$/, `${e.id} ends a sentence`);
    if (e.sub) assert.ok(SUB_NAME[e.sub], e.id);
  }
  assert.ok(EXPLAIN.length >= 24);
});

test('a note escapes its text and carries the practice link', () => {
  const h = noteHtml({ id: 'x', sel: '#x', say: 'Say <b> & "this".', sub: 'T2' });
  assert.match(h, /Say &lt;b&gt; &amp; &quot;this&quot;\./);
  assert.match(h, /data-xpq="T2"/);
  assert.doesNotMatch(noteHtml({ id: 'y', sel: '#y', say: 'No exam link.' }), /xp-exam/);
});
