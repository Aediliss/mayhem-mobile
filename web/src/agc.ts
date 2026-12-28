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
