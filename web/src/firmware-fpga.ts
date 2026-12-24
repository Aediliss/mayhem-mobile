/**
 * FORK: a HackRF Pro image and its FPGA bitstream. The one in Mayhem v3.0.0 left a real Pro (r1.2) all but deaf, so the one
 * the HackRF sources had before it, with the same registers, goes in its place. Known by the bitstream itself, not by the
 * version, so the same one in a nightly is mended too, and a release that brings another is left as it is.
 */
import { imageKind, PatchError, PRO_FPGA_OFFSET, wordSum } from './firmware.js';

/** SHA-256 of 0x380000 up to the checksum word. */
const DEAF = new Set(['4ccb12d562be0c3af8d55100cb94d935e2a73b949584f49dd9c9325fe19b1db1']);   // Mayhem v3.0.0 and the nightly of 22 Dec 2026
/** praline_fpga.bin of portapack-mayhem/hackrf at e32695e2 (3 June 2026; Great Scott Gadgets, BSD-3-Clause), under assets/firmware/. */
export const GOOD_FPGA = 'hackrf_pro_fpga_e32695e2.bin';
const GOOD = '13b72699c148728f4f1b476281d7fdf28d661e8b4880bf19a7ce20b242bcc01f';
/** Bitstreams from before the registers moved (HackRF a153a42b, 25 March 2026): Mayhem v2.4.0 and older. NetRF writes the new ones. */
const OLD_REGISTERS = new Set([
  '643ff1a708f6d2f27da41bf3d2a15bda68c44ddedfd0ae076e6979736cced41c',   // v2.4.0
  '52826007f2db1e73f3b4302241c9847e20641bc09f9f66f2726827b5c7d75b1c', 'e09e29c553b6f7c58c47493a1bea8de572fed1dc9ff961718e933aaab4c7949b',
  '051307acbba091961e1c342b182ab509131028f853b757ee3cd2936585505341', 'c9aea622d194fe1d1587c402470924847f6223abff777dbfad8e931ff5d99d4c',
  '225395564e6bd533a515427bc0a1943f2541096d9ba58ff30c2254c3e8f6c778', 'c7223a73385a1a446cac8ed70d15ad5a2b478578ee8065f14aad2ccef54d230e',
  '025a9573e626a29c7ef987a7a0c6099840f11e9719c632efd8c2642f6566f032', 'cc4156abbe688af07dd5a8cd73b0386448b1ac4827b90240d0614e3a480881ff',
]);

/** The hash of a Pro image's bitstream area; '' for any other image. */
export async function fpgaHash(img: Uint8Array): Promise<string> {
  if (imageKind(img) !== 'pro') return '';
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', img.slice(PRO_FPGA_OFFSET, img.length - 4)));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}
export const deafFpga = async (img: Uint8Array, bad: ReadonlySet<string> = DEAF): Promise<boolean> => bad.has(await fpgaHash(img));

/** This image with `fpga` as its bitstream: everything before it kept byte for byte, the checksum word set again. */
export function withFpga(img: Uint8Array, fpga: Uint8Array): Uint8Array {
  if (imageKind(img) !== 'pro' || !fpga.length || PRO_FPGA_OFFSET + fpga.length > img.length - 4) throw new PatchError('That FPGA file does not fit this image.');
  if (wordSum(img) !== 0) throw new PatchError('The Mayhem image\'s checksum does not add up, so it is not one this tool understands.');
  const out = img.slice(); out.fill(0xff, PRO_FPGA_OFFSET); out.set(fpga, PRO_FPGA_OFFSET);
  new DataView(out.buffer).setUint32(out.length - 4, (0 - wordSum(out, out.length - 4)) >>> 0, true);
  return out;
}
/** The image as it is, or with the working bitstream when it has the deaf one. `load` fetches GOOD_FPGA, only when needed. */
export async function mendFpga(img: Uint8Array, load: () => Promise<Uint8Array>, bad: ReadonlySet<string> = DEAF, good = GOOD): Promise<{ img: Uint8Array; mended: boolean }> {
  if (!(await deafFpga(img, bad))) return { img, mended: false };
  const out = withFpga(img, await load());
  if (await fpgaHash(out) !== good) throw new PatchError('The FPGA file download is damaged.');
  return { img: out, mended: true };
}
/** NetRF on a Pro sets registers that Mayhem v2.4.0 and older do not have there: it was nearly deaf on one. */
export async function checkNetrfFpga(img: Uint8Array, old: ReadonlySet<string> = OLD_REGISTERS): Promise<void> {
  if (old.has(await fpgaHash(img))) throw new PatchError('iPhone support needs Mayhem v3.0.0 or newer on a HackRF Pro: with the Mayhem on this one it hears almost nothing. Use MAYHEM STABLE + IPHONE SUPPORT, which updates and adds it in one write.');
}

export const MENDED_TEXT = 'This version\'s own FPGA file left the HackRF Pro it was tested on (r1.2) almost deaf. The one from June 2026, by the same makers, goes in its place: with it that Pro hears as well as on v2.4.0. The rest of Mayhem is as released. Keep the backup this makes: RESTORE brings the old firmware back.';
export const DEAF_TEXT = 'This file\'s FPGA part left the HackRF Pro it was tested on (r1.2) almost deaf, in this app and in Mayhem\'s own apps. MAYHEM STABLE writes the same Mayhem with an FPGA file that works. If you go on, keep the backup this makes: RESTORE brings the old firmware back.';
/** What to say before writing: that it was mended, or is a deaf one written as it is, and whatever else there was to say. */
export const withDeaf = async (img: Uint8Array, other?: string, mended = false): Promise<string | undefined> => [mended ? MENDED_TEXT : await deafFpga(img) ? DEAF_TEXT : '', other ?? ''].filter(Boolean).join(' ') || undefined;
