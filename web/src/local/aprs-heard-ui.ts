/**
 * FORK (local): a DIGIPEATERS HEARD HERE card at the top of the APRS app's controls, built from the packets this radio
 * decodes (aprs-heard.ts), kept on this device only (localStorage, its own key; never in FAVES). Tapping a call opens
 * it on aprs.fi in a new tab.
 *
 * Attached from outside like learn/: main.ts has an import, an init line, and one line that passes each decoded packet.
 */
import { nearHost } from '../ui/tidy.js';
import { emptyBook, note, sorted, agoText, type HeardBook } from './aprs-heard.js';

const KEY = 'mayhem-local-aprs-heard-v1';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.lq-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; }
.lq-card .lq-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lq-card .lq-h b { flex: 1; color: var(--ink); font-weight: 600; }
.lq-card .lq-note { margin-top: 5px; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
.lq-row { display: flex; align-items: baseline; gap: 8px; padding: 4px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.lq-row a { min-width: 82px; color: var(--accent); font-variant-numeric: tabular-nums; text-decoration: none; }
.lq-row span { flex: 1; color: var(--muted); font-size: 10.5px; }
.lq-sub { margin-top: 7px; font-size: 10px; letter-spacing: 1px; color: var(--muted); }
.lq-card button { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 4px 8px; margin-top: 7px; color: var(--muted); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
`;

let book: HeardBook = emptyBook();
let installed = false;
let showAll = false;

function load(): HeardBook {
  try { const b = JSON.parse(localStorage.getItem(KEY) ?? ''); if (b && b.digis && b.upstream) return b; } catch { /* first run */ }
  return emptyBook();
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(book)); } catch { /* storage full or off */ } };

const link = (call: string) => `<a href="https://aprs.fi/info/a/${encodeURIComponent(call)}" target="_blank" rel="noopener" title="look it up on aprs.fi">${esc(call)}</a>`;

/** The card's HTML; exported for the test. */
export function cardHtml(b: HeardBook, now: number, all: boolean): string {
  const digis = sorted(b.digis), up = sorted(b.upstream);
  const shown = all ? digis : digis.slice(0, 6);
  const rows = shown.map(s => `<div class="lq-row">${link(s.call)}<span>relayed ${s.relays} packet${s.relays === 1 ? '' : 's'} to you · ${agoText(now - s.lastMs)}</span></div>`).join('');
  const upRows = all && up.length ? `<div class="lq-sub">FARTHER OUT (RELAYED BEFORE ONE YOU HEARD)</div>${up.map(s => `<div class="lq-row">${link(s.call)}<span>${s.relays} · ${agoText(now - s.lastMs)}</span></div>`).join('')}` : '';
  const more = digis.length > 6 || up.length ? `<button data-lqall="1">${all ? 'SHOW FEWER ▴' : `ALL ${digis.length} HEARD${up.length ? ` + ${up.length} FARTHER OUT` : ''} ▾`}</button>` : '';
  const clear = digis.length || up.length ? ` <button data-lqclear="1" title="forget this list">CLEAR</button>` : '';
  return `<div class="lq-h"><b>DIGIPEATERS HEARD HERE</b><span>${digis.length}</span></div>
    ${digis.length ? rows : `<div class="lq-note">None yet. No club publishes a list of Wichita-area digipeaters, so this one builds itself: every packet a digipeater relays to you adds it here. It stays on this device.</div>`}
    ${upRows}${more}${clear}`;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.classList.contains('aprs') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.lq-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let card = controls.querySelector<HTMLElement>('.lq-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'lq-card';
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    const near = nearHost(controls); if (near) near.append(card); else controls.insertBefore(card, first ?? null);
  }
  const html = cardHtml(book, Date.now(), showAll);
  if (card.dataset.html !== html) { card.innerHTML = html; card.dataset.html = html; }
}

/** One decoded APRS packet line (SRC>DEST,PATH:info). main.ts calls this for every packet while APRS is open. */
export function noteAprsHeard(line: string): void {
  if (!installed) return;
  if (note(book, line, Date.now())) { save(); decorate(); }
}

/** Start it. Call once. */
export function initAprsHeard(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  book = load();
  const style = document.createElement('style');
  style.dataset.fork = 'local-aprs-heard';
  style.textContent = CSS;
  document.head.appendChild(style);
  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (t?.closest('[data-lqall]')) { showAll = !showAll; decorate(); }
    else if (t?.closest('[data-lqclear]') && confirm('Forget every digipeater heard so far?')) { book = emptyBook(); save(); decorate(); }
  });
  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lq-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  setInterval(decorate, 60_000);
  decorate();
}
