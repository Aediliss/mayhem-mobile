/**
 * FORK (local): WICHITA-AREA FM in Audio (a folded list; a tap tunes WFM) and WICHITA-AREA TV in the TV app (a tap
 * holds that RF channel). Data in broadcast.ts.
 *
 * Attached from outside like learn/: main.ts has an import and an init line, which passes the TV app's own
 * hold-a-channel action.
 */
import { nearHost } from '../ui/tidy.js';
import { FM, TV, CHECKED, FM_QUERY, TV_QUERY, type TvStation } from './broadcast.js';

export interface BroadcastDeps { tune(hz: number): void; setMode(mode: string): void; atscHold(rf: number): void }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.lb-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11px; }
.lb-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lb-h b { flex: 1; color: var(--ink); font-weight: 600; }
.lb-h a { color: var(--muted); font-size: 10px; letter-spacing: .5px; }
.lb-h button { font: inherit; font-size: 10px; letter-spacing: 1px; padding: 3px 7px; color: var(--muted); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
.lb-why { margin-top: 5px; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
.lb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(108px, 1fr)); gap: 5px; margin-top: 7px; }
.lb-grid button { font: inherit; font-size: 11px; padding: 4px 7px; text-align: left; line-height: 1.25; color: var(--ink); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
.lb-grid button small { display: block; font-size: 9.5px; color: var(--muted); letter-spacing: .3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lb-grid button.on { border-color: var(--accent); color: var(--accent); }
`;

let installed = false;
let deps: BroadcastDeps | null = null;
let fmOpen = false;

const fmHz = (mhz: number) => Math.round(mhz * 10) * 100_000;

/** Audio's FM card; exported for the test. */
export function fmHtml(open: boolean, tunedHz: number | null): string {
  const head = `<div class="lb-h"><b>WICHITA-AREA FM</b><a href="${FM_QUERY}" target="_blank" rel="noopener" title="FCC FM Query, licensed full-power stations within 80 km, read ${CHECKED}">FCC · ${CHECKED}</a><button data-lbfm="1">${open ? 'HIDE ▴' : `${FM.length} STATIONS ▾`}</button></div>`;
  if (!open) return head;
  return head + `<div class="lb-grid">${FM.map(s => `<button data-lbhz="${fmHz(s.mhz)}" class="${tunedHz === fmHz(s.mhz) ? 'on' : ''}" title="${esc(`${s.call} · ${s.city} · class ${s.cls}, ${s.kw} kW · ${s.mi} mi`)}">${s.mhz.toFixed(1)} ${esc(s.call)}<small>${esc(s.city)} · ${s.mi} mi</small></button>`).join('')}</div>
    <div class="lb-why">Full-power stations licensed within about 50 miles. RDS shows what each calls itself once tuned.</div>`;
}

const svc = (t: TvStation) => t.service === 'full' ? `${t.kw} kW` : t.service === 'fill-in' ? 'fill-in transmitter' : t.service;

/** The TV app's card; exported for the test. */
export function tvHtml(): string {
  return `<div class="lb-h"><b>WICHITA-AREA TV</b><a href="${TV_QUERY}" target="_blank" rel="noopener" title="FCC TV Query, licensed stations within 80 km, read ${CHECKED}">FCC · ${CHECKED}</a></div>
    <div class="lb-why">Tap to hold that RF channel. The guide shows the channel number each station shows (its "virtual" channel) and its name once it locks.</div>
    <div class="lb-grid">${TV.map(t => `<button data-lbrf="${t.rf}" title="${esc(`${t.call} · ${t.city} · ${t.service}, ${t.kw} kW · ${t.mi} mi`)}">RF ${t.rf} ${esc(t.call)}<small>${esc(t.city)} · ${esc(svc(t))}</small></button>`).join('')}</div>`;
}

function tunedHz(): number | null {
  const d = [...document.querySelectorAll('#view [aria-label="MHz digit"],#view [aria-label="kHz digit"],#view [aria-label="Hz digit"]')].map(e => e.textContent ?? '').join('');
  return /^\d{9,10}$/.test(d) ? Number(d) : null;
}

function place(controls: HTMLElement, cls: string): HTMLElement {
  let card = controls.querySelector<HTMLElement>(`.${cls}`);
  if (!card) {
    card = document.createElement('div');
    card.className = `lb-card ${cls}`;
    // after the scroll shadows, the help box and the other local rows, ahead of the app's own controls
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !['ah-box', 'ah-chip', 'lw-row', 'lb-card'].some(k => c.classList.contains(k)));
    const near = nearHost(controls); if (near) near.append(card); else controls.insertBefore(card, first ?? null);
  }
  return card;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.querySelector<HTMLElement>('section.controls') ?? null;
  const app = view?.classList.contains('audio') ? 'audio' : view?.classList.contains('atsc') ? 'atsc' : '';
  document.querySelectorAll<HTMLElement>('.lb-card').forEach(el => {
    const ok = controls?.contains(el) && ((app === 'audio' && el.classList.contains('lb-fm')) || (app === 'atsc' && el.classList.contains('lb-tv')));
    if (!ok) el.remove();
  });
  if (!controls || !app) return;
  if (app === 'audio') {
    const card = place(controls, 'lb-fm');
    const hz = fmOpen ? tunedHz() : null;
    const key = `${fmOpen}|${hz}`;
    if (card.dataset.key !== key) { card.innerHTML = fmHtml(fmOpen, hz); card.dataset.key = key; }
  } else {
    const card = place(controls, 'lb-tv');
    if (!card.dataset.key) { card.innerHTML = tvHtml(); card.dataset.key = 'tv'; }
  }
}

/** Start it. Call once. */
export function initBroadcast(d: BroadcastDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  deps = d;
  const style = document.createElement('style');
  style.dataset.fork = 'local-broadcast';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t || !deps) return;
    if (t.closest('[data-lbfm]')) { fmOpen = !fmOpen; decorate(); return; }
    const fm = t.closest<HTMLElement>('[data-lbhz]');
    if (fm) { deps.setMode('WFM'); deps.tune(Number(fm.dataset.lbhz)); return; }
    const tv = t.closest<HTMLElement>('[data-lbrf]');
    if (tv) deps.atscHold(Number(tv.dataset.lbrf));
  });

  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lb-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  decorate();
}
