import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildExam, figUrl, groupOf, nextStudy, parseProgress, record, scoreExam, subOf, subScores, weight, type Pool, type Progress } from '../src/learn/quiz.js';

// node --test runs from web/ (npm test); the bundled test lives in .test-build, so resolve from the working directory
const poolPath = 'assets/learn/tech-pool-2026.json';
const pool: Pool = JSON.parse(readFileSync(poolPath, 'utf8'));

/** A repeatable random source. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

test('the pool is the whole 2026–2030 Technician pool, as NCVEC lists it', () => {
  assert.equal(pool.questions.length, 409);
  assert.equal(pool.groups.length, 35);
  assert.equal(pool.pass, 26);
  // per-subelement counts from the pool's own syllabus
  const want: Record<string, [number, number]> = { T1: [68, 6], T2: [37, 3], T3: [35, 3], T4: [23, 2], T5: [50, 4], T6: [46, 4], T7: [44, 4], T8: [47, 4], T9: [23, 2], T0: [36, 3] };
  for (const s of pool.subelements) {
    assert.equal(pool.questions.filter(q => subOf(q.id) === s.id).length, want[s.id][0], s.id);
    assert.equal(s.exam, want[s.id][1], s.id);
    assert.equal(pool.groups.filter(g => g.id.startsWith(s.id)).length, s.exam, `${s.id} has one group per exam question`);
  }
  const ids = new Set(pool.questions.map(q => q.id));
  assert.equal(ids.size, 409, 'ids are unique');
  for (const q of pool.questions) {
    assert.match(q.id, /^T\d[A-Z]\d\d$/);
    assert.equal(q.a.length, 4, q.id);
    assert.ok(q.a.every(a => a.length > 0), q.id);
    assert.ok(q.c >= 0 && q.c <= 3, q.id);
    assert.ok(pool.groups.some(g => g.id === groupOf(q.id)), q.id);
    if (q.fig) assert.ok(existsSync(figUrl(q.fig)), `${q.id} needs ${q.fig}`);
  }
});

test('the four questions NCVEC revised in February 2026 carry the new wording', () => {
  const q = (id: string) => pool.questions.find(x => x.id === id)!.q;
  assert.equal(q('T1C01'), 'For which classes of amateur radio licenses does the FCC currently issue new licenses?');
  assert.equal(q('T5A05'), 'A difference in which of the following causes electron flow?');
  assert.equal(q('T7A09'), 'What is the function of the switch which selects either SSB or CW-FM on some VHF power amplifiers?');
  assert.equal(q('T0A10'), 'What hazard exists when rapidly charging or discharging an unprotected battery?');
});

test('a practice exam has one question from each of the 35 groups', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const exam = buildExam(pool, seeded(seed));
    assert.equal(exam.length, 35);
    assert.deepEqual(exam.map(q => groupOf(q.id)), pool.groups.map(g => g.id));
  }
  const exam = buildExam(pool, seeded(9));
  const all = scoreExam(pool, exam, exam.map(q => q.c));
  assert.equal(all.right, 35); assert.ok(all.pass);
  const t1 = all.bySub.find(b => b.id === 'T1')!;
  assert.deepEqual([t1.right, t1.total], [6, 6]);
  // 26 right passes, 25 does not
  const ans26 = exam.map((q, i) => (i < 26 ? q.c : (q.c + 1) % 4));
  assert.equal(scoreExam(pool, exam, ans26).pass, true);
  const ans25 = exam.map((q, i) => (i < 25 ? q.c : -1));
  assert.equal(scoreExam(pool, exam, ans25).pass, false);
});

test('study brings missed questions back more often, and never the same one twice running', () => {
  assert.ok(weight({ n: 1, ok: 0, last: 0 }) > weight(undefined));
  assert.ok(weight(undefined) > weight({ n: 1, ok: 1, last: 1 }));
  assert.ok(weight({ n: 1, ok: 1, last: 1 }) > weight({ n: 3, ok: 3, last: 1 }));

  let p: Progress = {};
  for (const q of pool.questions.filter(x => subOf(x.id) === 'T3')) p = record(p, q.id, true);
  p = record(p, 'T3A01', false);
  const rand = seeded(4);
  let hits = 0, prev = '';
  for (let i = 0; i < 400; i++) {
    const q = nextStudy(pool, 'T3', p, prev, rand)!;
    assert.equal(subOf(q.id), 'T3');
    assert.notEqual(q.id, prev);
    if (q.id === 'T3A01') hits++;
    prev = q.id;
  }
  // 35 questions: an even share would be about 11 of 400; the miss weighs 12 times a once-right question
  assert.ok(hits > 60, `the missed question came up ${hits} times`);

  assert.equal(nextStudy(pool, 'missed', p, '', rand)!.id, 'T3A01');
  assert.equal(nextStudy(pool, 'missed', {}, '', rand), null);
});

test('progress records answers, scores each subelement and survives bad storage', () => {
  let p: Progress = {};
  p = record(p, 'T1A01', true);
  p = record(p, 'T1A02', false);
  p = record(p, 'T1A02', true);
  assert.deepEqual(p.T1A02, { n: 2, ok: 1, last: 1 });
  const t1 = subScores(pool, p).find(s => s.id === 'T1')!;
  assert.deepEqual([t1.total, t1.seen, t1.right, t1.missed], [68, 2, 2, 0]);

  assert.deepEqual(parseProgress(JSON.stringify(p)), p);
  assert.deepEqual(parseProgress('not json'), {});
  assert.deepEqual(parseProgress(null), {});
  assert.deepEqual(parseProgress(JSON.stringify({ T1A01: { n: 1, ok: 1, last: 1 }, junk: { n: 1 }, T2A01: { n: 'x', ok: 0, last: 0 } })), { T1A01: { n: 1, ok: 1, last: 1 } });
});
