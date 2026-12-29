/**
 * FORK: RadioFoundry's codeplug for the DM-32, written from its layout documents and Codeplug Editor (MIT, The RadioFoundry
 * Authors; the D-STAR and M17 channels after lyra XE1POC's modules there, the M17 one GPL-3.0-or-later). An FM or DMR
 * channel is a plain record. Any other kind is a tag in the settings area, tied to the channel by a check of its name,
 * over a receive-only DMR stand-in that keeps firmware without that mode from transmitting. Bytes and records this page
 * does not know, the radio's keys among them, are kept as they are and never shown.
 */
import { crc32, freqAt, le32, putFreq, put16, u16, u32 } from './bytes.js';
import type { Codeplug } from './cps.js';
import { DMR, FM, toneOf, toneWord, type CallType, type Channel, type Contact, type Mode, type Plug, type Setting, type Val } from './plug.js';

const CHANNELS = 1024, CH = 56, CONTACTS = 0xa7620, COUNTS = 0xad620, LISTS = 0xad6a0, ZONES = 0x8030, ZMAP = 0x8010, KV = 0xe000, KVN = 0x1000, GENERAL = 0xe0, LAST = 0x6000;
const bank = (i: number): number => i < 128 ? 0x3780 : 0x9b1b0 + ((i >> 7) - 1) * 0x1c10, recAt = (i: number): number => bank(i) + 16 + (i & 127) * CH;
const name = (b: Uint8Array, o: number, n: number): string => { let s = ''; for (let i = 0; i < n; i++) { const c = b[o + i]; if (!c || c === 0xff) break; s += String.fromCharCode(c); } return s; };
const putName = (b: Uint8Array, o: number, n: number, s: string): void => { b.fill(0xff, o, o + n); for (let i = 0; i < n && i < s.length; i++) { const c = s.charCodeAt(i); b[o + i] = c < 0x100 && c !== 0xff ? c : 0x3f; } };
const bcdId = (b: Uint8Array, o: number): number => { const s = [0, 1, 2, 3].map(i => b[o + i].toString(16).padStart(2, '0')).join(''); return /^\d+$/.test(s) && Number(s) <= 0xffffff ? Number(s) : 0; };
const putBcdId = (b: Uint8Array, o: number, id: number): void => { const s = String(id).padStart(8, '0'); for (let i = 0; i < 4; i++) b[o + i] = parseInt(s.slice(2 * i, 2 * i + 2), 16); };

// ---- the settings area: keyed records with a CRC
type Kv = Map<number, Uint8Array>;
interface Area { state: 'valid' | 'empty' | 'bad' | 'newer'; kv: Kv }
function area(b: Uint8Array): Area {
  const s = b.subarray(KV, KV + KVN), no = (state: Area['state']): Area => ({ state, kv: new Map() });
  if (name(s, 0, 4) !== 'RFKV') return no(s.every(x => x === 0xff) ? 'empty' : 'bad'); if (s[4] !== 1) return no(s[4] > 1 ? 'newer' : 'bad');
  const n = u16(s, 6), d = s.subarray(s[5], s[5] + n), kv: Kv = new Map(); if (s[5] < 16 || s[5] + n > KVN || crc32(d) !== u32(s, 8)) return no('bad');
  for (let o = 0; o < n;) { if (o + 4 > n) return no('bad'); const k = u16(d, o), l = u16(d, o + 2); if (o + 4 + l > n) return no('bad'); if (!kv.has(k)) kv.set(k, d.slice(o + 4, o + 4 + l)); o += 4 + l; }
  return { state: 'valid', kv };
}
function putArea(b: Uint8Array, kv: Kv, had: Area): void {
  const s = b.subarray(KV, KV + KVN), hdr = had.state === 'valid' ? s[5] : 16, keep = had.state === 'valid' ? s.slice(12, hdr) : new Uint8Array(hdr - 12); let o = hdr;
  if (hdr + [...kv.values()].reduce((n, v) => n + 4 + v.length, 0) > KVN) throw new Error('The radio\u2019s settings area is full. Take out a few P25, NXDN, Fusion, M17 or D-STAR channels.');
  s.fill(0xff); for (const [k, v] of kv) { put16(s, o, k); put16(s, o + 2, v.length); s.set(v, o + 4); o += 4 + v.length; }
  s.set([0x52, 0x46, 0x4b, 0x56, 1, hdr]); put16(s, 6, o - hdr); s.set(le32(crc32(s.subarray(hdr, o))), 8); s.set(keep, 12);
}
const same = (a: Uint8Array | undefined, b: Uint8Array): boolean => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

// ---- channel kinds
type P = Record<string, Val>;
interface Kind extends Mode { kind: number; feature: string; read: (b: Uint8Array) => P; write: (p: P, b: Uint8Array) => Uint8Array; own?: (b: Uint8Array) => string }
const at = (b: Uint8Array, i: number): number => b[i] ?? 0, w16 = (b: Uint8Array, i: number): number => i + 1 < b.length ? u16(b, i) : 0;
const grow = (b: Uint8Array, n: number): Uint8Array => { const o = new Uint8Array(Math.max(n, b.length)); o.set(b); return o; };
const call = (b: Uint8Array, o: number, n: number): string => { let s = ''; for (let i = 0; i < n; i++) { const c = at(b, o + i); s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ' '; } return s.trimEnd(); };
const putCall = (b: Uint8Array, o: number, n: number, s: string): void => { const t = s.toUpperCase(); for (let i = 0; i < n; i++) b[o + i] = i < t.length ? t.charCodeAt(i) : 0x20; };
const num = (p: P, k: string): number => Number(p[k]), KEYED = 'Encrypted with a key in the radio; the key stays as it is.';
const NAC = 0x293, ANY = 0xf7e, REPEAT = 0xf7f, nac = (v: number, d: number): number => v & 0x8000 && !(v & 0x7000) ? v & 0xfff : d, heard = [[0, 'every call'], [1, 'only my contact and calls to me']] as [number, string][];
const listen = (id: string, label: string, kind: number, feature: string): Kind => ({ id, label, kind, feature, listen: true, fields: [], fresh: {}, read: () => ({}), write: (_p, b) => b });
const KINDS: Kind[] = [
  { id: 'p25', label: 'P25', kind: 2, feature: 'P25', contact: true, list: true, fresh: { squelch: 0, rxNac: NAC, txNac: NAC },
    fields: [{ key: 'rxNac', label: 'RX NAC', kind: 'hex', min: 0, max: 0xfff, help: 'F7E hears every NAC' }, { key: 'txNac', label: 'TX NAC', kind: 'hex', min: 0, max: 0xfff }, { key: 'squelch', label: 'Hears', kind: 'pick', pick: heard }],
    check: p => p.txNac === ANY || p.txNac === REPEAT ? 'the TX NAC has to be one NAC, not F7E or F7F' : p.rxNac === REPEAT ? 'the RX NAC can\u2019t be F7F' : '',
    read: b => { const r = nac(w16(b, 1), NAC), rxNac = r === REPEAT ? NAC : r, d = rxNac === ANY ? NAC : rxNac, t = nac(w16(b, 3), d); return { squelch: (at(b, 0) & 3) === 1 ? 1 : 0, rxNac, txNac: t === ANY || t === REPEAT ? d : t }; },
    write: (p, b) => { const o = grow(b, 8), rx = num(p, 'rxNac'), tx = num(p, 'txNac'); o[0] = (o[0] & ~3) | num(p, 'squelch'); put16(o, 1, rx === NAC ? 0 : 0x8000 | rx); put16(o, 3, tx === (rx === ANY ? NAC : rx) ? 0 : 0x8000 | tx); return o; }, own: b => at(b, 5) & 1 ? KEYED : '' },
  { id: 'nxdn', label: 'NXDN', kind: 4, feature: 'NXDN', contact: true, fresh: { rate: 9600, rxRan: 0, txRan: 1, squelch: 0 },
    fields: [{ key: 'rate', label: 'Rate', kind: 'pick', pick: [[9600, '9600 (12.5 kHz)'], [4800, '4800 (6.25 kHz)']] }, { key: 'rxRan', label: 'RX RAN', kind: 'int', min: 0, max: 63, help: '0 hears every RAN' }, { key: 'txRan', label: 'TX RAN', kind: 'int', min: 0, max: 63 }, { key: 'squelch', label: 'Hears', kind: 'pick', pick: heard }],
    read: b => { const r = at(b, 1) > 63 ? 0 : at(b, 1), t = at(b, 2); return { rate: at(b, 0) & 4 ? 4800 : 9600, rxRan: r, txRan: (t & 0xc0) === 0x80 ? t & 63 : r || 1, squelch: (at(b, 0) & 3) === 1 ? 1 : 0 }; },
    write: (p, b) => { const o = grow(b, 5), r = num(p, 'rxRan'), t = num(p, 'txRan'); o[0] = (o[0] & ~7) | num(p, 'squelch') | (p.rate === 4800 ? 4 : 0); o[1] = r; o[2] = t === (r || 1) ? 0 : 0x80 | t; return o; }, own: b => at(b, 3) & 1 ? KEYED : '' },
  { id: 'ysf', label: 'Fusion', kind: 6, feature: 'YSF', fresh: { data: 2, narrow: false, rxDgid: 0, txDgid: 0, dest: 'ALL' },
    fields: [{ key: 'data', label: 'Voice', kind: 'pick', pick: [[2, 'DN (narrow)'], [3, 'VW (wide)'], [0, 'V/D mode 1'], [1, 'data only']] }, { key: 'narrow', label: 'Narrow deviation', kind: 'yes' }, { key: 'rxDgid', label: 'RX DG-ID', kind: 'int', min: 0, max: 127, help: '0 hears every DG-ID' }, { key: 'txDgid', label: 'TX DG-ID', kind: 'int', min: 0, max: 127 }, { key: 'dest', label: 'Calls', kind: 'text', max: 10, help: 'ALL, or a callsign' }],
    read: b => { const r = at(b, 1) > 127 ? 0 : at(b, 1), t = at(b, 2); return { data: at(b, 0) & 3, narrow: (at(b, 0) & 12) === 12, rxDgid: r, txDgid: t & 0x80 ? t & 127 : r, dest: call(b, 3, 10) || 'ALL' }; },
    write: (p, b) => { const o = grow(b, 13), r = num(p, 'rxDgid'), t = num(p, 'txDgid'); o[0] = (o[0] & ~15) | num(p, 'data') | (p.narrow ? 12 : 0); o[1] = r; o[2] = t === r ? 0 : 0x80 | t; putCall(o, 3, 10, String(p.dest).trim() || 'ALL'); return o; } },
  { id: 'm17', label: 'M17', kind: 7, feature: 'M17', fresh: { can: 0, dest: 'ALL' },
    fields: [{ key: 'can', label: 'CAN', kind: 'int', min: 0, max: 15 }, { key: 'dest', label: 'Calls', kind: 'text', max: 9, help: 'ALL, a callsign or a reflector' }], check: p => /^[A-Za-z0-9\-/. ]*$/.test(String(p.dest)) ? '' : 'an M17 address has only letters, digits, -, / and .',
    read: b => ({ can: at(b, 0) & 15, dest: call(b, 1, 9) || 'ALL' }), write: (p, b) => { const o = grow(b, 10); o[0] = (o[0] & ~15) | num(p, 'can'); putCall(o, 1, 9, String(p.dest).trim() || 'ALL'); return o; } },
  { id: 'dstar', label: 'D-STAR', kind: 9, feature: 'DSTAR', fresh: { ur: '', rpt1: '', rpt2: '' },
    fields: [{ key: 'ur', label: 'URCALL', kind: 'text', max: 8, help: 'empty sends CQCQCQ' }, { key: 'rpt1', label: 'RPT1', kind: 'text', max: 8, help: 'repeater and module, W0ABC  B' }, { key: 'rpt2', label: 'RPT2', kind: 'text', max: 8, help: 'gateway, W0ABC  G' }],
    check: p => !String(p.rpt1).trim() !== !String(p.rpt2).trim() ? 'RPT1 and RPT2 go together: fill in both, or neither' : ['rpt1', 'rpt2'].some(k => String(p[k]).trim() && !/^[A-Z0-9]+ *[A-Z]$/i.test(rpt(String(p[k])))) ? 'a repeater is a callsign with its module letter last, like W0ABC  B' : /^[A-Za-z0-9/ ]*$/.test(String(p.ur)) ? '' : 'URCALL has only letters, digits and /',
    read: b => ({ ur: call(b, 0, 8), rpt1: call(b, 8, 8), rpt2: call(b, 16, 8) }), write: (p, b) => { const v = [String(p.ur), rpt(String(p.rpt1)), rpt(String(p.rpt2))]; if (!b.length && !v.some(s => s.trim())) return b; const o = grow(b, 24); v.forEach((s, i) => putCall(o, 8 * i, 8, s)); return o; } },
  listen('am', 'AM', 5, 'AM_RX'), listen('auto', 'Automatic', 11, 'AUTO_DIGITAL'),
];
/** A repeater's callsign with its module letter in the eighth place. */
const rpt = (s: string): string => s.trim().replace(/^([A-Za-z0-9]{1,6}) +([A-Za-z])$/, (_, a: string, m: string) => a.padEnd(7) + m);
const OTHER: Record<number, string> = { 1: 'DMR trunking', 3: 'P25 trunking', 8: 'NXDN with a scrambler key', 10: 'dPMR' };
/** The check that ties a tag to its channel: FNV-1a of the 16 name bytes, folded to 16 bits. */
function nameCheck(b: Uint8Array): number { let h = 0x811c9dc5, end = false; for (let i = 0; i < 16; i++) { end ||= !b[i] || b[i] === 0xff; h = Math.imul(h ^ (end ? 0 : b[i]), 0x01000193) >>> 0; } return (h ^ (h >>> 16)) & 0xffff; }
const tagOf = (kv: Kv, i: number, r: Uint8Array): Uint8Array | null => { const t = kv.get(0x400 + i); return t && t.length >= 5 && t[0] && t[0] !== 0xff && u16(t, 2) === nameCheck(r) && !(t[4] & 4 && t.length < 9) && (t[4] & 2 || r[0x18] === 1 && r[0x33] & 4) ? t : null; };
const params = (t: Uint8Array): number => t[4] & 4 ? 9 : 5;
const PRIV = 0x5aa4, privacy = (r: Uint8Array): number => { const m = u16(r, 0x34); return m === 0x5aaa ? 5 : m > PRIV && m <= PRIV + 5 ? m - PRIV : 0; };

// ---- settings
interface Row extends Setting { kv?: number; size?: number; from?: (g: Uint8Array) => Val; to?: (g: Uint8Array, v: Val) => void; needs?: string }
const own = -1, asRadio: [number, string] = [own, 'as set in the radio'];
const tone = (key: string, kv: number, label: string): Row => ({ group: 'SOUND', key, label, kind: 'pick', pick: [asRadio, [1, 'on'], [0, 'off']], kv, size: 1 });
const word = (group: string, key: string, label: string, max: number, o: number): Row => ({ group, key, label, kind: 'text', max, from: b => name(b, o, max), to: (b, v) => putName(b, o, max, String(v)) });
const byte = (group: string, key: string, label: string, o: number, max: number): Row => ({ group, key, label, kind: 'int', min: 0, max, from: b => b[o] === 0xff ? 0 : b[o], to: (b, v) => { b[o] = Number(v); } });
const ROWS: Row[] = [
  word('RADIO', 'name', 'Name of the radio', 8, GENERAL), { group: 'RADIO', key: 'id', label: 'Radio ID (DMR)', kind: 'int', min: 0, max: 0xffffff, from: b => bcdId(b, GENERAL + 8), to: (b, v) => { if (v) putBcdId(b, GENERAL + 8, Number(v)); else b.fill(0xff, GENERAL + 8, GENERAL + 12); } },
  word('RADIO', 'boot1', 'Start screen, first line', 16, 0x7540), word('RADIO', 'boot2', 'Start screen, second line', 16, 0x7550),
  { group: 'RADIO', key: 'splash', label: 'Start screen stays for (seconds)', kind: 'pick', pick: [asRadio, ...Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)] as [number, string])], kv: 13, size: 1 }, { group: 'RADIO', key: 'noClock', label: 'Clock', kind: 'pick', pick: [asRadio, [0, 'shown'], [1, 'hidden']], kv: 14, size: 1 },
  tone('callEnd', 3, 'Call end tone'), tone('timeoutTone', 4, 'Tone before the transmit time-out'), tone('batteryTone', 5, 'Low battery tone'), tone('denyTone', 6, 'Tone when transmitting is refused'),
  { group: 'TALKING', key: 'busy', label: 'Busy lock on FM', kind: 'pick', pick: [asRadio, [1, 'on'], [0, 'off']], kv: 15, size: 1 }, { group: 'TALKING', key: 'timeoutLock', label: 'Lock after a transmit time-out', kind: 'pick', pick: [asRadio, [1, 'on'], [0, 'off']], kv: 16, size: 1 },
  byte('TALKING', 'groupHang', 'Reply window after a group call (steps of 0.5 s)', GENERAL + 0x18, 60), byte('TALKING', 'privateHang', 'Reply window after a private call (steps of 0.5 s)', GENERAL + 0x19, 60),
  { group: 'YOUR IDENTITY', key: 'p25.unit', label: 'P25 unit ID (0: the radio ID)', kind: 'int', min: 0, max: 0xfffffe, kv: 0xa02, size: 4, needs: 'P25' }, { group: 'YOUR IDENTITY', key: 'nxdn.unit', label: 'NXDN unit ID (0: the radio ID)', kind: 'int', min: 0, max: 65519, kv: 0xa04, size: 2, needs: 'NXDN' },
  { group: 'YOUR IDENTITY', key: 'ysf.call', label: 'Fusion callsign', kind: 'text', max: 10, kv: 0xa06, size: 30, needs: 'YSF' }, { group: 'YOUR IDENTITY', key: 'm17.call', label: 'M17 callsign (empty: the radio\u2019s name)', kind: 'text', max: 9, kv: 0xa07, size: 9, needs: 'M17' },
];
const kvRead = (r: Row, v: Uint8Array | undefined): Val => { if (r.kind === 'text') return v ? call(v, 0, r.max!) : ''; if (!v || !v.length) return r.kind === 'pick' ? own : 0; let n = 0; for (let i = 0; i < Math.min(4, v.length); i++) n += v[i] * 256 ** i; return r.kind === 'pick' ? r.pick!.some(([x]) => x === n) ? n : own : n <= r.max! ? n : 0; };
function kvWrite(kv: Kv, r: Row, v: Val): void {
  if (r.kind === 'text') { const o = grow(kv.get(r.kv!) ?? new Uint8Array(r.size!).fill(0x20), r.size!); putCall(o, 0, r.max!, String(v).trim()); if (o.every(x => x === 0x20 || !x)) kv.delete(r.kv!); else kv.set(r.kv!, o); return; }
  if (r.kind === 'pick' ? v === own : !v) { kv.delete(r.kv!); return; } kv.set(r.kv!, Uint8Array.from({ length: r.size! }, (_, i) => Math.floor(Number(v) / 256 ** i) & 255));
}

const CALLS: CallType[] = ['group', 'private', 'all'];
const contactAt = (b: Uint8Array, i: number): Uint8Array => b.subarray(CONTACTS + 24 * i, CONTACTS + 24 * i + 24);
const readContact = (r: Uint8Array, i: number): Contact | null => { if (r[0] === 0xff || r[0x14] > 2) return null; const type = CALLS[r[0x14]], dmr = type === 'all' ? 0xffffff : bcdId(r, 0x10); return dmr ? { id: i + 1, name: name(r, 0, 16), dmr, type } : null; };
const used = (b: Uint8Array, i: number): boolean => !!(b[bank(i) + ((i & 127) >> 3)] & (1 << (i & 7)));
const perZone = (b: Uint8Array): number => b[0x806f] <= 4 ? 80 : 16;

function readChannel(b: Uint8Array, kv: Kv, i: number): Channel | null {
  const r = b.subarray(recAt(i), recAt(i) + CH), rx = freqAt(r, 0x10), tx = freqAt(r, 0x14); if (rx === null || tx === null) return null;
  const t = tagOf(kv, i, r), k = t && KINDS.find(x => x.kind === t[0]), dmr = r[0x18] === 1, priv = dmr && !t ? privacy(r) : 0, body = t ? t.subarray(params(t)) : null, plain = !t && !dmr;
  return {
    id: i + 1, name: name(r, 0, 16), rx, tx, mode: k ? k.id : t ? `kind${t[0]}` : dmr ? 'dmr' : 'fm', power: r[0x19], wide: plain && !!(r[0x33] & 2), rxTone: plain ? toneOf(u16(r, 0x20)) : '', txTone: plain ? toneOf(u16(r, 0x22)) : '', squelch: r[0x37] <= 22 ? r[0x37] : 10,
    cc: dmr && !t ? r[0x2c] & 15 : 1, slot: dmr && !t && r[0x31] & 0x40 ? 2 : 1, contact: u16(r, 0x2e), list: r[0x2b], rxOnly: t ? !(t[4] & 1) : !!(r[0x33] & 4) && u16(r, 0x34) !== 0x5aaa,
    params: k ? k.read(body!) : {}, fixed: !!t && !k, note: t && !k ? `${OTHER[t[0]] ?? 'A mode this page does not know'}: kept as the radio has it.` : k?.own?.(body!) || (priv && priv !== 4 ? KEYED : ''),
  };
}
const readList = (b: Uint8Array, i: number): { name: string; at: number[] } | null => { const n = b[COUNTS + i]; if (!n || n === 0xff) return null; const r = b.subarray(LISTS + 80 * i, LISTS + 80 * i + 80), o: number[] = []; for (let k = 0; k < Math.min(32, n - 1); k++) { const c = u16(r, 16 + 2 * k); if (!c || c > 1024) break; o.push(c); } return { name: name(r, 0, 16), at: o }; };
const readZone = (b: Uint8Array, i: number): { name: string; channels: number[] } | null => {
  const per = perZone(b), n = 16 + 2 * per, r = b.subarray(ZONES + n * i, ZONES + n * i + n); if (!(b[ZMAP + (i >> 3)] & (1 << (i & 7))) || !r[0] || r[0] === 0xff) return null;
  const channels: number[] = []; for (let k = 0; k < per; k++) { const c = u16(r, 16 + 2 * k); if (!c) break; channels.push(c); } return { name: name(r, 0, 16), channels };
};
const all = <T>(n: number, f: (i: number) => T | null): T[] => { const o: T[] = []; for (let i = 0; i < n; i++) { const v = f(i); if (v !== null) o.push(v); } return o; };

export function decodeOpen(c: Codeplug, features: readonly string[]): Plug {
  const b = c.bytes, a = area(b), channels = all(CHANNELS, i => used(b, i) ? readChannel(b, a.kv, i) : null), contacts = all(1024, i => readContact(contactAt(b, i), i)), has = new Set(channels.map(x => x.mode));
  for (const x of channels) { if (!contacts.some(k => k.id === x.contact)) x.contact = 0; }
  const lists = all(76, i => { const l = readList(b, i); return l && { id: i + 1, name: l.name, ids: l.at.map(k => contacts.find(x => x.id === k)?.dmr ?? 0).filter(Boolean) }; }); for (const x of channels) if (!lists.some(l => l.id === x.list)) x.list = 0;
  const rows = ROWS.filter(r => (!r.needs || features.includes(r.needs)) && (r.kv === undefined || a.state !== 'newer')), settings: Record<string, Val> = {}; for (const r of rows) settings[r.key] = r.kv === undefined ? r.from!(b) : kvRead(r, a.kv.get(r.kv));
  const strip = ({ id, label, fm, dmr, contact, list, listen: l, fields, fresh, check }: Kind): Mode => ({ id, label, fm, dmr, contact, list, listen: l, fields, fresh, check });
  return {
    channels, contacts, lists, settings, zones: all(68, i => readZone(b, i)).map(z => ({ ...z, channels: z.channels.filter(n => channels.some(x => x.id === n)) })),
    caps: { firmware: 'open', modes: [FM, DMR, ...KINDS.filter(k => features.includes(k.feature) && a.state !== 'newer' || has.has(k.id)).map(strip)], powers: [[0, 'As set in the radio'], [1, 'Lowest'], [3, 'Low'], [6, 'Mid'], [9, 'High'], [10, 'Highest']], squelch: 22, rxOnly: true, settings: rows, listsNeedContacts: true, len: { channel: 16, zone: 16, contact: 16, list: 16 }, max: { channels: CHANNELS, zones: 68, zoneChannels: 80, contacts: 1024, lists: 76, listIds: 32 } },
  };
}

/** [p] over the codeplug it was read from: the bytes to write. Nothing that was not edited changes. */
export function encodeOpen(c: Codeplug, p: Plug, features: readonly string[]): Codeplug {
  const out = { ...c, bytes: c.bytes.slice() }, b = out.bytes, was = decodeOpen(c, features), a = area(b), kv: Kv = new Map(a.kv), json = JSON.stringify;
  const contacts = new Map(p.contacts.map(x => [x.id, x]));
  for (let i = 0; i < 1024; i++) {
    const r = contactAt(b, i), had = was.contacts.find(x => x.id === i + 1), now = contacts.get(i + 1); if (!now) { if (had) r.fill(0xff); continue; } if (json(now) === json(had)) continue;
    putName(r, 0, 16, now.name); putBcdIdOr(r, now); r[0x14] = CALLS.indexOf(now.type); if (!had) { r[0x15] = r[0x16] = 0; r[0x17] = 1; }
  }
  const lists = new Map(p.lists.map(l => [l.id, l]));
  for (let i = 0; i < 76; i++) {
    const had = readList(b, i), now = lists.get(i + 1), before = was.lists.find(l => l.id === i + 1); if (!now) { if (had) b[COUNTS + i] = 0; continue; }
    const names = p.contacts.length === was.contacts.length && json(p.contacts) === json(was.contacts); if (names && json(now) === json(before)) continue;
    const ids = now.ids.map(g => p.contacts.find(x => x.type === 'group' && x.dmr === g) ?? p.contacts.find(x => x.dmr === g)).filter((x): x is Contact => !!x).map(x => x.id).slice(0, 32);
    if (had && had.name === now.name && json(had.at) === json(ids)) continue;
    const r = b.subarray(LISTS + 80 * i, LISTS + 80 * i + 80); r.fill(0); putName(r, 0, 16, now.name); ids.forEach((n, k) => put16(r, 16 + 2 * k, n)); b[COUNTS + i] = ids.length + 1;
  }
  const channels = new Map(p.channels.map(x => [x.id, x]));
  for (let i = 0; i < CHANNELS; i++) {
    const now = channels.get(i + 1), had = was.channels.find(x => x.id === i + 1), bit = 1 << (i & 7), m = bank(i) + ((i & 127) >> 3), r = b.subarray(recAt(i), recAt(i) + CH);
    if (!now) { if (had) { b[m] &= ~bit; kv.delete(0x400 + i); kv.delete(0xb00 + i); } continue; }
    if (json(now) === json(had)) continue;
    const old = had ? tagOf(a.kv, i, r) : null, chg = (k: keyof Channel): boolean => !had || had[k] !== now[k], kind = KINDS.find(k => k.id === now.mode), turn = chg('mode');
    if (!had) { r.fill(0); r.fill(0xff, 0, 16); put16(r, 0x20, 0xffff); put16(r, 0x22, 0xffff); r[0x28] = 0x16; b[m] |= bit; kv.delete(0x400 + i); kv.delete(0xb00 + i); }
    if (chg('name')) putName(r, 0, 16, now.name);
    if (!now.fixed) {
      if (chg('rx')) putFreq(r, 0x10, now.rx); if (chg('tx')) putFreq(r, 0x14, now.tx); if (chg('power')) r[0x19] = now.power; if (chg('contact')) put16(r, 0x2e, now.contact); if (chg('list')) r[0x2b] = now.list;
      if (turn && r[0x18] === 1 && privacy(r)) r.fill(0, 0x34, 0x37);   // another mode never inherits a key
      r[0x18] = now.mode === 'fm' ? 0 : 1;
      if (now.mode === 'fm') { if (turn || chg('wide')) r[0x33] = (r[0x33] & ~2) | (now.wide ? 2 : 0); if (turn || chg('rxTone')) put16(r, 0x20, toneWord(now.rxTone)); if (turn || chg('txTone')) put16(r, 0x22, toneWord(now.txTone)); if (chg('squelch')) r[0x37] = now.squelch; }
      if (now.mode === 'dmr') { if (turn || chg('cc')) r[0x2c] = (r[0x2c] & 0xf0) | now.cc; if (turn || chg('slot')) r[0x31] = (r[0x31] & ~0x40) | (now.slot === 2 ? 0x40 : 0); }
      const aes128 = now.mode === 'dmr' && privacy(r) === 5; if (aes128 && chg('rxOnly')) put16(r, 0x34, now.rxOnly ? PRIV + 5 : 0x5aaa);   // this one's record always reads receive only to firmware that can't do it
      if (!(old && old[4] & 2 && !turn)) r[0x33] = (r[0x33] & ~4) | (now.rxOnly || kind || aes128 ? 4 : 0);
    }
    if (kind || now.fixed) {
      const keep = old && (now.fixed || old[0] === kind!.kind) ? old : null, head = keep ? keep.slice(0, params(keep)) : Uint8Array.of(kind!.kind, 0xff, 0, 0, 0), body: Uint8Array = keep ? keep.slice(params(keep)) : new Uint8Array(0);
      put16(head, 2, nameCheck(r)); let t: Uint8Array = body; if (kind && !now.fixed) { head[4] = (head[4] & ~1) | (now.rxOnly || kind.listen ? 0 : 1); if (!keep || json(kind.read(body)) !== json(ordered(kind, now.params))) t = kind.write(now.params, body); }
      const v = new Uint8Array(head.length + t.length); v.set(head); v.set(t, head.length); if (!same(kv.get(0x400 + i), v)) kv.set(0x400 + i, v);
    } else if (turn) kv.delete(0x400 + i);
  }
  const zs = p.zones.map(z => ({ name: z.name, channels: z.channels.filter(n => channels.has(n)).slice(0, 80) }));
  if (json(zs) !== json(was.zones)) {
    if (perZone(b) !== 80) { b.fill(0, ZONES, ZONES + 68 * 0xb0); } const tidy = perZone(c.bytes) === 80;
    zs.forEach((z, i) => { const r = b.subarray(ZONES + 0xb0 * i, ZONES + 0xb0 * (i + 1)); if (tidy && json(readZone(b, i)) === json(z)) return; r.fill(0); putName(r, 0, 16, z.name); z.channels.forEach((n, k) => put16(r, 16 + 2 * k, n)); });
    for (let i = 0; i < 68; i++) { const bit = 1 << (i & 7), m = ZMAP + (i >> 3); b[m] = i < zs.length ? b[m] | bit : b[m] & ~bit; }
    if (name(b, LAST, 4) === 'LUCZ') zs.forEach((z, i) => { if (b[LAST + 4 + i] >= z.channels.length) b[LAST + 4 + i] = 0; });   // the channel each zone was left on has to be one it has
  }
  if (name(b, LAST, 4) === 'LUCZ' && !channels.has(u16(b, LAST + 72) + 1)) put16(b, LAST + 72, 0);
  for (const r of was.caps.settings as Row[]) { const v = p.settings[r.key]; if (v === undefined || v === was.settings[r.key]) continue; if (r.kv === undefined) r.to!(b, v); else kvWrite(kv, r, v); }
  if (kv.size !== a.kv.size || [...kv].some(([k, v]) => a.kv.get(k) !== v)) { if (a.state === 'newer') throw new Error('This radio\u2019s settings area is of a newer kind than this page knows, so its digital channels can\u2019t be changed here.'); putArea(b, kv, a); }
  return out;
}
const ordered = (k: Kind, p: P): P => { const o: P = {}; for (const key of Object.keys(k.read(new Uint8Array(0)))) o[key] = p[key]; return o; };
function putBcdIdOr(r: Uint8Array, c: Contact): void { putBcdId(r, 0x10, c.type === 'all' ? 0xffffff : c.dmr); }
