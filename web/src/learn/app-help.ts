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
  /** A button under the lines: open an app, optionally tuned. */
  go?: { label: string; app: string; mode?: string; hz?: number };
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
  // ── the other apps: what each is, and where it touches the exam ──
  { app: 'audio', title: 'Audio: AM, FM and SSB', lines: [
    'WFM is broadcast FM, NFM is two-way FM (repeaters, weather, public safety), AM is airband and shortwave, USB and LSB are single sideband, which hams use for voice on HF (exam T8).',
    'SQL (squelch) mutes the hiss until a signal is stronger than the setting. Raise it until the noise just goes quiet.',
    'SCAN hops between your FAVES: star a few frequencies with ☆ first, and it stops on whichever one is busy.',
  ], go: { label: 'NOAA WEATHER · 162.550 ›', app: 'audio', mode: 'NFM', hz: 162_550_000 } },
  { app: 'spectrum', title: 'Spectrum: reading the trace', lines: [
    'RBW (resolution bandwidth) is how finely the screen is cut: narrower shows two close signals apart but draws slower.',
    'The noise floor is the flat bottom of the trace with nothing on the air. A signal is only as good as how far it stands above it.',
    'MARKERS read the exact frequency and level of a point; NOISE measures the floor. Once licensed, this is how you check your own signal is clean and on frequency.',
  ] },
  { app: 'fleet', title: 'Dispatch is not ham radio', lines: [
    'Police, fire and city services on trunked systems. Listening is legal in most places; nothing here is on the ham exam.',
  ] },
  { app: 'pager', title: 'Pagers are not ham radio', lines: [
    'Hospital, fire and business pagers. Not on the ham exam, and in the US what you read here is private: don\'t repeat it.',
  ] },
  { app: 'adsb', title: 'Flights: range is line of sight', lines: [
    'Planes are heard 200+ miles away because they are high up: VHF and UHF go about as far as you could see, so height beats power (exam T3). The same is why repeaters sit on hills.',
  ] },
  { app: 'uat', title: 'Flight UAT: range is line of sight', lines: [
    'Small planes send position on 978 MHz. Like all VHF and UHF, it reaches about as far as a straight line can see: antenna height matters more than power (exam T3).',
  ] },
  { app: 'ais', title: 'Ships: what AIS is', lines: [
    'Ships broadcast name, position and course on 161.975 and 162.025 MHz, the marine VHF band. Not ham radio.',
  ] },
  { app: 'dsc', title: 'Marine DSC: what it is', lines: [
    'Digital calling on marine channel 70: a boat\'s radio sends distress alerts and calls other boats by number. Not ham radio.',
  ] },
  { app: 'navtex', title: 'NAVTEX: what it is', lines: [
    'Coast stations send weather and navigation warnings to ships as text, on 518 kHz (English) and 490 kHz. Not ham radio.',
  ] },
  { app: 'beacons', title: 'Beacons: what they are', lines: [
    'Emergency beacons on boats (EPIRB), people (PLB) and aircraft (ELT) send a 406 MHz burst to rescue satellites. Not ham radio, but hams help find lost ones with direction finding.',
  ] },
  { app: 'meteor', title: 'Meteor: catching a pass', lines: [
    'Meteor-M weather satellites cross the sky a few times a day, about 15 minutes each. Satellites lists when they are up next (METEOR M2-3 and M2-4).',
  ], go: { label: 'NEXT PASSES IN SATELLITES ›', app: 'sat' } },
  { app: 'goes', title: 'GOES: a satellite that stays put', lines: [
    'GOES is geostationary: it sits over the equator and never moves in your sky, so there are no passes to wait for. Aim the dish once.',
  ] },
];

/** The line added to the top of the RADIO panel. */
export const RADIO_START = 'Start here: leave AGC on and the amp off. Change them only when something sounds wrong: too weak, turn the amp on; distorted or full of phantom signals, lower the gain.';
