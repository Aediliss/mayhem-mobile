/**
 * FORK (local): the MY REPEATERS card in the Repeaters app: load a CHIRP CSV file, see it, listen to an entry, remove it.
 * Attached from outside like repeaters-ui.ts; main.ts has an import and an init line. Every word from the file is escaped.
 */
import { nearHost } from '../ui/tidy.js';
import { MAX_BYTES, clearMine, isMineKey, loadMine, mineText, myRepeaters, parseChirp, saveMine, type MyRepeater } from './my-repeaters.js';

export interface MineDeps { listen(hz: number): void; changed(): void; log(line: string): void }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mhz = (hz: number) => (hz / 1e6).toFixed(hz % 1000 ? 4 : 3);
/** What LISTEN (Audio, NFM) can play. */
const listenable = (r: MyRepeater) => /^(N?FM|Auto)$/.test(r.mode);

const CSS = `
.mr-card { margin: 0 0 8px; padding: 6px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; }
.mr-h { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.mr-h b { flex: 1; color: var(--ink); font-weight: 600; white-space: nowrap; }
.mr-card button { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 5px 9px; color: var(--accent); background: none; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line)); border-radius: var(--r); }
.mr-say { margin-top: 5px; color: var(--muted); font-size: 11px; line-height: 1.4; overflow-wrap: anywhere; }
.mr-say.bad { color: var(--danger); }
.mr-list { margin-top: 6px; border-top: 1px solid var(--line); max-height: min(320px, 30vh); overflow: auto; }
.mr-rp { display: flex; align-items: center; gap: 8px; padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.mr-rp > b { min-width: 62px; font-variant-numeric: tabular-nums; }
.mr-rp div { flex: 1; min-width: 0; line-height: 1.3; overflow-wrap: anywhere; }
.mr-rp small { display: block; color: var(--muted); font-size: 10px; }
`;

/** The card's HTML; exported for the test. */
export function mineHtml(list: MyRepeater[], open: boolean, say: string, bad = false): string {
  const n = list.length;
  return `<div class="mr-h"><b>MY REPEATERS${n ? ` · ${n}` : ''}</b>${n ? `<button data-mr="show" aria-expanded="${open}">${open ? 'HIDE' : 'SHOW'}</button>` : ''}<button data-mr="load">${n ? 'REPLACE' : 'LOAD LIST'}</button>${n ? '<button data-mr="remove">REMOVE</button>' : ''}</div>
    ${say ? `<div class="mr-say ${bad ? 'bad' : ''}" role="status">${esc(say)}</div>` : n ? '' : '<div class="mr-say">Your own list as a CHIRP CSV file: its names appear on the channels heard. It stays in this browser.</div>'}
    ${n && open ? `<div class="mr-list">${list.map(r => `<div class="mr-rp"><b>${mhz(r.hz)}</b><div>${esc(r.name || 'no name')}<small>${esc(mineText(r))}</small></div>${listenable(r) ? `<button data-mrhz="${r.hz}" title="listen in Audio, NFM">LISTEN</button>` : ''}</div>`).join('')}</div>` : ''}`;
}

let deps: MineDeps | null = null, open = false, say = '', bad = false, dirty = true;

function decorate(): void {
  const view = document.getElementById('view'), controls = view?.classList.contains('hamplus') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.mr-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) { say = ''; bad = false; return; }
  let card = controls.querySelector<HTMLElement>('.mr-card');
  if (!card) {
    card = document.createElement('div'); card.className = 'mr-card'; dirty = true;
    const area = controls.querySelector('.lc-card');
    const near = nearHost(controls);
    if (near) near.append(card); else controls.insertBefore(card, area ? area.nextSibling : controls.firstElementChild);
  }
  if (dirty) { dirty = false; card.innerHTML = mineHtml(myRepeaters(), open, say, bad); }
}
function draw(): void { dirty = true; decorate(); }
function tell(text: string, isBad = false): void { say = text; bad = isBad; deps?.log(`Repeaters: ${text}`); draw(); }

/** A file picked: its list takes the place of the one before, or the card says why not and nothing changes. */
async function take(f: File): Promise<void> {
  const name = f.name.slice(0, 60), still = myRepeaters().length ? ' Your list is unchanged.' : '';
  try {
    if (f.size > MAX_BYTES) throw new Error('The file is too big for a repeater list (over 1 MB).');
    const got = parseChirp(await f.text()), n = got.list.length, kept = saveMine(got.list);
    open = true;
    deps?.changed();
    tell([`Loaded ${n} ${n === 1 ? 'entry' : 'entries'} from ${name}.`, got.skipped ? `${got.skipped} left out: no usable frequency or offset.` : '', got.twice ? `${got.twice} listed twice.` : '',
      kept ? '' : 'This browser would not store it, so it is gone when you close the page.'].filter(Boolean).join(' '), !kept);
  } catch (e) { tell(`${name} was not loaded. ${(e as Error).message}${still}`, true); }
}

/** Start it. Call once. */
export function initMyRepeaters(d: MineDeps): void {
  if (deps || typeof document === 'undefined') return;
  deps = d;
  const style = document.createElement('style'); style.dataset.fork = 'my-repeaters'; style.textContent = CSS; document.head.appendChild(style);
  const file = document.createElement('input'); file.type = 'file'; file.accept = '.csv,text/csv,text/plain'; file.hidden = true; file.id = 'mr-file'; document.body.appendChild(file);
  file.onchange = () => { const f = file.files?.[0]; if (f) void take(f).finally(() => { file.value = ''; }); };
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement | null)?.closest<HTMLElement>('.mr-card button'); if (!b) return;
    if (b.dataset.mrhz) { d.listen(Number(b.dataset.mrhz)); return; }
    if (b.dataset.mr === 'load') file.click();
    else if (b.dataset.mr === 'show') { open = !open; draw(); }
    else if (b.dataset.mr === 'remove' && confirm(`Remove your ${myRepeaters().length} repeaters from this browser? Your file is not touched.`)) { clearMine(); open = false; d.changed(); tell('Your list was removed.'); }
  });
  addEventListener('storage', e => { if (isMineKey(e.key)) { loadMine(); d.changed(); draw(); } });   // changed in another tab or panel
  let queued = false;
  new MutationObserver(muts => {
    if (queued || muts.every(m => (m.target as HTMLElement).closest?.('.mr-card'))) return;
    queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  decorate();
}
