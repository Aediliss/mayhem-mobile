/**
 * FORK (learn): puts app-help.ts at the top of each listed app's controls as a "NEW HERE?" box, and a start-here
 * line at the top of the RADIO panel. Closing a box (×) keeps it shut for that app, leaving a small "ⓘ new here?"
 * chip to bring it back. Follows the EXPLAIN switch (explain-ui.ts): EXPLAIN OFF hides all of it.
 *
 * Attached from outside like the other learn/ pieces; main.ts has one init line.
 */
import { APP_HELP, RADIO_START, type AppHelp } from './app-help.js';

/** What a help button needs from main.ts: open an app, set its mode, tune it. */
export interface AppHelpDeps { open(app: string): void; tune(hz: number): void; setMode(mode: string): void }

const KEY = 'mayhem-learn-apphelp-v1';          // apps whose box is shut
const EXPLAIN_KEY = 'mayhem-learn-explain-v1';  // explain-ui.ts's switch
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CSS = `
.ah-box { margin: 0 0 8px; padding: 9px 11px; border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--line)); border-radius: var(--r);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface)); }
.ah-head { display: flex; align-items: baseline; gap: 8px; }
.ah-head b { flex: 1; font-size: 11px; letter-spacing: 1.5px; color: var(--accent); text-transform: uppercase; }
.ah-head button { font: inherit; font-size: 16px; line-height: 1; color: var(--muted); background: none; border: 0; cursor: pointer; padding: 0 4px; }
.ah-box ul { margin: 6px 0 0; padding-left: 16px; }
.ah-box li { margin: 3px 0; font-size: 11.5px; line-height: 1.45; color: color-mix(in srgb, var(--ink) 80%, var(--muted)); }
.ah-go { margin: 6px 0 0; padding: 4px 9px; font: inherit; font-size: 10.5px; letter-spacing: 1px; color: var(--accent);
  background: none; border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line)); border-radius: var(--r); cursor: pointer; }
.ah-chip { align-self: flex-start; margin: 0 0 6px; padding: 3px 8px; font: inherit; font-size: 10px; letter-spacing: 1px; color: var(--muted);
  background: none; border: 1px solid var(--line); border-radius: var(--r); cursor: pointer; }
.ah-radio { margin: 0 0 10px; padding: 7px 10px; font-size: 11.5px; line-height: 1.45; color: color-mix(in srgb, var(--ink) 80%, var(--muted));
  border-left: 2px solid color-mix(in srgb, var(--accent) 55%, transparent); background: color-mix(in srgb, var(--accent) 5%, transparent); }
`;

let installed = false;

function shut(): string[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function setShut(apps: string[]): void { try { localStorage.setItem(KEY, JSON.stringify(apps)); } catch { /* this visit only */ } }
function explainOn(): boolean { try { return localStorage.getItem(EXPLAIN_KEY) !== 'off'; } catch { return true; } }

export function boxHtml(h: AppHelp): string {
  return `<div class="ah-head"><b>New here? · ${esc(h.title)}</b><button data-ahshut="${h.app}" aria-label="close this help" title="close (ⓘ new here? brings it back)">×</button></div>
    <ul>${h.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>${h.go ? `<button class="ah-go" data-ahgo="${h.app}">${esc(h.go.label)}</button>` : ''}`;
}

function decorate(): void {
  const on = explainOn();
  const view = document.getElementById('view');
  const help = view ? APP_HELP.find(h => view.classList.contains(h.app)) : undefined;
  const controls = view?.querySelector<HTMLElement>('section.controls');
  // anything of ours that no longer belongs (another app, or EXPLAIN off) goes
  document.querySelectorAll<HTMLElement>('.ah-box, .ah-chip').forEach(el => { if (!on || !help || el.dataset.ah !== help.app || !controls?.contains(el)) el.remove(); });
  if (on && help && controls) {
    const closed = shut().includes(help.app);
    const want = closed ? 'ah-chip' : 'ah-box';
    if (!controls.querySelector(`.${want}[data-ah="${help.app}"]`)) {
      controls.querySelectorAll('.ah-box, .ah-chip').forEach(el => el.remove());
      const el = document.createElement(closed ? 'button' : 'div');
      el.className = want;
      el.dataset.ah = help.app;
      if (closed) el.textContent = 'ⓘ NEW HERE?';
      else el.innerHTML = boxHtml(help);
      // after the scroll shadows (<i class="sh">) that lead the column
      const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')));
      controls.insertBefore(el, first ?? null);
    }
  }
  const rv = document.getElementById('radioview');
  const line = rv?.querySelector('.ah-radio');
  // only once a radio is attached and the panel shows the gain controls the line talks about
  const hasGain = !!rv && /\bAGC\b/.test((rv.textContent ?? '').replace(RADIO_START, ''));
  if (rv && on && hasGain && !line) {
    const d = document.createElement('div');
    d.className = 'ah-radio';
    d.textContent = RADIO_START;
    rv.prepend(d);
  } else if (line && (!on || !hasGain)) line.remove();
}

/** Start the app help. Call once. */
export function initAppHelp(deps?: AppHelpDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-apphelp';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    const s = t.closest<HTMLElement>('[data-ahshut]')?.dataset.ahshut;
    if (s) { setShut([...new Set([...shut(), s])]); decorate(); return; }
    const goApp = t.closest<HTMLElement>('[data-ahgo]')?.dataset.ahgo;
    const go = goApp ? APP_HELP.find(h => h.app === goApp)?.go : undefined;
    if (go && deps) {
      // same order as first listens: open, then the mode, then the frequency (a tune after open wins over the app's pick)
      deps.open(go.app);
      if (go.mode) deps.setMode(go.mode);
      if (go.hz) deps.tune(go.hz);
      return;
    }
    const chip = t.closest<HTMLElement>('.ah-chip');
    if (chip?.dataset.ah) { setShut(shut().filter(a => a !== chip.dataset.ah)); decorate(); return; }
    if (t.closest('.xp-open')) queueMicrotask(decorate);   // the EXPLAIN switch flipped
  });

  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => [...m.addedNodes, ...m.removedNodes].every(n => {
      const c = (n as HTMLElement).classList;
      return c?.contains('ah-box') || c?.contains('ah-chip') || c?.contains('ah-radio');
    }))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  decorate();
}
