/**
 * FORK (local): a GMRS REPEATERS HEARD HERE card at the top of the GMRS app's controls (gmrs-heard.ts), kept on this
 * device only (localStorage, its own key; never in FAVES).
 *
 * Attached from outside like learn/: main.ts has an import, an init line, and one line that passes each GMRS snapshot.
 */
import { nearHost } from '../ui/tidy.js';
import { noteRows, sortedRepeaters, type GmrsBook, type RowLike } from './gmrs-heard.js';
import { agoText } from './aprs-heard.js';
import { gmrsChanTitle } from '../gmrs-ui.js';
import { hpTone } from '../hamplus-ui.js';

const KEY = 'mayhem-local-gmrs-heard-v1';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mhz = (hz: number) => (hz / 1e6).toFixed(3);

const CSS = `
.lg-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; }
.lg-card .lg-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lg-card .lg-h b { flex: 1; color: var(--ink); font-weight: 600; }
.lg-card .lg-note { margin-top: 5px; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
.lg-row { padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); line-height: 1.35; }
.lg-row b { font-variant-numeric: tabular-nums; }
.lg-row em { font-style: normal; color: var(--accent); }
.lg-row small { display: block; color: var(--muted); font-size: 10px; }
.lg-card button { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 4px 8px; margin-top: 7px; color: var(--muted); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
`;

let book: GmrsBook = {};
const seen = new Set<number>();
let installed = false;

function load(): GmrsBook {
  try { const b = JSON.parse(localStorage.getItem(KEY) ?? ''); if (b && typeof b === 'object') return b; } catch { /* first run */ }
  return {};
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(book)); } catch { /* storage full or off */ } };

/** The card's HTML; exported for the test. */
export function cardHtml(b: GmrsBook, now: number): string {
  const list = sortedRepeaters(b);
  const rows = list.map(r => {
    const send = hpTone(r.inTone, r.inDcs), back = hpTone(r.outTone, r.outDcs);
    const tones = [send ? `<em>send ${send}</em>` : 'input tone not heard yet', back ? `it sends ${back}` : ''].filter(Boolean).join(' · ');
    const who = r.calls.length ? ` · ${r.calls.map(esc).join(', ')}` : '';
    return `<div class="lg-row"><b>${mhz(r.outHz)}</b> · ${esc(gmrsChanTitle(r.outHz))}${who}
      <small>${tones} · input ${mhz(r.inHz)} · ${r.keyups} keyup${r.keyups === 1 ? '' : 's'} · ${agoText(now - r.lastMs)}</small></div>`;
  }).join('');
  return `<div class="lg-h"><b>GMRS REPEATERS HEARD HERE</b><span>${list.length}</span></div>
    ${list.length ? rows + '<button data-lgclear="1" title="forget this list">CLEAR</button>'
      : `<div class="lg-note">None yet. No owner publishes a list of Wichita-area GMRS repeaters, so this one builds itself: each repeater this app hears, with the tone to send to use it, is kept here on this device.</div>`}`;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.classList.contains('gmrs') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.lg-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let card = controls.querySelector<HTMLElement>('.lg-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'lg-card';
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    const near = nearHost(controls); if (near) near.append(card); else controls.insertBefore(card, first ?? null);
  }
  const html = cardHtml(book, Date.now());
  if (card.dataset.html !== html) { card.innerHTML = html; card.dataset.html = html; }
}

/** One GMRS-app snapshot (the worker's 'gmrs' message). main.ts calls this for each; MURS snapshots are ignored. */
export function noteGmrsSnap(snap: { band?: string; rows?: RowLike[] }): void {
  if (!installed || snap.band !== 'gmrs' || !snap.rows) return;
  if (noteRows(book, snap.rows, seen)) { save(); decorate(); }
}

/** Start it. Call once. */
export function initGmrsHeard(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  book = load();
  const style = document.createElement('style');
  style.dataset.fork = 'local-gmrs-heard';
  style.textContent = CSS;
  document.head.appendChild(style);
  document.addEventListener('click', e => {
    if ((e.target as HTMLElement | null)?.closest('[data-lgclear]') && confirm('Forget every GMRS repeater heard so far?')) { book = {}; save(); decorate(); }
  });
  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lg-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  setInterval(decorate, 60_000);
  decorate();
}
