/**
 * FORK (learn): the license-aware band plan. Under Ham Radio's BAND PLAN (upstream's #ham-bp) it adds who may transmit
 * where: one bar per license class, lined up with the band bar above, the tuned frequency's verdict for each class,
 * and the power rule. The class comes from Settings → Station → license class; until one is set it shows what a
 * Technician gets.
 *
 * It attaches from outside, so upstream's markup stays as upstream ships it: a MutationObserver puts the panel back
 * whenever upstream redraws #ham-bp, and Settings' license field gets a pick list (a <datalist>) the same way.
 * main.ts calls initBandPlanPrivileges() once at start-up; that is the only line this needs there. Styles are injected
 * here rather than added to styles.css, which upstream edits often.
 */
import { bandOf } from '../bands.js';
import { CLASSES, CLASS_NAME, CLASS_SHORT, MODES_TEXT, PRIVILEGES, grantAt, parseClass, powerNote, type LicenseClass, type Modes } from './privileges.js';

export interface PrivilegesHost {
  /** The Ham Radio receiver's frequency (state.ham.freq). */
  freq(): number;
  /** Settings → Station → license class, as typed (state.ham.station.license). */
  license(): string;
}

const PANEL = 'lp';
const LIST_ID = 'lp-classes';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mhz = (hz: number) => (hz / 1e6).toFixed(3);
const SHORT: Record<Modes, string> = { cw: 'CW only', data: 'CW + data', phone: 'CW + voice', all: 'all modes' };

/** The panel for frequency `hz` and the class typed in Settings; empty outside the bands with a privilege table. */
export function privilegesHtml(hz: number, licenseText: string): string {
  const band = bandOf(hz);
  const table = band && PRIVILEGES[band.id];
  if (!band || !table) return '';
  const mine = parseClass(licenseText);
  const shown: LicenseClass = mine ?? 'tech';
  const span = band.hi - band.lo, at = (v: number) => Math.max(0, Math.min(100, (v - band.lo) / span * 100));
  const head = mine
    ? `WHO MAY TRANSMIT · <b>you: ${CLASS_NAME[mine]}</b>`
    : `WHO MAY TRANSMIT · <b>not licensed yet</b> · showing what a Technician gets <span class="lp-set">(set your class in Settings → Station)</span>`;
  const rows = CLASSES.map(cls => {
    const segs = table[cls].map(([lo, hi, m]) => `<i class="lp-${m}" style="left:${at(lo).toFixed(2)}%;width:${Math.max(0.8, at(hi) - at(lo)).toFixed(2)}%" title="${esc(`${CLASS_NAME[cls]} · ${mhz(lo)}–${mhz(hi)} MHz · ${MODES_TEXT[m]}`)}"></i>`).join('');
    const none = table[cls].length ? '' : '<span class="lp-none">listen only</span>';
    return `<div class="lp-row${cls === shown ? ' lp-you' : ''}"><span class="lp-cls">${CLASS_SHORT[cls]}</span><div class="lp-bar">${segs}${none}<em style="left:${at(hz).toFixed(2)}%"></em></div></div>`;
  }).join('');
  const verdict = (cls: LicenseClass) => {
    const gr = grantAt(band.id, cls, hz);
    return `<span class="${cls === shown ? 'lp-you' : ''}"><b>${CLASS_NAME[cls]}</b> ${gr ? `<i class="lp-dot lp-${gr[2]}"></i>${SHORT[gr[2]]}` : '<i class="lp-dot"></i>listen only'}</span>`;
  };
  const here = `<div class="lp-here"><div class="lp-at">AT ${mhz(hz)} MHz</div>${CLASSES.map(verdict).join('')}</div>`;
  const key = `<div class="lp-key">${(['cw', 'data', 'phone', 'all'] as Modes[]).map(m => `<span><i class="lp-dot lp-${m}"></i>${SHORT[m]}</span>`).join('')}<span><i class="lp-dot"></i>listen only</span></div>`;
  const note = `<div class="lp-note">${esc(powerNote(band.id, band.hi))} Listening needs no license anywhere. Source: ARRL band chart (FCC §97.301).</div>`;
  return `<div class="lp-head">${head}</div><div class="lp-rows">${rows}</div>${here}${key}${note}`;
}

const CSS = `
.${PANEL} { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; padding-top: 8px; border-top: 1px dashed var(--line); }
.${PANEL}[hidden] { display: none; }
.lp-head { font-size: 10px; letter-spacing: 1px; color: var(--muted); }
.lp-head b { color: var(--ink); font-weight: 700; }
.lp-set { letter-spacing: 0; }
.lp-rows { display: flex; flex-direction: column; gap: 3px; }
.lp-row { display: grid; grid-template-columns: 58px minmax(0, 1fr); gap: 6px; align-items: center; }
.lp-cls { font-size: 9.5px; letter-spacing: 1px; color: var(--muted); font-weight: 700; }
.lp-row.lp-you .lp-cls { color: var(--accent); }
.lp-bar { position: relative; height: 12px; border-radius: var(--r); background: color-mix(in srgb, var(--paper) 70%, transparent); overflow: hidden; }
.lp-row.lp-you .lp-bar { outline: 1px solid color-mix(in srgb, var(--accent) 60%, transparent); }
.lp-bar i { position: absolute; top: 2px; bottom: 2px; border-radius: var(--r); }
.lp-bar em { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--ink); }
.lp-none { position: absolute; inset: 0; display: grid; place-items: center; font-size: 9px; letter-spacing: 1px; color: var(--muted); }
.lp-dot { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; background: transparent; border: 1px solid var(--muted); }
.lp-dot.lp-cw, .lp-dot.lp-data, .lp-dot.lp-phone, .lp-dot.lp-all { border-color: transparent; }
.lp-cw { background: var(--accent2); }
.lp-data { background: var(--accent); }
.lp-phone { background: var(--ok); }
.lp-all { background: linear-gradient(90deg, var(--ok), var(--accent)); }
.lp-here { display: flex; flex-direction: column; gap: 2px; font-size: 11px; padding: 6px 8px; border-radius: var(--r); background: color-mix(in srgb, var(--accent) 7%, transparent); }
.lp-at { font-size: 9.5px; letter-spacing: 1px; color: var(--muted); }
.lp-here > span { display: flex; align-items: center; gap: 0; white-space: nowrap; }
.lp-here b { display: inline-block; min-width: 104px; font-weight: 600; color: var(--muted); }
.lp-here .lp-you b { color: var(--accent); }
.lp-key { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 10px; color: var(--muted); }
.lp-note { font-size: 10px; line-height: 1.45; color: var(--muted); }
`;

let installed = false;

/** Start watching for Ham Radio's band plan and Settings' license field. Call once. */
export function initBandPlanPrivileges(host: PrivilegesHost): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-privileges';
  style.textContent = CSS;
  document.head.appendChild(style);

  const decorate = (): void => {
    const bp = document.getElementById('ham-bp');
    if (bp) {
      const hz = host.freq(), lic = host.license(), key = `${hz}|${parseClass(lic) ?? ''}`;
      let panel = bp.querySelector<HTMLElement>(`:scope > .${PANEL}`);
      if (!panel || panel.dataset.k !== key) {
        const html = privilegesHtml(hz, lic);
        if (!panel) { panel = document.createElement('div'); panel.className = PANEL; }
        panel.dataset.k = key;
        panel.innerHTML = html;
        panel.hidden = !html;
        // after the band bar, so the class bars line up under it
        const bar = bp.querySelector(':scope > .bp-bar');
        if (bar) bar.after(panel); else if (panel.parentElement !== bp) bp.appendChild(panel);
      }
    }
    const lic = document.querySelector<HTMLInputElement>('input[data-st="license"]');
    if (lic && lic.getAttribute('list') !== LIST_ID) {
      if (!document.getElementById(LIST_ID)) {
        const dl = document.createElement('datalist');
        dl.id = LIST_ID;
        dl.innerHTML = CLASSES.map(c => `<option value="${CLASS_NAME[c]}">`).join('');
        document.body.appendChild(dl);
      }
      lic.setAttribute('list', LIST_ID);
    }
  };

  let queued = false;
  const schedule = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  // Settings saves the class as it is typed; redraw the panel behind it so it is right on return
  document.addEventListener('input', e => { if ((e.target as HTMLElement | null)?.matches?.('input[data-st="license"]')) queueMicrotask(decorate); });
  decorate();
}
