/**
 * FORK: where this build is used: Wichita, Kansas (US). Home puts the apps that hear something here first and folds
 * the ones with nothing to hear here (European standards, the coast, 2G) away at the bottom; the region switches start
 * on the US plan; and the Satellites screen predicts passes for here until the device gives a position of its own.
 *
 * Change the numbers and the lists to move the build somewhere else. No DOM; main.ts and ui/launcher.ts read it.
 */

export interface HomeArea {
  /** What the headings call the place ("Popular near Wichita"). */
  short: string;
  /** The full name, for notes. */
  name: string;
  /** Downtown, close enough for satellite passes (a pass changes by seconds over tens of kilometers). */
  lat: number;
  lon: number;
  /** The plan the region switches start on. */
  region: 'US' | 'EU';
  /** The apps that hear the most here, in the order Home shows them. */
  popular: string[];
  /** The apps with little or nothing on the air here: folded at the bottom of Home, search still finds them. */
  rare: string[];
}

export const HOME_AREA: HomeArea = {
  short: 'Wichita',
  name: 'Wichita, Kansas',
  lat: 37.6872,
  lon: -97.3301,
  region: 'US',
  popular: [
    'audio',     // FM, AM, and NOAA weather radio with SAME alerts (tornado country)
    'fleet',     // police, fire and EMS trunking (P25)
    'adsb',      // Eisenhower (ICT), McConnell AFB and the aircraft plants: the sky is busy
    'uat',       // US general aviation on 978 MHz, with FIS-B weather radar
    'hd',        // FM stations with HD side channels
    'atsc',      // over-the-air TV
    'pager',     // hospital and fire paging around 929-932 MHz
    'devices',   // 315 / 433 / 915 MHz keys, remotes, tire sensors, weather stations
    'ham',
    'hamplus',   // local 2 m / 70 cm repeaters
    'gmrs',
    'sat',       // ISS, Meteor and the ham cubesats: what is overhead now
    'trains',    // BNSF and Union Pacific through town
    'ert',       // utility meters on 900 MHz
  ],
  rare: [
    'dab',       // not broadcast in the US
    'drm',       // almost no DRM aimed at North America
    'adsl',      // a European 868 MHz standard
    'navtex',    // coastal stations; Kansas is 1000 km from any
    'dsc',       // marine VHF, coastal
    'ais',       // ships: none within range of Kansas
    'gsm',       // the US carriers have switched 2G off
  ],
};

/** Where to compute look angles and passes: the device's own fix, else the home area. */
export function homeOr(home: { lat: number; lon: number } | null | undefined): { lat: number; lon: number; area: boolean } {
  return home ? { lat: home.lat, lon: home.lon, area: false } : { lat: HOME_AREA.lat, lon: HOME_AREA.lon, area: true };
}
