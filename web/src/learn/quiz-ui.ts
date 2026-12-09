/**
 * FORK (learn): the Technician practice quiz sheet (logic in quiz.ts). Opened from a PRACTICE EXAM chip in the learn
 * row under Ham Radio's tabs, beside GLOSSARY. Three views:
 *  - home: start a practice exam, or study one subelement, or only the questions you missed; your score per subelement;
 *  - question: exam mode answers silently (back and forward allowed, like the paper test); study mode shows right or
 *    wrong at once, with the FCC rule the question comes from;
 *  - result: pass or fail, the score per subelement and every miss with its right answer.
 * Every answer, in either mode, counts toward your per-question progress, kept in this browser (localStorage).
 * The pool loads on first open (assets/learn/tech-pool-2026.json); after that the service worker keeps it offline.
 */
import {
  POOL_URL, buildExam, figUrl, nextStudy, parseProgress, record, scoreExam, subOf, subScores,
  type ExamResult, type Pool, type PoolQuestion, type Progress,
} from './quiz.js';
import { openGlossary } from './glossary-ui.js';

const SHEET = 'qz-sheet';
const KEY = 'mayhem-learn-quiz-v1';
const HIST_KEY = 'mayhem-learn-quiz-exams-v1';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.qz-open { padding: 4px 10px; font: inherit; font-size: 10.5px; letter-spacing: 1px; color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); border-radius: var(--r); cursor: pointer; }
.qz-open span { color: var(--muted); letter-spacing: 0; }
#${SHEET} { position: fixed; inset: 0; z-index: 1001; display: flex; align-items: center; justify-content: center; padding: 16px;
  background: color-mix(in srgb, var(--paper) 80%, transparent); }
#${SHEET}[hidden] { display: none; }
.qz-card { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 560px; max-height: min(780px, 92vh); padding: 16px;
  background: var(--surface); border: 1px solid var(--accent); border-radius: var(--r); box-shadow: 0 8px 40px rgba(0,0,0,.6); }
.qz-top { display: flex; align-items: center; gap: 8px; }
.qz-top h3 { margin: 0; flex: 1; font-size: 13px; letter-spacing: 2px; color: var(--accent); }
.qz-top .qz-x { font: inherit; font-size: 18px; line-height: 1; color: var(--muted); background: none; border: 0; cursor: pointer; padding: 2px 6px; }
.qz-body { overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; font-size: 12.5px; line-height: 1.5; color: var(--ink); }
.qz-note { font-size: 11px; color: var(--muted); }
.qz-btn { font: inherit; font-size: 12px; padding: 8px 12px; color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: var(--r); cursor: pointer; text-align: left; }
.qz-btn:hover { border-color: var(--accent); }
.qz-btn.qz-main { color: var(--accent); border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); letter-spacing: 1px; }
.qz-btn:disabled { opacity: .45; cursor: default; }
.qz-subs { display: flex; flex-direction: column; gap: 4px; }
.qz-sub { display: grid; grid-template-columns: 30px 1fr auto; gap: 8px; align-items: center; }
.qz-sub b { color: var(--accent); }
.qz-sub small { color: var(--muted); font-size: 10.5px; white-space: nowrap; }
.qz-bar { grid-column: 2 / 4; height: 3px; background: var(--line); border-radius: 2px; overflow: hidden; display: flex; }
.qz-bar i { display: block; height: 100%; background: var(--accent); }
.qz-bar u { display: block; height: 100%; background: #d9534f; }
.qz-qhead { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--muted); letter-spacing: .5px; }
.qz-q { font-size: 14px; line-height: 1.45; }
.qz-fig { width: 100%; max-width: 420px; align-self: center; background: #fff; border-radius: var(--r); }
.qz-ans { display: flex; flex-direction: column; gap: 6px; }
.qz-ans .qz-btn { display: grid; grid-template-columns: 18px 1fr; gap: 6px; }
.qz-ans .qz-btn.qz-pick { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
.qz-ans .qz-btn.qz-right { border-color: #3fb950; background: color-mix(in srgb, #3fb950 16%, transparent); }
.qz-ans .qz-btn.qz-wrong { border-color: #d9534f; background: color-mix(in srgb, #d9534f 16%, transparent); }
.qz-nav { display: flex; gap: 6px; flex-wrap: wrap; }
.qz-nav .qz-btn { flex: 1; text-align: center; }
.qz-verdict { font-weight: bold; }
.qz-verdict.ok { color: #3fb950; } .qz-verdict.no { color: #d9534f; }
.qz-dots { display: flex; flex-wrap: wrap; gap: 3px; }
.qz-dots button { width: 22px; height: 18px; font: inherit; font-size: 9px; padding: 0; color: var(--muted); background: var(--paper); border: 1px solid var(--line); border-radius: 3px; cursor: pointer; }
.qz-dots button.done { color: var(--ink); border-color: color-mix(in srgb, var(--accent) 50%, transparent); }
.qz-dots button.cur { color: var(--accent); border-color: var(--accent); }
.qz-score { font-size: 22px; font-weight: bold; }
.qz-score.ok { color: #3fb950; } .qz-score.no { color: #d9534f; }
.qz-miss { padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); }
.qz-miss p { margin: 2px 0; }
.qz-miss .y { color: #d9534f; } .qz-miss .c { color: #3fb950; }
.qz-link { font: inherit; font-size: 11px; color: var(--accent); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; }
`;

type View =
  | { k: 'home' }
  | { k: 'exam'; qs: PoolQuestion[]; ans: number[]; i: number }
  | { k: 'result'; qs: PoolQuestion[]; ans: number[]; r: ExamResult }
  | { k: 'study'; scope: string; q: PoolQuestion | null; picked: number; n: number; ok: number };

let pool: Pool | null = null;
let loading: Promise<Pool | null> | null = null;
let view: View = { k: 'home' };
let progress: Progress = {};
let installed = false;

const load = (): Promise<Pool | null> => loading ??= fetch(POOL_URL)
  .then(r => (r.ok ? r.json() as Promise<Pool> : null))
  .then(p => (pool = p))
  .catch(() => { loading = null; return null; });

function readProgress(): void { try { progress = parseProgress(localStorage.getItem(KEY)); } catch { progress = {}; } }
function saveProgress(): void { try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { /* storage blocked: this visit only */ } }
interface Past { at: number; right: number; total: number }
function history(): Past[] { try { const v = JSON.parse(localStorage.getItem(HIST_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function addHistory(p: Past): void { try { localStorage.setItem(HIST_KEY, JSON.stringify([p, ...history()].slice(0, 20))); } catch { /* blocked */ } }

const subTitle = (id: string) => pool?.subelements.find(s => s.id === id)?.title ?? id;
const groupTitle = (id: string) => pool?.groups.find(g => g.id === id.slice(0, 3))?.title ?? '';

function homeHtml(p: Pool): string {
  const scores = subScores(p, progress);
  const missed = Object.values(progress).filter(s => s.last === 0).length;
  const seen = scores.reduce((a, s) => a + s.seen, 0);
  const past = history().slice(0, 3);
  const subs = scores.map(s => {
    const pr = s.total ? (s.right / s.total) * 100 : 0, pm = s.total ? (s.missed / s.total) * 100 : 0;
    return `<button class="qz-btn qz-sub" data-study="${s.id}"><b>${s.id}</b><span>${esc(s.title)}</span>
      <small>${s.seen ? `${s.right}/${s.seen} right · ` : ''}${s.total} q</small>
      <span class="qz-bar"><i style="width:${pr.toFixed(1)}%"></i><u style="width:${pm.toFixed(1)}%"></u></span></button>`;
  }).join('');
  return `<p>Questions from the real exam pool: ${esc(p.pool)}, used for exams from July 1, 2026 to June 30, 2030.
      ${p.questions.length} questions; every exam draws ${p.groups.length} of them, one from each topic group.</p>
    <button class="qz-btn qz-main" data-act="exam">PRACTICE EXAM · ${p.groups.length} questions, ${p.pass} to pass</button>
    ${past.length ? `<div class="qz-note">Last exams: ${past.map(x => `${x.right}/${x.total}${x.right >= p.pass ? ' pass' : ''}`).join(' · ')}</div>` : ''}
    <div class="qz-note">STUDY ONE AREA · answers show at once; questions you miss come back more often</div>
    <div class="qz-subs">${subs}</div>
    <div class="qz-nav">
      <button class="qz-btn" data-study="">Mixed, whole pool</button>
      <button class="qz-btn" data-study="missed" ${missed ? '' : 'disabled'}>Only my misses (${missed})</button>
    </div>
    <div class="qz-note">${seen} of ${p.questions.length} questions tried. Progress stays in this browser.
      ${seen ? '<button class="qz-link" data-act="reset">reset progress</button>' : ''}</div>
    <div class="qz-note">Source: ${esc(p.source)}. Public domain. Figures T-1 to T-3 from the same release.</div>`;
}

function questionHtml(q: PoolQuestion, picked: number, reveal: boolean): string {
  const ans = q.a.map((a, i) => {
    let cls = '';
    if (reveal) cls = i === q.c ? 'qz-right' : i === picked ? 'qz-wrong' : '';
    else if (i === picked) cls = 'qz-pick';
    return `<button class="qz-btn ${cls}" data-ans="${i}" ${reveal ? 'disabled' : ''}><b>${'ABCD'[i]}</b><span>${esc(a)}</span></button>`;
  }).join('');
  return `<div class="qz-q">${esc(q.q)}</div>
    ${q.fig ? `<img class="qz-fig" src="${figUrl(q.fig)}" alt="Figure ${q.fig} from the question pool">` : ''}
    <div class="qz-ans">${ans}</div>`;
}

function examHtml(v: Extract<View, { k: 'exam' }>): string {
  const q = v.qs[v.i];
  const done = v.ans.filter(a => a >= 0).length;
  const dots = v.qs.map((_, i) => `<button class="${i === v.i ? 'cur' : ''} ${v.ans[i] >= 0 ? 'done' : ''}" data-go="${i}">${i + 1}</button>`).join('');
  return `<div class="qz-qhead"><span>QUESTION ${v.i + 1} OF ${v.qs.length} · ${q.id}</span><span>${done} answered</span></div>
    ${questionHtml(q, v.ans[v.i], false)}
    <div class="qz-nav">
      <button class="qz-btn" data-act="prev" ${v.i ? '' : 'disabled'}>‹ BACK</button>
      ${v.i < v.qs.length - 1 ? '<button class="qz-btn" data-act="next">NEXT ›</button>' : ''}
      <button class="qz-btn ${done === v.qs.length ? 'qz-main' : ''}" data-act="finish">FINISH${done < v.qs.length ? ` (${v.qs.length - done} blank)` : ''}</button>
    </div>
    <div class="qz-dots">${dots}</div>`;
}

function resultHtml(v: Extract<View, { k: 'result' }>, p: Pool): string {
  const misses = v.qs.map((q, i) => ({ q, a: v.ans[i] })).filter(x => x.a !== x.q.c);
  const subs = v.r.bySub.map(b => `${b.id} ${b.right}/${b.total}`).join(' · ');
  return `<div class="qz-score ${v.r.pass ? 'ok' : 'no'}">${v.r.right} / ${v.r.total} · ${v.r.pass ? 'PASS' : 'NOT YET'}</div>
    <div class="qz-note">${p.pass} correct passes. By subelement: ${subs}</div>
    ${misses.length ? `<div class="qz-note">WHAT YOU MISSED (${misses.length})</div>` + misses.map(({ q, a }) => `<div class="qz-miss">
      <div class="qz-qhead"><span>${q.id} · ${esc(subTitle(subOf(q.id)))}</span>${q.ref ? `<span>§${esc(q.ref)}</span>` : ''}</div>
      <p>${esc(q.q)}</p>
      ${a >= 0 ? `<p class="y">Yours: ${'ABCD'[a]}. ${esc(q.a[a])}</p>` : '<p class="y">Left blank</p>'}
      <p class="c">Right: ${'ABCD'[q.c]}. ${esc(q.a[q.c])}</p></div>`).join('') : '<p>No misses. Well done.</p>'}
    <div class="qz-nav"><button class="qz-btn qz-main" data-act="exam">NEW EXAM</button><button class="qz-btn" data-act="home">DONE</button></div>`;
}

function studyHtml(v: Extract<View, { k: 'study' }>): string {
  if (!v.q) return `<p>Nothing to study here${v.scope === 'missed' ? ': you have no misses left' : ''}.</p>
    <div class="qz-nav"><button class="qz-btn" data-act="home">BACK</button></div>`;
  const q = v.q, shown = v.picked >= 0;
  const area = v.scope === 'missed' ? 'MY MISSES' : v.scope ? `${v.scope} ${subTitle(v.scope).toUpperCase()}` : 'WHOLE POOL';
  return `<div class="qz-qhead"><span>${esc(area)} · ${q.id}</span><span>${v.n ? `${v.ok}/${v.n} right this session` : ''}</span></div>
    <div class="qz-note">${esc(groupTitle(q.id))}</div>
    ${questionHtml(q, v.picked, shown)}
    ${shown ? `<div><span class="qz-verdict ${v.picked === q.c ? 'ok">Right.' : `no">Not quite: the answer is ${'ABCD'[q.c]}.`}</span>
      ${q.ref ? `<span class="qz-note"> FCC rule §${esc(q.ref)}.</span>` : ''}
      <button class="qz-link" data-act="gloss">look up a word</button></div>` : ''}
    <div class="qz-nav"><button class="qz-btn" data-act="home">‹ AREAS</button>
      <button class="qz-btn ${shown ? 'qz-main' : ''}" data-act="snext">${shown ? 'NEXT ›' : 'SKIP ›'}</button></div>`;
}

function draw(): void {
  const el = document.getElementById(SHEET);
  if (!el) return;
  const body = el.querySelector<HTMLElement>('.qz-body')!;
  const title = el.querySelector<HTMLElement>('h3')!;
  if (!pool) { body.innerHTML = '<p class="qz-note">Loading the question pool…</p>'; return; }
  title.textContent = view.k === 'exam' ? 'PRACTICE EXAM' : view.k === 'result' ? 'EXAM RESULT' : view.k === 'study' ? 'STUDY' : 'TECHNICIAN PRACTICE';
  body.innerHTML = view.k === 'home' ? homeHtml(pool) : view.k === 'exam' ? examHtml(view)
    : view.k === 'result' ? resultHtml(view, pool) : studyHtml(view);
  body.scrollTop = 0;
}

function answer(i: number): void {
  if (!pool) return;
  if (view.k === 'exam') { view.ans[view.i] = i; if (view.i < view.qs.length - 1) view.i++; draw(); return; }
  if (view.k === 'study' && view.q && view.picked < 0) {
    view.picked = i;
    const ok = i === view.q.c;
    view.n++; if (ok) view.ok++;
    progress = record(progress, view.q.id, ok);
    saveProgress();
    draw();
  }
}

function act(a: string): void {
  if (!pool) return;
  if (a === 'home') view = { k: 'home' };
  else if (a === 'exam') view = { k: 'exam', qs: buildExam(pool), ans: [], i: 0 };
  else if (a === 'reset') {
    if (!confirm('Forget which questions you have tried and missed? Past exam scores go too.')) return;
    progress = {}; saveProgress(); try { localStorage.removeItem(HIST_KEY); } catch { /* blocked */ }
  } else if (a === 'gloss') {
    // both sheets share a z-index, so the later one in the page is on top: move the glossary after the quiz
    openGlossary();
    const g = document.getElementById('gl-sheet');
    if (g) document.body.appendChild(g);
    g?.querySelector<HTMLInputElement>('.gl-q')?.focus();
    return;
  }
  else if (view.k === 'exam') {
    if (a === 'prev') view.i = Math.max(0, view.i - 1);
    else if (a === 'next') view.i = Math.min(view.qs.length - 1, view.i + 1);
    else if (a === 'finish') {
      const blank = view.qs.length - view.ans.filter(x => x >= 0).length;
      if (blank && !confirm(`${blank} question${blank > 1 ? 's are' : ' is'} still blank and will count as wrong. Finish anyway?`)) return;
      const ans = view.qs.map((_, i) => view.k === 'exam' && view.ans[i] >= 0 ? view.ans[i] : -1);
      const r = scoreExam(pool, view.qs, ans);
      view.qs.forEach((q, i) => { progress = record(progress, q.id, ans[i] === q.c); });
      saveProgress();
      addHistory({ at: Date.now(), right: r.right, total: r.total });
      view = { k: 'result', qs: view.qs, ans, r };
    }
  } else if (view.k === 'study' && a === 'snext') {
    view = { ...view, q: nextStudy(pool, view.scope, progress, view.q?.id), picked: -1 };
  }
  draw();
}

/** Open the quiz sheet; with a subelement (T1…T0), straight into studying it. */
export function openQuiz(study?: string): void {
  let el = document.getElementById(SHEET);
  if (!el) {
    readProgress();
    el = document.createElement('div');
    el.id = SHEET;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Technician practice quiz');
    el.innerHTML = `<div class="qz-card"><div class="qz-top"><h3>TECHNICIAN PRACTICE</h3><button class="qz-x" aria-label="close">×</button></div>
      <div class="qz-body"></div></div>`;
    document.body.appendChild(el);
    const sheet = el;
    sheet.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t === sheet || t.closest('.qz-x')) { sheet.hidden = true; return; }
      const b = t.closest<HTMLElement>('[data-ans],[data-act],[data-study],[data-go]');
      if (!b || (b as HTMLButtonElement).disabled) return;
      if (b.dataset.ans !== undefined) answer(Number(b.dataset.ans));
      else if (b.dataset.act) act(b.dataset.act);
      else if (b.dataset.go !== undefined && view.k === 'exam') { view.i = Number(b.dataset.go); draw(); }
      else if (b.dataset.study !== undefined && pool) {
        const scope = b.dataset.study;
        view = { k: 'study', scope, q: nextStudy(pool, scope, progress), picked: -1, n: 0, ok: 0 };
        draw();
      }
    });
    sheet.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); sheet.hidden = true; return; }
      const k = e.key.toUpperCase();
      if ('ABCD'.includes(k) && k.length === 1 && !(e.target instanceof HTMLInputElement)) answer('ABCD'.indexOf(k));
      else if (e.key === 'ArrowRight') act(view.k === 'study' ? 'snext' : 'next');
      else if (e.key === 'ArrowLeft') act('prev');
    });
  }
  el.hidden = false;
  document.body.appendChild(el);   // on top of any other learn/ sheet that is open
  el.querySelector<HTMLElement>('.qz-x')?.focus();
  const startStudy = (p: Pool) => { if (study) view = { k: 'study', scope: study, q: nextStudy(p, study, progress), picked: -1, n: 0, ok: 0 }; };
  if (pool) startStudy(pool);
  draw();
  if (!pool) void load().then(p => {
    const b = el?.querySelector<HTMLElement>('.qz-body');
    if (p) { startStudy(p); draw(); } else if (b) b.innerHTML = '<p class="qz-note">Could not load the question pool. Check the connection and open this again.</p>';
  });
}

/** Add the PRACTICE EXAM chip beside GLOSSARY. Call once, after initGlossary. */
export function initQuiz(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-quiz';
  style.textContent = CSS;
  document.head.appendChild(style);

  const decorate = (): void => {
    const row = document.querySelector('.lr-row');
    if (row && !row.querySelector('.qz-open')) {
      const b = document.createElement('button');
      b.className = 'qz-open';
      b.innerHTML = 'PRACTICE EXAM <span>· Technician pool</span>';
      row.appendChild(b);
    }
  };
  document.addEventListener('click', e => { if ((e.target as HTMLElement | null)?.closest('.qz-open')) openQuiz(); });
  let queued = false;
  new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); })
    .observe(document.body, { childList: true, subtree: true });
  decorate();
}
