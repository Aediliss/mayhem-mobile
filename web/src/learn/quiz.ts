/**
 * FORK (learn): the Technician practice quiz, logic only (quiz-ui.ts draws it).
 *
 * The pool is NCVEC's 2026–2030 Technician (Element 2) pool, public domain, revised February 19, 2026, shipped as
 * assets/learn/tech-pool-2026.json: 409 questions in 35 groups (T1A … T0C) under 10 subelements (T1 … T0).
 * A real exam takes one question from each group: 35 questions, 26 correct to pass (47 CFR §97.503).
 */

export interface PoolQuestion {
  id: string;          // T1A01
  q: string;
  a: [string, string, string, string];
  c: number;           // index of the correct answer, 0–3
  ref?: string;        // FCC rule, such as 97.1
  fig?: string;        // T-1, T-2 or T-3
}
export interface Subelement { id: string; title: string; exam: number }
export interface Group { id: string; title: string }
export interface Pool {
  pool: string; source: string; valid: string; pass: number;
  subelements: Subelement[]; groups: Group[]; questions: PoolQuestion[];
}

/** What you've done with one question: times answered, times right, whether the latest try was right. */
export interface Seen { n: number; ok: number; last: 0 | 1 }
export type Progress = Record<string, Seen>;

export const POOL_URL = 'assets/learn/tech-pool-2026.json';
export const figUrl = (fig: string) => `assets/learn/${fig}.jpg`;

export const subOf = (id: string) => id.slice(0, 2);    // T1A01 → T1
export const groupOf = (id: string) => id.slice(0, 3);  // T1A01 → T1A

type Rand = () => number;
const pick = <T>(xs: T[], rand: Rand): T => xs[Math.min(xs.length - 1, Math.floor(rand() * xs.length))];

/** One question from every group, in pool order: the real exam's shape. */
export function buildExam(pool: Pool, rand: Rand = Math.random): PoolQuestion[] {
  return pool.groups.map(g => pick(pool.questions.filter(q => groupOf(q.id) === g.id), rand));
}

/** How much a question should come up in study: one you missed last time most, one never seen next,
 *  then less the more often you've had it right. */
export function weight(s: Seen | undefined): number {
  if (!s) return 2;
  if (s.last === 0) return 6;
  return 1 / (1 + s.ok);
}

/** The next study question from a subelement ('' = the whole pool, 'missed' = the ones you got wrong last time),
 *  weighted so misses come back more often. Never the same question twice in a row when there's another. */
export function nextStudy(pool: Pool, scope: string, progress: Progress, prevId = '', rand: Rand = Math.random): PoolQuestion | null {
  let qs = scope === 'missed' ? pool.questions.filter(q => progress[q.id]?.last === 0)
    : scope ? pool.questions.filter(q => subOf(q.id) === scope) : pool.questions;
  if (qs.length > 1) qs = qs.filter(q => q.id !== prevId);
  if (!qs.length) return null;
  const ws = qs.map(q => weight(progress[q.id]));
  let r = rand() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < qs.length; i++) { r -= ws[i]; if (r < 0) return qs[i]; }
  return qs[qs.length - 1];
}

/** Record one answer. Returns a new progress object. */
export function record(progress: Progress, id: string, right: boolean): Progress {
  const s = progress[id] ?? { n: 0, ok: 0, last: 0 };
  return { ...progress, [id]: { n: s.n + 1, ok: s.ok + (right ? 1 : 0), last: right ? 1 : 0 } };
}

export interface SubScore { id: string; title: string; total: number; seen: number; right: number; missed: number }

/** Per subelement: how many questions you've tried, how many you got right on your latest try, how many you missed. */
export function subScores(pool: Pool, progress: Progress): SubScore[] {
  return pool.subelements.map(s => {
    const qs = pool.questions.filter(q => subOf(q.id) === s.id);
    const tried = qs.map(q => progress[q.id]).filter((x): x is Seen => !!x);
    const right = tried.filter(x => x.last === 1).length;
    return { id: s.id, title: s.title, total: qs.length, seen: tried.length, right, missed: tried.length - right };
  });
}

export interface ExamResult { right: number; total: number; pass: boolean; bySub: { id: string; right: number; total: number }[] }

/** Score a finished exam. answers[i] is the chosen index for exam[i], or -1 for none. */
export function scoreExam(pool: Pool, exam: PoolQuestion[], answers: number[]): ExamResult {
  const bySub = pool.subelements.map(s => ({ id: s.id, right: 0, total: 0 }));
  let right = 0;
  exam.forEach((q, i) => {
    const row = bySub.find(b => b.id === subOf(q.id));
    const ok = answers[i] === q.c;
    if (ok) right++;
    if (row) { row.total++; if (ok) row.right++; }
  });
  return { right, total: exam.length, pass: right >= pool.pass, bySub: bySub.filter(b => b.total) };
}

/** Progress from storage text, dropping anything malformed. */
export function parseProgress(text: string | null): Progress {
  try {
    const v = JSON.parse(text ?? '{}');
    const out: Progress = {};
    if (v && typeof v === 'object') for (const [k, s] of Object.entries(v as Record<string, Seen>)) {
      if (/^T\d[A-Z]\d\d$/.test(k) && s && Number.isFinite(s.n) && Number.isFinite(s.ok) && (s.last === 0 || s.last === 1)) out[k] = { n: s.n, ok: s.ok, last: s.last };
    }
    return out;
  } catch { return {}; }
}
