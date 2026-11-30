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
