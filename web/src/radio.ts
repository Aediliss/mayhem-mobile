/**
 * What the app needs from a radio, so it can drive more than one.
 *
 * A HackRF and an RTL-SDR are not interchangeable and pretending otherwise would only move the surprise from
 * connect time to the middle of a session. They differ in what they can tune, how fast they can sample, how
 * their gain is arranged, and whether they can transmit at all. So each one declares its limits and the app
 * asks, rather than trying something and reading the wreckage afterwards.
 */

import type { DeliveryMeter, Gap } from './delivery.js';

export type RadioKind = 'hackrf' | 'rtlsdr' | 'pluto' | 'file' | 'audio';   // FORK: 'file' = a recording (fileradio.ts), 'audio' = audio in (audioradio.ts)

/** The envelope a radio will work inside. Everything here is hardware, not preference. */
export interface RadioLimits {
  minHz: number;
  maxHz: number;
  /** Sample rates the part will accept, as inclusive ranges in hertz. */
  rates: [number, number][];
  canTransmit: boolean;
  /**
   * The widest span the views open at on their own: clean across its whole width and with no dropped buffers. An
   * app that needs more can still ask for any rate in [rates].
   */
  cleanRate?: number;
  /** FORK: the radio samples this fast, but only stretches of it arrive (a HackRF on an iPhone, netrf.ts). Enough for an app
   *  that lives on short bursts ([AppNeeds.bursts]), and no use to the others, so it is not in [rates]. */
  burstRate?: number;
  /**
   * Receive and transmit at the same time. A HackRF is half-duplex (TX and RX share one path); a Pluto's AD936x
   * has separate RX and TX chains, so it can do both at once - the basis of the full-duplex app. Absent = false.
   */
  fullDuplex?: boolean;
}

/** The widest rate a view should open at on this radio (see [RadioLimits.cleanRate]). */
export function cleanWidest(r: RadioLimits): number {
  const widest = Math.max(...r.rates.map(([, hi]) => hi));
  return Math.min(widest, r.cleanRate ?? widest);
}

/** Where samples and news about the radio go. Both drivers emit signed eight-bit IQ, whatever the wire carries. */
export interface RadioEvents {
  onIq: (buf: Int8Array) => void;
  onLog: (line: string) => void;
  onStatus: (line: string) => void;
  /** Samples the radio sent never arrived (delivery.ts), told after the buffers around the gap. */
  onGap?: (gap: Gap) => void;
}

export interface Radio {
  readonly kind: RadioKind;
  /** What to call it on screen, once bring-up has found out what it actually is. */
  readonly label: string;
  readonly limits: RadioLimits;
  targetFreqHz: number;
  targetRateHz: number;
  running: boolean;
  open(): Promise<void>;
  run(): Promise<void>;
  stop(): void;
  /** On page unload: abort any in-flight reads and close the USB device, so a refresh can re-claim it without a replug.
   *  Best effort and synchronous-fire (the page is going away); absent on a radio with no local device (a network one). */
  releaseNow?(): void;
  /**
   * Gain, in the three terms the interface offers. A radio that has fewer knobs than this maps them onto what
   * it does have and says so in its own control panel, rather than silently ignoring one.
   */
  setGain(lnaDb: number, vgaDb: number, amp: boolean): void;
  /** Crystal correction in parts per million, used when [RadioCaps.ppm]. */
  ppm: number;
  /** Which knobs this radio really has, for the RADIO panel. Only what bring-up has found is listed. */
  readonly caps: RadioCaps;
  /** Samples delivered against wall time, at the rate streaming now. */
  readonly delivery: DeliveryMeter;
}

/**
 * One transmission: the LO it goes out on, the rate [fill] makes samples at (signed eight-bit I/Q, interleaved;
 * it returns the bytes it wrote, 0 when done), and the gain in HackRF terms (TX VGA 0 to 47 dB plus a 14 dB amp),
 * which a radio with another gain maps onto its own.
 */
export interface TxJob {
  label: string;
  freqHz: number;
  rateHz: number;
  txVgaDb: number;
  amp: boolean;
  fill: (buf: Int8Array) => number;
  onDone: (err: string | null) => void;
}

/** A radio that can send: the HackRF (half duplex, receive pauses) and the Pluto (full duplex, receive carries on). */
export interface TxRadio {
  readonly kind: RadioKind;
  running: boolean;
  targetFreqHz: number;
  transmit(job: TxJob): boolean;
  abortTx(): void;
  /** Move the transmitter mid-transmission (a hopper), where the radio can. */
  retuneTx?(hz: number): void;
}

/**
 * The settings a radio can take beyond frequency, one flag per control on the RADIO panel. A control whose flag
 * is false is not drawn at all: a switch that moves and changes nothing is worse than no switch.
 */
export interface RadioCaps {
  /** A HackRF's two receive stages: LNA 0-40 dB in 8s and VGA 0-62 dB in 2s. */
  stagedGain: boolean;
  /** An RTL-SDR's single tuner gain, 0-48.8 dB. */
  tunerGain: boolean;
  /** The HackRF's +14 dB front-end amplifier. */
  amp: boolean;
  /** DC on the antenna port for an inline LNA: HackRF antenna power (3.3 V), RTL-SDR Blog bias tee (4.5 V). */
  biasT: boolean;
  /** Volts the bias tee puts out, for the warning. */
  biasVolts: number;
  /** The R82xx tuner's own automatic gain. */
  tunerAgc: boolean;
  /** The RTL2832U's digital AGC. */
  rtlAgc: boolean;
  /** Crystal correction in parts per million. */
  ppm: boolean;
  /** HF by direct sampling of the ADC's Q branch (R820T/R820T2 only). */
  directSampling: boolean;
  /** The MAX2837's baseband filter bandwidths, in hertz; empty when the radio has no choice. */
  bbFilters: number[];
  /** One RF gain across the chip's whole range (a Pluto's AD936x), driven by the app's VGA then LNA steps. */
  oneGain?: boolean;
  /** The transceiver's own automatic gain (the AD936x's slow attack), in place of the app's. */
  hwAgc?: boolean;
}

/** Sample rates worth offering by hand, highest first; each radio shows the ones it accepts. */
export const RATE_CHOICES = [20_000_000, 16_000_000, 12_500_000, 10_000_000, 8_000_000, 4_000_000, 3_200_000, 2_800_000,
  2_400_000, 2_048_000, 2_000_000, 1_800_000, 1_400_000, 1_024_000, 250_000];

/** Whether a radio will tune here at all. */
export function canTune(r: RadioLimits, hz: number): boolean {
  return hz >= r.minHz && hz <= r.maxHz;
}

/** Whether a radio will sample at this rate. */
export function canSample(r: RadioLimits, hz: number): boolean {
  return r.rates.some(([lo, hi]) => hz >= lo && hz <= hi);
}

/** The nearest rate the radio will actually accept, for clamping rather than refusing. */
export function nearestRate(r: RadioLimits, hz: number): number {
  if (canSample(r, hz)) return hz;
  let best = r.rates[0][0], bestD = Infinity;
  for (const [lo, hi] of r.rates) {
    for (const cand of [lo, hi]) {
      const d = Math.abs(cand - hz);
      if (d < bestD) { bestD = d; best = cand; }
    }
  }
  return best;
}

/**
 * The one thing about an app that a radio has to be able to do.
 *
 * Not everything an app touches - most of them tune around and change rate as you use them, and a radio that
 * cannot follow every corner is still worth having. This is the requirement without which the app is pointless:
 * the band it exists to listen to, or the fact that it transmits at all.
 */
export interface AppNeeds {
  freqHz?: number;
  rateHz?: number;
  tx?: boolean;
  /** FORK: what it hears is short bursts, so a stream with holes in it still gives it many whole ones. */
  bursts?: boolean;
}

/**
 * Which apps ask for something a radio might not have. Anything not listed here works on any radio the app
 * supports, and listing an app costs it nothing on hardware that can do the job.
 *
 * Kept here rather than beside the app list so it can be checked against each radio's limits without a browser.
 */
export const APP_NEEDS: Record<string, AppNeeds> = {
  // HAM is not here: HF sits below where a dongle's tuner starts, but two meters and 70 cm do not, so on a
  // dongle HAM opens on 146.520 instead of being dimmed (hamOpen in main.ts).
  // Bluetooth advertising sits at 2.4 GHz, well past the top of an R82xx.
  btle: { freqHz: 2_402_000_000 },
  droneid: { freqHz: 2_444_500_000, rateHz: 15_360_000, bursts: true },   // FORK: DJI DroneID: 2.4 GHz at 15.36 MS/s (a HackRF)
  navaid: { freqHz: 113_900_000 },   // FORK: Navaids (VOR/ILS at VHF, glide path 329-335 MHz, DME 962-1213 MHz: any radio here reaches them)
  navtex: { freqHz: 1_000_000 },   // FORK: NAVTEX: the span at 1 MHz reaches 490/518 kHz (a HackRF; a dongle that samples HF directly)
  jam: { freqHz: 433_920_000 },
  survey: { freqHz: 433_920_000 },
  fox: { freqHz: 146_565_000 },
  nrf: { freqHz: 2_477_000_000 },
  atsc3: { freqHz: 557_000_000, rateHz: 6_144_000 },   // FORK: ATSC 3.0 (6.144 MS/s: a HackRF)
  btbr: { freqHz: 2_441_000_000 },   // FORK: Bluetooth Classic (2.4 GHz: a HackRF)
  dect: { freqHz: 1_897_344_000 },   // FORK: DECT (1.9 GHz: a HackRF)
  meteor: { freqHz: 1_700_000_000, rateHz: 3_000_000 },   // FORK: Meteor HRPT (1.7 GHz at 3 MS/s: a HackRF, a dish and an LNA)
  halow: { freqHz: 931_000_000, rateHz: 2_000_000 },   // FORK: Wi-Fi HaLow (863–931 MHz at 2 MS/s: an RTL-SDR or a HackRF)
  goes: { freqHz: 1_694_100_000, rateHz: 2_400_000 },   // FORK: GOES HRIT (1694.1 MHz: an RTL-SDR reaches it; a dish and an LNA either way)
  nr: { freqHz: 2_506_950_000, rateHz: 7_680_000 },   // FORK: 5G NR (an SSB is 3.6 or 7.2 MHz wide: a HackRF)
  amhd: { freqHz: 1_000_000, rateHz: 2_976_750 },   // FORK: AM HD (MW: an RTL-SDR with direct sampling, or a HackRF from 1 MHz)
  drm: { freqHz: 7_450_000, rateHz: 2_400_000 },   // FORK: DRM (HF / MW: a HackRF from 1 MHz; an RTL-SDR with direct sampling)
  dab: { freqHz: 225_648_000, rateHz: 2_048_000 },   // FORK: DAB (Band III at 2.048 MS/s: any radio)
  atvx: { freqHz: 175_250_000 },   // FORK: analog TV (VHF/UHF: any radio; a HackRF for the full picture)   // FORK: nRF24 (2400-2525 MHz: a HackRF)   // FORK: Fox Hunt (any frequency the radio tunes)   // FORK: Site Survey (its presets are 315-928 MHz: any radio here)
  gps: { freqHz: 1_575_420_000, rateHz: 2_048_000 },   // FORK: GPS L1 monitor (an RTL-SDR or a HackRF)   // FORK: jamming detection (319.5-915 MHz and GPS L1: any radio here reaches them)
  beacons: { freqHz: 406_045_000 },   // FORK: distress beacons (406 MHz and 121.5 MHz: any radio here reaches both)
  adsl: { freqHz: 868_300_000 },   // FORK: ADS-L (868.2/868.4 MHz: any radio here reaches it)
  iridium: { freqHz: 1_625_800_000 },   // FORK: Iridium (an RTL-SDR reaches the ring-alert span; the whole band needs a HackRF at 10 MS/s)
  hfdl: { freqHz: 8_700_000 },   // FORK: HFDL is HF (a HackRF, or a dongle that can sample HF directly)
  fpv: { freqHz: 5_800_000_000, rateHz: 20_000_000 },   // FORK: analog FPV video: 5.8 GHz at 20 MS/s (a HackRF)
  // Wi-Fi: a whole 20 MHz channel at 2.4 GHz
  wlan: { freqHz: 2_412_000_000, rateHz: 20_000_000, bursts: true },   // FORK: bursts
  transmit: { tx: true },
};

/** FORK: whether this radio runs the app at its full rate with holes in the stream. */
export const inBursts = (n: AppNeeds | undefined, lim: RadioLimits): boolean =>
  !!n?.bursts && n.rateHz !== undefined && !canSample(lim, n.rateHz) && n.rateHz <= (lim.burstRate ?? 0);

/** Why an app is not worth opening on this radio, or an empty string when it is. */
export function blockedBecause(n: AppNeeds | undefined, lim: RadioLimits): string {
  if (!n) return '';
  if (n.tx && !lim.canTransmit) return 'this radio receives only';
  if (n.freqHz !== undefined && !canTune(lim, n.freqHz)) {
    return `it lives at ${(n.freqHz / 1e6).toFixed(3)} MHz, outside this radio's ${(lim.minHz / 1e6).toFixed(0)}–${(lim.maxHz / 1e6).toFixed(0)} MHz`;
  }
  if (n.rateHz !== undefined && !canSample(lim, n.rateHz) && !inBursts(n, lim)) {   // FORK: inBursts
    const top = Math.max(...lim.rates.map(([, hi]) => hi));
    return `it needs ${(n.rateHz / 1e6).toFixed(2)} Msps, above this radio's ${(top / 1e6).toFixed(1)}`;
  }
  return '';
}

/** Why an app will not work on this radio, or an empty string when it will. */
export function whyNot(r: RadioLimits, freqHz: number, rateHz: number): string {
  if (!canTune(r, freqHz)) {
    return `needs ${(freqHz / 1e6).toFixed(3)} MHz, outside this radio's ${(r.minHz / 1e6).toFixed(0)}–${(r.maxHz / 1e6).toFixed(0)} MHz`;
  }
  if (!canSample(r, rateHz)) {
    const top = Math.max(...r.rates.map(([, hi]) => hi));
    return `needs ${(rateHz / 1e6).toFixed(3)} Msps, above this radio's ${(top / 1e6).toFixed(1)} Msps`;
  }
  return '';
}
