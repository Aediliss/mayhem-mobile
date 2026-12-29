/**
 * FORK: the band report on the band buttons: each HF band, dial and station button is tinted green, amber or red with
 * the word beside its name. Buttons above 30 MHz stay as they are, and with no report (no network) so do all of them.
 * NOAA is asked only while a page with such buttons is open.
 */
import { BANDS } from '../bands.js';
import { COND_WORD, condition, fetchSky, type BandSky, type Cond, type CondWhy } from '../band-report.js';

const EVERY_MS = 15 * 60_000, RETRY_MS = 2 * 60_000;
const BUTTONS = '[data-band],[data-ft8f],[data-j8dial],[data-sstvf],[data-wefaxf]';
type Place = { lat: number; lon: number };

let sky: BandSky | null = null, skyAt: Place | null = null, askedAt = 0, asking = false, timer = 0;
let place: () => Place = () => ({ lat: 0, lon: 0 }), changed: () => void = () => undefined;

/** Where you are (never asks for it), and what to redraw when a new report is in. */
export function bandShadeInit(where: () => Place, onChange: () => void): void { place = where; changed = onChange; }

const far = (a: Place, b: Place) => Math.abs(a.lat - b.lat) > 2.5 || Math.abs(a.lon - b.lon) > 5;
function condNow(hz: number): CondWhy | null {
  const p = place();
  return skyAt && !far(skyAt, p) ? condition(hz, sky, p.lat, p.lon, Date.now()) : null;
}
/** The frequency a button stands for; NaN when it is not a ham band or a dial. */
function buttonHz(b: HTMLElement): number {
  const d = b.dataset;
  if (d.band !== undefined) return BANDS.find(x => x.id === d.band)?.calling ?? NaN;
  return Number(d.ft8f ?? d.j8dial ?? d.sstvf ?? d.wefaxf ?? NaN);
}
/** One line for the band the receiver is on: the word, the reason, and whose data. '' when there is no report. */
export function bandNote(hz: number): string {
  const c = condNow(hz); if (!c || !sky) return '';
  const at = new Date(sky.ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `<div class="bc-note" data-cond="${c.cond}"><b>${COND_WORD[c.cond]} now</b>, ${c.why}. NOAA, ${at}</div>`;
}
/** The same mark as markup, for a list that is redrawn by comparing its HTML. */
export function bandMark(hz: number): { attr: string; tag: string } {
  void ask();
  const c = condNow(hz);
  return c ? { attr: ` data-cond="${c.cond}" title="${COND_WORD[c.cond]} now, ${c.why}"`, tag: `<i class="bc">${COND_WORD[c.cond]}</i>` } : { attr: '', tag: '' };
}
/** How a frequency is doing now, null when there is no report. */
export function bandCond(hz: number): Cond | null { void ask(); return condNow(hz)?.cond ?? null; }
/** Changes when what the notes say may have. */
export const bandStamp = (): string => (sky ? `${sky.ms}|${Math.floor(Date.now() / EVERY_MS)}` : '');

/** Shades every HF button under [root]; safe to call again on buttons already shaded. */
export function shadeBands(root: ParentNode = document): void {
  let hf = false;
  root.querySelectorAll<HTMLElement>(BUTTONS).forEach(b => {
    const hz = buttonHz(b); if (!(hz < 30e6)) return;
    hf = true;
    const c = condNow(hz), was = b.dataset.cond ?? '';
    if (c) b.title = `${COND_WORD[c.cond]} now, ${c.why}`; else if (was) b.removeAttribute('title');
    if (was === (c?.cond ?? '')) return;
    b.querySelector('.bc')?.remove();
    if (!c) { delete b.dataset.cond; return; }
    b.dataset.cond = c.cond;
    const tag = document.createElement('i'); tag.className = 'bc'; tag.textContent = COND_WORD[c.cond];
    b.append(tag);   // beside the name, not in it: ui/tidy.ts reads the name
  });
  if (hf) void ask();
}

async function ask(): Promise<void> {
  if (!timer) timer = window.setInterval(() => shadeBands(), 60_000);   // the sun moves, and the next report comes due
  const p = place(), moved = !!skyAt && far(skyAt, p);
  if (asking || document.hidden || (!moved && Date.now() - askedAt < (sky ? EVERY_MS : RETRY_MS))) return;
  asking = true; askedAt = Date.now();
  try {
    const s = await fetchSky(p.lat, p.lon);
    if (s) { sky = s; skyAt = p; }
  } catch { /* no network, or NOAA is down: the last report counts until it is too old */ }
  finally { asking = false; }
  shadeBands(); changed();
}
