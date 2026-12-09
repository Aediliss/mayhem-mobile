/**
 * FORK (local): the licensed full-power FM and TV stations within about 50 miles (80 km) of Wichita, so Audio can
 * list FM by call sign and the TV app can hold a station's channel. Data only; broadcast-ui.ts draws it.
 *
 * Copied from the FCC's own FM Query and TV Query (public domain), licensed records within 80 km of downtown
 * Wichita (37°41'14" N, 97°19'48" W), read on CHECKED. mi is how far the transmitter is from downtown. A station's
 * name and format are not in the FCC record; Audio's RDS and the TV app's guide show what each calls itself.
 * Not from radio-locator, RabbitEars or any other directory. Re-run the queries (FM_QUERY, TV_QUERY) to refresh.
 */

export const CHECKED = '2026-12-09';
const AT = 'dist=80&dlat2=37&mlat2=41&slat2=14&NS=N&dlon2=97&mlon2=19&slon2=48&EW=W';
export const FM_QUERY = `https://transition.fcc.gov/fcc-bin/fmq?freq=88.1&fre2=107.9&serv=FM&status=L&list=4&${AT}`;
export const TV_QUERY = `https://transition.fcc.gov/fcc-bin/tvq?chan=2&cha2=36&status=L&list=4&${AT}`;

export interface FmStation {
  call: string;
  mhz: number;
  /** City of license. */
  city: string;
  /** FCC class: A (small) … C0 / C (large). */
  cls: string;
  /** Effective radiated power, kW. */
  kw: number;
  /** Transmitter distance from downtown Wichita, miles. */
  mi: number;
  facility: number;
}

/** By frequency. Two stations sharing a frequency are in different directions; the nearer wins in town. */
export const FM: FmStation[] = [
  { call: 'KBTL', mhz: 88.1, city: 'El Dorado', cls: 'A', kw: 0.4, mi: 26, facility: 83259 },
  { call: 'KJVL', mhz: 88.1, city: 'Hutchinson', cls: 'A', kw: 0.57, mi: 41, facility: 174370 },
  { call: 'KBCU', mhz: 88.1, city: 'North Newton', cls: 'A', kw: 0.15, mi: 27, facility: 4987 },
  { call: 'KYFW', mhz: 88.3, city: 'Wichita', cls: 'C3', kw: 17, mi: 1, facility: 5098 },
  { call: 'KMUW', mhz: 89.1, city: 'Wichita', cls: 'C1', kw: 100, mi: 12, facility: 72364 },
  { call: 'KHCC-FM', mhz: 90.1, city: 'Hutchinson', cls: 'C0', kw: 100, mi: 34, facility: 28158 },
  { call: 'KYWA', mhz: 90.7, city: 'Wichita', cls: 'C1', kw: 53, mi: 20, facility: 48537 },
  { call: 'KCFN', mhz: 91.1, city: 'Wichita', cls: 'C1', kw: 100, mi: 23, facility: 1692 },
  { call: 'KBDD', mhz: 91.9, city: 'Winfield', cls: 'C2', kw: 48, mi: 29, facility: 86319 },
  { call: 'KKGQ', mhz: 92.3, city: 'Newton', cls: 'C1', kw: 100, mi: 23, facility: 35020 },
  { call: 'KGKP', mhz: 92.7, city: 'Wellington', cls: 'C2', kw: 50, mi: 25, facility: 31894 },
  { call: 'KDGS', mhz: 93.5, city: 'Andover', cls: 'C3', kw: 15, mi: 5, facility: 70266 },
  { call: 'KCVW', mhz: 94.3, city: 'Kingman', cls: 'C1', kw: 100, mi: 12, facility: 6506 },
  { call: 'KICT-FM', mhz: 95.1, city: 'Wichita', cls: 'C1', kw: 100, mi: 13, facility: 63548 },
  { call: 'KWHK', mhz: 95.9, city: 'Hutchinson', cls: 'A', kw: 2.85, mi: 45, facility: 164086 },
  { call: 'KSOK-FM', mhz: 95.9, city: 'Winfield', cls: 'C3', kw: 15.2, mi: 47, facility: 31893 },
  { call: 'KZCH', mhz: 96.3, city: 'Derby', cls: 'C2', kw: 50, mi: 2, facility: 53599 },
  { call: 'KMPK', mhz: 96.7, city: 'McPherson', cls: 'A', kw: 6, mi: 49, facility: 15841 },
  { call: 'KBOB-FM', mhz: 97.1, city: 'Haven', cls: 'C2', kw: 18.5, mi: 13, facility: 59995 },
  { call: 'KRBB', mhz: 97.9, city: 'Wichita', cls: 'C0', kw: 100, mi: 12, facility: 39902 },
  { call: 'KNSS-FM', mhz: 98.7, city: 'Clearwater', cls: 'C2', kw: 50, mi: 24, facility: 23292 },
  { call: 'KTLI', mhz: 99.1, city: 'El Dorado', cls: 'C1', kw: 100, mi: 25, facility: 48540 },
  { call: 'KGHF', mhz: 99.7, city: 'Belle Plaine', cls: 'C2', kw: 50, mi: 25, facility: 15410 },
  { call: 'KVWF', mhz: 100.5, city: 'Augusta', cls: 'C3', kw: 25, mi: 10, facility: 164106 },
  { call: 'KFDI-FM', mhz: 101.3, city: 'Wichita', cls: 'C', kw: 100, mi: 13, facility: 72357 },
  { call: 'KZSN', mhz: 102.1, city: 'Hutchinson', cls: 'C0', kw: 100, mi: 12, facility: 61364 },
  { call: 'KACY', mhz: 102.5, city: 'Arkansas City', cls: 'A', kw: 6, mi: 47, facility: 77876 },
  { call: 'KHUT', mhz: 102.9, city: 'Hutchinson', cls: 'C1', kw: 100, mi: 45, facility: 18068 },
  { call: 'KEYN-FM', mhz: 103.7, city: 'Wichita', cls: 'C0', kw: 100, mi: 13, facility: 53151 },
  { call: 'KFXJ', mhz: 104.5, city: 'Augusta', cls: 'C2', kw: 47, mi: 9, facility: 37133 },
  { call: 'KFBZ', mhz: 105.3, city: 'Haysville', cls: 'C0', kw: 100, mi: 13, facility: 53153 },
  { call: 'KYQQ', mhz: 106.5, city: 'Arkansas City', cls: 'C0', kw: 100, mi: 30, facility: 37121 },
  { call: 'KTHR', mhz: 107.3, city: 'Wichita', cls: 'C1', kw: 100, mi: 12, facility: 53600 },
  { call: 'KWLS', mhz: 107.9, city: 'Winfield', cls: 'C2', kw: 50, mi: 38, facility: 14239 },
];

export type TvService = 'full' | 'class A' | 'low power' | 'fill-in';

export interface TvStation {
  call: string;
  /** The RF channel it is on the air on (not the channel number it shows; the guide gives that). */
  rf: number;
  city: string;
  service: TvService;
  kw: number;
  mi: number;
  facility: number;
}

/** By RF channel. "fill-in" is a station's second transmitter (FCC DRT), listed under the same call sign. */
export const TV: TvStation[] = [
  { call: 'KPTS', rf: 8, city: 'Hutchinson', service: 'full', kw: 32, mi: 35, facility: 33345 },
  { call: 'KAKE', rf: 10, city: 'Wichita', service: 'full', kw: 56.5, mi: 12, facility: 65522 },
  { call: 'KSCW-DT', rf: 12, city: 'Wichita', service: 'full', kw: 66.4, mi: 35, facility: 72348 },
  { call: 'KSNW', rf: 15, city: 'Wichita', service: 'full', kw: 650, mi: 12, facility: 72358 },
  { call: 'KPTS', rf: 17, city: 'Hutchinson', service: 'fill-in', kw: 13.7, mi: 8, facility: 33345 },
  { call: 'KWCH-DT', rf: 19, city: 'Hutchinson', service: 'full', kw: 1000, mi: 35, facility: 66413 },
  { call: 'K20PL-D', rf: 20, city: 'Wichita', service: 'low power', kw: 15, mi: 13, facility: 796166 },
  { call: 'KAKE', rf: 21, city: 'Wichita', service: 'fill-in', kw: 15, mi: 12, facility: 65522 },
  { call: 'KGPT-CD', rf: 24, city: 'Wichita', service: 'class A', kw: 15, mi: 13, facility: 190120 },
  { call: 'KSAS-TV', rf: 26, city: 'Wichita', service: 'full', kw: 350, mi: 12, facility: 11911 },
  { call: 'KFVT-LD', rf: 27, city: 'Wichita', service: 'low power', kw: 15, mi: 13, facility: 38217 },
  { call: 'K29NL-D', rf: 29, city: 'Wichita', service: 'low power', kw: 15, mi: 12, facility: 61044 },
  { call: 'KSMI-LD', rf: 30, city: 'Wichita', service: 'low power', kw: 15, mi: 13, facility: 56518 },
  { call: 'KDCU-DT', rf: 31, city: 'Derby', service: 'full', kw: 100, mi: 13, facility: 166332 },
  { call: 'KSCW-DT', rf: 33, city: 'Wichita', service: 'fill-in', kw: 15, mi: 5, facility: 72348 },
  { call: 'KMTW', rf: 35, city: 'Hutchinson', service: 'full', kw: 1000, mi: 20, facility: 77063 },
  { call: 'KWKD-LD', rf: 36, city: 'Wichita', service: 'low power', kw: 15, mi: 13, facility: 67886 },
];

/** The FM station on this frequency (within 50 kHz), nearest first. */
export function fmAt(hz: number): FmStation | undefined {
  return FM.filter(s => Math.abs(s.mhz * 1e6 - hz) <= 50_000).sort((a, b) => a.mi - b.mi)[0];
}
