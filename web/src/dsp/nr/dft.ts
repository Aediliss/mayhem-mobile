/** FORK: a DFT of any length, in place: the radix-2 FFT when it is a power of two, else Bluestein's chirp-z through one. No DOM. */
import { fft } from '../../fft.js';

const plans = new Map<number, { M: number; wr: Float32Array; wi: Float32Array; br: Float32Array; bi: Float32Array }>();
function plan(N: number) {
  let p = plans.get(N);
  if (p) return p;
  let M = 1; while (M < 2 * N - 1) M <<= 1;
  const wr = new Float32Array(N), wi = new Float32Array(N), br = new Float32Array(M), bi = new Float32Array(M);
  for (let n = 0; n < N; n++) { const a = Math.PI * ((n * n) % (2 * N)) / N; wr[n] = Math.cos(a); wi[n] = -Math.sin(a); }
  br[0] = wr[0]; bi[0] = -wi[0];
  for (let n = 1; n < N; n++) { br[n] = br[M - n] = wr[n]; bi[n] = bi[M - n] = -wi[n]; }
  fft(br, bi);
  p = { M, wr, wi, br, bi }; plans.set(N, p); return p;
}
export function dft(re: Float32Array, im: Float32Array): void {
  const N = re.length;
  if ((N & (N - 1)) === 0) { fft(re, im); return; }
  const { M, wr, wi, br, bi } = plan(N), ar = new Float32Array(M), ai = new Float32Array(M);
  for (let n = 0; n < N; n++) { ar[n] = re[n] * wr[n] - im[n] * wi[n]; ai[n] = re[n] * wi[n] + im[n] * wr[n]; }
  fft(ar, ai);
  for (let k = 0; k < M; k++) { const r = ar[k] * br[k] - ai[k] * bi[k], i = ar[k] * bi[k] + ai[k] * br[k]; ar[k] = r; ai[k] = -i; }
  fft(ar, ai);
  for (let k = 0; k < N; k++) { const r = ar[k] / M, i = -ai[k] / M; re[k] = r * wr[k] - i * wi[k]; im[k] = r * wi[k] + i * wr[k]; }
}
/** The inverse (unscaled: Σ X e^{+j…}). */
export function idft(re: Float32Array, im: Float32Array): void { for (let i = 0; i < im.length; i++) im[i] = -im[i]; dft(re, im); for (let i = 0; i < im.length; i++) im[i] = -im[i]; }
