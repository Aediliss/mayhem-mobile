/**
 * FORK: a small antenna for what you are tuned to. The open app goes first where it needs something the frequency alone
 * does not say (a dish for GOES, a patch for Inmarsat and GPS, circular polarization for satellites and FPV); otherwise
 * the band decides. Lengths are a quarter wave with a 0.95 velocity factor (what to cut a wire or telescope whip to),
 * and every tip names the polarization, because a whip turned the wrong way loses more than a short one. Then what the
 * connected radio adds: out of range, bias tee for an active antenna, the strong-FM filter. No DOM.
 */
import { chartOf, inches, markFor, type Whip, type WhipMark } from './whip-chart.js';
export { inches };

export interface AntennaTip {
  /** One line: what to use. */
  short: string;
  /** How and why, plus the extras (LNA, filter, bias tee, where to put it). */
  detail: string;
  /** The antenna of yours the two lines above are about, and how far out: what the picture draws (ui/whip-picture.ts). */
  pick?: Pick;
  /** Held level (FM and TV are sent that way) rather than upright. */
  level?: boolean;
}

/** A quarter wave at `mhz`, as cut (0.95 velocity factor), in plain units. */
export function quarterWave(mhz: number): string {
  const cm = 7494.8 / mhz * 0.95;
  return cm >= 100 ? `${(cm / 100).toFixed(2)} m` : cm >= 10 ? `${Math.round(cm)} cm` : `${cm.toFixed(1)} cm`;
}
/** A half-wave dipole's arm (each side), as cut. */
const dipoleArm = (mhz: number) => quarterWave(mhz);

type Radio = 'hackrf' | 'rtlsdr' | string | null | undefined;

const tip = (short: string, detail: string): AntennaTip => ({ short, detail });

/** What the app needs, where the frequency alone would get it wrong. */
function forApp(app: string, mhz: number): AntennaTip | null {
  switch (app) {
    case 'goes': return tip('a dish: 1 m grid or larger, with a 1.7 GHz LNA',
      'GOES-East (GOES-19) and GOES-West sit still in the southern sky. A 1 m grid dish (or larger) aimed at the satellite, a 1694 MHz feed and an LNA with a SAW filter at the dish, powered by the bias tee. A whip hears nothing here.');
    case 'meteor': return tip('a tracking dish or a helix, with a 1.7 GHz LNA',
      'HRPT at 1.7 GHz needs gain that moves with the satellite: a small dish or helix steered by hand or a rotator during the pass, with an LNA at the feed. A fixed antenna will not hold the signal.');
    case 'satcom': return tip('an L-band patch with an LNA, pointed at the satellite',
      'Inmarsat 1525–1560 MHz: a right-hand circular patch (sold for Inmarsat / "L-band patch") with a built-in LNA, powered by the bias tee, pointed at the Americas satellite (roughly south from Kansas). A clear view of the southern sky matters more than height.');
    case 'iridium': return tip('a sky-facing patch or quadrifilar for 1.6 GHz',
      'Iridium at 1616–1626 MHz moves across the whole sky: a patch facing straight up, or a quadrifilar helix, with an LNA. Outdoors or at a skylight; roofs and walls kill it.');
    case 'gps': return tip('an active GPS puck (bias tee on)',
      'Any active GPS antenna (the magnetic puck kind) at 1575.42 MHz, with the radio\'s bias tee on to power its LNA. Put it where it sees the sky.');
    case 'fpv': return tip('a 5.8 GHz cloverleaf or patch (circular)',
      'Analog FPV is circular polarized (usually RHCP): a cloverleaf / pagoda for all around, or a patch aimed at the flying area. Match the drone\'s hand (RHCP or LHCP); a linear whip loses 3 dB or more.');
    case 'sat':
      if (mhz >= 137 && mhz <= 138) return tip(`a V-dipole: two ${dipoleArm(137.5)} arms at 120°, horizontal`,
        `Weather satellites at 137 MHz: a V-dipole laid horizontal, arms ${dipoleArm(137.5)} each at 120°, the V's opening pointing north or south. A QFH (quadrifilar helix) does better; a vertical whip only hears high passes.`);
      if (mhz >= 144 && mhz <= 148) return tip('a handheld 2 m / 70 cm Yagi (Arrow-type), or a turnstile',
        'Amateur satellites: a dual-band handheld Yagi pointed at the satellite and turned as it goes (that handles the polarization). For a fixed antenna, an eggbeater or turnstile for circular polarization. The pass list shows where it rises.');
      if (mhz >= 430 && mhz <= 440) return tip('a handheld 2 m / 70 cm Yagi (Arrow-type), or an eggbeater',
        'The 70 cm downlinks lose more over distance than 2 m: a handheld Yagi pointed at the satellite makes the difference. An LNA at the antenna helps more here than on 2 m.');
      return null;
    case 'adsb': case 'uat': return tip(`a ${quarterWave(app === 'adsb' ? 1090 : 978)} ground-plane, vertical, up high`,
      `Aircraft at ${app === 'adsb' ? '1090' : '978'} MHz: a quarter-wave vertical (${quarterWave(app === 'adsb' ? 1090 : 978)}) with 4 radials, or a 1090 collinear, as high and clear as you can, with short coax. A ${app === 'adsb' ? '1090' : '978'} MHz filtered LNA (FlightAware-style) at the antenna roughly doubles the range. Height beats everything here.`);
    case 'atsc': case 'atsc3': case 'atvx': return tip('a TV antenna (VHF + UHF), horizontal, aimed at the towers',
      'Broadcast TV is horizontal: an outdoor or attic antenna that covers VHF-high and UHF (most US stations are on UHF channels 14–36 since the repack, a few on VHF 7–13), aimed at the towers. rabbitears.info shows where they are. Indoors, a window facing them. A preamp at the antenna helps on long runs of coax.');
    case 'cell': return mhz >= 608 && mhz < 700 ? tip(`a ${quarterWave(mhz)} vertical whip`, `600 MHz (LTE and 5G band 71): quarter-wave vertical, ${quarterWave(mhz)}.`) : null;
    case 'devices': case 'ert': case 'lora': case 'halow': return null;   // the band decides (315 / 433 / 915)
  }
  return null;
}

/** What the band wants. */
function forBand(mhz: number): AntennaTip {
  const q = quarterWave(mhz);
  if (mhz < 0.5) return tip('a large active loop or long wire (LF)', 'Below 500 kHz: an active loop (MLA-30 type) or a long wire of 20 m or more with a 9:1 unun. Keep it away from house wiring: LF is mostly noise indoors.');
  if (mhz < 1.8) return tip('an active loop, or a long wire (AM band)', 'AM broadcast and medium wave: an active loop rejects household noise and can be turned to null an interferer; a long wire of 10 m or more with a 9:1 unun hears more but picks up more noise.');
  if (mhz < 30) return tip('a long wire (10 m+, 9:1 unun) or an active loop (HF)', `HF: a wire as long and high as you can (10 m or more) through a 9:1 unun, horizontal or sloping; or an active loop indoors. A quarter wave would be ${q}: rarely practical. Outdoors and away from chargers and LED lights.`);
  if (mhz < 50) return tip(`the telescopic whip fully out (¼ wave is ${q})`, 'Low VHF (CB at 27 MHz is HF): the longest whip you have, vertical. A full quarter wave is long; a loaded mobile whip or a wire works.');
  if (mhz < 88) return tip(`a ${q} vertical whip`, `Low VHF: quarter-wave vertical, extended telescopic whip (${q}). TV channels 2–6 (54–88 MHz) are horizontal: a TV antenna with long VHF elements.`);
  if (mhz < 108) return tip(`a dipole, two ${dipoleArm(mhz)} arms, horizontal (or the whip)`, `FM broadcast is mostly horizontal: a dipole of two ${dipoleArm(mhz)} arms, flat, broadside to the station, or a telescopic whip around ${q}. FM stations are strong; a short whip is fine nearby.`);
  if (mhz < 118) return tip(`a ${q} whip, horizontal (VOR and ILS)`, `VOR and ILS beacons are sent horizontal: a whip of ${q} held level, side-on to the beacon.`);
  if (mhz < 137) return tip(`a ${q} vertical whip (airband)`, `Airband (AM, vertical): a quarter-wave whip of ${q} on a ground plane, or an airband discone outdoors. Strong FM stations nearby overload the radio here: an FM band-stop filter (88–108 MHz) helps a lot.`);
  if (mhz < 144) return tip(`a ${q} vertical whip`, 'VHF: quarter-wave vertical. Strong FM nearby? Add an FM band-stop filter.');
  if (mhz < 148) return tip(`a ${q} vertical whip (2 m)`, `2 m ham band, vertical: quarter-wave whip of ${q} on a magnet mount on metal, or a dual-band 2 m / 70 cm vertical or J-pole outdoors.`);
  if (mhz < 162) return tip(`a ${q} vertical whip`, `VHF high band (business, public safety, rail at 160–161 MHz): quarter-wave vertical, ${q}. Strong FM nearby? An FM band-stop filter helps.`);
  if (mhz < 163) return tip(`a ${q} vertical whip (weather radio)`, `NOAA Weather Radio 162.400–162.550 MHz: vertical quarter wave of ${q}. In Kansas, a window facing the transmitter is often enough; outdoors for alerts you rely on.`);
  if (mhz < 174) return tip(`a ${q} vertical whip`, `VHF high band: quarter-wave vertical, ${q}.`);
  if (mhz < 216) return tip(`a TV antenna, or a ${dipoleArm(mhz)}-arm dipole, horizontal`, 'VHF-high TV (channels 7–13) is horizontal: an outdoor or attic TV antenna that covers VHF, or a dipole flat and broadside to the towers.');
  if (mhz >= 328.6 && mhz <= 335.4) return tip(`a ${q} whip, horizontal (ILS glide path)`, `The ILS glide path is sent horizontal: a whip of ${q} held level, side-on to the runway.`);
  if (mhz < 400) return tip(`a ${q} vertical whip`, `Military aviation and miscellaneous VHF/UHF: quarter-wave vertical, ${q}, or a discone for the whole range.`);
  if (mhz < 406.1) return tip(`a ${q} ground-plane, vertical (radiosondes)`, `Weather balloons at 400–406 MHz: a quarter-wave ground plane (${q}, 4 radials) outdoors. A 400 MHz LNA helps catch them as they fall below the horizon.`);
  if (mhz < 420) return tip(`a ${q} vertical whip`, `UHF: quarter-wave vertical, ${q}.`);
  if (mhz < 450) return tip(`a ${q} vertical whip (${mhz >= 433.05 && mhz <= 434.79 ? '433 MHz' : '70 cm'})`, `70 cm (and 433 MHz sensors and remotes): quarter-wave vertical, ${q}, or a dual-band 2 m / 70 cm vertical.`);
  if (mhz < 470) return tip(`a ${q} vertical whip`, `UHF business, GMRS and FRS (462–467 MHz): quarter-wave vertical, ${q}.`);
  if (mhz < 700) return tip('a UHF TV antenna (bowtie or Yagi), horizontal', 'UHF TV (channels 14–36): a bowtie or UHF Yagi, horizontal, aimed at the towers. rabbitears.info shows where your local towers are, so you know which way to aim.');
  if (mhz < 806) return tip(`a ${q} vertical whip`, `700 MHz (LTE band 12/13/14, FirstNet): quarter-wave vertical, ${q}.`);
  if (mhz < 960) return tip(`a ${q} vertical whip (800/900 MHz)`, `800/900 MHz (trunking, pagers, 902–928 ISM: meters, LoRa, Z-Wave): quarter-wave vertical, ${q}, or a 915 MHz tuned whip. Short coax: losses grow with frequency.`);
  if (mhz < 1300) return tip(`a ${q} vertical, short coax`, `L-band ${mhz < 1100 ? '(aircraft transponders and DME)' : ''}: quarter-wave vertical, ${q}, with 4 radials; keep the coax short or put an LNA at the antenna.`);
  if (mhz < 1525) return tip(`a ${q} vertical, short coax`, `L-band: quarter-wave vertical, ${q}; an LNA at the antenna.`);
  if (mhz < 1610) return tip('a patch with an LNA (bias tee on)', 'L-band satellites (Inmarsat 1525–1560, GPS 1575.42): an active patch facing the sky, powered by the bias tee. A whip barely hears them.');
  if (mhz < 1675) return tip('a sky-facing patch or quadrifilar', 'Iridium and L-band satellites: a patch facing up or a quadrifilar helix, with an LNA, outdoors.');
  if (mhz < 1700) return tip(`a ${quarterWave(1680)} ground-plane, or a dish for satellites`, `1675–1700 MHz: radiosondes at 1680 MHz are fine on a quarter-wave ground plane (${quarterWave(1680)}) with an LNA; GOES and HRPT need a dish.`);
  if (mhz < 2300) return tip(`a ${q} vertical or patch, with an LNA`, `Above 1.7 GHz: quarter-wave vertical (${q}) or a patch; an LNA at the antenna and short, good coax.`);
  if (mhz < 2500) return tip('a 2.4 GHz Wi-Fi antenna (3 cm)', 'Wi-Fi, Bluetooth, drones and NRF24 at 2.4 GHz: a router\'s rubber-duck antenna (RP-SMA to SMA adapter) works well, vertical. A patch aimed one way reaches further.');
  if (mhz < 5100) return tip(`a ${q} vertical or patch`, `Microwave: quarter wave is ${q}; a patch or small panel aimed at the source does better.`);
  return tip('a 5.8 GHz antenna (cloverleaf or patch)', 'Above 5 GHz: a 5.8 GHz cloverleaf (circular, for FPV) or a Wi-Fi 5 GHz antenna; aim a patch at the source. Coax loss is large here: keep it short.');
}

// ---- Your antennas: what you own, and which of them to use here --------------------------------------------------

/** An antenna you own: a telescopic whip (its length collapsed and extended, tip to the base of the connector) or a
 *  fixed antenna made for a range (an ADS-B whip, a discone, a patch). */
export type MyAntenna = (
  | Whip
  | { name: string; kind: 'fixed'; loMhz: number; hiMhz: number }
) & { /** the one you use most: picked first wherever it works */ main?: boolean };

/** The two telescopic whips that come with a PortaPack H4M Pro, as measured: the silver one and the black one (ANT500
 *  type, rated 75 MHz–1 GHz). */
export const H4M_WHIPS: MyAntenna[] = [
  { name: 'Silver whip', kind: 'whip', minCm: 14.5, maxCm: 47 },
  { name: 'Black whip', kind: 'whip', minCm: 20, maxCm: 88 },
];

/** Comet SMA-W100RX2: a receive-only telescopic scanner whip, SMA, rated 25–1300 MHz. Lengths from the maker's sheet,
 *  tip to the base of the connector; its sections and printed marks are in whip-chart.ts. */
export const COMET_W100RX2: MyAntenna = { name: 'Comet W100RX2', kind: 'whip', minCm: 21.6, maxCm: 100.2, loMhz: 25, hiMhz: 1300, main: true };

/** What a new install starts with: the Comet as the main antenna, then the H4M Pro's two whips. */
export const STARTER_ANTENNAS: MyAntenna[] = [COMET_W100RX2, ...H4M_WHIPS];

/** A list from before the Comet existed gets it once, at the front, as the main antenna (unless one is already main). */
export function addComet(ants: MyAntenna[]): MyAntenna[] {
  if (ants.some(a => /comet/i.test(a.name))) return ants;
  const hasMain = ants.some(a => a.main);
  return [{ ...COMET_W100RX2, main: !hasMain }, ...ants];
}

/** Is `mhz` inside what the maker rates this antenna for (a whip with no rating: anywhere)? */
const rated = (a: MyAntenna, mhz: number) => a.loMhz === undefined || a.hiMhz === undefined || (mhz >= a.loMhz && mhz <= a.hiMhz);

/** The list from storage; anything malformed is dropped, nothing stored gives the starter pair. */
export function loadAntennas(raw: string | null): MyAntenna[] {
  if (raw === null) return STARTER_ANTENNAS.map(a => ({ ...a }));
  let v: unknown; try { v = JSON.parse(raw); } catch { return STARTER_ANTENNAS.map(a => ({ ...a })); }
  if (!Array.isArray(v)) return STARTER_ANTENNAS.map(a => ({ ...a }));
  const num = (x: unknown) => typeof x === 'number' && isFinite(x) && x > 0;
  return v.flatMap((a): MyAntenna[] => {
    if (!a || typeof a.name !== 'string') return [];
    const main = a.main === true ? { main: true } : {};
    if (a.kind === 'whip' && num(a.minCm) && num(a.maxCm)) {
      const r = num(a.loMhz) && num(a.hiMhz) && a.hiMhz >= a.loMhz ? { loMhz: a.loMhz, hiMhz: a.hiMhz } : {};
      // a Comet saved with the shop's round figures (20.5 / 99, the default for a day) gets the maker's; your own stay
      const shop = /w100rx/i.test(a.name) && a.minCm === 20.5 && a.maxCm === 99 && COMET_W100RX2.kind === 'whip' ? { minCm: COMET_W100RX2.minCm, maxCm: COMET_W100RX2.maxCm } : {};
      return [{ name: a.name, kind: 'whip', minCm: Math.min(a.minCm, a.maxCm), maxCm: Math.max(a.minCm, a.maxCm), ...shop, ...r, ...main }];
    }
    if (a.kind === 'fixed' && num(a.loMhz) && num(a.hiMhz) && a.hiMhz >= a.loMhz) return [{ name: a.name, kind: 'fixed', loMhz: a.loMhz, hiMhz: a.hiMhz, ...main }];
    return [];
  });
}

export interface Pick {
  ant: MyAntenna;
  /** For a whip: how far to pull it out (tip to the connector's base), cm. */
  cm?: number;
  /** For a whip: the length in quarter waves (1, 3, 5); 0 when even fully out it is short of a quarter wave. */
  quarters?: number;
  /** For a whip: the mark printed on it that this length is (whip-chart.ts), instead of one worked out. */
  mark?: WhipMark;
}

/** Screens that work by transmitting (the last two on a PlutoSDR): an antenna made for receiving is no use there. */
const TRANSMITS = new Set(['transmit', 'troll', 'duplex', 'doppler']);
/** Screens where you can listen and transmit. */
const TALKS = new Set(['ham', 'js8', 'lora', 'sat']);
const receiveOnly = (a: MyAntenna) => /w100rx/i.test(a.name) || (a.kind === 'whip' && !!chartOf(a)?.receiveOnly);   // by name too: whatever lengths were typed

/** Which of your antennas to use at `mhz`: a fixed antenna made for it first, then a whip at its own printed mark for the
 *  band or at a quarter wave, then at three or five quarters (a whip collapsed to that length is resonant too), then the
 *  longest whip fully out when the frequency is too low for any of them. Null with nothing in the list. */
export function pickAntenna(mhz: number, ants: MyAntenna[], app?: string | null): Pick | null {
  if (TRANSMITS.has(app ?? '')) ants = ants.filter(a => !receiveOnly(a));
  // Your main antenna first, wherever it is rated for and can be set to a quarter wave (or 3 or 5 quarters): one antenna
  // to leave on the radio is easier than swapping. Below its quarter wave it still beats nothing, but another may beat it.
  // A fixed antenna made for a narrower range than the main one still goes first (an ADS-B whip beats the Comet at 1090;
  // a discone covering as much as the Comet does not).
  const main = ants.find(a => a.main && rated(a, mhz));
  const span = (a: MyAntenna) => a.loMhz !== undefined && a.hiMhz !== undefined ? a.hiMhz / a.loMhz : Infinity;
  const special = main && ants.find(a => a !== main && a.kind === 'fixed' && mhz >= a.loMhz && mhz <= a.hiMhz && span(a) < span(main));
  if (main && !special) { const p = pickFrom(mhz, [main], app); if (p && p.quarters !== 0) return p; }
  return pickFrom(mhz, ants.filter(a => rated(a, mhz)).length ? ants.filter(a => rated(a, mhz)) : ants, app);
}
function pickFrom(mhz: number, ants: MyAntenna[], app?: string | null): Pick | null {
  const fixed = ants.filter((a): a is Extract<MyAntenna, { kind: 'fixed' }> => a.kind === 'fixed' && mhz >= a.loMhz && mhz <= a.hiMhz)
    .sort((a, b) => (a.hiMhz / a.loMhz) - (b.hiMhz / b.loMhz))[0];   // the narrowest one made for it
  if (fixed) return { ant: fixed };
  const whips = ants.filter((a): a is Extract<MyAntenna, { kind: 'whip' }> => a.kind === 'whip');
  if (!whips.length) return null;
  const SLACK = 1;   // a centimeter either way is well inside a whip's bandwidth
  /** `n` quarter waves on this whip, as cut, plus the part of its length that is connector where that is known */
  const waves = (w: Whip, n: number) => 7494.8 / mhz * 0.95 * n + (chartOf(w)?.connectorCm ?? 0);
  const outside = (x: { w: Whip; cm: number }) => Number(x.cm < x.w.minCm || x.cm > x.w.maxCm);
  for (const n of [1, 3, 5]) {
    const fit = whips.map(w => {
      const mark = n === 1 ? markFor(w, mhz, app) : undefined, closed = n === 1 && mhz <= (chartOf(w)?.closedToMhz ?? 0) ? w.minCm : 0;
      return { w, mark, cm: mark ? Math.min(mark.cm, w.maxCm) : Math.max(waves(w, n), closed) };
    })
      .filter(x => x.cm >= x.w.minCm - SLACK && x.cm <= x.w.maxCm + SLACK)
      .sort((a, b) => (outside(a) - outside(b)) || (a.w.maxCm - a.w.minCm) - (b.w.maxCm - b.w.minCm))[0];
    if (fit) return { ant: fit.w, cm: Math.min(fit.w.maxCm, Math.max(fit.w.minCm, fit.cm)), quarters: n, ...(fit.mark ? { mark: fit.mark } : {}) };
  }
  const longest = whips.reduce((a, b) => b.maxCm > a.maxCm ? b : a);
  if (waves(longest, 1) > longest.maxCm) return { ant: longest, cm: longest.maxCm, quarters: 0 };
  return null;
}

/** Apps whose signal no whip will hear: a dish, a patch, or an active antenna is the only way. */
const NEEDS_SPECIAL = new Set(['goes', 'meteor', 'satcom', 'iridium', 'gps']);

/** The tip for this frequency and app, with what the connected radio adds and, given your antennas, which to use. */
export function antennaFor(hz: number, app?: string | null, radio?: Radio, mine?: MyAntenna[]): AntennaTip {
  const mhz = hz / 1e6;
  let base = (app && forApp(app, mhz)) || forBand(mhz);
  if (mine) {
    const p = NEEDS_SPECIAL.has(app ?? '') ? null : pickAntenna(mhz, mine, app);
    const way = /horizontal/.test(base.short) ? 'horizontal' : /circular|Yagi|turnstile|eggbeater/i.test(base.short) ? 'vertical (a circular or beam antenna does better)' : 'vertical';
    if (NEEDS_SPECIAL.has(app ?? '') && !mine.some(a => a.kind === 'fixed' && mhz >= a.loMhz && mhz <= a.hiMhz))
      base = { short: `none of yours: ${base.short}`, detail: `None of your antennas will hear this. ${base.detail}` };
    else if (p && p.ant.kind === 'fixed') base = { short: `your ${p.ant.name}`, detail: `Use your ${p.ant.name} (made for ${p.ant.loMhz}–${p.ant.hiMhz} MHz). ${base.detail}` };
    else if (p && p.cm !== undefined) {
      const len = `${Math.round(p.cm)} cm (${inches(p.cm)} in)`, c = p.ant.kind === 'whip' ? chartOf(p.ant)?.connectorCm : 0, conn = c ? ` plus ${c} cm of connector` : '';
      const what = p.quarters === 0 ? `fully out, ${len}: still short of a quarter wave here, so it hears less than a long wire would`
        : p.mark ? `at ${len}: its own ${p.mark.label} mark`
        : p.quarters === 1 && p.ant.kind === 'whip' && p.cm <= p.ant.minCm ? `pushed all the way in, ${len}: near enough to a quarter wave`
        : p.quarters === 1 ? `pulled out to ${len}: a quarter wave${conn}`
        : `at ${len}: ${p.quarters === 3 ? 'three' : 'five'} quarter waves${conn}, resonant like a quarter wave`;
      const note = (p.quarters! >= 5 ? ' It works, but an antenna made for this band does better.' : '')
        + (!rated(p.ant, mhz) ? ` This is outside the ${p.ant.loMhz}–${p.ant.hiMhz} MHz it is made for, so expect weaker signals.` : '')
        + (receiveOnly(p.ant) && TALKS.has(app ?? '') ? ' It only receives: put on another antenna before you transmit.' : '');
      base = { short: `your ${p.ant.name} at ${p.quarters === 0 ? 'full length' : len}, ${way}`,
        detail: `Your ${p.ant.name}, ${what}, measured from the tip to the base of the connector, held ${way}.${note}\nOther antennas and tips: ${base.detail}`, pick: p, level: way === 'horizontal' };
    }
  }
  const off = mine && TRANSMITS.has(app ?? '') ? mine.find(receiveOnly) : undefined;
  if (off) base = { ...base, detail: `If your ${off.name} is on the radio, take it off first: it only receives.\n${base.detail}` };
  const extra: string[] = [];
  if (radio === 'rtlsdr' && (mhz < 24 || mhz > 1766)) extra.push(`An RTL-SDR does not reach ${mhz < 24 ? 'below 24 MHz without direct sampling (V3) or an upconverter' : 'above about 1766 MHz'}: this needs a HackRF.`);
  if (radio === 'hackrf' && mhz < 1) extra.push('A HackRF starts at 1 MHz.');
  if (/LNA|active|bias tee/i.test(base.detail) && radio) extra.push('The bias tee is in RADIO (top bar); switch it on only with an antenna or LNA that wants power.');
  return extra.length ? { ...base, detail: `${base.detail} ${extra.join(' ')}` } : base;
}
