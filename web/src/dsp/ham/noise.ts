/**
 * FORK: how strong the noise in a span is, from the median of its spectrum: dB per Hz, 0 dB being a full 8-bit sample.
 * Ham Radio's squelch and its "over noise" figure measure from this. A floor taken from the channel's own past climbs into
 * any station that keeps talking (the squelch shut it off after a minute) and never opened on one already on the air.
 * `median`: of powerDbFrom()'s row; `win`: the window the transforms used. The 0.7 dB is what taking the stronger of two
 * bins adds to noise (measured 0.4 to 0.7 with 30 transforms averaged).
 */
export function noisePerHz(median: number, win: Float32Array, rate: number): number {
  let e = 0; for (let k = 0; k < win.length; k++) e += win[k] * win[k];
  return median - 10 * Math.log10(e * rate) - 20 * Math.log10(127) - 0.7;
}
