/**
 * FORK (learn): the explain layer. On the Ham Radio screen, one plain sentence (explain.ts) goes under each control,
 * ending in a link that opens practice questions from the exam subelement it belongs to. An EXPLAIN chip in the
 * learn row under the tabs turns it on and off (on to start; the choice is kept). Off, the screen is as upstream
 * ships it.
 *
 * Attached from outside like the other learn/ pieces: each note goes after the row that holds its control (the
 * control's ancestor that is a direct child of the screen's section), and hides when that control is hidden.
 */
import { EXPLAIN, SUB_NAME, type Explain } from './explain.js';
import { openQuiz } from './quiz-ui.js';

const KEY = 'mayhem-learn-explain-v1';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.xp-open { padding: 4px 10px; font: inherit; font-size: 10.5px; letter-spacing: 1px; color: var(--muted);
  background: none; border: 1px solid var(--line); border-radius: var(--r); cursor: pointer; }
.xp-open.on { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, transparent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
.xp-note { margin: 2px 0 6px; padding: 5px 8px; font-size: 11.5px; line-height: 1.45; color: color-mix(in srgb, var(--ink) 80%, var(--muted));
  border-left: 2px solid color-mix(in srgb, var(--accent) 55%, transparent); background: color-mix(in srgb, var(--accent) 5%, transparent); border-radius: 0 var(--r) var(--r) 0; }
.xp-note[hidden] { display: none; }
.xp-exam { margin-left: 6px; padding: 0 5px; font: inherit; font-size: 10px; letter-spacing: .5px; color: var(--accent);
  background: none; border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); border-radius: 3px; cursor: pointer; white-space: nowrap; }
`;

let on = true;
let installed = false;

/** One note's markup. */
export function noteHtml(e: Explain): string {
  const exam = e.sub ? `<button class="xp-exam" data-xpq="${e.sub}" title="practice questions from ${e.sub} ${SUB_NAME[e.sub]}">${e.sub} ${SUB_NAME[e.sub].toUpperCase()} · practice ›</button>` : '';
  return `${esc(e.say)}${exam}`;
}

/** The Ham Radio screen's view, or null when another app is open. */
function hamView(): HTMLElement | null {
  return document.querySelector('[data-hamtab]')?.closest('section')?.parentElement ?? null;
}

/** The control's row: its ancestor that is a direct child of a section of the view. */
function rowOf(el: HTMLElement): HTMLElement | null {
  let r: HTMLElement | null = el;
  while (r && !(r.parentElement?.tagName === 'SECTION')) r = r.parentElement;
  return r;
}

function decorate(): void {
  const view = hamView();
  // the learn row: add the EXPLAIN switch (the glossary makes the row)
  const row = document.querySelector('.lr-row');
  let chip = row?.querySelector<HTMLButtonElement>('.xp-open');
  if (row && !chip) {
    chip = document.createElement('button');
    chip.className = 'xp-open';
    row.prepend(chip);
  }
  if (chip) {
    chip.classList.toggle('on', on);
    const t = on ? 'EXPLAIN ON' : 'EXPLAIN OFF';
    if (chip.textContent !== `ⓘ ${t}`) chip.textContent = `ⓘ ${t}`;
    chip.title = on ? 'hide the plain-language notes under each control' : 'show a plain-language note under each control';
  }
  if (!view) return;
  if (!on) { view.querySelectorAll('.xp-note').forEach(n => n.remove()); return; }
  for (const e of EXPLAIN) {
    const anchor = [...view.querySelectorAll<HTMLElement>(e.sel)].find(a => !e.text || e.text.test(a.textContent ?? ''));
    let note = view.querySelector<HTMLElement>(`.xp-note[data-xp="${e.id}"]`);
    if (!anchor) { note?.remove(); continue; }
    const r = rowOf(anchor);
    if (!r) continue;
    if (!note) {
      note = document.createElement('div');
      note.className = 'xp-note';
      note.dataset.xp = e.id;
      note.innerHTML = noteHtml(e);
      // after the row, and after any notes already there (so a row's notes keep the list's order)
      let at: Element = r;
      while (at.nextElementSibling?.classList.contains('xp-note') || at.nextElementSibling?.classList.contains('txl-why')) at = at.nextElementSibling;
      at.after(note);
    }
    const hide = !!anchor.closest('[hidden]') || (r.hidden);
    if (note.hidden !== hide) note.hidden = hide;
  }
}

/** Start the explain layer. Call once, after initGlossary (whose row the switch joins). */
export function initExplain(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* storage blocked: on */ }
  const style = document.createElement('style');
  style.dataset.fork = 'learn-explain';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('.xp-open')) {
      on = !on;
      try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* this visit only */ }
      decorate();
      return;
    }
    const q = t.closest<HTMLElement>('.xp-exam');
    if (q?.dataset.xpq) openQuiz(q.dataset.xpq);
  });

  let queued = false;
  const schedule = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); };
  new MutationObserver(muts => {
    // our own notes changing is not a reason to look again
    if (muts.every(m => m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(n => (n as HTMLElement).classList?.contains('xp-note')))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  decorate();
}
