/**
 * FORK: Horus Binary v3's payload: ASN.1 unaligned PER, written from horusdemodlib's HorusBinaryV3.asn1 (LGPL-2.1, Project
 * Horus) and X.691. A CRC-16 (little-endian) comes first, then the "Telemetry" sequence, then zeros up to 32, 48, 64, 96 or
 * 128 bytes. Strings are sent as places in their sorted alphabet (as asn1tools, which horusdemodlib uses, sends them).
 */
export interface HorusV3 {
  call: string; counter: number; /** Seconds since 00:00 UTC; null when the tracker has no time. */ secs: number | null;
  /** Null when the tracker has no position (it sends 0, 0). */ lat: number | null; lon: number | null; alt: number | null;
  speed?: number; sats?: number; /** m/s */ climb?: number; /** hPa */ pressure?: number; humidity?: number;
  /** °C: inside, outside, two of its own. */ temps: Partial<Record<'internal' | 'external' | 'custom1' | 'custom2', number>>;
  /** V */ volts: Partial<Record<'battery' | 'solar' | 'custom1' | 'custom2', number>>;
  counts: number[]; powerSave?: string; custom?: Uint8Array; sensors: { name: string; values: (number | string | boolean)[] }[];
}
const CALL = '-/0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', NAME = '-0123456789abcdefghijklmnopqrstuvwxyz',
  STR = ' +-./0123456789=ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
const POWER = ['not active', 'enabled', 'acquisition', 'tracking', 'optimised', 'inactive'];
export const V3_SIZES = [32, 48, 64, 96, 128];

/** Anything outside what the format allows throws: with the CRC, that is what keeps noise out. */
class Per {
  private at = 0;
  constructor(private readonly d: Uint8Array) {}
  bits(n: number): number {
    if (this.at + n > this.d.length * 8) throw new Error('short');
    let v = 0; for (let i = 0; i < n; i++, this.at++) v = v * 2 + ((this.d[this.at >> 3] >> (7 - (this.at & 7))) & 1);
    return v;
  }
  flag(): boolean { return this.bits(1) === 1; }
  int(lo: number, hi: number): number {
    let n = 0; while (2 ** n <= hi - lo) n++;
    const v = lo + this.bits(n); if (v > hi) throw new Error('range'); return v;
  }
  length(): number { if (!this.flag()) return this.bits(7); if (!this.flag()) return this.bits(14); throw new Error('fragments'); }
  text(alphabet: string, lo: number, hi: number): string {
    let w = 0; while (2 ** w < alphabet.length) w++;
    let s = ''; for (let n = this.int(lo, hi); n > 0; n--) { const c = alphabet[this.bits(w)]; if (c === undefined) throw new Error('letter'); s += c; }
    return s;
  }
  whole(): number { const n = this.length(); if (n < 1 || n > 8) throw new Error('integer'); const v = this.bits(8 * n); return v >= 2 ** (8 * n - 1) ? v - 2 ** (8 * n) : v; }
  octets(n: number): Uint8Array { return Uint8Array.from({ length: n }, () => this.bits(8)); }
  /** X.690 8.5: binary (base 2, 8 or 16), decimal text, or a special value. */
  real(): number {
    const b = this.octets(this.length()); if (!b.length) return 0;
    if (!(b[0] & 0x80)) { if (b[0] & 0x40) return [Infinity, -Infinity, NaN, -0][b[0] & 3]; return Number(String.fromCharCode(...b.subarray(1)).trim().replace(',', '.')); }
    const long = (b[0] & 3) === 3, n = long ? b[1] : (b[0] & 3) + 1, from = long ? 2 : 1;
    let e = 0; for (let i = 0; i < n; i++) e = e * 256 + (b[from + i] ?? 0); if ((b[from] ?? 0) & 0x80) e -= 256 ** n;
    let m = 0; for (let i = from + n; i < b.length; i++) m = m * 256 + b[i];
    return (b[0] & 0x40 ? -1 : 1) * m * 2 ** (e * [1, 3, 4, 1][(b[0] >> 4) & 3] + ((b[0] >> 2) & 3));
  }
}

/** The payload after its CRC → the telemetry, or null when it is not one. */
export function parseV3(d: Uint8Array): HorusV3 | null {
  try {
    const r = new Per(d); r.flag();                      // whether later fields ("via") follow: they come last, and nothing here needs them
    const has = Array.from({ length: 11 }, () => r.flag());
    const four = <K extends string>(names: readonly K[], lo: number, hi: number, per: number) => {
      const on = names.map(() => r.flag()), o: Partial<Record<K, number>> = {}; names.forEach((k, i) => { if (on[i]) o[k] = r.int(lo, hi) / per; }); return o;
    };
    const h: HorusV3 = { call: r.text(CALL, 1, 15), counter: r.int(0, 65535), secs: r.int(-1, 86400), lat: r.int(-9_000_000, 9_000_000) / 1e5, lon: r.int(-18_000_000, 18_000_000) / 1e5, alt: r.int(-1000, 50_000), temps: {}, volts: {}, counts: [], sensors: [] };
    if (h.secs === -1) h.secs = null;
    if (!h.lat && !h.lon) h.lat = h.lon = null;
    if (h.alt === -1000) h.alt = null;
    if (has[0]) for (let n = r.int(1, 4); n > 0; n--) {
      const named = r.flag(), filled = r.flag(), s: HorusV3['sensors'][number] = { name: named ? r.text(NAME, 1, 20) : '', values: [] };
      if (filled) switch (r.bits(2)) {
        case 0: s.values = [r.text(STR, 0, 255)]; break;
        case 1: s.values = Array.from({ length: r.int(1, 4) }, () => r.whole()); break;
        case 2: s.values = Array.from({ length: r.int(1, 4) }, () => r.real()); break;
        default: s.values = Array.from({ length: 8 }, () => r.flag());
      }
      h.sensors.push(s);
    }
    if (has[1]) h.speed = r.int(0, 512);
    if (has[2]) h.sats = r.int(0, 31);
    if (has[3]) h.climb = r.int(-32767, 32767) / 100;
    if (has[4]) h.pressure = r.int(0, 12_000) / 10;
    if (has[5]) h.temps = four(['internal', 'external', 'custom1', 'custom2'], -1023, 1023, 10);
    if (has[6]) h.humidity = r.int(0, 100);
    if (has[7]) h.volts = four(['battery', 'solar', 'custom1', 'custom2'], 0, 16_383, 1000);
    if (has[8]) h.counts = Array.from({ length: r.int(1, 8) }, () => r.whole());
    if (has[9]) h.powerSave = POWER[r.int(0, 5)];
    if (has[10]) h.custom = r.octets(r.int(0, 255));
    return h;
  } catch { return null; }
}

const num = (v: number) => String(Math.round(v * 1e4) / 1e4);
/** What a v3 packet says beyond the place and the time, in words. */
export function v3Text(h: HorusV3): string {
  const out: string[] = [];
  if (h.speed !== undefined) out.push(`${h.speed} km/h`);
  if (h.climb !== undefined) out.push(`${h.climb >= 0 ? 'up' : 'down'} ${num(Math.abs(h.climb))} m/s`);
  if (h.sats !== undefined) out.push(`${h.sats} sats`);
  const t = h.temps, v = h.volts;
  if (t.internal !== undefined) out.push(`inside ${t.internal} °C`);
  if (t.external !== undefined) out.push(`outside ${t.external} °C`);
  if (t.custom1 !== undefined) out.push(`temp 1 ${t.custom1} °C`);
  if (t.custom2 !== undefined) out.push(`temp 2 ${t.custom2} °C`);
  if (h.humidity !== undefined) out.push(`${h.humidity} % RH`);
  if (h.pressure !== undefined) out.push(`${h.pressure} hPa`);
  if (v.battery !== undefined) out.push(`batt ${v.battery} V`);
  if (v.solar !== undefined) out.push(`solar ${v.solar} V`);
  if (v.custom1 !== undefined) out.push(`volts 1 ${v.custom1} V`);
  if (v.custom2 !== undefined) out.push(`volts 2 ${v.custom2} V`);
  if (h.counts.length) out.push(`counts ${h.counts.join(' ')}`);
  h.sensors.forEach((s, i) => { if (s.values.length) out.push(`${s.name || `sensor ${i + 1}`} ${typeof s.values[0] === 'boolean' ? s.values.map(x => x ? 1 : 0).join('') : s.values.map(x => typeof x === 'number' ? num(x) : x).join(' ')}`); });
  if (h.powerSave) out.push(`GPS ${h.powerSave}`);
  if (h.custom?.length) out.push(`data ${Array.from(h.custom, x => x.toString(16).padStart(2, '0')).join('')}`);
  return out.join(' · ');
}
