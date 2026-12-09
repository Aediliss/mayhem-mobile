/**
 * FORK (local): NOAA Weather Radio around Wichita: the transmitters heard within about 50 miles and the SAME codes of
 * the counties they cover, so Audio can offer them as one-tap channels and an alert banner can say whether it covers
 * Wichita. Data only; weather-radio-ui.ts draws it.
 *
 * Every entry is copied from the National Weather Service's own pages (public domain), checked on CHECKED:
 *   counties, SAME codes, call signs, frequencies: NWR County Coverage for Kansas, SOURCE_COUNTIES
 *   site names and the Wichita office's coverage notes: NWS Wichita, SOURCE_ICT
 *   WWF42's site (Oklahoma, not on the Wichita office's list): its NWR site page
 * Nothing here is from memory. When a station moves or a code changes, change it here and re-run the tests.
 */

export const CHECKED = '2026-12-09';
export const SOURCE_COUNTIES = 'https://www.weather.gov/nwr/county_coverage?State=KS';
export const SOURCE_ICT = 'https://www.weather.gov/ict/nwr';

export interface NwrStation {
  call: string;
  /** Where the transmitter is. */
  site: string;
  hz: number;
  /** The counties near Wichita it covers (from the county table), by name. */
  serves: string[];
  source: string;
}

export interface LocalCounty { name: string; same: string }

/** The county Wichita is in: an alert that names it is "here". */
export const HOME_COUNTY: LocalCounty = { name: 'Sedgwick', same: '020173' };

/** The counties within about 50 miles of Wichita, with their six-digit SAME codes (0 = whole county, 20 = Kansas). */
export const LOCAL_COUNTIES: LocalCounty[] = [
  HOME_COUNTY,
  { name: 'Butler', same: '020015' },
  { name: 'Cowley', same: '020035' },
  { name: 'Harper', same: '020077' },
  { name: 'Harvey', same: '020079' },
  { name: 'Kingman', same: '020095' },
  { name: 'Marion', same: '020115' },
  { name: 'McPherson', same: '020113' },
  { name: 'Reno', same: '020155' },
  { name: 'Sumner', same: '020191' },
];

/** Nearest and strongest first. */
export const NWR_STATIONS: NwrStation[] = [
  { call: 'KEC59', site: 'Wichita', hz: 162_550_000, source: SOURCE_COUNTIES,
    serves: ['Sedgwick', 'Butler', 'Cowley', 'Harper', 'Harvey', 'Kingman', 'Marion', 'McPherson', 'Reno', 'Sumner'] },
  { call: 'WWH22', site: 'Beaumont (Flint Hills)', hz: 162_500_000, source: SOURCE_COUNTIES, serves: ['Butler', 'Cowley'] },
  { call: 'WZ2511', site: 'Sharon (Gypsum Hills)', hz: 162_400_000, source: SOURCE_COUNTIES, serves: ['Harper', 'Kingman', 'Reno'] },
  { call: 'WWF42', site: 'Ponca City, OK', hz: 162_450_000, source: 'https://www.weather.gov/nwr/sites?site=WWF42', serves: ['Cowley', 'Sumner'] },
  { call: 'WXL71', site: 'Abilene', hz: 162_525_000, source: SOURCE_COUNTIES, serves: ['Marion', 'McPherson'] },
  { call: 'WXK92', site: 'Ellsworth', hz: 162_400_000, source: SOURCE_COUNTIES, serves: ['McPherson'] },
];

/** The seven NOAA Weather Radio channels. */
export const NWR_CHANNELS_HZ = [162_400_000, 162_425_000, 162_450_000, 162_475_000, 162_500_000, 162_525_000, 162_550_000];

/**
 * What an alert's location codes mean here, for the banner: "" when they say nothing about the area (no codes),
 * else a short tag. A code is PSSCCC: P the part of the county (0 all), SS the state (20 Kansas, 00 the whole US),
 * CCC the county (000 the whole state).
 */
export function alertAreaTag(codes: string[]): string {
  if (!codes.length) return '';
  const home = codes.some(c => {
    const ss = c.slice(1, 3), ccc = c.slice(3);
    return ss === '00' || (ss === HOME_COUNTY.same.slice(1, 3) && (ccc === '000' || ccc === HOME_COUNTY.same.slice(3)));
  });
  const part = codes.some(c => c.slice(1) === HOME_COUNTY.same.slice(1) && c[0] !== '0');
  if (home) return part ? ' · INCLUDES PART OF SEDGWICK CO. (WICHITA)' : ' · INCLUDES SEDGWICK CO. (WICHITA)';
  const near = LOCAL_COUNTIES.filter(k => codes.some(c => c.slice(1) === k.same.slice(1))).map(k => k.name.toUpperCase());
  if (near.length) return ` · NEARBY: ${near.join(', ')} · NOT SEDGWICK`;
  return ' · NOT THE WICHITA AREA';
}
