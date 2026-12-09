// FORK (learn): the glossary. Every cross-link resolves, labels map to the right term, search ranks names first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLOSSARY, searchGlossary, termById, termForLabel } from '../src/learn/glossary.js';
import { entryHtml } from '../src/learn/glossary-ui.js';

test('ids are unique and every "see also" points at a real term', () => {
  const ids = GLOSSARY.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of GLOSSARY) for (const s of t.see ?? []) assert.ok(termById(s), `${t.id} → ${s}`);
});

test('no label means two different terms', () => {
  const seen = new Map<string, string>();
  for (const t of GLOSSARY) for (const k of [t.term.toUpperCase(), ...(t.aka ?? [])]) {
    const prev = seen.get(k);
    assert.ok(!prev || prev === t.id, `${k}: ${prev} and ${t.id}`);
    seen.set(k, t.id);
  }
});

test('the app\'s control labels find their term', () => {
  assert.equal(termForLabel('SQL')?.id, 'squelch');
  assert.equal(termForLabel(' agc ')?.id, 'agc');
  assert.equal(termForLabel('DEV')?.id, 'deviation');
  assert.equal(termForLabel('BW')?.id, 'bandwidth');
  assert.equal(termForLabel('FILTER')?.id, 'passband');
  assert.equal(termForLabel('GAIN')?.id, 'gain');
  assert.equal(termForLabel('NFM')?.id, 'fm');
  assert.equal(termForLabel('VOLUME'), undefined);
  assert.equal(termForLabel('MHz'), undefined);
});

test('search: empty lists all A to Z; a name beats a mention in a meaning', () => {
  assert.equal(searchGlossary('').length, GLOSSARY.length);
  assert.equal(searchGlossary('')[0].term, 'ADIF');
  assert.equal(searchGlossary('squ')[0].id, 'squelch');
  assert.equal(searchGlossary('pl')[0].id, 'ctcss');
  assert.equal(searchGlossary('repeater')[0].id, 'repeater');
  assert.ok(searchGlossary('repeater').some(t => t.id === 'offset'));
  assert.deepEqual(searchGlossary('zzzz'), []);
});

test('entries escape their text and link related terms', () => {
  const html = entryHtml(termById('offset')!);
  assert.match(html, /id="gl-offset"/);
  assert.match(html, /data-gl="repeater"/);
  assert.match(html, /input is from its output/);
  assert.doesNotMatch(entryHtml({ id: 'x', term: '<b>', meaning: 'a & b' }), /<b><\/b>|a & b/);
});
