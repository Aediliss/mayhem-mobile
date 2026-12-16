/**
 * FORK (local): a WICHITA-AREA DISPATCH card at the top of Dispatch's controls: the county system, that police went
 * encrypted on 2026-04-28 and fire and EMS did not, and a button that sends Dispatch to the 800 MHz band (it presses
 * Dispatch's own band button, so nothing in main.ts changes for it).
 *
 * Attached from outside like learn/: main.ts has an import and an init line.
 */
import { SYSTEM, ENCRYPTION, KSICS, CHECKED } from './dispatch.js';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const KEY = 'mayhem-local-dispatch-folded-v1';

const CSS = `
.lx-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; line-height: 1.4; }
.lx-card .lx-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lx-card .lx-h b { flex: 1; color: var(--ink); font-weight: 600; }
.lx-card p { margin: 5px 0 0; }
.lx-card small { display: block; margin-top: 5px; color: var(--muted); font-size: 10px; }
.lx-card small a { color: var(--muted); }
.lx-card em { font-style: normal; color: var(--accent); }
.lx-card button { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 4px 8px; margin-top: 7px; color: var(--accent); background: none; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line)); border-radius: var(--r); }
.lx-card button.lx-fold { color: var(--muted); border-color: var(--line); margin-top: 0; padding: 1px 6px; }
`;

let installed = false;
let folded = true;   // starts folded to its header, like the other local cards (fold.ts)

/** The card's HTML; exported for the test. */
export function cardHtml(fold: boolean): string {
  const head = `<div class="lx-h"><b>WICHITA-AREA DISPATCH</b><span>${esc(SYSTEM.kind.toUpperCase())}</span><button class="lx-fold" data-lxfold="1" title="${fold ? 'show' : 'fold'}">${fold ? '▾' : '▴'}</button></div>`;
  if (fold) return head;
  return `${head}
    <p>${esc(SYSTEM.name)}, run by ${esc(SYSTEM.runBy)}. ${SYSTEM.facts.map(esc).join(' ')}</p>
    <p><em>Since ${ENCRYPTION.since}:</em> ${esc(ENCRYPTION.what)} ${esc(ENCRYPTION.clear)}</p>
    <p><em>Statewide:</em> ${esc(KSICS.name)}, run by ${esc(KSICS.runBy)}. ${KSICS.facts.map(esc).join(' ')} ${esc(KSICS.phase2Note)}</p>
    <button data-lxband="${SYSTEM.band}" title="send Dispatch to the 800 MHz band (the county and KSICS)">SEARCH 800 MHz</button>
    <button data-lxband="700" title="send Dispatch to the 700 MHz band (KSICS)">SEARCH 700 MHz</button>
    <small>From Sedgwick County, checked ${CHECKED}: <a href="${esc(ENCRYPTION.source)}" target="_blank" rel="noopener">encryption news release</a> ·
      <a href="${esc(SYSTEM.source)}" target="_blank" rel="noopener">radio system RFP</a>; and from KDOT: <a href="${esc(KSICS.source)}" target="_blank" rel="noopener">KSICS</a> · <a href="${esc(KSICS.faq)}" target="_blank" rel="noopener">KSICS FAQ</a>. No frequencies or talkgroups are listed here: the county doesn't publish them.</small>`;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.classList.contains('fleet') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.lx-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let card = controls.querySelector<HTMLElement>('.lx-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'lx-card';
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    controls.insertBefore(card, first ?? null);
  }
  const key = String(folded);
  if (card.dataset.key !== key) { card.innerHTML = cardHtml(folded); card.dataset.key = key; }
}

/** Start it. Call once. */
export function initDispatchLocal(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  try { folded = localStorage.getItem(KEY) !== '0'; } catch { /* storage off */ }
  const style = document.createElement('style');
  style.dataset.fork = 'local-dispatch';
  style.textContent = CSS;
  document.head.appendChild(style);
  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (t?.closest('[data-lxfold]')) { folded = !folded; try { localStorage.setItem(KEY, folded ? '1' : '0'); } catch { /* storage off */ } decorate(); return; }
    const b = t?.closest<HTMLElement>('[data-lxband]');
    if (b) document.querySelector<HTMLElement>(`#view.fleet [data-flband="${b.dataset.lxband}"]`)?.click();
  });
  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lx-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  decorate();
}
