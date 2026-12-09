/**
 * FORK (learn): the explain layer's content. One plain sentence per Ham Radio control: what it does and when to touch
 * it, and the Technician exam subelement whose questions cover it, checked against the 2026–2030 pool (T1 rules,
 * T2 operating, T4 station practices and receiver controls, T7 circuits, T8 signals and modes). Controls the pool
 * asks nothing about (S-meter, CW pitch, RST, ADIF) get no exam link. explain-ui.ts puts each under its control.
 *
 * Controls are found by the ids and data attributes already in upstream's markup. If upstream renames one, that
 * sentence just stops showing; nothing breaks (test/explain.test.ts checks every anchor still exists in main.ts).
 */

export interface Explain {
  id: string;
  /** CSS selector of the control, inside the Ham Radio screen. */
  sel: string;
  /** Only when the anchor's text matches (to tell apart captions without ids). */
  text?: RegExp;
  say: string;
  /** Technician subelement, for the "practice" link. */
  sub?: 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7' | 'T8' | 'T9';
}

export const EXPLAIN: Explain[] = [
  // the readout, on every tab that shows it
  { id: 'smeter', sel: '.smeter',
    say: 'Signal strength. S9 is strong; each S-unit is about 6 dB. Signal reports such as 5-9 use it.' },

  // RX
  { id: 'bands', sel: '[data-band]', sub: 'T1',
    say: 'Jumps to a calling frequency on that band. A Technician may use every mode on 6 m and up; on HF, voice only on 10 m (28.300–28.500 MHz) and CW on parts of 80, 40, 15 and 10 m.' },
  { id: 'modes', sel: '[data-hmode]', sub: 'T8',
    say: 'How the voice or tones ride on the signal. Repeaters and simplex on 2 m and 70 cm use NFM. HF voice uses LSB below 10 MHz and USB above. CW is Morse.' },
  { id: 'filter', sel: '#ham-widths', sub: 'T4',
    say: 'How wide a slice you hear. Narrower cuts noise and neighbours; too narrow makes voices muffled.' },
  { id: 'pbt', sel: '#pbt', sub: 'T4',
    say: 'Slides the filter up or down to dodge a nearby signal without retuning. Leave it at 0 unless something is splattering.' },
  { id: 'pitch', sel: '[data-pitch]',
    say: 'The tone you hear Morse at. Pick what is comfortable; it doesn\'t change what is received.' },
  { id: 'agc', sel: '[data-agc]', sub: 'T4',
    say: 'AGC evens out loud and quiet stations. SLOW for voice, FAST for CW, OFF only when measuring.' },
  { id: 'nr', sel: '#ham-nr', sub: 'T4',
    say: 'NR (noise reduction) softens hiss on weak SSB, but can make voices sound watery. NOTCH finds a steady whistle (a carrier) and removes it.' },
  { id: 'sql', sel: '[data-hsq]', sub: 'T4',
    say: 'Squelch mutes the speaker until a signal is this many dB above the background noise. 6 is a good start on FM; OFF to hear everything.' },
  { id: 'rev', sel: '#ham-rep', sub: 'T2',
    say: 'REV listens on the repeater\'s input instead of its output. If you hear the other station there, you could talk to them simplex.' },
  { id: 'bandplan', sel: '#ham-bp', sub: 'T1',
    say: 'Where each kind of activity lives on this band, and below it what your license class may do there.' },

  // MONITOR
  { id: 'mongrid', sel: '#mon-grid', sub: 'T2',
    say: 'Every FM channel in view at once; bright ones are talking now. Tap one to stay on it.' },
  { id: 'monmode', sel: '[data-monmode]',
    say: 'MIX plays everything that\'s open, LATEST jumps to the newest talker, LOCK holds one channel.' },
  { id: 'monsp', sel: '[data-monsp]', sub: 'T2',
    say: 'Raster is the channel spacing: US 2 m repeaters sit every 15–20 kHz and 70 cm every 25 kHz; 12.5 kHz catches the in-between ones. Threshold is how far above the noise a channel must be to count as open.' },

  // DIGITAL
  { id: 'digi', sel: '[data-digi]', sub: 'T8',
    say: 'Each button decodes one digital mode. Good first tries: FT8 (weak-signal contacts on HF), APRS (positions on 144.390 MHz) and SSTV (pictures, sometimes from the ISS).' },
  { id: 'digiset', sel: '[data-pskhz]', sub: 'T8',
    say: 'PSK Hz, OLIVIA, DOMINO/THOR, AFSK and RTTY are settings the other station chose. Start with the default; change one only if nothing decodes.' },

  // TX
  { id: 'ptt', sel: '#ptt', sub: 'T1',
    say: 'Hold to talk, release to listen. Say your callsign at least every 10 minutes and at the end of the contact.' },
  { id: 'offset', sel: '.caption', text: /offset applied/, sub: 'T2',
    say: 'Repeaters listen on one frequency and repeat on another. The app adds the offset for you (600 kHz on 2 m, 5 MHz on 70 cm).' },
  { id: 'dev', sel: '[data-dev]', sub: 'T7',
    say: 'How far your FM voice swings. ±5 kHz is standard ham FM; ±2.5 kHz for narrowband repeaters.' },
  { id: 'tone', sel: '[data-tone]', sub: 'T2',
    say: 'A sub-audible tone many repeaters need before they\'ll repeat you. The repeater\'s listing gives its tone; without it you won\'t be heard.' },
  { id: 'gain', sel: '[data-txg]', sub: 'T1',
    say: 'Transmit power. The rules say to use the least power that gets the contact through.' },

  // LOG
  { id: 'rst', sel: '#q-rsts',
    say: 'RST: Readability (1–5), Strength (1–9), and Tone for CW (1–9). 59 means perfectly readable and strong.' },
  { id: 'grid', sel: '#q-grid', sub: 'T8',
    say: 'Grid is the other station\'s 4- or 6-character Maidenhead locator, such as EM17. QTH is where they are.' },
  { id: 'adif', sel: '#log-export',
    say: 'ADIF is the standard log file. Upload it to LoTW or QRZ to confirm contacts.' },
];

export const SUB_NAME: Record<string, string> = {
  T0: 'Safety', T1: 'Rules', T2: 'Operating', T3: 'Propagation', T4: 'Practices', T5: 'Electrical',
  T6: 'Components', T7: 'Circuits', T8: 'Signals', T9: 'Antennas',
};
