/**
 * FORK: how far a compass points off true north at a place (the declination, degrees, east positive), from the World Magnetic
 * Model 2025 by NOAA NCEI and the British Geological Survey (coefficients: US Government work, public domain; made for 2025
 * to 2030). Written from the model's published equations. A phone's compass goes by magnetic north, a map by true north.
 */
/** Degree 1 to 12, order 0 to each: g, h (nT, in 2025.0) and their change a year. */
const WMM2025 = '-29351.8,0,12,0 -1410.8,4545.4,9.7,-21.5 -2556.6,0,-11.6,0 2951.1,-3133.6,-5.2,-27.7 1649.3,-815.1,-8,-12.1 1361,0,-1.3,0 -2404.1,-56.6,-4.2,4' +
  ' 1243.8,237.5,0.4,-0.3 453.6,-549.5,-15.6,-4.1 895,0,-1.6,0 799.5,278.6,-2.4,-1.1 55.7,-133.9,-6,4.1 -281.1,212,5.6,1.6 12.1,-375.6,-7,-4.4' +
  ' -233.2,0,0.6,0 368.9,45.4,1.4,-0.5 187.2,220.2,0,2.2 -138.7,-122.9,0.6,0.4 -142,43,2.2,1.7 20.9,106.1,0.9,1.9 64.4,0,-0.2,0 63.8,-18.4,-0.4,0.3' +
  ' 76.9,16.8,0.9,-1.6 -115.7,48.8,1.2,-0.4 -40.9,-59.8,-0.9,0.9 14.9,10.9,0.3,0.7 -60.7,72.7,0.9,0.9 79.5,0,0,0 -77,-48.9,-0.1,0.6 -8.8,-14.4,-0.1,0.5' +
  ' 59.3,-1,0.5,-0.8 15.8,23.4,-0.1,0 2.5,-7.4,-0.8,-1 -11.1,-25.1,-0.8,0.6 14.2,-2.3,0.8,-0.2 23.2,0,-0.1,0 10.8,7.1,0.2,-0.2 -17.5,-12.6,0,0.5' +
  ' 2,11.4,0.5,-0.4 -21.7,-9.7,-0.1,0.4 16.9,12.7,0.3,-0.5 15,0.7,0.2,-0.6 -16.8,-5.2,0,0.3 0.9,3.9,0.2,0.2 4.6,0,0,0 7.8,-24.8,-0.1,-0.3 3,12.2,0.1,0.3' +
  ' -0.2,8.3,0.3,-0.3 -2.5,-3.3,-0.3,0.3 -13.1,-5.2,0,0.2 2.4,7.2,0.3,-0.1 8.6,-0.6,-0.1,-0.2 -8.7,0.8,0.1,0.4 -12.9,10,-0.1,0.1 -1.3,0,0.1,0 -6.4,3.3,0,0' +
  ' 0.2,0,0.1,0 2,2.4,0.1,-0.2 -1,5.3,0,0.1 -0.6,-9.1,-0.3,-0.1 -0.9,0.4,0,0.1 1.5,-4.2,-0.1,0 0.9,-3.8,-0.1,-0.1 -2.7,0.9,0,0.2 -3.9,-9.1,0,0 2.9,0,0,0' +
  ' -1.5,0,0,0 -2.5,2.9,0,0.1 2.4,-0.6,0,0 -0.6,0.2,0,0.1 -0.1,0.5,-0.1,0 -0.6,-0.3,0,0 -0.1,-1.2,0,0.1 1.1,-1.7,-0.1,0 -1,-2.9,-0.1,0 -0.2,-1.8,-0.1,0' +
  ' 2.6,-2.3,-0.1,0 -2,0,0,0 -0.2,-1.3,0,0 0.3,0.7,0,0 1.2,1,0,-0.1 -1.3,-1.4,0,0.1 0.6,0,0,0 0.6,0.6,0.1,0 0.5,-0.1,0,0 -0.1,0.8,0,0 -0.4,0.1,0,0' +
  ' -0.2,-1,-0.1,0 -1.3,0.1,0,0 -0.7,0.2,-0.1,-0.1';
const COEF = WMM2025.split(' ').map(t => t.split(',').map(Number));

export function declination(lat: number, lon: number, ms = Date.now(), km = 0): number {
  const rad = Math.PI / 180, dt = (ms - Date.UTC(2025, 0, 1)) / (365.25 * 86_400_000), ph = Math.max(-89.99, Math.min(89.99, lat)) * rad, la = lon * rad;
  // on the WGS 84 ellipsoid, then as seen from the Earth's middle
  const A = 6378.137, F = 1 / 298.257223563, e2 = F * (2 - F), rc = A / Math.sqrt(1 - e2 * Math.sin(ph) ** 2);
  const p = (rc + km) * Math.cos(ph), z = (rc * (1 - e2) + km) * Math.sin(ph), r = Math.hypot(p, z), s = z / r, c = p / r;   // sine and cosine of the geocentric latitude
  // Schmidt semi-normalized Legendre functions of s and their slopes with the latitude
  const P: number[][] = [[1]], D: number[][] = [[0]];
  let x = 0, y = 0, zz = 0;
  for (let n = 1, i = 0; n <= 12; n++) {
    P[n] = []; D[n] = [];
    const q = (6371.2 / r) ** (n + 2);
    for (let m = 0; m <= n; m++, i++) {
      if (m === n) {
        const k = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n));
        P[n][m] = k * c * P[n - 1][m - 1]; D[n][m] = k * (c * D[n - 1][m - 1] - s * P[n - 1][m - 1]);
      } else {
        const k = Math.sqrt(n * n - m * m), j = Math.sqrt((n - 1) ** 2 - m * m), P2 = P[n - 2]?.[m] ?? 0, D2 = D[n - 2]?.[m] ?? 0;
        P[n][m] = ((2 * n - 1) * s * P[n - 1][m] - j * P2) / k; D[n][m] = ((2 * n - 1) * (s * D[n - 1][m] + c * P[n - 1][m]) - j * D2) / k;
      }
      const [g0, h0, gt, ht] = COEF[i], g = g0 + gt * dt, h = h0 + ht * dt, cm = Math.cos(m * la), sm = Math.sin(m * la);
      x -= q * (g * cm + h * sm) * D[n][m]; y += q * m * (g * sm - h * cm) * P[n][m] / c; zz -= q * (n + 1) * (g * cm + h * sm) * P[n][m];
    }
  }
  const tilt = Math.atan2(s, c) - ph;   // back to the local level
  return Math.atan2(y, x * Math.cos(tilt) - zz * Math.sin(tilt)) / rad;
}
