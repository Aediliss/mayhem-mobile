// FORK: HFDL moves on from silence (dsp/hfdl/silence.ts), and HFGCS on a narrow radio takes turns (dsp/military/turns.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FORGET_MS, HEAR_MS, HfdlSilence, SLOW_MS } from '../src/dsp/hfdl/silence.js';
import { hfTurns, nextTurn } from '../src/dsp/military/turns.js';

test('HFDL: silence for the time of three squitters is due a change; one good frame holds it longer', () => {
  const s = new HfdlSilence(); s.reset(1000);
  assert.equal(s.due(1000 + HEAR_MS - 1), false); assert.equal(s.left(1000), HEAR_MS / 1000); assert.equal(s.due(1000 + HEAR_MS), true);
  s.begin(0); s.heard(1, 50_000);
  assert.equal(s.due(50_000 + HEAR_MS), false); assert.equal(s.due(50_000 + SLOW_MS), true); assert.equal(s.left(60_000), 0);
  s.heard(1, 200_000); assert.equal(s.due(50_000 + SLOW_MS), true, 'the same count is not a new frame');
});
test('HFDL: silent frequencies count for little, then are forgotten; when all were silent it starts over slowly', () => {
  const s = new HfdlSilence(), now = 1_000_000, plan = new Map([[8912, 1], [10081, 0.8]]); s.reset(now); s.note([8912, 5000], now);
  const w = s.weigh(plan, now + 1); assert.ok(w.get(8912)! < w.get(10081)!); assert.equal(plan.get(8912), 1); assert.equal(w.has(5000), false);
  assert.equal(s.spent(1, 0.8), false);
  assert.deepEqual([...s.weigh(plan, now + FORGET_MS)], [...plan]);
  s.note([8912, 10081], now); assert.equal(s.spent(1, 0.03), true); assert.equal(s.dry, true); assert.deepEqual([...s.weigh(plan, now)], [...plan]);
  s.begin(now); assert.equal(s.due(now + HEAR_MS), false); assert.equal(s.due(now + SLOW_MS), true);
});
const HF = [4_724_000, 8_992_000, 11_175_000, 15_016_000];
test('HFGCS: the turns hold every pick once, and a radio wide enough needs one', () => {
  const t = hfTurns(HF, 2.4e6);
  assert.ok(t.length > 1); assert.deepEqual(t.flatMap(x => x.covered).sort((a, b) => a - b), HF);
  for (const x of t) for (const f of x.covered) assert.ok(Math.abs(f - x.centerHz) < 1.2e6);
  assert.equal(hfTurns(HF, 20e6).length, 1); assert.deepEqual(hfTurns([], 2.4e6), []);
});
test('HFGCS: an open band comes round more often than a closed one, and no one is left out', () => {
  const t = hfTurns(HF, 2.4e6), last = t.map(() => 0), n = t.map(() => 0); let cur = 0, now = 1e9;
  for (let i = 0; i < 200; i++) { last[cur] = now; now += 60_000; const next = nextTurn(t, cur, last, hz => hz === 8_992_000 ? 1 : 0.2, now); assert.notEqual(next, cur); cur = next; n[cur]++; }
  const open = t.findIndex(x => x.covered.includes(8_992_000));
  assert.ok(n.every((c, i) => c > 0 && (i === open || c < n[open])), n.join());
  assert.equal(nextTurn(t.slice(0, 1), 0, [now], () => 1, now), 0);
});
