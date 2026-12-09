/**
 * FORK (local): ham repeaters and nets within about 50 miles of Wichita, so the Repeaters app can name a tile and
 * a card can say when the next net is. Data only; repeaters-ui.ts draws it.
 *
 * Every entry is copied from the page of the club that owns the repeater or runs the net, with that page as its
 * source, checked on CHECKED. Nothing is from RepeaterBook or RadioReference: their terms don't allow copying their
 * listings into a public site, and this fork is one. A repeater only listed there is left out on purpose.
 *
 * Nets change; a club's page is the word. When one moves, change it here and re-run the tests.
 */

export const CHECKED = '2026-12-09';

const WARC = 'https://www.warc1.org/our-repeaters/';
const TNC = 'https://tec-ni-chat.net/';
const RACES = 'https://racesofsedgwickcounty.org/repeaters/';
const FHARC = 'https://fharc.org/resources/commonly-used-amateur-radio-frequencies/';
const RCKARA = 'https://www.rckara.org/?page_id=14';
const NEWTON = 'https://www.newtonarc.org/';

export type RptMode = 'FM' | 'DMR' | 'C4FM' | 'FM/DMR';

export interface Repeater {
  /** Output, the frequency you listen on. */
  hz: number;
  /** Input minus output: −600 kHz or +600 kHz on 2 m, +5 MHz on 70 cm. */
  offset: number;
  /** CTCSS tone to transmit, Hz; null when the club says no tone, undefined when not analog. */
  tone?: number | null;
  mode: RptMode;
  /** The callsign when the club's page gives one. */
  call?: string;
  /** Town (and site when given). */
  place: string;
  /** The club that runs it. */
  club: string;
  /** Linked to the Southern Kansas Intertie (WARC's linked, simulcast system). */
  intertie?: boolean;
  note?: string;
  source: string;
}

export const REPEATERS: Repeater[] = [
  // Wichita Amateur Radio Club
  { hz: 146_790_000, offset: -600_000, tone: 103.5, mode: 'FM', call: 'W0SOE', place: 'Wichita (Wesley Hospital)', club: 'Wichita ARC', note: 'stand alone', source: WARC },
  { hz: 442_325_000, offset: 5_000_000, tone: 103.5, mode: 'FM', call: 'W0SOE', place: 'Wichita (Wesley Hospital)', club: 'Wichita ARC', intertie: true, note: 'hub of the Southern Kansas Intertie', source: WARC },
  { hz: 442_175_000, offset: 5_000_000, tone: 103.5, mode: 'FM', place: 'Wichita', club: 'Wichita ARC', note: 'temporary FM; to become DMR', source: WARC },
  { hz: 146_850_000, offset: -600_000, tone: 156.7, mode: 'FM', place: 'Derby', club: 'Wichita ARC', intertie: true, source: WARC },
  { hz: 146_820_000, offset: -600_000, tone: 103.5, mode: 'FM', place: 'Hutchinson (KWCH tower)', club: 'Wichita ARC', intertie: true, source: WARC },
  { hz: 444_650_000, offset: 5_000_000, tone: 103.5, mode: 'FM', place: 'Hutchinson (KWCH tower)', club: 'Wichita ARC', intertie: true, source: WARC },
  { hz: 443_525_000, offset: 5_000_000, tone: 156.7, mode: 'FM', place: 'Beaumont', club: 'Southern Kansas Intertie', intertie: true, source: WARC },
  { hz: 145_170_000, offset: -600_000, mode: 'DMR', place: 'Wichita', club: 'Wichita ARC', note: 'CC3, Brandmeister; TS2 static TG 31201', source: WARC },
  { hz: 442_250_000, offset: 5_000_000, mode: 'C4FM', call: 'W0SOE', place: 'Wichita', club: 'Wichita ARC', note: 'Fusion digital only; Wires-X room 43908', source: WARC },
  { hz: 145_130_000, offset: -600_000, mode: 'C4FM', place: 'Beaumont', club: 'Wichita ARC', note: 'Fusion digital only', source: WARC },
  // Air Capitol Tec-Ni-Chat ARC (Sedgwick County RACES uses them)
  { hz: 146_940_000, offset: -600_000, tone: 103.5, mode: 'FM', call: 'WA0RJE', place: 'Colwich', club: 'Tec-Ni-Chat ARC', note: 'narrow (12.5 kHz) recommended; RACES', source: TNC },
  { hz: 444_000_000, offset: 5_000_000, tone: 100.0, mode: 'FM/DMR', call: 'WA0RJE', place: 'Colwich', club: 'Tec-Ni-Chat ARC', note: 'tone for analog only; DMR TS1 CC1 TG1', source: TNC },
  // Flint Hills ARC
  { hz: 147_150_000, offset: 600_000, tone: null, mode: 'FM', call: 'KB0VAC', place: 'El Dorado', club: 'Flint Hills ARC', note: 'no tone; EchoLink KB0VAC-R', source: FHARC },
  // Reno County Kansas ARA
  { hz: 147_120_000, offset: 600_000, tone: 103.5, mode: 'FM', place: 'Hutchinson', club: 'Reno County ARA', source: RCKARA },
  // Newton ARC
  { hz: 146_610_000, offset: -600_000, tone: 103.5, mode: 'FM', call: 'W0BZN', place: 'Newton', club: 'Newton ARC', source: NEWTON },
];

/** Simplex calling frequencies (per Flint Hills ARC's frequency page). */
export const CALLING = [
  { hz: 146_520_000, what: '2 m national simplex calling frequency' },
  { hz: 446_000_000, what: '70 cm simplex calling frequency' },
];
export const CALLING_SOURCE = FHARC;

export interface Net {
  name: string;
  hz: number;
  /** 0 Sunday … 6 Saturday, Wichita time. */
  day: number;
  /** Minutes after midnight, Wichita time. */
  at: number;
  /** Skip the Nth such weekday of the month (a meeting night). */
  skipNth?: number;
  /** For a net that follows another, the time it can start (shown as "after …"). */
  after?: string;
  note?: string;
  source: string;
}

export const NETS: Net[] = [
  { name: 'Sedgwick County RACES net', hz: 146_940_000, day: 0, at: 18 * 60 + 30, note: 'radio checks; anyone may listen', source: RACES },
  { name: 'Tec-Ni-Chat club net', hz: 146_940_000, day: 0, at: 18 * 60 + 30, after: 'the RACES net', source: TNC },
  { name: 'Newton ARC Sunday night net', hz: 146_610_000, day: 0, at: 19 * 60, note: 'all amateurs welcome (club page last updated March 2025)', source: NEWTON },
  { name: 'Reno County ARA 2 m net', hz: 147_120_000, day: 2, at: 19 * 60, skipNth: 2, note: 'not on the 2nd Tuesday (meeting night)', source: RCKARA },
];

/**
 * SKYWARN (storm spotting). No club or NWS page gives a schedule or a net frequency for Wichita SKYWARN, so there is
 * no time here: these are only the repeaters a local group names, in its own words, for storm spotting. A third-party
 * list's "NWS liaison" frequency is left out on purpose (it named WARC's digital-only 145.13).
 */
export interface SkywarnRepeater { hz: number; who: string; says: string; source: string }
export const SKYWARN: SkywarnRepeater[] = [
  { hz: 146_940_000, who: 'Sedgwick County RACES', says: 'used for storm spotting and emergency backup', source: 'https://racesofsedgwickcounty.org/' },
  { hz: 444_000_000, who: 'Sedgwick County RACES', says: 'used for storm spotting and emergency backup', source: 'https://racesofsedgwickcounty.org/' },
  { hz: 146_610_000, who: 'Newton ARC', says: 'the club calls it its SKYWARN repeater', source: NEWTON },
];
/** Wichita SKYWARN site (run by Newton ARC; linked from NWS Wichita's page) and the NWS storm-report form. */
export const SKYWARN_INFO = {
  site: 'https://ict-skywarn.com/',
  linkedFrom: 'https://www.weather.gov/ict/',
  training: 'NWS Wichita holds spotter training in late winter and early spring; dates go on the SKYWARN site.',
  report: 'https://www.weather.gov/crh/stormreports?sid=ict',
};

/** Where to take the exam, per the Wichita ARC's Activities page. */
export const EXAMS = {
  text: 'Free license exams, usually the 2nd Saturday of the month, at MakeICT in Wichita (Laurel ARC VE team, run with the Wichita ARC). Find a session on hamstudy.org.',
  source: 'https://www.warc1.org/activities/',
};

/** The standard CTCSS tones, Hz. */
export const CTCSS = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8,
  123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9, 183.5, 186.2,
  189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1];

/** The local repeater on this output frequency (within 2.5 kHz), if any. */
export function repeaterAt(hz: number): Repeater | undefined {
  return REPEATERS.find(r => Math.abs(r.hz - hz) <= 2_500);
}

/** A Repeaters tile's name for a local machine: "W0SOE WICHITA", "WICHITA ARC DERBY". */
export function localRepeaterName(hz: number): string {
  const r = repeaterAt(hz);
  if (!r) return '';
  const town = r.place.replace(/\s*\(.*\)$/, '');
  return `${r.call ?? r.club} ${town}`.toUpperCase();
}

/** "−600 kHz", "+5 MHz". */
export function offsetText(o: number): string {
  const s = o < 0 ? '−' : '+';
  const a = Math.abs(o);
  return a >= 1e6 ? `${s}${a / 1e6} MHz` : `${s}${a / 1e3} kHz`;
}

/** Wichita's wall clock now, as parts: weekday 0-6, date, minutes after midnight. */
export function wichitaNow(now: Date): { y: number; m: number; d: number; dow: number; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(now).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, dow, min: +p.hour * 60 + +p.minute };
}

/**
 * The next nets from now, soonest first, each with the minutes until it starts (0 while it is in its first hour,
 * as on the air now). Counted on Wichita's calendar; across a daylight-saving change it can be an hour off.
 */
export function upcomingNets(now: Date, nets = NETS): { net: Net; inMin: number }[] {
  const t = wichitaNow(now);
  const out: { net: Net; inMin: number }[] = [];
  for (const net of nets) {
    for (let k = 0; k < 15; k++) {
      const day = new Date(Date.UTC(t.y, t.m - 1, t.d + k));
      if (day.getUTCDay() !== net.day) continue;
      if (net.skipNth && Math.ceil(day.getUTCDate() / 7) === net.skipNth) continue;
      const inMin = k * 1440 + net.at - t.min;
      if (inMin < -60) continue;                      // over (nets run about an hour)
      out.push({ net, inMin: Math.max(0, inMin) });
      break;
    }
  }
  return out.sort((a, b) => a.inMin - b.inMin);
}

/** "now", "in 45 min", "in 3 h", "Sun 6:30 PM". */
export function whenText(inMin: number, net: Net): string {
  if (inMin === 0) return 'on the air now';
  if (inMin < 60) return `in ${inMin} min`;
  if (inMin < 12 * 60) return `in ${Math.round(inMin / 60)} h`;
  const h = Math.floor(net.at / 60), m = net.at % 60;
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][net.day]} ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
