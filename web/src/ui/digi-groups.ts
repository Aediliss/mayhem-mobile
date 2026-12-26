/**
 * FORK: Ham Radio → DIGITAL as groups. The fork took the mode tiles from nine to forty; one undivided grid of them
 * was hard to scan, so they sit under plain headings by what each mode is for. A mode not named here (one upstream
 * adds later) lands under OTHER, so nothing goes missing.
 */
export const DIGI_GROUPS: [string, string[]][] = [
  ['', ['auto', 'off']],
  ['WEAK SIGNAL', ['ft8', 'ft4', 'wspr', 'fst4w', 'fst4', 'jt65', 'jt9', 'q65', 'msk144']],
  ['KEYBOARD CHAT', ['cw', 'rtty', 'psk31', 'psk63', 'psk125', 'qpsk31', 'olivia', 'contestia', 'mfsk16', 'mfsk32', 'dominoex', 'thor', 'hell']],
  ['DIGITAL VOICE', ['freedv', 'freedv700d', 'freedv700e', 'dmr', 'p25']],
  ['PICTURES AND DATA', ['sstv', 'hamdrm', 'wefax', 'packet', 'ardop', 'afsk']],
  ['UTILITY AND TELEMETRY', ['ale', 'selcall', 'wwv', 'horus', 'funcube']],
];

/** The tiles under their headings; `tile` draws one ([mode, what it is]). */
export function digiGroupsHtml(tiles: [string, string][], tile: (t: [string, string]) => string): string {
  const byMode = new Map(tiles.map(t => [t[0], t])), used = new Set<string>();
  const group = (title: string, modes: string[]) => {
    const ts = modes.flatMap(m => { const t = byMode.get(m); if (!t) return []; used.add(m); return [t]; });
    return ts.length ? `${title ? `<div class="caption dgcap">${title}</div>` : ''}<div class="tgrid c3">${ts.map(tile).join('')}</div>` : '';
  };
  const html = DIGI_GROUPS.map(([t, m]) => group(t, m)).join('');
  return html + group('OTHER', tiles.map(t => t[0]).filter(m => !used.has(m)));
}

/** What the fork's modes need the receiver on. Upstream's own (FT8, CW, RTTY, PSK31, DMR, P25) are set by its handler. */
const USB_ONLY = new Set(['ft4', 'wspr', 'fst4w', 'fst4', 'jt65', 'jt9', 'q65', 'msk144', 'wefax']);
const SIDEBAND = new Set(['psk63', 'psk125', 'qpsk31', 'hell', 'olivia', 'contestia', 'mfsk16', 'mfsk32', 'dominoex', 'thor', 'packet', 'ale', 'selcall', 'horus', 'afsk', 'funcube', 'freedv', 'freedv700d', 'freedv700e', 'ardop', 'hamdrm']);
/** The receiver mode a tile must switch to, or null when the current one will do. */
export function digiRxMode(digi: string, now: string): 'USB' | 'AM' | null {
  if (digi === 'wwv') return now === 'AM' ? null : 'AM';
  if (USB_ONLY.has(digi)) return now === 'USB' ? null : 'USB';
  if (SIDEBAND.has(digi)) return now === 'USB' || now === 'LSB' ? null : 'USB';
  return null;
}

/** The modes whose decodes are rows in the slot list; none of them writes to the TEXT box. */
export const LIST_MODES = new Set(['ft8', 'ft4', 'wspr', 'fst4w', 'fst4', 'jt65', 'jt9', 'q65', 'msk144']);
/** Which option rows a mode uses. AUTO tries PSK31 and RTTY, so it keeps both. */
const CENTRED = ['auto', 'psk31', 'psk63', 'psk125', 'qpsk31', 'olivia', 'contestia', 'mfsk16', 'mfsk32', 'dominoex', 'thor', 'hell'];
const OPTION_ROWS: Record<string, string[]> = {
  pskhz: CENTRED, olivia: ['olivia', 'contestia'], ifk: ['dominoex', 'thor'], afsk: ['afsk'], rtty: ['auto', 'rtty'],
};
/** Whether a wide screen shows a part of the page for a mode: an option row by its data attribute, or 'text'. */
export function digiShows(part: string, mode: string): boolean {
  if (part === 'text') return !LIST_MODES.has(mode);
  return OPTION_ROWS[part]?.includes(mode) ?? true;
}
/** Marks what the mode has no use for. Only a tidied page (wide screen) hides it: .view.td .dg-off in styles.css. */
export function digiMark(view: ParentNode, mode: string): void {
  for (const part of Object.keys(OPTION_ROWS)) view.querySelector(`[data-${part}]`)?.closest('.ctlrow')?.classList.toggle('dg-off', !digiShows(part, mode));
  const text = view.querySelector('#digi-text');
  text?.classList.toggle('dg-off', !digiShows('text', mode)); text?.previousElementSibling?.classList.toggle('dg-off', !digiShows('text', mode));
}
