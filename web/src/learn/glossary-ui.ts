/**
 * FORK (learn): the glossary sheet. A searchable list of plain meanings (glossary.ts), opened two ways:
 *  - a GLOSSARY chip under Ham Radio's RX / MONITOR / DIGITAL / TX / LOG tabs;
 *  - any control label in the app that names a glossary term (SQL, AGC, DEV, FILTER, GAIN, SPAN…): it gets a dotted
 *    underline, and tapping it opens the sheet at that term. Labels are plain text, so this takes no tap from a control.
 *
 * Attached from outside like the other learn/ pieces: a MutationObserver decorates what upstream renders, styles are
 * injected here, and main.ts has one init line.
 */
import { GLOSSARY, searchGlossary, termById, termForLabel, type Term } from './glossary.js';

const SHEET = 'gl-sheet';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** One entry of the sheet. */
export function entryHtml(t: Term): string {
  const see = (t.see ?? []).map(termById).filter((x): x is Term => !!x)
    .map(x => `<button class="gl-see" data-gl="${x.id}">${esc(x.term)}</button>`).join('');
  return `<div class="gl-entry" id="gl-${t.id}"><b>${esc(t.term)}</b><p>${esc(t.meaning)}</p>${see ? `<div class="gl-seerow">see also ${see}</div>` : ''}</div>`;
}

const CSS = `
.gl-term { text-decoration: underline dotted color-mix(in srgb, var(--accent) 70%, transparent); text-underline-offset: 3px; cursor: help; }
.lr-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0 4px; }
.gl-open { padding: 4px 10px; font: inherit; font-size: 10.5px; letter-spacing: 1px; color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); border-radius: var(--r); cursor: pointer; }
.gl-open span { color: var(--muted); letter-spacing: 0; }
#${SHEET} { position: fixed; inset: 0; z-index: 1001; display: flex; align-items: center; justify-content: center; padding: 16px;
  background: color-mix(in srgb, var(--paper) 80%, transparent); }
#${SHEET}[hidden] { display: none; }
.gl-card { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 520px; max-height: min(720px, 88vh); padding: 16px;
  background: var(--surface); border: 1px solid var(--accent); border-radius: var(--r); box-shadow: 0 8px 40px rgba(0,0,0,.6); }
.gl-top { display: flex; align-items: center; gap: 8px; }
.gl-top h3 { margin: 0; flex: 1; font-size: 13px; letter-spacing: 2px; color: var(--accent); }
.gl-top button { font: inherit; font-size: 18px; line-height: 1; color: var(--muted); background: none; border: 0; cursor: pointer; padding: 2px 6px; }
.gl-q { font: inherit; font-size: 13px; padding: 8px 10px; color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: var(--r); }
.gl-list { overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding-right: 4px; }
.gl-entry { padding: 8px 10px; border-radius: var(--r); }
.gl-entry b { color: var(--ink); font-size: 13px; }
.gl-entry p { margin: 3px 0 0; font-size: 12px; line-height: 1.5; color: color-mix(in srgb, var(--ink) 82%, var(--muted)); }
.gl-entry.gl-hit { background: color-mix(in srgb, var(--accent) 12%, transparent); outline: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); }
.gl-seerow { margin-top: 4px; font-size: 10.5px; color: var(--muted); }
.gl-see { font: inherit; font-size: 10.5px; margin-left: 6px; padding: 0; color: var(--accent); background: none; border: 0; cursor: pointer; text-decoration: underline; }
.gl-none { font-size: 12px; color: var(--muted); padding: 8px 10px; }
.gl-foot { font-size: 10px; color: var(--muted); }
`;

let installed = false;

/** Open the sheet, optionally at a term (by id). */
export function openGlossary(id?: string): void {
  let el = document.getElementById(SHEET);
  if (!el) {
    el = document.createElement('div');
    el.id = SHEET;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Glossary');
    el.innerHTML = `<div class="gl-card"><div class="gl-top"><h3>GLOSSARY</h3><button class="gl-x" aria-label="close">×</button></div>
      <input class="gl-q" type="search" placeholder="Search ${GLOSSARY.length} terms: squelch, CTCSS, offset…" aria-label="search the glossary">
      <div class="gl-list"></div>
      <div class="gl-foot">Tip: control labels with a dotted underline open here.</div></div>`;
    document.body.appendChild(el);
    const sheet = el, q = el.querySelector<HTMLInputElement>('.gl-q')!, list = el.querySelector<HTMLElement>('.gl-list')!;
    const draw = () => {
      const hits = searchGlossary(q.value);
      list.innerHTML = hits.length ? hits.map(entryHtml).join('') : '<div class="gl-none">No term matches. Try a shorter word.</div>';
    };
    q.oninput = draw;
    sheet.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t === sheet || t.closest('.gl-x')) { sheet.hidden = true; return; }
      const see = t.closest<HTMLElement>('.gl-see');
      if (see?.dataset.gl) { q.value = ''; draw(); focusTerm(see.dataset.gl); }
    });
    sheet.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); sheet.hidden = true; } });
    draw();
  }
  el.hidden = false;
  const q = el.querySelector<HTMLInputElement>('.gl-q')!;
  if (id) { if (q.value) { q.value = ''; q.dispatchEvent(new Event('input')); } focusTerm(id); }
  else q.focus();
}

function focusTerm(id: string): void {
  const sheet = document.getElementById(SHEET);
  sheet?.querySelectorAll('.gl-hit').forEach(x => x.classList.remove('gl-hit'));
  const entry = document.getElementById(`gl-${id}`);
  if (!entry) return;
  entry.classList.add('gl-hit');
  entry.scrollIntoView({ block: 'center' });
  sheet?.querySelector<HTMLElement>('.gl-x')?.focus();
}

/** Start decorating labels and Ham Radio's tab row. Call once. */
export function initGlossary(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-glossary';
  style.textContent = CSS;
  document.head.appendChild(style);

  const decorate = (): void => {
    document.querySelectorAll<HTMLElement>('.rl:not([data-gl])').forEach(l => {
      const t = termForLabel(l.textContent ?? '');
      l.dataset.gl = t ? t.id : '';
      if (!t) return;
      l.classList.add('gl-term');
      l.title = `${t.term}: ${t.meaning} (tap for the glossary)`;
    });
    const tabRow = document.querySelector('[data-hamtab]')?.parentElement;
    // the learn row under the tabs: the glossary chip first, then any other learn/ chip (quiz-ui.ts adds one)
    if (tabRow && !tabRow.nextElementSibling?.classList.contains('lr-row')) {
      const row = document.createElement('div');
      row.className = 'lr-row';
      row.innerHTML = '<button class="gl-open">GLOSSARY <span>· what the words mean</span></button>';
      tabRow.after(row);
    }
  };

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('.gl-open')) { openGlossary(); return; }
    const label = t.closest<HTMLElement>('.gl-term');
    if (label?.dataset.gl) openGlossary(label.dataset.gl);
  });

  let queued = false;
  const schedule = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  decorate();
}
