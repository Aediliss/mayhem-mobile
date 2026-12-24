/**
 * FORK (local): a WICHITA-AREA WEATHER RADIO row in Audio's controls (tap a transmitter: NFM, tuned), and the tag
 * on Audio's alert banner that says whether an alert covers Wichita. Data in weather-radio.ts.
 *
 * Attached from outside like learn/: main.ts has an import, an init line and one line in onSameAlert.
 */
import { nearHost } from '../ui/tidy.js';
import { NWR_STATIONS, alertAreaTag, CHECKED, SOURCE_COUNTIES } from './weather-radio.js';

export interface WeatherRadioDeps { tune(hz: number): void; setMode(mode: string): void }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.lw-row { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); }
.lw-head { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lw-head b { flex: 1; color: var(--ink); font-weight: 600; }
.lw-head a { color: var(--muted); font-size: 10px; letter-spacing: .5px; }
.lw-st { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.lw-st button { font: inherit; font-size: 11px; padding: 5px 8px; text-align: left; color: var(--ink); background: none; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r); line-height: 1.3; }
.lw-st button small { display: block; font-size: 9.5px; color: var(--muted); letter-spacing: .5px; }
.lw-st button.on { border-color: var(--accent); color: var(--accent); }
`;

let installed = false;
let deps: WeatherRadioDeps | null = null;

/** The text for the row; exported for the test. */
export function rowHtml(currentHz: number | null): string {
  return `<div class="lw-head"><b>WICHITA-AREA WEATHER RADIO</b><a href="${SOURCE_COUNTIES}" target="_blank" rel="noopener" title="National Weather Service county coverage, checked ${CHECKED}">NWS · ${CHECKED}</a></div>
    <div class="lw-st">${NWR_STATIONS.map(s => `<button data-lwhz="${s.hz}" class="${currentHz === s.hz ? 'on' : ''}" title="${esc(s.call)} · ${esc(s.site)} · covers ${esc(s.serves.join(', '))}">${(s.hz / 1e6).toFixed(3)}<small>${esc(s.call)} · ${esc(s.site)}</small></button>`).join('')}</div>`;
}

/** The tag after an alert's name on Audio's banner: covers Wichita, nearby counties, or neither. */
export function localSameTag(locations: unknown[]): string {
  const codes = locations.map(l => (l as { code?: unknown })?.code).filter((c): c is string => typeof c === 'string' && /^\d{6}$/.test(c));
  return alertAreaTag(codes);
}

function tunedHz(): number | null {
  // Audio's readout digits: MHz then kHz then Hz, as the app draws them
  const d = [...document.querySelectorAll('#view [aria-label="MHz digit"],#view [aria-label="kHz digit"],#view [aria-label="Hz digit"]')].map(e => e.textContent ?? '').join('');
  return /^\d{9,10}$/.test(d) ? Number(d) : null;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.classList.contains('audio') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.lw-row').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let row = controls.querySelector<HTMLElement>('.lw-row');
  if (!row) {
    row = document.createElement('div');
    row.className = 'lw-row';
    // after the scroll shadows and the learn/ help box, ahead of Audio's own controls
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    const near = nearHost(controls); if (near) near.append(row); else controls.insertBefore(row, first ?? null);
  }
  const hz = tunedHz();
  const html = rowHtml(hz);
  if (row.dataset.hz !== String(hz)) { row.innerHTML = html; row.dataset.hz = String(hz); }
}

/** Start it. Call once. */
export function initWeatherRadio(d: WeatherRadioDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  deps = d;
  const style = document.createElement('style');
  style.dataset.fork = 'local-weather';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-lwhz]');
    if (!b || !deps) return;
    deps.setMode('NFM');
    deps.tune(Number(b.dataset.lwhz));
  });

  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lw-row'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  decorate();
}
