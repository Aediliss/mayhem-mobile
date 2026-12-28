/**
 * FORK: the Antenna Check (pure: no DOM): which bands it visits, what each one's measurements say about the antenna, and
 * how two runs compare. Our own design, from a by-hand test of an office antenna. What it can and cannot tell:
 * - A level mixes the antenna with the power and distance of the transmitter, so it is what you receive here, not gain.
 * - Silence only counts against the antenna where something is on the air day and night (FM, TV, cellular, weather radio,
 *   AM and shortwave broadcast). Elsewhere nothing heard is "nothing on the air, or not heard".
 * - A run with the antenna unplugged is the radio's own noise. With one, spikes the radio makes itself are left out, and
 *   a band whose noise rises when the antenna goes on is known to be reaching the outside.
 */
import { canTune, type RadioLimits } from './radio.js';
import type { AntStop } from './dsp/antcheck.js';

export interface AntBand {
  id: string; name: string; mhz: [number, number][];
  /** Something is on the air here at any hour: everywhere, or only in the Americas or outside them. */
  always?: 'world' | 'americas' | 'intl';
  /** Short bursts fill the whole span here, so a jumping floor is ordinary traffic and no sign of overload. */
  bursty?: boolean;
  /** Transmissions wide enough to fill a narrow radio's whole span. */
  wide?: boolean;
}

export const ANT_BANDS: AntBand[] = [
  { id: 'am', name: 'AM radio', mhz: [[0.53, 1.7]], always: 'world' },
  { id: 'sw', name: 'Shortwave radio', mhz: [[5.9, 6.2], [9.4, 9.9]], always: 'world' },
  { id: 'hfham', name: 'Shortwave ham', mhz: [[7, 7.3], [14, 14.35]] },
  { id: 'cb', name: 'CB', mhz: [[26.96, 27.41]] },
  { id: 'fm', name: 'FM radio', mhz: [[88, 108]], always: 'world' },
  { id: 'air', name: 'Airband', mhz: [[118, 137]] },
  { id: '2m', name: '2 m ham', mhz: [[144, 148]] },
  { id: 'vhf', name: 'VHF business/rail', mhz: [[150, 162]] },
  { id: 'wx', name: 'Weather radio', mhz: [[162.39, 162.56]], always: 'americas' },
  { id: 'tvv', name: 'TV on VHF', mhz: [[174, 216]], wide: true },
  { id: 'mil', name: 'Military air', mhz: [[225, 400]] },
  { id: 'sonde', name: 'Weather balloons', mhz: [[400.15, 406]] },
  { id: '70cm', name: '70 cm ham/433 sensors', mhz: [[420, 450]] },
  { id: 'uhf', name: 'UHF business/GMRS', mhz: [[450, 470]] },
  { id: 'tvu', name: 'TV on UHF', mhz: [[470, 608]], always: 'world', wide: true },
  { id: 'c700', name: 'Cellular 600/700', mhz: [[617, 652], [729, 768]], always: 'americas', wide: true },
  { id: 'p25', name: '800 MHz public safety', mhz: [[851, 861]], always: 'americas' },
  { id: 'c850', name: 'Cellular 850', mhz: [[869, 894]], always: 'americas', wide: true },
  { id: 'ism', name: 'Meters/LoRa', mhz: [[902, 928]], bursty: true },
  { id: 'c900', name: 'Pagers/cellular 900', mhz: [[929, 960]], always: 'intl', wide: true },
  { id: 'adsb', name: 'Aircraft positions', mhz: [[1089.1, 1090.9]], bursty: true },
  { id: 'lsat', name: 'L-band satellites', mhz: [[1525, 1559], [1616, 1626.5]], bursty: true },
  { id: 'c1900', name: 'Cellular 1.9 GHz', mhz: [[1930, 1990]], always: 'americas', wide: true },
  { id: 'c2100', name: 'Cellular 2.1 GHz', mhz: [[2110, 2170]], always: 'world', wide: true },
  { id: 'w24', name: 'Wi-Fi/Bluetooth', mhz: [[2400, 2483.5]], bursty: true },
  { id: 'w5', name: 'Wi-Fi 5 GHz', mhz: [[5170, 5250], [5735, 5835]], bursty: true },
];

/** A signal this far over the noise is heard, and this far is heard well; a brief one needs more to stand clear of chance. */
export const HEARD_DB = 8, WELL_DB = 20, BURST_DB = 13, BURST_WELL_DB = 25;
/** A change under this between two runs is no change. */
export const SAME_DB = 3;
const MAX_STOPS = 6, USE = 0.8, MAX_CELLS = 200;

export const bandMhz = (b: AntBand): string => { const f = (x: number) => String(Math.round(x * 100) / 100); return b.mhz.map(([a, z]) => `${f(a)}–${f(z)}`).join(', '); };
export const isAlways = (b: AntBand, americas: boolean): boolean => b.always === 'world' || b.always === (americas ? 'americas' : 'intl');

/** Where to tune for a band: all of it in up to six steps, else six spread across it. A narrow band sits beside the
 *  middle of the span, clear of the spike there. Nothing where the radio does not reach. */
export function stopsFor(b: AntBand, lim: RadioLimits, rate: number): number[] {
  const all: number[] = [];
  for (const [a, z] of b.mhz) {
    const lo = a * 1e6, hi = z * 1e6, w = hi - lo;
    if (w <= 0.35 * rate) { const c = [lo - 0.05 * rate, hi + 0.05 * rate].find(x => canTune(lim, x)); if (c !== undefined) all.push(c); continue; }
    const n = Math.ceil(w / (USE * rate)), step = w / n;
    for (let i = 0; i < n; i++) { const c = lo + (i + 0.5) * step; if (canTune(lim, c)) all.push(c); }
  }
  if (all.length <= MAX_STOPS) return all;
  return Array.from({ length: MAX_STOPS }, (_, i) => all[Math.floor((i + 0.5) * all.length / MAX_STOPS)]);
}

/** A band cut into the same cells for every radio, so runs made with different ones line up. */
export function cellsOf(b: AntBand): { lo: number; hi: number }[] {
  const total = b.mhz.reduce((s, [a, z]) => s + z - a, 0) * 1e6, w = Math.max(25_000, total / MAX_CELLS), out: { lo: number; hi: number }[] = [];
  for (const [a, z] of b.mhz) { const n = Math.max(1, Math.round((z - a) * 1e6 / w)), s = (z - a) * 1e6 / n; for (let i = 0; i < n; i++) out.push({ lo: a * 1e6 + i * s, hi: a * 1e6 + (i + 1) * s }); }
  return out;
}

export interface AntGain { lna: number; vga: number; amp: boolean }
export interface AntPeak { hz: number; db: number }
export interface BandRun {
  id: string; gain: AntGain; floorDb: number;
  /** Per cell of [cellsOf], the strongest steady level in whole dB over the noise; null where the run did not listen. */
  cells: (number | null)[];
  best: AntPeak; burst: AntPeak;
  /** Still clipping at the lowest gain. */
  clipped?: boolean;
}
export interface AntRun {
  v: 1; id: string; ms: number; name: string; bare: boolean; radio: string; rate: number; bands: BandRun[];
  /** A strong transmitter overloading the radio now and then: share of the time, by how much, and in which bands. */
  overload: { share: number; db: number; bands: string[]; /** where it sends, if one of the bands visited holds it; else 0 */ hz: number } | null;
}

/** One band's stops, all at one gain, as its line in the run. */
export function bandRun(b: AntBand, stops: AntStop[], gain: AntGain, clipped = false): BandRun {
  const grid = cellsOf(b), cells: (number | null)[] = grid.map(() => null), best = { hz: 0, db: 0 }, burst = { hz: 0, db: 0 };
  const floorDb = Math.min(...stops.map(s => s.floorDb));
  for (const s of stops) {
    const n = s.avg.length, bw = s.rate / n, at = (hz: number) => Math.round((hz - s.centreHz) / bw + n / 2);
    // a TV channel can fill all of a dongle's span: its floor is then the signal, and the band's quietest stop the noise
    const lift = b.wide && s.floorDb - floorDb >= 5 ? s.floorDb - floorDb : 0;
    grid.forEach((c, i) => {
      const k0 = at(c.lo), k1 = Math.max(k0 + 1, at(c.hi)); let seen = 0, top = -99;
      for (let k = Math.max(0, k0); k < Math.min(n, k1); k++) {
        if (Number.isNaN(s.avg[k])) continue;
        seen++; const a = s.avg[k] + lift, m = s.max[k] + lift, hz = s.centreHz + (k - n / 2) * bw;
        if (a > top) top = a;
        if (a > best.db) { best.db = a; best.hz = hz; }
        if (m > burst.db) { burst.db = m; burst.hz = hz; }
      }
      if (seen * 2 >= k1 - k0) cells[i] = Math.max(cells[i] ?? 0, Math.round(top));
    });
  }
  const r = (p: AntPeak) => ({ hz: Math.round(p.hz), db: Math.round(p.db * 10) / 10 });
  return { id: b.id, gain, floorDb: Math.round(floorDb * 10) / 10, cells, best: r(best), burst: r(burst), ...(clipped ? { clipped: true } : {}) };
}

/** What the jumping floors of a run add up to; null when there is nothing worth saying. */
export function overloadOf(stops: { band: AntBand; stop: AntStop; gain: AntGain }[]): AntRun['overload'] {
  const use = stops.filter(x => !x.band.bursty), blocks = use.reduce((s, x) => s + x.stop.blocks, 0), jumps = use.reduce((s, x) => s + x.stop.jumps, 0);
  const hit = use.filter(x => x.stop.jumps > 0), bands = [...new Set(hit.map(x => x.band.id))];
  // one band alone may be a wide signal starting up; the same thing in several is the radio itself
  if (bands.length < 3 || jumps < blocks * 0.01) return null;
  const db = hit.map(x => x.stop.jumpDb).sort((a, b) => a - b);
  // an overloaded radio makes copies on other channels too: the strongest at the antenna is the real one
  const own = (x: typeof hit[number]) => x.stop.burstDb - x.gain.lna - x.gain.vga - (x.gain.amp ? 14 : 0), src = hit.filter(x => x.stop.burstHz > 0).sort((a, b) => own(b) - own(a))[0];
  return { share: jumps / blocks, db: Math.round(db[db.length >> 1]), bands, hz: Math.round(src?.stop.burstHz ?? 0) };
}

/** Wi-Fi and the like fill the whole span while they send, so all they do is lift the floor. In a run with no overload to
 *  blame, that lift is the signal; a plain block's highest bin stands about 7 dB over its floor. */
export function creditBursts(run: AntRun, stops: { band: AntBand; stop: AntStop }[]): void {
  if (run.overload) return;
  for (const { band, stop } of stops) {
    if (!band.bursty || !stop.jumps) continue;
    const r = run.bands.find(b => b.id === band.id), db = Math.round((stop.jumpDb + 7) * 10) / 10;
    if (r && db > r.burst.db) r.burst = { hz: Math.round(stop.burstHz || stop.centreHz), db };
  }
}

export const sameGain = (a: AntGain, b: AntGain) => a.lna === b.lna && a.vga === b.vga && a.amp === b.amp;

export type Verdict = 'well' | 'some' | 'poor' | 'quiet' | 'none';
export interface BandView { band: AntBand; run: BandRun; verdict: Verdict; best: AntPeak; brief: boolean; used: number; cells: (number | null)[]; riseDb: number | null; why: string }

/** A band's verdict. [bare]: the same radio with nothing plugged in, if there is such a run. */
export function viewBand(band: AntBand, run: BandRun, americas: boolean, bare?: BandRun): BandView {
  const grid = cellsOf(band), own = (i: number) => !!bare && (bare.cells[i] ?? 0) >= HEARD_DB && (run.cells[i] ?? 0) < (bare.cells[i] ?? 0) + 6;
  const cells = run.cells.map((c, i) => (c !== null && own(i) ? 0 : c));
  const cellAt = (hz: number) => grid.findIndex(c => hz >= c.lo - 3000 && hz <= c.hi + 3000);
  let best = run.best;
  if (own(cellAt(best.hz))) { const top = Math.max(0, ...cells.map(c => c ?? 0)), i = cells.indexOf(top), g = grid[Math.max(0, i)]; best = { hz: (g.lo + g.hi) / 2, db: top }; }
  const burstOk = run.burst.db >= BURST_DB && !own(cellAt(run.burst.hz)) && !(bare && run.burst.db < bare.burst.db + 6);
  const brief = best.db < HEARD_DB && burstOk, seen = cells.filter(c => c !== null), riseDb = bare && sameGain(bare.gain, run.gain) ? run.floorDb - bare.floorDb : null;
  const always = isAlways(band, americas), done = (verdict: Verdict, why: string): BandView =>
    ({ band, run, verdict, best: brief ? run.burst : best, brief, used: seen.length ? seen.filter(c => c! >= HEARD_DB).length / seen.length : 0, cells, riseDb, why });
  if (best.db >= WELL_DB || (burstOk && run.burst.db >= BURST_WELL_DB)) return done('well', '');
  if (best.db >= HEARD_DB || brief) return done('some', '');
  if (always) return done('poor', riseDb !== null && riseDb >= 6 ? 'Stations are on the air here day and night. Local noise is covering them.' : 'Stations are on the air here day and night, and none came through.');
  if (riseDb !== null && riseDb >= 3) return done('quiet', 'Outside noise comes in, so the antenna works here. Nothing was on the air.');
  return done('none', 'Nothing was on the air, or the antenna did not hear it.');
}

/** The newest no-antenna run made with the same radio. */
export const bareFor = (run: AntRun, runs: AntRun[]): AntRun | undefined => run.bare ? undefined : runs.filter(r => r.bare && r.radio === run.radio && r.rate === run.rate).sort((a, b) => b.ms - a.ms)[0];

export function viewRun(run: AntRun, americas: boolean, bare?: AntRun): BandView[] {
  return run.bands.flatMap(r => { const b = ANT_BANDS.find(x => x.id === r.id); return b ? [viewBand(b, r, americas, bare?.bands.find(x => x.id === r.id))] : []; });
}

/**
 * How many dB better this run hears a band than an earlier one: the middle change over the frequencies that carry a
 * signal. Where something is always on the air a signal in only one of the runs counts too; elsewhere it may just have
 * stopped sending, so only signals in both do. Null: nothing to go by.
 */
export function changeDb(now: BandView, was: BandView, americas: boolean): number | null {
  const d: number[] = [], either = isAlways(now.band, americas);
  now.cells.forEach((a, i) => {
    const b = was.cells[i]; if (a === null || b === null || b === undefined) return;
    if (either ? Math.max(a, b) >= HEARD_DB : Math.min(a, b) >= HEARD_DB) d.push(a - b);
  });
  if (!d.length) return null;
  d.sort((x, y) => x - y); const m = d.length >> 1;
  return Math.round(d.length % 2 ? d[m] : (d[m - 1] + d[m]) / 2);
}

export const ANT_KEY = 'mm.antcheck.runs', MAX_RUNS = 20;
/** The saved runs, newest first; anything malformed is dropped. */
export function loadRuns(raw: string | null): AntRun[] {
  let v: unknown; try { v = JSON.parse(raw ?? '[]'); } catch { return []; }
  if (!Array.isArray(v)) return [];
  const peak = (p: AntPeak | undefined) => typeof p?.hz === 'number' && typeof p.db === 'number';
  return (v as AntRun[]).filter(r => r && r.v === 1 && typeof r.id === 'string' && typeof r.name === 'string' && typeof r.radio === 'string' && Number.isFinite(r.ms) && Array.isArray(r.bands)
    && r.bands.every(b => b && Array.isArray(b.cells) && peak(b.best) && peak(b.burst) && !!b.gain && typeof b.floorDb === 'number')).sort((a, b) => b.ms - a.ms);
}
/** With a new run added: the newest twenty, and always the newest no-antenna run of each radio. */
export function addRun(runs: AntRun[], run: AntRun): AntRun[] {
  const all = [run, ...runs.filter(r => r.id !== run.id)].sort((a, b) => b.ms - a.ms);
  return all.filter((r, i) => i < MAX_RUNS || (r.bare && !all.slice(0, i).some(x => x.bare && x.radio === r.radio && x.rate === r.rate)));
}
