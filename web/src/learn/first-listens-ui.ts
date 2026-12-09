/**
 * FORK (learn): the FIRST LISTENS checklist on Home, under the app search. Each row opens its app tuned and ready
 * (first-listens.ts); a box ticks it off. HIDE puts the list away; Settings → LEARN brings it back.
 *
 * Attached from outside like the other learn/ pieces. main.ts passes what opening an app needs (open, tune,
 * setMode and the Ham Radio state) on its one init line.
 */
import { LISTENS, nextListen, parseListenState, toggleDone, type Listen, type ListenState } from './first-listens.js';

export interface FirstListensDeps {
  open: (app: string) => void;
  tune: (hz: number) => void;
  setMode: (mode: string) => void;
  ham: { tab: string; rev: boolean; digi: { mode: string } };
}

const KEY = 'mayhem-learn-listens-v1';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.fs-card { margin: 8px 0 4px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--line)); border-radius: var(--r);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface)); }
.fs-head { display: flex; align-items: baseline; gap: 8px; }
.fs-head b { font-size: 11px; letter-spacing: 2px; color: var(--accent); }
.fs-head span { flex: 1; font-size: 11px; color: var(--muted); }
.fs-head button { font: inherit; font-size: 10px; letter-spacing: 1px; color: var(--muted); background: none; border: 0; cursor: pointer; padding: 2px 4px; }
.fs-list { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.fs-row { display: grid; grid-template-columns: 22px 1fr auto; gap: 8px; align-items: start; padding: 6px 4px; border-radius: var(--r); }
.fs-row.fs-next { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.fs-tick { width: 18px; height: 18px; margin-top: 1px; padding: 0; font: inherit; font-size: 12px; line-height: 16px; color: var(--accent);
  background: var(--paper); border: 1px solid var(--line); border-radius: 3px; cursor: pointer; }
.fs-row.fs-done .fs-tick { border-color: var(--accent); }
.fs-txt b { display: block; font-size: 12.5px; color: var(--ink); }
.fs-row.fs-done .fs-txt b { color: var(--muted); text-decoration: line-through; }
.fs-txt small { display: block; font-size: 10.5px; color: var(--accent); letter-spacing: .3px; }
.fs-txt p { margin: 2px 0 0; font-size: 11.5px; line-height: 1.45; color: color-mix(in srgb, var(--ink) 78%, var(--muted)); }
.fs-row:not(.fs-next) .fs-txt p { display: none; }
.fs-go { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 5px 10px; color: var(--accent); background: none;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); border-radius: var(--r); cursor: pointer; white-space: nowrap; }
.fs-row.fs-open .fs-txt p { display: block; }
`;

let deps: FirstListensDeps | null = null;
let st: ListenState = { done: [], hidden: false };
let installed = false;
/** Rows opened by tapping their text, to read the how-to without going. */
const opened = new Set<string>();

function save(): void { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* this visit only */ } }

export function cardHtml(s: ListenState): string {
  const next = nextListen(s);
  const rows = LISTENS.map((l: Listen) => {
    const done = s.done.includes(l.id);
    const cls = ['fs-row', done ? 'fs-done' : '', next?.id === l.id ? 'fs-next' : '', opened.has(l.id) ? 'fs-open' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-fs="${l.id}">
      <button class="fs-tick" data-fstick="${l.id}" aria-label="${done ? 'done: tap to untick' : 'tap when done'}" aria-pressed="${done}">${done ? '✓' : ''}</button>
      <div class="fs-txt" data-fsmore="${l.id}"><b>${esc(l.title)}</b><small>${esc(l.where)}</small><p>${esc(l.how)}</p></div>
      <button class="fs-go" data-fsgo="${l.id}">GO ›</button></div>`;
  }).join('');
  const count = `${s.done.length} of ${LISTENS.length} done${next ? '' : ' · well done'}`;
  return `<div class="fs-head"><b>FIRST LISTENS</b><span>${count} · no license needed to listen</span><button data-fshide>HIDE</button></div><div class="fs-list">${rows}</div>`;
}

function go(l: Listen): void {
  if (!deps) return;
  const g = l.go;
  if (g.digi) { deps.ham.tab = 'digi'; deps.ham.digi.mode = g.digi; deps.ham.rev = false; }
  deps.open(g.app);
  if (g.mode && g.app !== 'ham') deps.setMode(g.mode);
  if (g.hz) deps.tune(g.hz);   // a tune after opening is the user's pick: Audio won't wander off to the strongest station
}

function draw(): void {
  const top = document.querySelector('.fl .fl-top');
  let card = document.querySelector<HTMLElement>('.fs-card');
  if (!top || st.hidden) { card?.remove(); return; }
  if (!card) {
    card = document.createElement('div');
    card.className = 'fs-card';
    top.after(card);
  }
  const html = cardHtml(st);
  if (card.dataset.h !== html) { card.dataset.h = html; card.innerHTML = html; }
}

/** Show the checklist again (Settings → LEARN). */
export function showFirstListens(): void { st = { ...st, hidden: false }; save(); draw(); }

/** Start the checklist. Call once. */
export function initFirstListens(d: FirstListensDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  deps = d;
  try { st = parseListenState(localStorage.getItem(KEY)); } catch { /* defaults */ }
  const style = document.createElement('style');
  style.dataset.fork = 'learn-listens';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    const tick = t.closest<HTMLElement>('[data-fstick]')?.dataset.fstick;
    if (tick) { st = toggleDone(st, tick); save(); draw(); return; }
    const g = t.closest<HTMLElement>('[data-fsgo]')?.dataset.fsgo;
    if (g) { const l = LISTENS.find(x => x.id === g); if (l) go(l); return; }
    const more = t.closest<HTMLElement>('[data-fsmore]')?.dataset.fsmore;
    if (more) { if (opened.has(more)) opened.delete(more); else opened.add(more); draw(); return; }
    if (t.closest('[data-fshide]')) { st = { ...st, hidden: true }; save(); draw(); return; }
    if (t.closest('[data-lrgo="listens"]')) showFirstListens();
  });

  let queued = false;
  new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; draw(); }); })
    .observe(document.body, { childList: true, subtree: true });
  draw();
}
