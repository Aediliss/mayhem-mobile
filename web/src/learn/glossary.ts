/**
 * FORK (learn): the beginner glossary. Plain meanings for the words the ham screens use without explaining them.
 * Pure data and lookups, no DOM: glossary-ui.ts shows it, test/glossary.test.ts checks it.
 */

export interface Term {
  /** Stable id, used by links and labels. */
  id: string;
  /** As shown, e.g. "CTCSS (PL tone)". */
  term: string;
  /** One or two plain sentences. */
  meaning: string;
  /** Other spellings and the control labels that mean this term (upper-case), e.g. SQL for squelch. */
  aka?: string[];
  /** Related term ids. */
  see?: string[];
}

export const GLOSSARY: Term[] = [
  { id: 'agc', term: 'AGC', meaning: 'Automatic gain control: evens out loud and quiet signals so you don\'t have to keep turning the volume.', aka: ['AUTOMATIC GAIN CONTROL'], see: ['gain'] },
  { id: 'adif', term: 'ADIF', meaning: 'The standard file format for logbooks. Export your log as ADIF to load it into another logging program or upload it to LoTW.', see: ['qso'] },
  { id: 'band-plan', term: 'Band plan', meaning: 'How a band is divided up: which part is for CW, data or voice, and which part your license class may use. The FCC rules set the legal limits; band plans add the voluntary conventions inside them.', aka: ['BAND PLAN'] },
  { id: 'bandwidth', term: 'Bandwidth', meaning: 'How wide a signal is, or how wide a slice the receiver listens to. Voice FM is about 12 kHz; SSB about 3 kHz; CW a few hundred Hz.', aka: ['BW', 'WIDTH'], see: ['passband'] },
  { id: 'callsign', term: 'Callsign', meaning: 'The identifier the FCC issues with your license, e.g. KD0ABC. You must say it at least every 10 minutes while talking and at the end of a contact.', aka: ['CALL', 'CALLSIGN'] },
  { id: 'ctcss', term: 'CTCSS (PL tone)', meaning: 'A low tone sent under your voice that tells a repeater to let you in. Each repeater lists the tone it needs, e.g. 88.5 Hz.', aka: ['CTCSS', 'PL', 'PL TONE', 'TONE'], see: ['dcs', 'repeater'] },
  { id: 'cw', term: 'CW', meaning: 'Continuous wave: Morse code, sent by switching a carrier on and off. The narrowest mode and the one that gets through when nothing else does.' },
  { id: 'db', term: 'dB', meaning: 'Decibels, a ratio of strengths. +3 dB is about double the power; +10 dB is ten times; +6 dB is one S-unit.', aka: ['DB', 'DBM'], see: ['s-meter'] },
  { id: 'dcs', term: 'DCS', meaning: 'Digital coded squelch: like CTCSS, but a repeating digital code instead of a tone.', see: ['ctcss'] },
  { id: 'deviation', term: 'Deviation', meaning: 'How far an FM signal\'s frequency swings with your voice. Ham voice FM uses about ±5 kHz; too much splatters onto neighbours.', aka: ['DEV'], see: ['fm'] },
  { id: 'doppler', term: 'Doppler', meaning: 'The shift in a satellite\'s frequency as it comes toward you (higher) and then moves away (lower). Satellite apps tune to follow it.' },
  { id: 'dummy-load', term: 'Dummy load', meaning: 'A resistor that soaks up transmitter power without radiating it, so you can test a transmitter without going on the air.' },
  { id: 'duplex', term: 'Duplex / simplex', meaning: 'Duplex: transmit and receive on different frequencies, as through a repeater. Simplex: both on one frequency, radio to radio.', aka: ['DUPLEX', 'SIMPLEX', 'SPLIT'], see: ['offset', 'repeater'] },
  { id: 'fm', term: 'FM / NFM / WFM', meaning: 'Frequency modulation: your voice moves the frequency. NFM (narrow) is for two-way voice radios and repeaters; WFM (wide) is broadcast radio.', aka: ['FM', 'NFM', 'WFM'], see: ['deviation'] },
  { id: 'ft8', term: 'FT8', meaning: 'A weak-signal digital mode: 15-second turns that exchange call, grid square and signal report, decoded by software from signals too weak to hear.', aka: ['FT4'], see: ['grid'] },
  { id: 'gain', term: 'Gain (LNA, VGA)', meaning: 'How much the receiver amplifies. The HackRF has two stages, LNA (at the antenna) and VGA (after mixing). More is not always better: too much overloads on strong signals.', aka: ['GAIN', 'LNA', 'VGA', 'RF GAIN'], see: ['agc'] },
  { id: 'grid', term: 'Grid square', meaning: 'A Maidenhead locator such as DM04: a box of the map 2° of longitude wide and 1° of latitude tall. Hams swap them to say roughly where they are.', aka: ['GRID', 'LOCATOR', 'MAIDENHEAD'] },
  { id: 'hf-vhf-uhf', term: 'HF / VHF / UHF', meaning: 'HF is 3–30 MHz, where signals can bounce off the ionosphere around the world. VHF is 30–300 MHz and UHF 300–3000 MHz, mostly line of sight.', aka: ['HF', 'VHF', 'UHF'] },
  { id: 'net', term: 'Net', meaning: 'A scheduled on-air meeting run by a net control station, who calls on stations in turn. A friendly place for a first transmission.', aka: ['NET CONTROL'] },
  { id: 'offset', term: 'Offset', meaning: 'How far a repeater\'s input is from its output: 600 kHz on 2 m, 5 MHz on 70 cm. You listen on the output and talk on the input.', aka: ['OFFSET', 'SHIFT'], see: ['repeater', 'duplex'] },
  { id: 'passband', term: 'Passband', meaning: 'The slice of frequencies the receiver lets through. A narrower filter cuts noise and neighbours; too narrow cuts the signal you want.', aka: ['FILTER', 'PASSBAND', 'PASSBAND SHIFT', 'PBT'], see: ['bandwidth'] },
  { id: 'pep', term: 'PEP', meaning: 'Peak envelope power: how transmit power is measured in the rules. A Technician may run 200 W PEP on HF.' },
  { id: 'psk31', term: 'PSK31', meaning: 'A keyboard-to-keyboard text mode, about typing speed, that fits in 31 Hz of spectrum.', aka: ['PSK', 'PSK63', 'PSK125'] },
  { id: 'ptt', term: 'PTT', meaning: 'Push to talk: hold to transmit, release to listen.', aka: ['PUSH TO TALK'] },
  { id: 'qso', term: 'QSO', meaning: 'A contact: a conversation between two stations. Logged with date, time, frequency, mode and the other station\'s callsign.', aka: ['CONTACT'] },
  { id: 'repeater', term: 'Repeater', meaning: 'A station on a high spot that receives on one frequency and retransmits on another at the same time, so handhelds can reach across town.', aka: ['RPT'], see: ['offset', 'ctcss'] },
  { id: 'rst', term: 'RST', meaning: 'Readability, Strength, Tone: the signal report. "59" on voice means perfectly readable, very strong; CW adds a tone digit, e.g. 599.', see: ['s-meter'] },
  { id: 'rtty', term: 'RTTY', meaning: 'Radioteletype: text sent as two alternating tones, one of the oldest digital modes on the air.', aka: ['RTTY'] },
  { id: 's-meter', term: 'S-meter', meaning: 'A signal strength meter in S-units, S1 to S9, then dB over S9 (S9+20). Each S-unit is about 6 dB.', aka: ['S METER', 'SMETER'], see: ['db', 'rst'] },
  { id: 'span', term: 'Span', meaning: 'How much spectrum the waterfall shows across the screen. Zoom in for detail, out to find signals.', aka: ['SPAN', 'ZOOM'], see: ['waterfall'] },
  { id: 'ssb', term: 'SSB, LSB, USB', meaning: 'Single sideband voice: half an AM signal with no carrier, so it goes farther on less power. By convention lower sideband below 10 MHz, upper above.', aka: ['SSB', 'LSB', 'USB'] },
  { id: 'squelch', term: 'Squelch', meaning: 'Mutes the speaker when no signal is present, so you hear silence instead of hiss. Set it just above the noise; OFF lets everything through.', aka: ['SQL', 'SQUELCH'] },
  { id: 'sstv', term: 'SSTV', meaning: 'Slow-scan TV: still pictures sent as audio tones. The ISS sends them on special occasions.' },
  { id: 'swr', term: 'SWR', meaning: 'Standing wave ratio: how well the antenna matches the radio. 1:1 is perfect; above about 2:1 power is reflected back toward the transmitter.' },
  { id: 'tle', term: 'TLE', meaning: 'Two-line element set: a satellite\'s orbit data. Refresh it so pass times stay right.' },
  { id: 'waterfall', term: 'Waterfall', meaning: 'A scrolling picture of the spectrum: frequency across, time down, brightness for strength. Signals show as bright lines.', see: ['span'] },
];

const byId = new Map(GLOSSARY.map(t => [t.id, t]));
const byLabel = new Map<string, Term>();
for (const t of GLOSSARY) for (const k of [t.term.toUpperCase(), ...(t.aka ?? [])]) if (!byLabel.has(k)) byLabel.set(k, t);

export function termById(id: string): Term | undefined { return byId.get(id); }

/** The term a control label stands for, e.g. "SQL" → Squelch. Exact match on the whole label, case ignored. */
export function termForLabel(label: string): Term | undefined {
  return byLabel.get(label.trim().replace(/\s+/g, ' ').toUpperCase());
}

/** Terms matching a search, best first: an exact other name (PL), the name, other names, then the meaning. Empty query: all, A to Z. */
export function searchGlossary(query: string): Term[] {
  const all = [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term, 'en', { sensitivity: 'base' }));
  const q = query.trim().toLowerCase();
  if (!q) return all;
  const rank = (t: Term) => (t.aka ?? []).some(a => a.toLowerCase() === q) ? 0
    : t.term.toLowerCase().startsWith(q) ? 1 : t.term.toLowerCase().includes(q) ? 2
    : (t.aka ?? []).some(a => a.toLowerCase().includes(q)) ? 3 : t.meaning.toLowerCase().includes(q) ? 4 : 9;
  return all.map(t => [rank(t), t] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}
