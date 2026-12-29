/** Where the automatic gain holds the converter's level (iqRMS, in counts), and why. Pure, so it can be tested. */
export const AGC_LO = 7, AGC_HI = 22;
/**
 * FORK: a HackRF Pro is held lower in the apps of [CLEAN_APPS]. Measured on one (2026-12-27, amp on, LNA 40,
 * outdoor antenna, 8 Msps): from about 12 counts up, strong stations mix inside the radio and make copies of themselves
 * on empty channels, 15 dB over the noise at 21 counts; at 10 and under there are none. Its noise floor is no better
 * above 4 counts than at 4, from 2 to 20 Msps and 125 to 1575 MHz. A level and not a fixed gain, because on other
 * firmware the same gain leaves the converter far emptier.
 */
export const PRO_LO = 4, PRO_HI = 10;
/** The apps that look for voice channels, where a false signal is a false channel. Not the others: with a strong station
 *  filling the span the lower level costs signal quality (TV went from 24.7 to 21.2 dB). */
export const CLEAN_APPS: ReadonlySet<string> = new Set(['hamplus', 'gmrs', 'airband', 'fleet']);
/** The window at a sample rate; [base] is the rate the plain numbers are for. */
export function agcWindow(rate: number, base: number, clean: boolean): [number, number] {
  if (clean) return [PRO_LO, PRO_HI];
  const scale = Math.min(3.2, Math.sqrt(rate / base));
  return [Math.min(24, AGC_LO * scale), Math.min(34, AGC_HI * scale)];
}

export interface Gains { lna: number; vga: number; amp: boolean }
/** The gain remembered between apps and visits. [ampSet]: the amplifier itself was switched by hand. */
export interface GainPref extends Gains { agc: boolean; ampSet: boolean }
/** A stored gain, checked. One saved before [ampSet] existed can't say who switched the amp, so it counts as not set. */
export function readGainPref(v: unknown): GainPref | null {
  const g = v as Partial<GainPref> | null;
  if (!g || typeof g.lna !== 'number' || typeof g.vga !== 'number') return null;
  return { lna: g.lna, vga: g.vga, amp: !!g.amp, agc: g.agc !== false, ampSet: g.ampSet === true };
}
/** What an app opens with: a gain set by hand as it is; with the automatic gain on, the app's own (at least 32 on
 *  either stage), and only an amp switched by hand carried over. */
export function openGains(app: Gains, pref: GainPref | null): Gains {
  if (pref && !pref.agc) return { lna: pref.lna, vga: pref.vga, amp: pref.amp };
  return { lna: Math.max(app.lna, 32), vga: Math.max(app.vga, 32), amp: pref?.ampSet ? pref.amp : app.amp };
}

/** The VGA a HackRF Pro opens an app at. The voice-channel apps start low and let the automatic gain climb: opened at 56
 *  with the amp on, strong stations made a false P25 repeater on 145.39 MHz (16 dB over the noise) before the gain had
 *  come down; at 38 it was not there (measured 2026-12-28). */
export const PRO_CLEAN_VGA = 36;
export function proVga(app: string, vga: number, amp: boolean): number {
  const v = Math.min(amp ? 56 : 62, vga + 28);
  return CLEAN_APPS.has(app) ? Math.min(PRO_CLEAN_VGA, v) : v;
}

/** After the gain went up and had to come down again, it waits until the level has been low for this long before it climbs. */
export const RISE_HOLD_MS = 12_000;
/**
 * AUTO BAND's gain: interference that comes and goes made it swing 8 dB every second on 160 m (HackRF Pro, 2026-12-29), all
 * through the slots FT8 needs steady. Down at once, and up freely on a new band, until a rise proves too much.
 */
export class GainHold {
  private key = NaN; private rose = false; private turned = false; private fullAt = 0;
  /** Whether the gain may move now. `key`: where the radio is; a new place starts afresh. */
  may(key: number, rms: number, lo: number, hi: number, now: number): boolean {
    if (key !== this.key) { this.key = key; this.rose = this.turned = false; }
    if (rms > hi) this.turned = this.turned || this.rose;
    if (rms >= lo) this.fullAt = now;
    else { if (this.turned && now - this.fullAt < RISE_HOLD_MS) return false; this.rose = true; }
    return true;
  }
}
