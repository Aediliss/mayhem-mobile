/**
 * FORK: the voice keys a listener typed in, each for one kind of system, one algorithm and one key ID. They live in the
 * browser's storage on this device and go to the page's own decoding worker, nowhere else: [redact] takes them out of
 * anything about to be written to a file or sent. Nothing here makes, finds or tries a key.
 */
export type KeyMode = 'P25' | 'DMR' | 'NXDN';
export interface KeyKind { id: string; mode: KeyMode; alg: number; name: string; cipher: string; /** Hex digits; 0 when the key is a number. */ digits: number; /** Largest key ID, or largest key where the key is a number. */ max: number; /** Key IDs are shown and typed in hex, as P25 radios do. */ hexId?: boolean; note: string }
export interface VoiceKey { kind: string; /** Key ID, -1 for any; the key itself where it is a number. */ kid: number; hex: string }
/** Algorithm numbers this app uses for the two ciphers that have none on the air. */
export const DMR_BASIC = 0x100, DMR_ANYTONE = 0x101;
export const KEY_KINDS: KeyKind[] = [
  { id: 'p25-aes', mode: 'P25', alg: 0x84, name: 'P25 AES-256', cipher: 'AES-256', digits: 64, max: 0xffff, hexId: true, note: 'Phase 1 and Phase 2 voice' },
  { id: 'p25-des', mode: 'P25', alg: 0x81, name: 'P25 DES-OFB', cipher: 'DES', digits: 16, max: 0xffff, hexId: true, note: 'Phase 1 and Phase 2 voice' },
  { id: 'p25-adp', mode: 'P25', alg: 0xaa, name: 'P25 ADP', cipher: 'ADP', digits: 10, max: 0xffff, hexId: true, note: 'Motorola, 40 bits' },
  { id: 'dmr-aes256', mode: 'DMR', alg: 0x25, name: 'DMR AES-256', cipher: 'AES-256', digits: 64, max: 255, note: 'Motorola layout' },
  { id: 'dmr-aes128', mode: 'DMR', alg: 0x24, name: 'DMR AES-128', cipher: 'AES-128', digits: 32, max: 255, note: 'Motorola layout' },
  { id: 'dmr-ep', mode: 'DMR', alg: 0x21, name: 'DMR Enhanced Privacy', cipher: 'ARC4', digits: 10, max: 255, note: 'Motorola, 40 bits' },
  { id: 'dmr-basic', mode: 'DMR', alg: DMR_BASIC, name: 'DMR Basic Privacy', cipher: 'basic privacy', digits: 0, max: 255, note: 'Motorola, the key is a number from 1 to 255' },
  { id: 'dmr-anytone', mode: 'DMR', alg: DMR_ANYTONE, name: 'DMR Anytone basic', cipher: 'Anytone basic', digits: 4, max: 0, note: '4 hex digits' },
  { id: 'nxdn-aes', mode: 'NXDN', alg: 3, name: 'NXDN AES-256', cipher: 'AES-256', digits: 64, max: 63, note: 'half rate voice' },
  { id: 'nxdn-scr', mode: 'NXDN', alg: 1, name: 'NXDN scrambler', cipher: 'scrambler', digits: 0, max: 32767, note: 'the key is a number from 1 to 32767' },
];
export const P25_KEY_NAMES: Record<number, string> = Object.fromEntries(KEY_KINDS.filter(k => k.mode === 'P25').map(k => [k.alg, k.cipher]));
export const kindOf = (id: string) => KEY_KINDS.find(k => k.id === id);
export const kidText = (k: KeyKind, kid: number) => kid < 0 ? 'any' : k.hexId ? kid.toString(16).toUpperCase() : String(kid);
/** A key's name in a list: what it is and its ID. The key itself is never in it. */
export function keyLabel(v: VoiceKey): string { const k = kindOf(v.kind); return !k ? '' : k.digits && k.max ? `${k.name} · key ID ${kidText(k, v.kid)}` : k.name; }

/** What was typed, as a key or as what is wrong with it. An empty key ID means any. */
export function parseKey(kind: string, kid: string, key: string): VoiceKey | { error: string } {
  const k = kindOf(kind); if (!k) return { error: 'Pick a kind of key.' };
  const v = key.replace(/[\s:-]/g, '').replace(/^0x/i, ''), id = kid.trim().replace(/^0x/i, '');
  if (!k.digits) { const n = Number(v); return /^\d+$/.test(v) && n >= 1 && n <= k.max ? { kind, kid: n, hex: '' } : { error: `${k.name}: the key is a number from 1 to ${k.max}.` }; }
  if (!/^[0-9a-f]*$/i.test(v) || v.length !== k.digits) return { error: `${k.name}: the key is ${k.digits} hex digits (0 to 9, A to F); this has ${v.length}.` };
  if (/^0+$/.test(v) && k.max) return { error: 'A key of all zeros is no key.' };
  if (!k.max) return { kind, kid: -1, hex: v.toUpperCase() };
  if (!id) return { kind, kid: -1, hex: v.toUpperCase() };
  const n = (k.hexId ? /^[0-9a-f]+$/i : /^\d+$/).test(id) ? parseInt(id, k.hexId ? 16 : 10) : NaN;
  if (!(n >= 0 && n <= k.max)) return { error: `${k.name}: the key ID goes from 0 to ${kidText(k, k.max)}${k.hexId ? ', in hex' : ''}.` };
  return { kind, kid: n, hex: v.toUpperCase() };
}
/** Stored keys read back: anything that would not have been accepted is dropped, and the last of two with one ID wins. */
export function cleanKeys(v: unknown): VoiceKey[] {
  const out = new Map<string, VoiceKey>();
  if (Array.isArray(v)) for (const x of v) {
    if (!x || typeof x !== 'object' || typeof x.kind !== 'string' || !Number.isInteger(x.kid) || typeof x.hex !== 'string') continue;
    const k = kindOf(x.kind); if (!k) continue;
    const p = parseKey(x.kind, x.kid < 0 ? '' : kidText(k, x.kid), k.digits ? x.hex : String(x.kid));
    if (!('error' in p)) out.set(`${p.kind}/${k.digits ? p.kid : ''}`, p);
  }
  return [...out.values()];
}
/** The key for a call, by system, algorithm and key ID: the one with that ID, else one typed for any ID. Numbers come as two octets. */
export function findKey(keys: readonly VoiceKey[], mode: KeyMode, alg: number, kid: number): Uint8Array | null {
  const k = KEY_KINDS.find(x => x.mode === mode && x.alg === alg); if (!k) return null;
  const mine = keys.filter(v => v.kind === k.id), v = k.digits ? mine.find(x => x.kid === kid) ?? mine.find(x => x.kid < 0) : mine[0];
  if (!v) return null;
  return k.digits ? Uint8Array.from(v.hex.match(/../g)!, x => parseInt(x, 16)) : Uint8Array.of(v.kid >> 8, v.kid & 255);
}
/** A copy of settings with every key taken out. */
export function redact<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !/^(keys|voiceKeys|tea1Key|nxdnKey|adpKey|desKey|desKid)$/.test(k))) as Partial<T>;
}
