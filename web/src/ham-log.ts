/**
 * FORK: what a LOG button sends to the logbook: the frequency, the mode and the time of what was heard, who it was when
 * the signal said so, and the repeater it came through. Nothing is saved until you press LOG IT there.
 */
import { bandOfHz } from './callsign.js';
import type { HpSnap } from './dsp/hamplus/engine.js';
import type { HamIdResolver } from './dsp/hamid/resolve.js';
import { hpIdentTarget, hpResolve, hpTone } from './hamplus-ui.js';
import { mineName } from './local/my-repeaters.js';
import { localRepeaterName } from './local/repeaters.js';

export interface HeardContact { call: string; freq: number; mode: string; ts: number; notes: string; name?: string; qth?: string }

/** The logbook's names for the digital modes; anything else is FM. */
const MODES: Record<string, string> = { DMR: 'DMR', 'D-STAR': 'DSTAR', YSF: 'C4FM', P25: 'P25', P25P2: 'P25', NXDN: 'NXDN', dPMR: 'DPMR', M17: 'M17' };
/** A callsign out of what a radio sent, without its suffix; '' when it is not one. */
function callOf(s: string): string {
  const c = s.trim().toUpperCase().split(/[\s-]/)[0];
  return /^[A-Z0-9/]{3,12}$/.test(c) && /\d/.test(c) && /[A-Z]/.test(c) && !/^\d+$/.test(c) ? c : '';
}
const via = (name: string) => name ? `via ${name}` : '';
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

/** From Repeaters: "tx:<id>" one transmission, "ch:<key>" a channel's latest. Null when it is gone or not on a ham band. */
export function hpContact(s: HpSnap | null, pick: string, res: HamIdResolver | null = null): HeardContact | null {
  if (!s) return null;
  const id = pick.slice(3), ch = pick.startsWith('ch:') ? s.tiles.find(t => t.key === id) : undefined;
  const r = ch ? s.rows.filter(x => x.hz === ch.hz).sort((a, b) => b.startMs - a.startMs)[0] : s.rows.find(x => `tx:${x.id}` === pick);
  if (!r || !bandOfHz(r.hz)) return null;
  const t = s.tiles.find(x => x.hz === r.hz), who = hpResolve(res, r.ident, r.hz), st = who?.station;
  const letter = /^[A-Z]$/.test(r.stationLabel);
  return {
    call: callOf(st?.callsign ?? '') || callOf(r.callsign) || (letter ? '' : callOf(r.stationLabel)),
    freq: r.hz, mode: MODES[r.ident?.mode ?? ''] ?? 'FM', ts: r.startMs, name: st?.name ?? '', qth: [st?.city, st?.state].filter(Boolean).join(', '),
    notes: join(via(t?.callsign || mineName(r.hz, r.tone) || localRepeaterName(r.hz)), hpTone(r.tone, r.dcs), r.ident ? hpIdentTarget(r.ident, who) : ''),
  };
}
/** From a receiver's dial: what it is on now. [through]: a satellite, instead of a repeater looked up by frequency. */
export function dialContact(freq: number, mode: string, now: number, tone: number, through = ''): HeardContact {
  return { call: '', freq, mode, ts: now, notes: join(via(through || mineName(freq, tone) || localRepeaterName(freq)), hpTone(tone, 0)) };
}
/** The last moment a local clock showed "HH:MM:SS"; [now] when it is not a time. */
export function clockMs(text: string, now: number): number {
  const m = /^(\d\d):(\d\d):(\d\d)$/.exec(text); if (!m) return now;
  const d = new Date(now); d.setHours(+m[1], +m[2], +m[3], 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}
