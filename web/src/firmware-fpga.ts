/**
 * FORK: a HackRF Pro image whose FPGA bitstream left a real Pro (r1.2) all but deaf. Known by the bitstream itself, not by
 * the version, so the same one in a nightly or a file is caught, and a release that mends it is not.
 */
import { imageKind, PRO_FPGA_OFFSET } from './firmware.js';

/** SHA-256 of 0x380000 up to the checksum word. */
const DEAF = new Set(['4ccb12d562be0c3af8d55100cb94d935e2a73b949584f49dd9c9325fe19b1db1']);   // Mayhem v3.0.0 and the nightly of 22 Dec 2026

export async function deafFpga(img: Uint8Array, bad: ReadonlySet<string> = DEAF): Promise<boolean> {
  if (imageKind(img) !== 'pro') return false;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', img.slice(PRO_FPGA_OFFSET, img.length - 4)));
  return bad.has(Array.from(h, b => b.toString(16).padStart(2, '0')).join(''));
}
export const DEAF_TEXT = 'This version left the HackRF Pro it was tested on (r1.2) almost deaf, in this app and in Mayhem\'s own apps. Mayhem v2.4.0 receives well on it: get its hpro .ppfw.tar from the Mayhem releases page and use FLASH A FILE. If you go on, keep the backup this makes: RESTORE brings the old firmware back.';
/** What to say before writing it: this, and whatever else there was to say. */
export const withDeaf = async (img: Uint8Array, other?: string): Promise<string | undefined> => [await deafFpga(img) ? DEAF_TEXT : '', other ?? ''].filter(Boolean).join(' ') || undefined;
