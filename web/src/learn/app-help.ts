/**
 * FORK (learn): "new here?" help for the ham-adjacent apps a new ham listens with: what the screen is, what to try
 * first and what its words mean. app-help-ui.ts puts each at the top of its app's controls. Data only.
 */

export interface AppHelp {
  /** The app id (the view's class). */
  app: string;
  title: string;
  /** Short lines, read top to bottom. */
  lines: string[];
}

export const APP_HELP: AppHelp[] = [
  { app: 'hamplus', title: 'Repeaters: your first listen', lines: [
    'Open it, wait for a tile to light up, tap it. That is a repeater or simplex channel with someone talking on it now.',
    'A repeater sits on a high spot and re-sends on one frequency what it hears on another, so handhelds reach across town.',
    'Tile marks: linked means two channels carry the same audio (heard once); input heard means the talker\'s own signal was caught on the repeater\'s input; net control is the station running a net.',
    'A net is a scheduled on-air meeting: net control calls for check-ins and each station gives its callsign in turn. Listening to one is the best way to learn how contacts go.',
  ] },
  { app: 'aprs', title: 'APRS: what you are seeing', lines: [
    'Stations beacon their position, and sometimes weather or a short message, on one shared frequency: 144.390 MHz in North America.',
    'The number after a callsign (its SSID) says what kind of station it is: -9 a car, -7 a handheld, -1 or -13 a weather station or digipeater, none a home station.',
    'Digipeaters are relays on hills that repeat beacons so they travel farther; igates pass them to the internet (aprs.fi).',
    'Give it a few minutes: beacons go out every few minutes, more often from moving cars.',
  ] },
  { app: 'sat', title: 'Satellites: your first catch', lines: [
    'Try the ISS first: 145.800 MHz FM. UP NOW & NEXT shows when it is overhead; a pass lasts 5 to 15 minutes, horizon to horizon.',
    'Doppler: a satellite\'s frequency slides as it comes toward you and then moves away (about ±3.5 kHz on 2 m). TRACK DOPPLER follows it so the signal stays in the filter.',
    'Low passes are weak; one that climbs above 30° is the one to try. Outdoors beats indoors, and a vertical whip is fine to start.',
    'PUSH TO TALK · UPLINK transmits to the satellite: it stays locked until you are licensed, like every transmit button.',
  ] },
  { app: 'js8', title: 'JS8: before you press anything', lines: [
    'JS8 is keyboard-to-keyboard chat that gets through weak HF conditions, at about one line every 15 seconds.',
    'HEARTBEAT and CQ both transmit. Both stay locked until you are licensed; until then, everything here is listening.',
    'In HEARD, SNR is how far above the noise a station is (−20 dB is weak but readable) and offset is where in the audio passband it sits.',
    'JS8 is HF data, so a Technician may send it only on 10 m (28.078 MHz). 40 m and 20 m take a General license.',
  ] },
  { app: 'fox', title: 'Fox hunt: finding a hidden transmitter', lines: [
    'A club hides a small transmitter (the fox) and everyone tracks it down by signal strength. Good fun, and a good way to meet local hams.',
    'Tune the fox\'s frequency, set WIDTH to match it (12.5 kHz for narrow FM), then walk: the level rises as you get closer.',
    'Point a directional antenna, or your body as a shield, around a circle and enter the strongest direction in HEADING. Two headings from two spots cross at the fox.',
    'Close in, the signal swamps everything: drop GAIN to LOW so the level still changes.',
  ] },
  { app: 'cb', title: 'CB is not ham radio', lines: [
    'Citizens Band needs no license and no exam, and it is not part of the ham exam. 40 channels at 27 MHz, AM mostly, channel 19 for truckers.',
  ] },
  { app: 'gmrs', title: 'GMRS and FRS are not ham radio', lines: [
    'GMRS needs an FCC license but no exam (one license covers your family); FRS radios need neither. Neither counts toward the ham exam, and ham rules don\'t apply here.',
  ] },
];

/** The line added to the top of the RADIO panel. */
export const RADIO_START = 'Start here: leave AGC on and the amp off. Change them only when something sounds wrong: too weak, turn the amp on; distorted or full of phantom signals, lower the gain.';
