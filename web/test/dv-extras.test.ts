/** What the push-to-talk page sends besides digital voice: DMR texts, call alerts and radio checks; FM's opening and closing tones. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DmrSend, dmrSendProblem, type DmrSendJob } from '../src/dsp/dvtx/dmrsend.js';
import { FmOver, loadFmTones, FM_PLAIN } from '../src/dsp/dvtx/fmover.js';
import { DmrDecoder } from '../src/dsp/ham/dmr.js';
import { dmrJob, dvPttHtml, loadDvPtt } from '../src/ui/dv-ptt.js';
import { decodeMdc } from '../src/dsp/hamid/analog.js';

/** How strong a tone is: its amplitude. */
function goertzel(x: Float32Array, hz: number, fs: number): number { let a = 0, b = 0; x.forEach((v, i) => { a += v * Math.cos(2 * Math.PI * hz * i / fs); b += v * Math.sin(2 * Math.PI * hz * i / fs); }); return 2 * Math.hypot(a, b) / x.length; }

const J: DmrSendJob = { kind: 'text', src: 9996543, dst: 235, group: false, code: 3, text: 'Meet at 5?', format: 'ip' };
/** The IQ a job sends, through the DMR page's receiver: its log, its length in seconds. */
function hear(j: DmrSendJob): { log: string[]; s: number } {
  const t = new DmrSend(j), d = new DmrDecoder(), log: string[] = [], b = new Int8Array(1 << 18), x: number[] = []; d.onLog = l => log.push(l); let li = 1, lq = 0, k = 0, n = 0, ai = 0, aq = 0;
  for (let g = t.fill(b, 0, 100); g; g = t.fill(b, 0, 100)) { n += g / 2; assert.ok(n < 20 * 1.92e6, 'it ends'); for (let i = 0; i < g; i += 2) { ai += b[i]; aq += b[i + 1]; if (++k === 40) { x.push(Math.atan2(aq * li - ai * lq, ai * li + aq * lq)); li = ai; lq = aq; ai = aq = k = 0; } } }
  for (let a = 0; a < x.length; a += 960) d.push(Float32Array.from({ length: 960 }, (_, i) => x[a + i] ?? 0), 960);
  return { log, s: n / 1.92e6 };
}
const has = (r: { log: string[] }, s: string) => assert.ok(r.log.some(l => l.includes(s)), `${s}\n${r.log.join('\n')}`);

test('a DMR text goes out in either form and the app\'s receiver reads it', () => {
  has(hear(J), 'TEXT "Meet at 5?" · ID 235 ← 9996543');
  has(hear({ ...J, format: 'tms' }), 'TEXT "Meet at 5?" · ID 235 ← 9996543');
  const g = hear({ ...J, group: true, dst: 3100, text: 'Größe ok, '.repeat(13).trim() }); has(g, `TEXT "${'Größe ok, '.repeat(13).trim()}" · TG 3100 ← 9996543`);
  assert.ok(g.log.some(l => l.includes('CC3'))); assert.ok(hear(J).s < 3.5, 'short');
});
test('a call alert and a radio check go out', () => {
  has(hear({ ...J, kind: 'alert' }), 'CALL ALERT · ID 235 ← 9996543'); has(hear({ ...J, kind: 'check' }), 'RADIO CHECK · ID 235 ← 9996543');
});
test('what is missing is said before anything is sent', () => {
  assert.equal(dmrSendProblem(J), ''); assert.match(dmrSendProblem({ ...J, src: NaN }), /your radio ID/i); assert.match(dmrSendProblem({ ...J, dst: 0 }), /radio ID to call/i);
  assert.match(dmrSendProblem({ ...J, text: ' ' }), /message/i); assert.match(dmrSendProblem({ ...J, text: 'x'.repeat(141) }), /140/);
  assert.match(dmrSendProblem({ ...J, kind: 'alert', group: true }), /one radio/i); assert.match(dmrSendProblem({ ...J, code: 16 }), /color code/i);
});

/** An over: [talk] seconds held, then let go. */
function over(o: Partial<typeof FM_PLAIN>, talk = 1): Float32Array {
  const m = new FmOver({ available: () => 0, read: () => 0.01 }, { ...FM_PLAIN, ...o }), out: number[] = [];
  for (let i = 0; !m.done(); i++) { if (i === talk * 48_000) m.release(); if (m.done()) break; assert.ok(i < 48_000 * 10); out.push(m.read()); }
  return Float32Array.from(out);
}
test('FM overs: a 1750 Hz burst opens, a roger beep closes, digits dial, and a plain over adds nothing', () => {
  const plain = over({}); assert.equal(plain.length, 48_000); assert.ok(plain.every(v => Math.abs(v - 0.01) < 1e-6));
  const burst = over({ burst: true }); assert.ok(goertzel(burst.subarray(4800, 19_200), 1750, 48_000) > 0.2); assert.ok(goertzel(burst.subarray(30_000, 44_000), 1750, 48_000) < 0.01);
  const beep = over({ roger: true }); assert.equal(beep.length, 48_000 + 9600);
  assert.ok(goertzel(beep.subarray(48_500, 52_500), 1200, 48_000) > 0.2 && goertzel(beep.subarray(53_300, 57_300), 900, 48_000) > 0.2);
  const dial = over({ dtmf: '5#' }, 1); const five = dial.subarray(1000, 4500); assert.ok(goertzel(five, 770, 48_000) > 0.1 && goertzel(five, 1336, 48_000) > 0.1);
  // let go in the middle of the opening: it stops there
  const cut = new FmOver({ available: () => 0, read: () => 0 }, { ...FM_PLAIN, burst: true }); for (let i = 0; i < 100; i++) cut.read(); cut.release(); assert.equal(cut.done(), true);
});
test('an MDC-1200 ID goes out at the start and the app\'s reader reads it', () => { const x = over({ mdc: '1A2B' }, 1), p = decodeMdc(x, 0, x.length, 48_000, 0); assert.deepEqual(p.map(q => [q.unit, q.label]), [['1A2B', 'PTT ID']]); });
test('saved tones that make no sense are dropped', () => {
  assert.deepEqual(loadFmTones({ burst: true, roger: 1, dtmf: '12Z*#AD', mdc: 'xyz' }), { burst: true, roger: false, dtmf: '12*#AD', mdc: '' });
  assert.deepEqual(loadFmTones(null), FM_PLAIN);
});
test('the page offers messages in DMR and tones in FM, keeps what was typed, and never treats it as markup', () => {
  const p = { ...loadDvPtt(), mode: 'dmr', msg: '"><img src=x>', src: '7001', dst: '235', group: false }, h = dvPttHtml(p, []);
  assert.ok(['text', 'alert', 'check'].every(k => h.includes(`data-dvsend="${k}"`))); assert.ok(!h.includes('<img')); assert.ok(!dvPttHtml({ ...p, mode: 'p25' }, []).includes('data-dvsend'));
  const fm = dvPttHtml({ ...p, mode: 'fm' }, []); assert.ok(['burst', 'roger'].every(k => fm.includes(`data-fmt="${k}"`)) && fm.includes('data-dvf="dtmf"') && fm.includes('data-dvf="mdc"'));
  const j = dmrJob(p, 'text'); assert.deepEqual([j.src, j.dst, j.code, j.group, j.text], [7001, 235, 1, false, '"><img src=x>']);
});
