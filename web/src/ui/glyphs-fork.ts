/**
 * FORK: line-art glyphs for the fork's apps (glyphs.ts falls back to these before its generic dot), same 100×100 box,
 * same stroke. Each says what the app listens to at a glance.
 */
function arc(cx: number, cy: number, r: number, a0: number, a1: number, step = 10): string {
  let d = '';
  for (let a = a0; a <= a1; a += step) d += (a === a0 ? 'M' : 'L') + (cx + r * Math.cos(a * Math.PI / 180)).toFixed(1) + ' ' + (cy + r * Math.sin(a * Math.PI / 180)).toFixed(1) + ' ';
  return d;
}
function wave(x0: number, x1: number, y: number, amp: number, n: number, k: number): string {
  let d = '';
  for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, yy = y + amp * Math.sin(Math.PI * i / n) * Math.sin(i * k); d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + yy.toFixed(1) + ' '; }
  return d;
}

type G = { d: string; circles?: [number, number, number][]; dot?: [number, number, number] };
export const FORK_GLYPHS: Record<string, G> = {
  // Wi-Fi HaLow: the Wi-Fi fan, wider and lower, over a long slow wave (sub-GHz)
  halow: { d: arc(50, 62, 18, 225, 315, 15) + arc(50, 62, 34, 225, 315, 9) + arc(50, 62, 50, 225, 315, 6) + wave(8, 92, 88, 6, 10, 0.75), dot: [50, 62, 6] },
  // a quadcopter from above: the frame's cross and four rotors
  droneid: { d: 'M30 30 L70 70 M70 30 L30 70', circles: [[22, 22, 14], [78, 22, 14], [22, 78, 14], [78, 78, 14]] },
  // FPV goggles with the video link's antenna
  fpv: { d: 'M14 40 H86 Q92 40 92 46 V70 Q92 76 86 76 H62 L50 64 L38 76 H14 Q8 76 8 70 V46 Q8 40 14 40 Z M50 40 V20 M42 12 H58', circles: [[30, 58, 8], [70, 58, 8]] },
  // a wireless mouse and the radio link off it
  nrf: { d: 'M30 34 Q30 18 46 18 Q62 18 62 34 V72 Q62 90 46 90 Q30 90 30 72 Z M46 18 V44 M30 44 H62 ' + arc(64, 18, 12, -60, 0, 10) + arc(64, 18, 24, -60, 0, 10) },
  // a valve television with its two knobs and rabbit ears
  atvx: { d: 'M10 28 H90 V86 H10 Z M18 36 H68 V78 H18 Z M44 28 L30 8 M52 28 L66 8', circles: [[79, 46, 4], [79, 64, 4]] },
  // a digital radio: the text display, the speaker, the aerial
  dab: { d: 'M10 36 H90 V88 H10 Z M18 46 H52 V60 H18 Z M18 72 H52 M24 36 L78 10', circles: [[71, 64, 12]] },
  // the globe and the shortwave signal going round it
  drm: { d: 'M12 60 H72 M42 30 Q24 60 42 90 Q60 60 42 30 ' + arc(78, 22, 10, -150, 60, 15) + arc(78, 22, 20, -140, 50, 12), circles: [[42, 60, 30]] },
  // the AM mast with a digital block on each side of its carrier
  amhd: { d: 'M50 34 L36 92 M50 34 L64 92 M41 70 H59 M10 30 H26 V48 H10 Z M74 30 H90 V48 H74 Z ' + wave(30, 70, 14, 8, 12, 1.4), circles: [[50, 34, 4]] },
  // a flat screen showing a 3
  atsc3: { d: 'M8 18 H92 V74 H8 Z M40 74 L34 90 H66 L60 74 M40 32 H58 L48 44 Q62 44 59 55 Q55 64 40 60' },
  // the Bluetooth rune inside a ring: the classic, connected kind
  btbr: { d: 'M36 34 L64 64 L50 80 L50 20 L64 36 L36 66', circles: [[50, 50, 42]] },
  // a cordless handset: its screen and keypad
  dect: { d: 'M36 8 H64 Q70 8 70 14 V88 Q70 94 64 94 H36 Q30 94 30 88 V14 Q30 8 36 8 Z M38 18 H62 V40 H38 Z M38 54 H44 M48 54 H52 M56 54 H62 M38 66 H44 M48 66 H52 M56 66 H62 M38 78 H44 M48 78 H52 M56 78 H62' },
  // a 2G phone with its stub antenna
  gsm: { d: 'M34 24 H66 Q72 24 72 30 V88 Q72 94 66 94 H34 Q28 94 28 88 V30 Q28 24 34 24 Z M62 24 V6 M36 34 H64 V54 H36 Z M38 66 H62 M38 78 H62' },
  // a mast with three beams fanning out: 5G's swept SSB beams
  nr: { d: 'M50 44 L36 94 M50 44 L64 94 M42 74 H58 M50 44 L16 12 M50 44 L50 4 M50 44 L84 12 M24 32 L34 20 M66 20 L76 32', circles: [[50, 44, 5]] },
  // a polar orbiter over the Earth's limb, scanning
  meteor: { d: 'M40 8 H60 V26 H40 Z M20 14 H36 V20 H20 Z M64 14 H80 V20 H64 Z M50 26 L36 58 M50 26 L64 58 ' + arc(50, 150, 90, 238, 302, 4) },
  // a geostationary satellite over the whole disc of the Earth
  goes: { d: 'M42 6 H58 V20 H42 Z M24 10 H40 V16 H24 Z M60 10 H76 V16 H60 Z M50 20 V30 M24 66 H76 M50 40 Q36 66 50 92 Q64 66 50 40', circles: [[50, 66, 26]] },
  // three satellites strung along one orbit
  iridium: { d: arc(50, 100, 66, 205, 335, 5) + 'M14 66 L22 58 M78 58 L86 66', circles: [[18, 72, 7], [50, 34, 7], [82, 72, 7]] },
  // a VOR's compass rose and its radial
  navaid: { d: 'M50 4 V20 M50 80 V96 M4 50 H20 M80 50 H96 M50 50 L72 28', circles: [[50, 50, 36]], dot: [50, 50, 4] },
  // a glider: long thin wings, a slim tail
  adsl: { d: 'M4 46 L50 38 L96 46 M50 18 V82 M36 80 L50 74 L64 80' },
  // a boat calling out on channel 70
  dsc: { d: 'M8 70 H92 L80 90 H20 Z M50 70 V30 M50 34 L70 54 H50 ' + arc(50, 26, 12, -150, -30, 12) + arc(50, 26, 24, -150, -30, 10) },
  // a distress beacon: its body, its strobe, the light going out
  beacons: { d: 'M38 42 H62 V92 H38 Z M44 42 V28 H56 V42 M50 20 V6 M34 16 L26 6 M66 16 L74 6 M30 28 L18 26 M70 28 L82 26' },
  // a page of printed warnings over the sea
  navtex: { d: 'M20 8 H80 V70 H20 Z M28 20 H72 M28 32 H64 M28 44 H70 M28 56 H52 ' + wave(6, 94, 86, 5, 14, 1.6) },
  // a signal struck through
  jam: { d: wave(8, 92, 50, 26, 30, 0.9) + 'M16 86 L84 14' },
  // a GPS fix: crosshairs on a circle, a satellite overhead
  gps: { d: 'M50 26 V40 M50 76 V92 M14 58 H28 M72 58 H86 M38 6 H62 M50 6 V16', circles: [[50, 58, 24]], dot: [50, 58, 5] },
  // a clipboard with a bar chart: the site's baseline
  survey: { d: 'M22 14 H78 V94 H22 Z M40 8 H60 V20 H40 Z M32 82 V66 M44 82 V50 M56 82 V58 M68 82 V40' },
  // an antenna beside the levels it brings in
  antcheck: { d: 'M30 94 V30 M10 10 L30 34 L50 10 M30 10 V30 M62 90 V66 M76 90 V48 M90 90 V28' },
  // a handheld with its knob, screen and keys
  dm32: { d: 'M28 24 H72 V94 H28 Z M36 24 V4 M58 24 V14 H68 V24 M36 32 H64 V52 H36 Z M36 64 H44 M46 64 H54 M56 64 H64 M36 74 H44 M46 74 H54 M56 74 H64 M36 84 H44 M46 84 H54 M56 84 H64' },
  // a Yagi pointed at the fox
  fox: { d: 'M8 50 H78 M22 30 V70 M38 34 V66 M54 38 V62 M70 42 V58 M80 38 L94 50 L80 62' },
};
