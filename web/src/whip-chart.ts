/**
 * FORK: what is known about a telescopic whip beyond its two lengths: where its sections end and the marks printed on it.
 * Enough to say how to set it by feel ("4 sections out, then not quite half of the 5th"), which nobody needs a ruler or a
 * light for, and to draw it (ui/whip-picture.ts). Only the Comet SMA-W100RX2 has a chart so far; any other whip gets its
 * two lengths and a plain rod. No DOM.
 */

export interface Whip {
  name: string; kind: 'whip';
  /** pushed in and pulled out, cm, tip to the base of the connector */
  minCm: number; maxCm: number;
  /** what the maker rates it for, if known */
  loMhz?: number; hiMhz?: number;
}

/** A mark printed on a whip: with the tip there, it is right for these bands. */
export interface WhipMark {
  label: string;
  /** tip to the base of the connector */
  cm: number;
  /** MHz, from / to */
  bands: [number, number][];
  /** what is there, in plain words */
  what: string;
  /** only in these apps: the military air band shares its range with car keys and garage doors */
  apps?: string[];
}

export interface WhipChart {
  /** where each pull-out section ends with the ones below it fully out, cm; the last is the whole length */
  sections: number[];
  /** shortest first */
  marks: WhipMark[];
  /** how much of the measured length is connector rather than antenna, cm */
  connectorCm: number;
  /** up to this frequency, pushed all the way in will do where a quarter wave is shorter than that, MHz */
  closedToMhz: number;
  receiveOnly: boolean;
}

const HAM70: [number, number] = [420, 450], AIR = ['airband', 'military'];

/** The Comet SMA-W100RX2, from its instruction sheet (1st edition, March 2019). The section ends are dimensioned there; a
 *  mark's place is read off the drawing inside its own section. The small scale printed on the tube has the same seven
 *  marks and agrees within 1 cm. The sheet (not the print) also puts 900 MHz at 57.3 cm and 1.2 GHz at 30.7 cm: those fit
 *  7 and 5 quarter waves at 900 and 1240 MHz with about 2 cm of connector, so lengths worked out for this whip add that. */
export const COMET_CHART: WhipChart = {
  sections: [33.2, 44.9, 56.3, 67.5, 78.5, 89.3, 100.2],
  marks: [
    { label: '70cm', cm: 23.5, bands: [HAM70], what: '433 MHz gadgets, ham radio' },
    { label: 'U-Air', cm: 31.6, bands: [[225, 400]], what: 'military aircraft', apps: AIR },
    { label: '2m/70cm', cm: 52.7, bands: [[144, 148], HAM70], what: 'ham radio' },
    { label: 'V-Air', cm: 72, bands: [[108, 137]], what: 'aircraft' },
    { label: 'U-Air', cm: 80.9, bands: [[225, 400]], what: 'military aircraft', apps: AIR },
    { label: '70cm', cm: 87.1, bands: [HAM70], what: '433 MHz gadgets, ham radio' },
    { label: '70-80MHz', cm: 100.2, bands: [[70, 80]], what: 'just below the FM dial' },
  ],
  connectorCm: 2,
  // Its rod is then a third of a wave, about what the shortest 70cm mark is. On a radio in the hand three
  // quarter waves come out about 2 dB worse toward the horizon (better only for signals from high up), and are half a meter long.
  closedToMhz: 510,
  receiveOnly: true,
};

/** The chart for this whip, or null. By name and full length, so "comet" typed by hand counts and another Comet does not. */
export function chartOf(w: { name: string; kind: string; minCm?: number; maxCm?: number }): WhipChart | null {
  const c = COMET_CHART, near = Math.abs((w.maxCm ?? 0) - c.sections[c.sections.length - 1]) < 3 && (w.minCm ?? 0) < c.sections[0];
  return w.kind === 'whip' && /comet|w100rx/i.test(w.name) && near ? c : null;
}

/** The mark to set this whip to at `mhz` in this app: the shortest one made for the band. */
export function markFor(w: Whip, mhz: number, app?: string | null): WhipMark | undefined {
  return chartOf(w)?.marks.find(m => m.bands.some(([lo, hi]) => mhz >= lo && mhz <= hi) && (!m.apps || m.apps.includes(app ?? '')));
}

/** "V-Air mark", and for 70cm and 2m that it is the band's name: next to "24 cm" it reads like a length. */
export const markName = (m: WhipMark): string => `${m.label} mark${/\dc?m/.test(m.label) ? ' (a band, not a length)' : ''}`;

/** cm as inches to the nearest quarter: "19¼". */
export function inches(cm: number): string {
  const q = Math.round(cm / 2.54 * 4), whole = Math.floor(q / 4), frac = ['', '¼', '½', '¾'][q % 4];
  return `${whole || (frac ? '' : '0')}${frac}`;
}

/** The whip at `cm`: how many pull-out sections are fully out, and how much of the next one (0 to 1). The thick ones stay
 *  out and the thin ones go in first, as the maker says to shorten it. */
export function sectionsAt(chart: WhipChart, minCm: number, cm: number): { out: number; part: number } {
  const ends = [minCm, ...chart.sections];
  let out = 0; while (out < chart.sections.length && cm >= ends[out + 1] - 1e-6) out++;
  return { out, part: out === chart.sections.length ? 0 : Math.max(0, (cm - ends[out]) / (ends[out + 1] - ends[out])) };
}

/** A share of something in words a hand can follow; null when it is as good as none, 'all' when as good as all of it. */
function share(p: number): string | null {
  const steps: [number, string | null][] = [[0.08, null], [0.2, 'a little'], [0.3, 'a quarter'], [0.38, 'a third'], [0.47, 'not quite half'], [0.55, 'half'],
    [0.62, 'a bit over half'], [0.71, 'two thirds'], [0.8, 'three quarters'], [0.92, 'most']];
  for (const [below, words] of steps) if (p < below) return words;
  return 'all';
}
const nth = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** How to set this whip to `cm` without a ruler or a light. */
export function byFeel(w: Whip, cm: number): string {
  const IN = 'Push it all the way in.', OUT = 'Pull it all the way out.';
  const tip = cm - w.minCm, chart = chartOf(w);
  if (tip < 0.5) return IN;
  if (cm > w.maxCm - 0.3) return OUT;   // a length typed by hand may end short of the chart's last section
  if (!chart) {
    const s = share(tip / (w.maxCm - w.minCm)) ?? 'a little';
    return s === 'all' ? OUT : s === 'a little' ? 'Pull it out a little.' : `Pull it ${s}${/ half$|^half/.test(s) ? ' way' : ' of the way'} out.`;
  }
  let { out, part } = sectionsAt(chart, w.minCm, cm), next = share(part);
  if (next === 'all') { out++; next = null; }
  if (out >= chart.sections.length) return OUT;
  if (!out) return `${tip < 4.5 ? 'Almost all the way in: pull the tip out just' : 'Push it all the way in, then pull the tip out'} ${Math.round(tip)} cm (${inches(tip)} in).`;
  return `${out} section${out > 1 ? 's' : ''} out${next ? `, then ${next} of the ${nth(out + 1)}` : ''}.`;
}
