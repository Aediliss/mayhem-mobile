/*
 * FORK: HamDRM (the digital SSTV of EasyPal and QSSTV): its robustness modes A, B and E, both spectrum occupancies,
 * and the cell map of a super frame (which cell carries a pilot, the FAC or the MSC, and each pilot's value).
 *
 * Ported from QSSTV's transmitter (github.com/ON4QZ/QSSTV, src/drmtx/common), which is Dream (Copyright (c) 2001
 * Volker Fischer, Alexander Kurpiers; HamDRM changes by M. Bos PA0MBO and J. Maes ON4QZ) under the GNU General Public
 * License version 2 or (at your option) any later version: tables/TableCarrier.h, tables/TableCarMap.h,
 * tables/TableDRMGlobal.h, ofdmcellmapping/CellMappingTable.cpp (MakeTable).
 *
 * Sample counts are at 48 kHz, as in QSSTV; the DC carrier sits at 350 Hz in the audio. No DOM.
 */
export type HamMode = 'A' | 'B' | 'E';
export const HAM_MODES: HamMode[] = ['A', 'B', 'E'];
export const FRAMES_PER_SUPERFRAME = 3;
export const DC_HZ = 350, FS48 = 48_000;

export interface HamModeDef {
  N: number; Tg: number; ns: number; kmin: [number, number]; kmax: [number, number];
  fac: [number, number][]; freqPil: [number, number][]; timePil: [number, number][];
  freqInt: number; timeInt: number; con: [number, number, number]; W: number[][]; Z: number[][]; Q: number; boost: [number[], number[]];
}
const fac = (s: string): [number, number][] => s.trim().split(/\s+/).map(p => p.split(',').map(Number) as [number, number]);
export const HAMDRM: Record<HamMode, HamModeDef> = {
  A: {
    N: 1152, Tg: 128, ns: 15, kmin: [2, 2], kmax: [54, 58],
    fac: fac('1,10 1,22 1,30 1,50 2,14 2,26 2,34 3,18 3,30 3,38 4,22 4,34 4,42 5,18 5,26 5,38 5,46 6,22 6,30 6,42 6,50 7,26 7,34 7,46 8,10 8,30 8,38 8,50 9,14 9,34 9,42 10,18 10,38 10,46 11,10 11,22 11,42 11,50 12,14 12,26 12,46 13,18 13,30 14,22 14,34'),
    freqPil: [[9, 205], [27, 836], [36, 215]],
    timePil: [[6, 973], [7, 205], [11, 717], [12, 264], [15, 357], [16, 357], [23, 952], [29, 440], [30, 856], [33, 88], [34, 88], [38, 68], [39, 836], [41, 836], [45, 836], [46, 1008]],
    freqInt: 4, timeInt: 5, con: [4, 5, 2],
    W: [[228, 341, 455], [455, 569, 683], [683, 796, 910], [910, 0, 114], [114, 228, 341]],
    Z: [[0, 81, 248], [18, 106, 106], [122, 116, 31], [129, 129, 39], [33, 32, 111]], Q: 36,
    boost: [[2, 4, 50, 54], [2, 6, 54, 58]],
  },
  B: {
    N: 1024, Tg: 256, ns: 15, kmin: [1, 1], kmax: [45, 51],
    fac: fac('0,21 1,11 1,23 1,35 2,13 2,25 2,37 3,15 3,27 3,39 4,5 4,17 4,29 4,41 5,7 5,19 5,31 6,9 6,21 6,33 7,11 7,23 7,35 8,13 8,25 8,37 9,15 9,27 9,39 10,5 10,17 10,29 10,41 11,7 11,19 11,31 12,9 12,21 12,33 13,11 13,23 13,35 14,13 14,25 14,37'),
    freqPil: [[8, 331], [24, 651], [32, 555]],
    timePil: [[6, 304], [10, 331], [11, 108], [14, 620], [17, 192], [18, 704], [27, 44], [28, 432], [30, 588], [33, 844], [34, 651], [38, 651], [40, 651], [41, 460], [44, 944]],
    freqInt: 2, timeInt: 3, con: [2, 3, 1],
    W: [[512, 0, 512, 0, 512], [0, 512, 0, 512, 0], [512, 0, 512, 0, 512]],
    Z: [[0, 57, 164, 64, 12], [168, 255, 161, 106, 118], [25, 232, 132, 233, 38]], Q: 12,
    boost: [[1, 3, 43, 45], [1, 3, 49, 51]],
  },
  E: {
    N: 640, Tg: 320, ns: 20, kmin: [1, 1], kmax: [29, 31],
    fac: fac('1,7 1,23 2,8 2,16 2,24 3,9 3,17 4,10 4,18 5,11 5,19 6,4 6,12 7,13 7,21 8,6 8,14 8,22 9,7 9,23 10,8 10,16 10,24 11,9 11,13 11,17 12,10 12,18 13,11 13,19 14,4 14,12 14,16 15,13 15,21 16,6 16,14 16,22 17,7 17,23 18,8 18,16 18,24 19,9 19,17'),
    freqPil: [[5, 788], [15, 1014], [20, 332]],
    timePil: [[7, 432], [8, 331], [13, 108], [14, 620], [21, 192], [22, 704], [26, 44], [27, 304]],
    freqInt: 1, timeInt: 4, con: [1, 4, 1],
    W: [[512, 0, 512, 0, 512], [0, 512, 0, 512, 0], [512, 0, 512, 0, 512], [0, 512, 0, 512, 0]],
    Z: [[0, 57, 164, 64, 12], [168, 255, 161, 106, 118], [25, 232, 132, 233, 38], [168, 255, 161, 106, 118]], Q: 10,
    boost: [[1, 29, 0, 0], [1, 31, 0, 0]],
  },
};
export const NUM_FAC_CELLS = 45;

/** Cell kinds (bit flags, as CellMappingTable's CM_*). */
export const CM_MSC = 1, CM_FAC = 2, CM_SCAT = 4, CM_TIME = 8, CM_FREQ = 16, CM_BOOST = 32, CM_DC = 64;
export const isPilot = (c: number) => (c & (CM_SCAT | CM_TIME | CM_FREQ)) !== 0;

export interface CellTable {
  mode: HamMode; so: number; kmin: number; kmax: number; nCar: number; ns: number; N: number; Tg: number;
  /** Per super frame symbol, per carrier (k − kmin): the CM_* flags. */
  map: Uint8Array[];
  /** Pilot values (re, im) per symbol and carrier, zero elsewhere. */
  pr: Float32Array[]; pi: Float32Array[];
  /** MSC cells used in each super frame symbol (the last loses the dummy cells), FAC cells per symbol. */
  nMsc: number[]; nFac: number[];
  /** Useful MSC cells per frame (N_MUX). */
  nMux: number;
}

const mod = (x: number, y: number) => (x < 0 ? (x % y) + y : x % y);
/** CellMappingTable::MakeTable. */
export function cellTable(mode: HamMode, so: number): CellTable {
  const d = HAMDRM[mode], kmin = d.kmin[so], kmax = d.kmax[so], nCar = kmax - kmin + 1, nsSf = d.ns * FRAMES_PER_SUPERFRAME;
  const map: Uint8Array[] = [], pr: Float32Array[] = [], pi: Float32Array[] = [];
  const polar = (a: number, ph: number): [number, number] => [a * Math.cos(2 * Math.PI * ph / 1024), a * Math.sin(2 * Math.PI * ph / 1024)];
  const [x, y, k0] = d.con, F = d.freqInt, T = d.timeInt, half = Math.trunc(F / 2 + 0.5);
  let facC = 0, timeC = 0, freqC = 0;
  for (let s = 0; s < nsSf; s++) {
    const fs = s % d.ns, m = new Uint8Array(nCar), r = new Float32Array(nCar), im = new Float32Array(nCar);
    if (fs === 0) facC = 0;
    let scatC = Math.trunc((kmin - half - F * mod(fs, T)) / (F * T));
    for (let k = kmin; k <= kmax; k++) {
      const c = k - kmin;
      m[c] = CM_MSC;
      if (facC < NUM_FAC_CELLS && d.fac[facC][0] * nCar + d.fac[facC][1] === fs * nCar + k) { facC++; m[c] = CM_FAC; }
      if (k === half + F * mod(fs, T) + F * T * scatC) {
        scatC++;
        m[c] = CM_SCAT;
        const n = mod(fs, y), mm = Math.trunc(fs / y), p = Math.trunc((k - k0 - n * x) / (x * y));
        const ph = mod(4 * d.Z[n][mm] + p * d.W[n][mm] + p * p * (1 + fs) * d.Q, 1024);
        const boosted = d.boost[so].includes(k);
        [r[c], im[c]] = polar(boosted ? 2 : Math.SQRT2, ph);
        if (boosted) m[c] |= CM_BOOST;
      }
      if (fs === 0 && d.timePil[timeC][0] === k) {
        m[c] = (m[c] & CM_SCAT) ? m[c] | CM_TIME : CM_TIME;
        [r[c], im[c]] = polar(Math.SQRT2, d.timePil[timeC][1]);
        timeC = timeC === d.timePil.length - 1 ? 0 : timeC + 1;
      }
      if (d.freqPil[freqC][0] === k) {
        m[c] = (m[c] & (CM_TIME | CM_SCAT)) ? m[c] | CM_FREQ : CM_FREQ;
        const special = mode === 'E' && freqC !== d.freqPil.length - 1 && fs % 2 === 1;
        [r[c], im[c]] = polar(Math.SQRT2, special ? mod(d.freqPil[freqC][1] + 512, 1024) : d.freqPil[freqC][1]);
        freqC = freqC === d.freqPil.length - 1 ? 0 : freqC + 1;
      }
      if (k === 0) m[c] = CM_DC;
    }
    map.push(m); pr.push(r); pi.push(im);
  }
  const nMsc: number[] = [], nFac: number[] = []; let total = 0;
  for (const m of map) { let a = 0, b = 0; for (const c of m) { if (c === CM_MSC) a++; if (c === CM_FAC) b++; } nMsc.push(a); nFac.push(b); total += a; }
  const nMux = Math.floor(total / FRAMES_PER_SUPERFRAME);
  nMsc[nsSf - 1] -= total - nMux * FRAMES_PER_SUPERFRAME;
  return { mode, so, kmin, kmax, nCar, ns: d.ns, N: d.N, Tg: d.Tg, map, pr, pi, nMsc, nFac, nMux };
}
