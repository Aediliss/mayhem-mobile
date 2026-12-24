/**
 * FORK (local): a WICHITA-AREA AIRPORTS card at the top of Flights, Flight UAT and Airband: what to listen to at each
 * local airport, with LISTEN (Audio, AM, tuned, for one channel; Airband itself hears the nearest airport's all at once). The towered airports show; the rest and the military UHF fold out.
 * Data in airports.ts.
 *
 * Attached from outside like learn/: main.ts has an import and an init line.
 */
import { nearHost } from '../ui/tidy.js';
import { AIRPORTS, CHECKED, EFFECTIVE, airMhz, type Airport } from './airports.js';

/** The apps whose controls get the card (airband: upstream's Airband app). */
export const CARD_APPS = ['adsb', 'uat', 'airband'];

export interface AirportsDeps { open(app: string): void; tune(hz: number): void; setMode(mode: string): void }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.la-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; }
.la-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.la-h b { flex: 1; color: var(--ink); font-weight: 600; }
.la-h a { color: var(--muted); font-size: 10px; letter-spacing: .5px; }
.la-why { margin-top: 5px; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
.la-ap { margin-top: 7px; }
.la-ap > div:first-child { font-size: 10.5px; letter-spacing: 1px; color: var(--ink); }
.la-ap > div:first-child small { color: var(--muted); letter-spacing: .5px; }
.la-fq { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.la-fq button { font: inherit; font-size: 11px; padding: 4px 7px; text-align: left; line-height: 1.25; color: var(--ink); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
.la-fq button small { display: block; font-size: 9.5px; color: var(--muted); letter-spacing: .5px; }
.la-more { margin-top: 8px; font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 4px 8px; color: var(--muted); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); }
`;

let installed = false;
let deps: AirportsDeps | null = null;
let more = false;

function airportHtml(a: Airport, all: boolean): string {
  const fs = a.freqs.filter(f => all || !f.uhf);
  return `<div class="la-ap"><div>${esc(a.id)} · ${esc(a.name.toUpperCase())} <small>${esc(a.town)}${a.towered ? '' : ' · no tower'}</small></div>
    <div class="la-fq">${fs.map(f => `<button data-lahz="${f.hz}" title="${esc(`${a.id} ${f.what}${f.note ? ': ' + f.note : ''} · listen in Audio, AM`)}">${airMhz(f.hz)}<small>${esc(f.what)}${f.uhf ? ' · UHF' : ''}</small></button>`).join('')}</div></div>`;
}

/** The card's HTML; exported for the test. */
export function cardHtml(open: boolean): string {
  const shown = AIRPORTS.filter(a => open || a.towered);
  return `<div class="la-h"><b>WICHITA-AREA AIRPORTS</b><a href="${AIRPORTS[0].source}" target="_blank" rel="noopener" title="FAA Airport Data and Information Portal, data effective ${EFFECTIVE}, read ${CHECKED}">FAA · ${EFFECTIVE}</a></div>
    <div class="la-why">Tap to listen in Audio (airband is AM). ATIS is a recorded loop; tower clears takeoffs and landings; ground handles taxiing; approach and departure work the planes around the city. Listening is legal; talking needs a pilot's license.</div>
    ${shown.map(a => airportHtml(a, open)).join('')}
    <button class="la-more" data-lamore="1">${open ? 'FEWER ▴' : `ALL ${AIRPORTS.length} AIRPORTS AND MILITARY UHF ▾`}</button>`;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view && CARD_APPS.some(a => view.classList.contains(a)) ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.la-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let card = controls.querySelector<HTMLElement>('.la-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'la-card';
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    const near = nearHost(controls); if (near) near.append(card); else controls.insertBefore(card, first ?? null);
  }
  if (card.dataset.open !== String(more)) { card.innerHTML = cardHtml(more); card.dataset.open = String(more); }
}

/** Start it. Call once. */
export function initLocalAirports(d: AirportsDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  deps = d;
  const style = document.createElement('style');
  style.dataset.fork = 'local-airports';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (t?.closest('[data-lamore]')) { more = !more; decorate(); return; }
    const b = t?.closest<HTMLElement>('[data-lahz]');
    if (!b || !deps) return;
    deps.open('audio');
    deps.setMode('AM');
    deps.tune(Number(b.dataset.lahz));
  });

  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.la-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  decorate();
}
