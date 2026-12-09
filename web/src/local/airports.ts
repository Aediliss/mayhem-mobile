/**
 * FORK (local): the airports within about 50 miles of Wichita and the frequencies worth listening to (tower, ground,
 * ATIS, approach, the CTAF where there is no tower, the automated weather), so Flights can offer them as one-tap AM
 * channels. Data only; airports-ui.ts draws it.
 *
 * Every frequency is copied from the FAA's Airport Data and Information Portal (public domain), the airport's
 * "Facility Communications / Frequencies" and "Weather Data Services" tables, data effective EFFECTIVE, read on
 * CHECKED. Military UHF is marked uhf. Nothing is from AirNav or LiveATC. When the FAA's cycle changes a frequency,
 * change it here and re-run the tests.
 */

export const CHECKED = '2026-12-09';
export const EFFECTIVE = '2026-11-26';
const adip = (id: string) => `https://adip.faa.gov/agis/public/#/airportData/${id}`;

export interface AirFreq {
  hz: number;
  /** TOWER, GROUND, ATIS, APPROACH, CTAF, AWOS … as the FAA names it. */
  what: string;
  note?: string;
  /** Military UHF (225–400 MHz). */
  uhf?: boolean;
}

export interface Airport {
  id: string;
  name: string;
  town: string;
  towered: boolean;
  freqs: AirFreq[];
  source: string;
}

export const AIRPORTS: Airport[] = [
  { id: 'ICT', name: 'Eisenhower National', town: 'Wichita', towered: true, source: adip('ICT'), freqs: [
    { hz: 125_150_000, what: 'ATIS', note: 'recorded weather and runway in use' },
    { hz: 118_200_000, what: 'TOWER' },
    { hz: 121_900_000, what: 'GROUND' },
    { hz: 125_700_000, what: 'CLEARANCE' },
    { hz: 126_700_000, what: 'APPROACH / DEPARTURE', note: 'west (191–009°)' },
    { hz: 134_850_000, what: 'APPROACH / DEPARTURE', note: 'east (010–190°), above 4000 ft' },
    { hz: 134_800_000, what: 'APPROACH (CLASS C)', note: 'east (010–190°), 4000 ft and below' },
    { hz: 125_500_000, what: 'APPROACH', note: 'west, below 5000 ft and beyond 20 NM' },
    { hz: 121_500_000, what: 'EMERGENCY' },
    { hz: 257_800_000, what: 'TOWER', uhf: true },
    { hz: 348_600_000, what: 'GROUND', uhf: true },
  ] },
  { id: 'IAB', name: 'McConnell Air Force Base', town: 'Wichita', towered: true, source: adip('IAB'), freqs: [
    { hz: 124_650_000, what: 'ATIS', note: 'digital ATIS' },
    { hz: 127_250_000, what: 'TOWER' },
    { hz: 118_000_000, what: 'GROUND' },
    { hz: 269_900_000, what: 'ATIS', uhf: true },
    { hz: 291_775_000, what: 'TOWER', uhf: true },
    { hz: 275_800_000, what: 'GROUND', uhf: true },
  ] },
  { id: 'BEC', name: 'Beech Factory', town: 'Wichita', towered: true, source: adip('BEC'), freqs: [
    { hz: 126_800_000, what: 'TOWER', note: 'also the CTAF when the tower is closed' },
    { hz: 121_700_000, what: 'GROUND' },
    { hz: 119_450_000, what: 'AWOS', note: 'automated weather' },
  ] },
  { id: 'HUT', name: 'Hutchinson Regional', town: 'Hutchinson', towered: true, source: adip('HUT'), freqs: [
    { hz: 124_250_000, what: 'ATIS' },
    { hz: 118_500_000, what: 'TOWER', note: 'also the CTAF when the tower is closed' },
    { hz: 121_900_000, what: 'GROUND' },
    { hz: 125_500_000, what: 'APPROACH / DEPARTURE' },
  ] },
  { id: 'AAO', name: 'Colonel James Jabara', town: 'Wichita', towered: false, source: adip('AAO'), freqs: [
    { hz: 122_700_000, what: 'CTAF', note: 'pilots announce themselves; no tower' },
    { hz: 134_025_000, what: 'ASOS', note: 'automated weather' },
  ] },
  { id: 'CEA', name: 'Cessna Aircraft Field', town: 'Wichita', towered: false, source: adip('CEA'), freqs: [
    { hz: 122_900_000, what: 'CTAF' },
  ] },
  { id: 'EWK', name: 'Newton City-County', town: 'Newton', towered: false, source: adip('EWK'), freqs: [
    { hz: 123_000_000, what: 'CTAF' },
    { hz: 123_875_000, what: 'AWOS' },
  ] },
  { id: 'EQA', name: 'Captain Jack Thomas Memorial', town: 'El Dorado', towered: false, source: adip('EQA'), freqs: [
    { hz: 122_800_000, what: 'CTAF' },
    { hz: 120_875_000, what: 'AWOS' },
  ] },
  { id: 'WLD', name: 'Strother Field', town: 'Winfield / Arkansas City', towered: false, source: adip('WLD'), freqs: [
    { hz: 122_800_000, what: 'CTAF' },
    { hz: 118_025_000, what: 'ASOS' },
  ] },
];

/** Civil airband voice, MHz edges. */
export const AIRBAND = { lo: 108_000_000, hi: 137_000_000 };
/** Military UHF air. */
export const MILAIR = { lo: 225_000_000, hi: 400_000_000 };

/** "118.200", "291.775". */
export const airMhz = (hz: number) => (hz / 1e6).toFixed(3);
