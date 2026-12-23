/**
 * FORK: what a decoded FT8-family line says about who sent it, for the logbook: the station you heard, where it is, the report you
 * would send (how strong it came in) and the one it sent you, if the line is addressed to you. Message forms: the FT4 and
 * FT8 protocol paper (Franke, Somerville and Taylor, QEX, July 2020).
 */
export interface FtxContact { call: string; grid: string; rstS: string; rstR: string }
const isGrid = (s: string) => /^[A-R]{2}\d{2}$/.test(s) && s !== 'RR73';
const report = (n: number) => `${n < 0 ? '-' : '+'}${String(Math.abs(Math.round(n))).padStart(2, '0')}`;
/** `beacon`: a WSPR or FST4W spot, "CALL GRID dBm". `me`: your call, to know a report meant for you. */
export function ftxContact(text: string, snr: number, beacon = false, me = ''): FtxContact {
  const tok = text.replace(/[<>]/g, '').trim().split(/\s+/);
  // after CQ may come a word or a number that says who is wanted (DX, TEST, POTA, 290): the call is the first with a letter and a digit
  const call = beacon ? tok[0] : tok[0] === 'CQ' ? tok.slice(1).find(t => /[A-Z]/.test(t) && /\d/.test(t)) : tok[1] ?? tok[0];
  const last = tok[tok.length - 1], mine = !beacon && !!me && tok[0] === me.toUpperCase() ? /^R?([+-]\d{2})$/.exec(last)?.[1] : undefined;
  return { call: call ?? '', grid: (beacon ? tok.slice(1) : [last]).find(isGrid) ?? '', rstS: report(snr), rstR: mine ?? '' };
}
