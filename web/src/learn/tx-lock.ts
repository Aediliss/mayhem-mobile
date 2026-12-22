/**
 * FORK (learn): the transmit lock. Until Settings → Station has a callsign and a license class, the app receives only.
 * Listening needs no license; transmitting does (FCC Part 97), and a beginner can press PUSH TO TALK before knowing that.
 *
 * Every transmission in the app (Ham PTT, Satellites' uplink, JS8, LoRa, the Transmit and Troll apps) starts in one
 * place, Tx.begin in tx.ts, so the lock wraps that one method on the app's Tx object instead of editing each caller.
 * Doing it from here keeps tx.ts exactly as upstream ships it. PUSH TO TALK buttons are greyed with the reason under
 * them, and any refused send shows the reason in a toast, since each app shows Tx status in its own place.
 *
 * main.ts calls initTxLock() once at start-up; that is the only line this needs there.
 */
import { CLASS_NAME, parseClass } from './privileges.js';

/** Looks like an amateur callsign: letters and at least one digit, e.g. KD0ABC, W1AW, VE3XYZ, KD0ABC/P. */
export function looksLikeCallsign(text: string | null | undefined): boolean {
  const base = (text ?? '').trim().toUpperCase().split('/').sort((a, b) => b.length - a.length)[0] ?? '';
  return /^[A-Z0-9]{3,7}$/.test(base) && /[0-9]/.test(base) && /[A-Z]$/.test(base) && /[A-Z]/.test(base.slice(0, 2));
}

/** Why transmitting is locked, or null when the station is set up. */
export function txLockReason(call: string | null | undefined, license: string | null | undefined): string | null {
  const hasCall = looksLikeCallsign(call), cls = parseClass(license);
  if (hasCall && cls) return null;
  const need = !hasCall && !cls ? 'a callsign and a license class' : !hasCall ? 'your callsign' : 'your license class';
  return `Receive only until you're licensed. Listening is legal; transmitting needs a license (FCC Part 97). Add ${need} in Settings → Station.`;
}

/** The short line for a set-up station, e.g. "KD0ABC · Technician". */
export function stationLine(call: string, license: string): string {
  const cls = parseClass(license);
  return `${call.trim().toUpperCase()}${cls ? ` · ${CLASS_NAME[cls]}` : ''}`;
}

export interface TxLockHost {
  /** The app's transmitter (main.ts' `tx`). Only its begin() and onStatus are touched. */
  tx: object;
  call(): string;
  license(): string;
}

const BUTTONS = '#ptt, #sat-ptt';
const WHY = 'txl-why';

const CSS = `
.txl-locked { opacity: .45; filter: grayscale(1); cursor: not-allowed; }
.${WHY} { font-size: 10.5px; line-height: 1.4; color: var(--muted); margin-top: 4px; }
.${WHY} b { color: var(--accent2); font-weight: 700; letter-spacing: 1px; }
#txl-toast { position: fixed; left: 50%; bottom: 84px; transform: translateX(-50%); z-index: 9999; max-width: min(520px, 92vw);
  padding: 10px 14px; border-radius: var(--r); background: var(--surface); border: 1px solid var(--accent2); color: var(--ink);
  font-size: 12px; line-height: 1.45; box-shadow: 0 6px 24px rgba(0,0,0,.45); }
#txl-toast b { color: var(--accent2); letter-spacing: 1px; }
`;

let installed = false;

/** Wrap the transmitter and start labelling PUSH TO TALK buttons. Call once. */
export function initTxLock(host: TxLockHost): void {
  if (installed) return;
  installed = true;
  const reason = () => txLockReason(host.call(), host.license());

  const t = host.tx as { begin?: (...a: unknown[]) => boolean; onStatus?: (s: string) => void };
  const begin = t.begin;
  if (typeof begin !== 'function') { console.warn('tx-lock: Tx.begin not found; transmit lock is off'); return; }
  t.begin = function (this: unknown, ...a: unknown[]): boolean {
    const why = reason();
    if (why) { t.onStatus?.(`receive only: ${(/Add (.*) in Settings/.exec(why)?.[1] ?? 'your callsign and license class')} needed in Settings`); toast(why); return false; }
    return begin.apply(host.tx, a);
  };

  if (typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.dataset.fork = 'learn-tx-lock';
  style.textContent = CSS;
  document.head.appendChild(style);

  const decorate = (): void => {
    const why = reason();
    document.querySelectorAll<HTMLElement>(BUTTONS).forEach(b => {
      b.classList.toggle('txl-locked', !!why);
      if (why) b.title = why; else if (b.title.startsWith('Receive only')) b.removeAttribute('title');
      let note = b.nextElementSibling as HTMLElement | null;
      if (!note?.classList.contains(WHY)) note = null;
      if (why && !note) {
        note = document.createElement('div');
        note.className = WHY;
        b.after(note);
      }
      if (note) {
        const html = why ? `<b>RECEIVE ONLY</b> · ${why.replace(/^Receive only until you're licensed\. /, '')}` : '';
        if (note.innerHTML !== html) note.innerHTML = html;
        const hide = !why || b.hidden;
        if (note.hidden !== hide) note.hidden = hide;   // only on a change: the observer below sees every write, and would come back here for ever
      }
    });
  };

  let queued = false;
  const schedule = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('input', e => { const el = e.target as HTMLElement | null; if (el?.matches?.('input[data-st="call"], input[data-st="license"]')) queueMicrotask(decorate); });
  decorate();
}

let toastTimer = 0;
function toast(why: string): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('txl-toast');
  if (!el) { el = document.createElement('div'); el.id = 'txl-toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.innerHTML = `<b>NOT SENT</b> · ${why.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el!.hidden = true; }, 6000);
}
