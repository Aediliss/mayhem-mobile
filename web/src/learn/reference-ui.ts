/**
 * FORK (learn): the REFERENCE sheet (cards in reference.ts), searchable, with a callsign speller on the phonetic card.
 * Opened two ways:
 *  - a REFERENCE chip in the learn row under Ham Radio's tabs;
 *  - a LEARN group in Settings, after HOW IT WORKS, that also opens the glossary and the practice exam, so all the
 *    study tools are one tap from Settings and its search finds them ("phonetic", "ohm", "repeater"…).
 * Attached from outside like the other learn/ pieces; main.ts has one init line.
 */
import { CARDS, searchCards, spellCallsign, type Card } from './reference.js';
import { openGlossary } from './glossary-ui.js';
import { openQuiz } from './quiz-ui.js';

const SHEET = 'rf-sheet';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.rf-open { padding: 4px 10px; font: inherit; font-size: 10.5px; letter-spacing: 1px; color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); border-radius: var(--r); cursor: pointer; }
.rf-open span { color: var(--muted); letter-spacing: 0; }
#${SHEET} { position: fixed; inset: 0; z-index: 1001; display: flex; align-items: center; justify-content: center; padding: 16px;
  background: color-mix(in srgb, var(--paper) 80%, transparent); }
#${SHEET}[hidden] { display: none; }
.rf-card-sheet { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 560px; max-height: min(780px, 92vh); padding: 16px;
  background: var(--surface); border: 1px solid var(--accent); border-radius: var(--r); box-shadow: 0 8px 40px rgba(0,0,0,.6); }
.rf-top { display: flex; align-items: center; gap: 8px; }
.rf-top h3 { margin: 0; flex: 1; font-size: 13px; letter-spacing: 2px; color: var(--accent); }
.rf-top .rf-x { font: inherit; font-size: 18px; line-height: 1; color: var(--muted); background: none; border: 0; cursor: pointer; padding: 2px 6px; }
.rf-q, .rf-call { font: inherit; font-size: 13px; padding: 8px 10px; color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: var(--r); }
.rf-jumps { display: flex; flex-wrap: wrap; gap: 4px; }
.rf-jumps button { font: inherit; font-size: 10px; letter-spacing: .5px; padding: 3px 7px; color: var(--muted); background: none; border: 1px solid var(--line); border-radius: 3px; cursor: pointer; }
.rf-jumps button:hover { color: var(--accent); border-color: var(--accent); }
.rf-list { overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding-right: 4px; }
.rf-card { padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r); font-size: 12px; line-height: 1.5; color: var(--ink); }
.rf-card h4 { margin: 0 0 4px; font-size: 12px; letter-spacing: 1.5px; color: var(--accent); text-transform: uppercase; }
.rf-card p { margin: 4px 0; color: color-mix(in srgb, var(--ink) 82%, var(--muted)); }
.rf-card .rf-note { font-size: 11px; color: var(--muted); }
.rf-rows { display: grid; grid-template-columns: max-content 1fr; gap: 3px 12px; margin: 6px 0; }
.rf-rows b { color: var(--ink); white-space: nowrap; font-variant-numeric: tabular-nums; }
.rf-rows span { color: color-mix(in srgb, var(--ink) 82%, var(--muted)); }
.rf-rows.rf-abc { grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 2px 10px; }
.rf-rows.rf-abc div b { display: inline-block; width: 16px; color: var(--accent); }
.rf-card ol { margin: 6px 0; padding-left: 20px; } .rf-card li { margin: 3px 0; }
.rf-spell { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 2px; }
.rf-said { font-size: 13px; color: var(--accent); min-height: 1.4em; }
.rf-none { font-size: 12px; color: var(--muted); padding: 8px 2px; }
.lr-set .lr-set-row { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 0 6px; }
.lr-set .sset-note { margin: 0 0 6px; }
`;

let installed = false;

function cardHtml(c: Card): string {
  const rows = c.rows ? (c.id === 'phonetic'
    ? `<div class="rf-rows rf-abc">${c.rows.map(([a, b]) => `<div><b>${esc(a)}</b>${esc(b)}</div>`).join('')}</div>`
    : `<div class="rf-rows">${c.rows.map(([a, b]) => `<b>${esc(a)}</b><span>${esc(b)}</span>`).join('')}</div>`) : '';
  const steps = c.steps ? `<ol>${c.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
  const spell = c.id === 'phonetic' ? `<div class="rf-spell"><input class="rf-call" placeholder="Type a callsign to hear it spelled, e.g. KE0ABC" autocapitalize="characters" spellcheck="false" autocomplete="off" aria-label="callsign to spell"><div class="rf-said"></div></div>` : '';
  return `<div class="rf-card" id="rf-${c.id}"><h4>${esc(c.title)}</h4>${c.intro ? `<p>${esc(c.intro)}</p>` : ''}${spell}${rows}${steps}${c.note ? `<p class="rf-note">${esc(c.note)}</p>` : ''}</div>`;
}

/** Open the reference sheet, optionally at a card (by id). */
export function openReference(id?: string): void {
  let el = document.getElementById(SHEET);
  if (!el) {
    el = document.createElement('div');
    el.id = SHEET;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Reference cards');
    el.innerHTML = `<div class="rf-card-sheet"><div class="rf-top"><h3>REFERENCE</h3><button class="rf-x" aria-label="close">×</button></div>
      <input class="rf-q" type="search" placeholder="Search: phonetic, QSY, 146.52, ohm…" aria-label="search the reference cards">
      <div class="rf-jumps">${CARDS.map(c => `<button data-rfj="${c.id}">${esc(c.title)}</button>`).join('')}</div>
      <div class="rf-list"></div></div>`;
    document.body.appendChild(el);
    const sheet = el, q = el.querySelector<HTMLInputElement>('.rf-q')!, list = el.querySelector<HTMLElement>('.rf-list')!;
    const draw = () => {
      const hits = searchCards(q.value);
      list.innerHTML = hits.length ? hits.map(cardHtml).join('') : '<div class="rf-none">No card matches. Try a shorter word, or the GLOSSARY.</div>';
    };
    q.oninput = draw;
    sheet.addEventListener('input', e => {
      const t = e.target as HTMLElement;
      if (!t.classList.contains('rf-call')) return;
      const said = t.parentElement?.querySelector('.rf-said');
      if (said) said.textContent = spellCallsign((t as HTMLInputElement).value);
    });
    sheet.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t === sheet || t.closest('.rf-x')) { sheet.hidden = true; return; }
      const j = t.closest<HTMLElement>('[data-rfj]');
      if (j?.dataset.rfj) { if (q.value) { q.value = ''; draw(); } document.getElementById(`rf-${j.dataset.rfj}`)?.scrollIntoView({ block: 'start' }); }
    });
    sheet.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); sheet.hidden = true; } });
    draw();
  }
  el.hidden = false;
  document.body.appendChild(el);   // on top of any other learn/ sheet that is open
  if (id) document.getElementById(`rf-${id}`)?.scrollIntoView({ block: 'start' });
  else el.querySelector<HTMLInputElement>('.rf-q')?.focus();
}

/** The LEARN group for Settings, placed after HOW IT WORKS. */
function learnSectionHtml(): string {
  return `<div class="sset-h" role="button" tabindex="0" aria-expanded="true">LEARN</div>
    <div class="sset-body"><div class="sset-in">
      <div class="sset-note">For a new ham studying for the Technician exam: the question pool, plain meanings and pocket cards.</div>
      <div class="lr-set-row">
        <button class="tog" data-lrgo="quiz">PRACTICE EXAM</button>
        <button class="tog" data-lrgo="glossary">GLOSSARY</button>
        <button class="tog" data-lrgo="listens" title="show the checklist on Home again">FIRST LISTENS</button>
        ${CARDS.map(c => `<button class="tog" data-lrgo="ref:${c.id}">${esc(c.title.replace(/ \(.*\)$/, '').toUpperCase())}</button>`).join('')}
      </div></div></div>`;
}

/** Add the REFERENCE chip and the Settings group. Call once, after initGlossary. */
export function initReference(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-reference';
  style.textContent = CSS;
  document.head.appendChild(style);

  const decorate = (): void => {
    const row = document.querySelector('.lr-row');
    if (row && !row.querySelector('.rf-open')) {
      const b = document.createElement('button');
      b.className = 'rf-open';
      b.innerHTML = 'REFERENCE <span>· Q-codes, phonetics…</span>';
      row.appendChild(b);
    }
    const how = document.getElementById('sec-how');
    if (how && !document.getElementById('sec-learn')) {
      const sec = document.createElement('section');
      sec.className = 'sset lr-set';
      sec.id = 'sec-learn';
      sec.dataset.keys = 'learn study exam quiz practice glossary reference ' + CARDS.map(c => `${c.title} ${c.keys}`).join(' ').toLowerCase();
      sec.innerHTML = learnSectionHtml();
      how.after(sec);
    }
  };

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('.rf-open')) { openReference(); return; }
    const head = t.closest<HTMLElement>('#sec-learn > .sset-h');
    if (head) {
      const sec = head.parentElement!;
      sec.classList.toggle('fold');
      head.setAttribute('aria-expanded', String(!sec.classList.contains('fold')));
      return;
    }
    const go = t.closest<HTMLElement>('[data-lrgo]')?.dataset.lrgo;
    if (!go) return;
    if (go === 'quiz') openQuiz();
    else if (go === 'glossary') openGlossary();
    else if (go.startsWith('ref:')) openReference(go.slice(4));
  });

  let queued = false;
  new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); })
    .observe(document.body, { childList: true, subtree: true });
  decorate();
}
