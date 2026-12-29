import type { SlotStatus } from './dsp/ham/dmr.js';
import { cleanCall } from './ham-spots.js';   // FORK
import { ftxContact } from './ftx-line.js';   // FORK
import type { Qso } from './callsign.js';
import { escapeHtml as esc, escapeAttr } from './util/html.js';
import { callFlag, flagHtml } from './flags.js';   // FORK

export interface Ft8Row { utc: string; snr: number; dt: number; hz: number; text: string; mode?: string; dial?: number; ts?: number /* FORK: what it was heard with, where and when (ftx-row.ts heardWith) */ }

export function dmrSlotHtml(n: number, sl: SlotStatus, locked: boolean, audioSlot: number): string {
  const who = sl.tg || sl.src ? `${sl.group ? 'TG' : 'ID'} ${sl.tg} ← ${sl.src}${sl.alias ? ` “${sl.alias}”` : ''}` : 'no call seen';
  return `<b>SLOT ${n}${sl.voice ? ' · ▶ VOICE' : ''}${locked && audioSlot === n ? ' · 🔊' : ''}</b><span>${esc(who)}</span><span class="dim">${esc(sl.last) || (locked ? 'idle' : '—')}${sl.cc >= 0 ? ` · CC ${sl.cc}` : ''}${sl.errs > 0.02 ? ` · ${(sl.errs * 100).toFixed(0)}% frame errors` : ''}</span>${sl.gps ? `<span class="dim">GPS ${sl.gps.lat.toFixed(5)}, ${sl.gps.lon.toFixed(5)}</span>` : ''}${sl.message ? `<span class="dim">${esc(sl.message)}</span>` : '' /* FORK */}`;
}

/** FORK: who sent a decode; '' when the line does not say. A beacon's line starts with its call. */
export const heardCall = (r: Ft8Row): string => cleanCall(ftxContact(r.text, r.snr, /^(WSPR|FST4W)$/.test(r.mode ?? '')).call);
export function ft8RowHtml(r: Ft8Row, i: number): string {
  return `<div class="li tap ${i % 2 ? 'alt' : ''} ${/^CQ /.test(r.text) ? 'gold' : ''}" data-ft8i="${i}"><span class="row2"><span>${esc(r.utc)}  ${String(r.snr).padStart(3)}  ${r.dt.toFixed(1)}  ${r.hz}</span><span>${flagHtml(callFlag(heardCall(r))) /* FORK */}${esc(r.text)}</span></span></div>`;
}
export function packetRowHtml(p: string, i: number, tap: boolean): string {
  return `<div class="li ${tap ? 'tap ' : ''}${i % 2 ? 'alt' : ''}">${esc(p)}</div>`;
}

export function qsoRowHtml(x: Qso, i: number, editing: string): string {
  const d = new Date(x.ts);
  return `<div class="li tap ${i % 2 ? 'alt' : ''} ${x.id === editing ? 'gold' : ''}" data-qso="${escapeAttr(x.id)}"><span class="row2"><span>${flagHtml(callFlag(x.call)) /* FORK */}<b>${esc(x.call)}</b> ${d.toISOString().slice(0, 16).replace('T', ' ')}z · ${(x.freq / 1e6).toFixed(4)} ${esc(x.mode)}${x.rstS || x.rstR ? ` · ${esc(x.rstS || '—')}/${esc(x.rstR || '—')}` : ''}</span><span>${esc([x.name, x.qth, x.grid, x.country].filter(Boolean).join(' · '))} <button class="x" data-del="${escapeAttr(x.id)}" title="delete">✕</button></span></span></div>`;
}
