/**
 * FORK: JS8 in plain words: what a message says without its codes, how strong it was, and where the station is. The text
 * as it was sent stays one tap away (js8-ui.ts). No DOM.
 */
import type { Js8Meaning } from './dsp/js8/message.js';
import { offlineInfo } from './callsign.js';

/** Automatic traffic: stations saying they are there, and the answers to that. Not someone talking. */
export const isCheckIn = (m: Js8Meaning): boolean => m.kind === 'heartbeat' || m.kind === 'hbsnr';
/** JS8 is read down to about -24 dB, so what counts as strong is far below a voice's. */
export const js8Strength = (snr: number): string => (snr >= -5 ? 'strong' : snr >= -15 ? 'good' : 'weak');
const db = (n: number): string => `${n >= 0 ? '+' : ''}${n} dB`;

const ASKS: Record<string, string> = {
  'SNR?': 'how well they are heard', 'GRID?': 'where the station is', 'INFO?': 'about the station', 'STATUS?': 'for the station\'s status',
  'HEARING?': 'which stations are heard', 'AGN?': 'for a repeat', 'QSL?': 'whether the message arrived', 'HW CPY?': 'how well they are heard',
};
/**
 * What it says, or null when its own text already reads as plain words. `me`: the user's callsign; `where`: a grid as a
 * place ("820 mi NE"), '' when it is not known how far that is.
 */
export function js8Words(m: Js8Meaning, me = '', where: (grid: string) => string = () => ''): string | null {
  const to = !m.to ? '' : m.to === me ? 'you' : m.to === '@ALLCALL' ? 'everyone' : m.to;
  const at = m.grid ? `, grid ${m.grid.toUpperCase()}${where(m.grid) ? `, ${where(m.grid)}` : ''}` : '';
  switch (m.kind) {
    case 'heartbeat': return `On the air${at}`;
    case 'hbsnr': case 'snr': return m.snr === undefined ? null : `Hears ${to} at ${db(m.snr)}, ${js8Strength(m.snr)}${m.msgId !== undefined ? `. Has message ${m.msgId} waiting for ${to}` : ''}`;
    case 'cq': return `Calling anyone who wants to talk${at}`;
    case 'query': { const ask = ASKS[m.command ?? '']; return ask ? `Asks ${to} ${ask}` : null; }
    case 'querymsgs': return `Asks ${to} for waiting messages`;
    case 'querymsg': return m.msgId === undefined ? null : `Asks ${to} for message ${m.msgId}`;
    case 'ack': return `Tells ${to} the message arrived`;
    case 'msg': return `For ${to === 'you' ? 'you' : `${to}'s inbox`}: ${m.body}`;
    case 'msgto': return m.dest ? `Asks ${to} to keep this for ${m.dest === me ? 'you' : m.dest}: ${m.body}` : null;
    case 'relay': return m.dest ? `For ${m.dest === me ? 'you' : m.dest}, by way of ${[m.to, ...(m.path ?? [])].filter(x => x !== m.dest).join(', ') || 'no one'}: ${m.body}` : null;
    default: return null;
  }
}
/** The country a callsign belongs to, '' when its prefix is not known. */
export const js8Country = (call: string): string => offlineInfo(call).country ?? '';
