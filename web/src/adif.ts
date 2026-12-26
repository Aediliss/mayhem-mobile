/**
 * FORK: ADIF as other programs write it. The reader walks the file field by field, so a tag in any case, a comment that
 * holds "<EOR>" and a length counted in bytes all come out right. The mode names are those of the ADIF 3.1.6 Mode
 * Enumeration (adif.org): FT4 is MODE MFSK with SUBMODE FT4, PSK63 is PSK with PSK63.
 */

/** The records of an .adi file: field names in capitals, values as written. */
export function adifRecords(text: string): Record<string, string>[] {
  const out: Record<string, string>[] = [], tag = /<([A-Za-z0-9_]+)(?::(\d+)(?::[^<>]*)?)?>/g;
  let rec: Record<string, string> = {}, m: RegExpExecArray | null;
  while ((m = tag.exec(text))) {
    const k = m[1].toUpperCase();
    if (m[2] === undefined) {
      if (k === 'EOH') { rec = {}; out.length = 0; }
      else if (k === 'EOR') { if (Object.keys(rec).length) out.push(rec); rec = {}; }
      continue;
    }
    const from = tag.lastIndex, end = valueEnd(text, from, Number(m[2]));
    rec[k] = text.slice(from, end); tag.lastIndex = end;
  }
  if (rec.CALL) out.push(rec);   // the last one, cut off before its <EOR>
  return out;
}
/** Where a value of [n] ends. Programs count characters or UTF-8 bytes: for text beyond ASCII, the count that ends right before the next tag. */
function valueEnd(text: string, from: number, n: number): number {
  const end = Math.min(text.length, from + n);
  let ascii = true;
  for (let i = from; i < end; i++) if (text.charCodeAt(i) > 126) { ascii = false; break; }
  if (ascii) return end;
  let bytes = 0, i = from;
  while (i < end) { const c = text.codePointAt(i)!, b = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; if (bytes + b > n) break; bytes += b; i += c > 0xffff ? 2 : 1; }
  const lands = (at: number) => /^\s*(<|$)/.test(text.slice(at, at + 200));
  return !lands(end) && lands(i) ? i : end;
}

const NAMED: Record<string, [string, string]> = {
  NFM: ['FM', ''], USB: ['SSB', 'USB'], LSB: ['SSB', 'LSB'], APRS: ['PKT', ''], PACKET: ['PKT', ''], WEFAX: ['FAX', ''], CONTESTIA: ['CONTESTI', ''],
  FT4: ['MFSK', 'FT4'], JS8: ['MFSK', 'JS8'], FST4: ['MFSK', 'FST4'], FST4W: ['MFSK', 'FST4W'], Q65: ['MFSK', 'Q65'],
  YSF: ['DIGITALVOICE', 'C4FM'], C4FM: ['DIGITALVOICE', 'C4FM'], DMR: ['DIGITALVOICE', 'DMR'], DSTAR: ['DIGITALVOICE', 'DSTAR'], M17: ['DIGITALVOICE', 'M17'],
  // no submode of their own in the list; the field is free text, so what it was is still said
  P25: ['DIGITALVOICE', 'P25'], NXDN: ['DIGITALVOICE', 'NXDN'], DPMR: ['DIGITALVOICE', 'DPMR'],
};
/** Families of submodes, as a file from elsewhere brings them in. */
const FAMILY: [RegExp, string][] = [
  [/^(8PSK|QPSK|PSK|PSKAM|PSKFEC)\d(?!K$)/, 'PSK'], [/^MFSK\d|^JTMS$|^FSQCALL$/, 'MFSK'], [/^OLIVIA /, 'OLIVIA'], [/^DOM(\d|INO|-M)/, 'DOMINO'], [/^THOR[\d-]/, 'THOR'], [/^THR(BX|OB\d)/, 'THRB'],
  [/^JT65[A-C]/, 'JT65'], [/^JT9[-A-H]/, 'JT9'], [/^JT4[A-G]/, 'JT4'], [/^(FMHELL|FSKH|HELL\d|HELLX|HFSK|PSKHELL|SLOWHELL)/, 'HELL'], [/^PAC\d/, 'PAC'], [/^VARA /, 'DYNAMIC'], [/^(AMTORFEC|GTOR|NAVTEX|SITORB)$/, 'TOR'],
];
/** The app's name for a mode, as ADIF's [mode, submode]. */
export function adifMode(mode: string): [string, string] {
  const m = mode.trim().toUpperCase();
  if (NAMED[m]) return NAMED[m];
  if (m.startsWith('FREEDV')) return ['DIGITALVOICE', 'FREEDV'];
  for (const [re, main] of FAMILY) if (re.test(m) && m !== main) return [main, m];
  return [m, ''];
}
/** The app's name for a record's mode. Plain SSB stays SSB: the file did not say which sideband, and on 40 m USB would be wrong. */
export function modeFrom(mode = '', submode = ''): string {
  const m = submode.trim() || mode.trim();
  return /^[\w\/ +.-]+$/.test(m) ? m.toUpperCase() : m;   // a mode name in capitals; anything else as the file wrote it
}
