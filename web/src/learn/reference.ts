/**
 * FORK (learn): reference cards for a new ham, shown by reference-ui.ts. Short, US (FCC / ARRL band plan), and each
 * one something the Technician exam asks or a first contact needs. Data only, so a change is one edit here.
 */

export interface Card {
  id: string;
  title: string;
  /** One line under the title. */
  intro?: string;
  /** Two-column rows: [left, right]. */
  rows?: [string, string][];
  /** Numbered steps. */
  steps?: string[];
  /** A closing line. */
  note?: string;
  /** Extra search words. */
  keys: string;
}

export const PHONETIC: [string, string][] = [
  ['A', 'Alfa'], ['B', 'Bravo'], ['C', 'Charlie'], ['D', 'Delta'], ['E', 'Echo'], ['F', 'Foxtrot'], ['G', 'Golf'],
  ['H', 'Hotel'], ['I', 'India'], ['J', 'Juliett'], ['K', 'Kilo'], ['L', 'Lima'], ['M', 'Mike'], ['N', 'November'],
  ['O', 'Oscar'], ['P', 'Papa'], ['Q', 'Quebec'], ['R', 'Romeo'], ['S', 'Sierra'], ['T', 'Tango'], ['U', 'Uniform'],
  ['V', 'Victor'], ['W', 'Whiskey'], ['X', 'X-ray'], ['Y', 'Yankee'], ['Z', 'Zulu'],
];
const DIGITS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const SAY = new Map<string, string>([...PHONETIC, ...DIGITS.map((d, i) => [String(i), d] as [string, string])]);

/** A callsign spelled out the way you say it on the air: "KE0ABC" → "Kilo Echo Zero Alfa Bravo Charlie". */
export function spellCallsign(call: string): string {
  return [...call.toUpperCase()].map(c => (c === '/' ? 'Stroke' : SAY.get(c))).filter((w): w is string => !!w).join(' ');
}

export const CARDS: Card[] = [
  {
    id: 'phonetic', title: 'Phonetic alphabet',
    intro: 'The ITU words for letters, so a callsign survives noise. The FCC encourages them on voice (T1A03).',
    rows: PHONETIC.map(([l, w]) => [l, w]),
    note: 'Numbers are said plainly: zero, one, two… Say "zero", not "oh", so it isn\'t heard as the letter O.',
    keys: 'alfa bravo charlie spell callsign letters words nato itu',
  },
  {
    id: 'qcodes', title: 'Q-codes',
    intro: 'Three-letter shorthand from the telegraph days, still used on voice and CW. As a question, add "?".',
    rows: [
      ['QSO', 'A contact: a conversation between two stations'],
      ['QTH', 'My location is…'],
      ['QSL', 'I confirm receipt (and a QSL card confirms a contact)'],
      ['QRZ', 'Who is calling me?'],
      ['QRM', 'Interference from other stations (man-made)'],
      ['QRN', 'Static and noise from nature, such as lightning'],
      ['QSY', 'Change frequency'],
      ['QRP', 'Low power (5 W or less on CW)'],
      ['QRT', 'Stop sending; closing down the station'],
      ['QSB', 'Your signal is fading'],
    ],
    note: 'The exam asks QRM (interference from other stations) and QSY (changing frequency): T2B10 and T2B11.',
    keys: 'q signals qth qsl qrz qrm qrn qsy qrp qrt qsb qso',
  },
  {
    id: 'rst', title: 'Signal reports (RST)',
    intro: 'Readability, Strength, Tone. Voice reports give two digits, CW three.',
    rows: [
      ['R 1–5', '1 unreadable · 3 readable with difficulty · 5 perfectly readable'],
      ['S 1–9', '1 faint · 5 fairly good · 9 extremely strong (the S-meter\'s S9)'],
      ['T 1–9', 'CW only: 1 rough hum · 9 pure, perfect tone'],
      ['59', 'Voice: perfectly readable, very strong'],
      ['599', 'CW: perfectly readable, very strong, perfect tone'],
      ['57', 'Readable, moderately strong: an honest report'],
    ],
    note: 'Give the report you hear, not the habit of 59. On FM repeaters people say "full quieting" or "a little scratchy" instead.',
    keys: 'readability strength tone report 59 599 s meter',
  },
  {
    id: 'repeater', title: 'Your first repeater contact',
    intro: 'You may transmit as soon as your license grant shows up in the FCC\'s database (T1C10). A script for 2 m or 70 cm FM:',
    steps: [
      'Find a local repeater (the Repeaters app, or RepeaterBook) and note its output frequency, offset and CTCSS tone.',
      'Set the tone and let the radio apply the offset. Listen for a few minutes first to hear how people talk there.',
      'Key up, wait a beat, then: "KE0ABC monitoring" (your callsign, said clearly). Or answer a call: "W1AW, this is KE0ABC."',
      'Leave a second or two between overs so others can break in, and keep each over short: many repeaters time out after about 3 minutes.',
      'Say your callsign, in English, at least every 10 minutes and at the end of the contact (§97.119; T1F02, T1F04). "73" means best regards.',
      'If someone says "break" or "emergency", stop and give them the frequency.',
    ],
    note: 'Nets are scheduled check-ins: listen to one first, then check in when net control asks for new stations.',
    keys: 'first contact script repeater monitoring identify id 10 minutes 73 net break kerchunk',
  },
  {
    id: 'twometer', title: '2 m band plan (144–148 MHz)',
    intro: 'The ARRL plan most US areas follow. A Technician may use all of it, every mode.',
    rows: [
      ['144.000–144.100', 'CW (moonbounce at the bottom)'],
      ['144.200', 'SSB calling frequency'],
      ['144.390', 'APRS, North America'],
      ['144.600–144.900', 'Repeater inputs'],
      ['145.100–145.500', 'Repeater outputs (input 600 kHz below)'],
      ['145.800–146.000', 'Satellites (the ISS on 145.800)'],
      ['146.400–146.580', 'FM simplex'],
      ['146.520', 'National FM simplex calling frequency (T2A02)'],
      ['146.610–147.390', 'Repeater outputs: below 147 the input is 600 kHz down, from 147 up it is 600 kHz up'],
      ['147.420–147.570', 'FM simplex'],
    ],
    note: 'Common 2 m repeater offset: ±600 kHz (T2A01).',
    keys: 'two meter 2m 146.52 144.39 aprs simplex calling repeater offset 600 khz satellite iss',
  },
  {
    id: 'seventy', title: '70 cm band plan (420–450 MHz)',
    intro: 'Technicians may use all of it. Near some borders and military sites, 420–430 MHz is off limits.',
    rows: [
      ['432.100', 'SSB / CW calling frequency'],
      ['435–438', 'Satellites'],
      ['442–445', 'Repeater outputs, input 5 MHz up (local plans vary)'],
      ['446.000', 'National FM simplex calling frequency'],
      ['447–450', 'Repeater outputs, input 5 MHz down (local plans vary)'],
    ],
    note: 'Common 70 cm repeater offset: ±5 MHz (T2A03).',
    keys: 'seventy centimeter 70cm 440 446 uhf repeater offset 5 mhz simplex',
  },
  {
    id: 'formulas', title: 'Formulas the exam asks',
    intro: 'Cover one letter with your thumb: what is left shows how to find it.',
    rows: [
      ['E = I × R', 'Ohm\'s law: volts = amps × ohms. I = E ÷ R, R = E ÷ I (T5D)'],
      ['P = E × I', 'Power in watts = volts × amps. 13.8 V at 10 A is 138 W (T5C)'],
      ['λ (m) = 300 ÷ f (MHz)', '146 MHz → about 2 m; 7 MHz → about 43 m (T3B)'],
      ['¼-wave whip (in)', '≈ 2808 ÷ f (MHz): about 19 in for 146 MHz'],
      ['3 dB', 'Twice the power (or half, going down); 6 dB is four times, 10 dB ten times (T5B)'],
      ['k · M · G', 'kilo 1,000 · mega 1,000,000 · giga 1,000,000,000 (T5B)'],
      ['m · µ · p', 'milli 1/1,000 · micro 1/1,000,000 · pico 1/1,000,000,000,000'],
    ],
    note: 'A 1/2-wave dipole is twice the 1/4-wave length, about 468 ÷ f (MHz) feet in total.',
    keys: 'ohm ohms law volts amps watts power wavelength meters decibel db prefix kilo mega milli micro pico math formula dipole',
  },
];

/** Cards whose words contain the query (all of them, in order, for an empty query). */
export function searchCards(query: string): Card[] {
  const t = query.trim().toLowerCase();
  if (!t) return CARDS;
  return CARDS.filter(c => [c.title, c.intro ?? '', c.note ?? '', c.keys, ...(c.steps ?? []), ...(c.rows ?? []).flat()].join(' ').toLowerCase().includes(t));
}
