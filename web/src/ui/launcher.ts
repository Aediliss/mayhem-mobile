/**
 * FORK: the Home launcher's groups, search and the user's own choices (apps hidden, groups folded, apps used lately).
 * The fork grew the app list past sixty, and upstream's four headings (Receive held forty-five) became one long row; this
 * sorts every app into a plain-language group by what it listens to, finds an app by name or by what it hears, and keeps
 * what the user put away out of sight. No DOM: main.ts renders it and stores what comes out.
 */

export interface LaunchGroup { id: string; title: string; apps: string[] }

/** Every app in the order it appears on Home. An app left out of every group lands in OTHER, so nothing goes missing. */
export const LAUNCH_GROUPS: LaunchGroup[] = [
  { id: 'listen', title: 'Listen & Watch', apps: ['audio', 'hd', 'dab', 'drm', 'amhd', 'prowl', 'atsc', 'atsc3', 'atvx'] },
  { id: 'twoway', title: 'Scanner & Ham', apps: ['fleet', 'pager', 'ham', 'hamplus', 'cb', 'gmrs', 'js8', 'aprs'] },
  { id: 'air', title: 'Aircraft', apps: ['adsb', 'uat', 'airband', 'military', 'acars', 'adsl', 'navaid'] },
  { id: 'sea', title: 'Ships & Rescue', apps: ['ais', 'dsc', 'navtex', 'beacons'] },
  { id: 'space', title: 'Satellites & Weather', apps: ['sat', 'satcom', 'iridium', 'goes', 'meteor', 'sondes'] },
  { id: 'wireless', title: 'Phones & Wireless', apps: ['cell', 'gsm', 'nr', 'dect', 'btle', 'btbr', 'wlan', 'halow', 'nrf', 'lora', 'droneid', 'fpv'] },
  { id: 'around', title: 'Around You', apps: ['devices', 'protopirate', 'ert', 'trains'] },
  { id: 'analyze', title: 'Find & Analyze', apps: ['spectrum', 'search', 'lookingglass', 'analyzer', 'liveeye', 'capture', 'fox', 'jam', 'gps', 'survey', 'antcheck', 'duplex', 'doppler', 'evilcrow', 'flipper', 'firmware', 'dm32'] },
  { id: 'transmit', title: 'Transmit', apps: ['transmit', 'siggen', 'troll'] },
];

/** Words people search with that the title and blurb do not say. */
const ALSO: Record<string, string> = {
  audio: 'fm am radio music broadcast listen scanner station news talk sports noaa weather radio wx', hd: 'fm digital nrsc', dab: 'digital radio europe', drm: 'shortwave digital',
  amhd: 'am digital', atsc: 'television tv', atsc3: 'television tv', atvx: 'television tv', prowl: 'voice scanner',
  fleet: 'police fire ems trunking scanner radio sheriff cops ambulance firefighters 911 emergency', pager: 'hospital', ham: 'amateur radio ft8 cw morse ssb digital modes freedv sstv rtty psk 2m 70cm hf 146.52 simplex logbook log qso adif callsign lookup license',
  hamplus: 'amateur ham 2m 70cm repeater dmr d-star dstar fusion ysf p25 nxdn m17 net skywarn hand-held handheld ht', cb: 'citizens band trucker truck driver highway channel 19 two way radio', gmrs: 'frs murs family radio walkie talkie walkietalkie two way radio', js8: 'amateur ham chat', aprs: 'amateur ham map position',
  adsb: 'planes aircraft airplanes jets helicopters flight tracker mode s', airband: 'tower atis ground approach aviation am planes', duplex: 'antenna swr vswr filter cable loss sweep pluto', doppler: 'radar doppler motion pluto', military: 'air force navy hf skyking eam uhf aircraft', liveeye: 'eye diagram symbol fsk modulation digital constellation', uat: 'planes aircraft weather', acars: 'planes aircraft messages hfdl vdl2', adsl: 'planes flarm',
  navaid: 'vor ils aviation', ais: 'boats vessels marine', dsc: 'boats marine distress', navtex: 'marine weather', beacons: 'distress sos',
  sat: 'noaa apt weather satellite iss space station amsat ham amateur packet cubesat sstv', satcom: 'inmarsat', iridium: 'satellite phone', goes: 'weather satellite', meteor: 'weather satellite',
  sondes: 'balloon weather', cell: 'lte 4g phone', gsm: '2g phone', nr: '5g phone', dect: 'cordless phone', btle: 'bluetooth airtag tracker',
  btbr: 'bluetooth', wlan: 'wifi wi-fi zigbee', halow: 'wifi wi-fi 802.11ah s1g iot sub-ghz 900 868 915', nrf: 'keyboard mouse', lora: 'meshtastic', droneid: 'drone dji remote id', fpv: 'drone video camera',
  devices: 'car keys key fob keyfob remote control garage door opener gate doorbell thermometer weather station tpms tire pressure sensor 315 433', ert: 'power electric electricity gas water meter smart', trains: 'railroad railway locomotive',
  spectrum: 'analyzer', search: 'scan', lookingglass: 'sweep', analyzer: 'ook decode bits', capture: 'record iq', fox: 'direction finding ham hidden transmitter hunt bearing',
  jam: 'jammer interference', gps: 'jammer spoofing', survey: 'baseline report', antcheck: 'antenna test compare reception deaf sweep overload', dm32: 'baofeng dm-32uv dmr handheld programming codeplug channels cps radiofoundry flash', transmit: 'tx', troll: 'tx',
};

/** Everyday words with one best answer, whatever else also matches. Written without a plural s (see searchApps). */
const FIRST: Record<string, string> = {
  plane: 'adsb', airplane: 'adsb', aircraft: 'adsb', drone: 'droneid', boat: 'ais', ship: 'ais', police: 'fleet', fire: 'fleet', scanner: 'fleet',
  'walkie talkie': 'gmrs', 'weather radio': 'audio', 'weather balloon': 'sondes', radio: 'audio', key: 'devices', 'key fob': 'devices', phone: 'cell',
};

export interface LaunchApp { id: string; title: string; blurb: string }

/** Where Home is used (home-area.ts): its popular apps open the list, its rare ones close it. */
export interface LaunchArea { short: string; popular: string[]; rare: string[] }

/** The groups as they show: each with its apps (unknown ids dropped), OTHER for any app no group names. With an area,
 *  POPULAR NEAR <place> comes first and RARELY HEARD NEAR <place> last; an app sits in one of them or in its own group. */
export function groupApps(apps: LaunchApp[], area?: LaunchArea): { group: LaunchGroup; apps: LaunchApp[] }[] {
  const byId = new Map(apps.map(a => [a.id, a])), placed = new Set<string>();
  const take = (g: LaunchGroup) => ({ group: g, apps: g.apps.flatMap(id => { const a = byId.get(id); if (!a || placed.has(id)) return []; placed.add(id); return [a]; }) });
  const popular = area ? [take({ id: 'popular', title: `Popular near ${area.short}`, apps: area.popular })] : [];
  const rare = area ? take({ id: 'rare', title: `Rarely heard near ${area.short}`, apps: area.rare }) : null;
  const out = [...popular, ...LAUNCH_GROUPS.map(take)];
  const rest = apps.filter(a => !placed.has(a.id));
  if (rest.length) out.push({ group: { id: 'other', title: 'Other', apps: rest.map(a => a.id) }, apps: rest });
  if (rare) out.push(rare);
  return out.filter(g => g.apps.length);
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

/** Apps matching every word of the query (title, blurb, group, and the extra words above), best first: a title that
 *  starts with the query, then one containing it, then the rest. An empty query matches nothing. */
export function searchApps(apps: LaunchApp[], query: string): LaunchApp[] {
  // a plural finds the singular too: "drones" matches an app that says "drone"
  const words = norm(query).split(' ').filter(Boolean).map(w => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w); if (!words.length) return [];
  const first = FIRST[words.join(' ')];
  const groupOf = new Map(LAUNCH_GROUPS.flatMap(g => g.apps.map(id => [id, g.title] as const)));
  const scored = apps.flatMap(a => {
    const title = norm(a.title), own = ` ${title} ${norm(a.blurb)} ${norm(groupOf.get(a.id) ?? '')} `, hay = own + `${ALSO[a.id] ?? ''} `;
    if (!words.every(w => hay.includes(w))) return [];
    if (a.id === first) return [{ a, s: -1 }];
    const q = words.join(' ');
    // the name first, then the app's own words (its blurb, its group), then the extra words, each at a word start before inside one
    const s = title.startsWith(q) ? 0 : title.includes(q) ? 1 : words.every(w => own.includes(' ' + w)) ? 2 : words.every(w => hay.includes(' ' + w)) ? 3 : 4;
    return [{ a, s }];
  });
  return scored.sort((x, y) => x.s - y.s).map(x => x.a);
}

/** What the user chose: the apps hidden from Home, the groups folded shut, and the apps opened lately (newest first). */
export interface LaunchPrefs { hidden: Set<string>; folded: Set<string>; recent: string[] }
export const RECENT_MAX = 6;

export function loadLaunch(raw: string | null): LaunchPrefs {
  let o: { hidden?: unknown; folded?: unknown; recent?: unknown } = {};
  try { if (raw) o = JSON.parse(raw) ?? {}; } catch { o = {}; }
  const list = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return { hidden: new Set(list(o.hidden)), folded: new Set(list(o.folded)), recent: [...new Set(list(o.recent))].slice(0, RECENT_MAX) };
}
export const saveLaunch = (p: LaunchPrefs) => JSON.stringify({ hidden: [...p.hidden], folded: [...p.folded], recent: p.recent });

/** The app just opened goes to the front of the recent list. */
export function noteRecent(p: LaunchPrefs, id: string): void { p.recent = [id, ...p.recent.filter(x => x !== id)].slice(0, RECENT_MAX); }
export function toggleIn(s: Set<string>, id: string): void { if (s.has(id)) s.delete(id); else s.add(id); }

/** The bottom bar's apps on a fresh install (and for a bar never changed from upstream's every-app default): the
 *  everyday ones. The rest are a tap away on Home; Settings, BAR ticks more. */
export const BAR_STARTER = ['audio', 'fleet', 'ham', 'adsb', 'sat', 'pager', 'devices', 'spectrum'];   // Satellites where upstream's had Ships: nothing sails near Kansas

/** The bar's keys: the apps used lately that are not already pinned, then the pinned ones. */
export function barKeys(pinned: string[], recent: string[], max = 4): string[] {
  const rec = recent.filter(id => !pinned.includes(id)).slice(0, max);
  return [...rec, ...pinned];
}
