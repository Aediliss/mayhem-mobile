/** FORK: an APRS position report's fixed part (APRS 1.0.1 §6, §8): !DDMM.hhN/DDDMM.hhW and the symbol, here a house. */
export function aprsPosition(lat: number, lon: number): string {
  const part = (v: number, wide: number, max: number) => {
    const h = Math.min(max * 6000, Math.round(Math.abs(v) * 6000));   // hundredths of a minute, so 59.996 carries into the degrees
    return `${String(Math.floor(h / 6000)).padStart(wide, '0')}${String(Math.floor(h % 6000 / 100)).padStart(2, '0')}.${String(h % 100).padStart(2, '0')}`;
  };
  return `!${part(lat, 2, 90)}${lat < 0 ? 'S' : 'N'}/${part(lon, 3, 180)}${lon < 0 ? 'W' : 'E'}-`;
}
