/**
 * FORK (local): every Wichita-area card starts folded to its one-line header, so an app opens on its own controls the
 * way upstream ships it. A tap on the header opens the card; the choice is kept per card on this device.
 *
 * Attached from outside like the cards themselves: one MutationObserver marks each card as it appears (the cards are
 * rebuilt when an app redraws), one document click listener folds and unfolds. Dispatch and the FM list fold on their
 * own, so they are not listed here.
 */

/** The cards that fold here: their class, and the key their open state is kept under. */
export const FOLD_CARDS = ['lw-row', 'lc-card', 'la-card', 'lb-tv', 'lq-card', 'lg-card'];

const KEY = 'mayhem-local-open-v1';
const CSS = `
.lf-card > :first-child { cursor: pointer; user-select: none; }
.lf-card > :first-child::after { content: '▾'; margin-left: 8px; color: var(--muted); font-size: 11px; }
.lf-card.lf-open > :first-child::after { content: '▴'; }
.lf-card:not(.lf-open) > :not(:first-child) { display: none !important; }
.lf-card:not(.lf-open) { padding-top: 6px !important; padding-bottom: 6px !important; }
.lf-card:not(.lf-open) > :first-child { margin-bottom: 0 !important; }
`;

/** The open cards kept in storage; anything unknown reads as all folded. */
export function parseOpen(raw: string | null): Set<string> {
  try { const v = JSON.parse(raw ?? '[]'); return new Set(Array.isArray(v) ? v.filter(x => FOLD_CARDS.includes(x)) : []); } catch { return new Set(); }
}

let open = new Set<string>();
let installed = false;

const cardKey = (el: Element) => FOLD_CARDS.find(k => el.classList.contains(k));

function mark(root: ParentNode): void {
  for (const k of FOLD_CARDS) root.querySelectorAll<HTMLElement>(`.${k}`).forEach(el => {
    el.classList.add('lf-card');
    el.classList.toggle('lf-open', open.has(k) || !!el.closest('.td-near'));   // the drop-down already hides it on a wide screen
  });
}

/** Start it. Call once. */
export function initLocalFold(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  try { open = parseOpen(localStorage.getItem(KEY)); } catch { /* storage off */ }
  const style = document.createElement('style');
  style.dataset.fork = 'local-fold';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t || t.closest('a, button, input, select')) return;
    const card = t.closest<HTMLElement>('.lf-card');
    if (!card || card.firstElementChild?.contains(t) !== true) return;
    const k = cardKey(card); if (!k) return;
    if (open.has(k)) open.delete(k); else open.add(k);
    try { localStorage.setItem(KEY, JSON.stringify([...open])); } catch { /* storage off */ }
    mark(document);
  });

  new MutationObserver(muts => {
    if (muts.some(m => [...m.addedNodes].some(n => n instanceof HTMLElement && (cardKey(n) || n.querySelector(FOLD_CARDS.map(k => `.${k}`).join(',')) || n.parentElement?.closest('.lf-card')))))
      mark(document);
  }).observe(document.body, { childList: true, subtree: true });
  mark(document);
}
