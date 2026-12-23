/**
 * FORK: Fox Hunt's map without the page (no DOM; the screen is foxmap-ui.ts): bearings taken from several places, and where
 * they cross. The place is the one that fits every bearing best (least squares on the angles, each weighed by its own give
 * or take and how well its place is known), with the area it may be in. Distances are short, so the ground is taken as flat.
 * Receive only. Our own design.
 */
import { wayTo, type Place } from './chase.js';

/** A bearing taken at a place: [deg] from TRUE north, give or take [spread]; [both]: or the opposite way. [acc]: the place, in m. */
export interface Bearing extends Place { id: string; acc: number; deg: number; spread: number; both: boolean; hz: number; ms: number }
/**
 * 'none' / 'one': nothing to cross yet; 'close': taken from nearly the same place; 'narrow': they run nearly side by side, so
 * how far it is stays open; 'apart': they point away from each other; 'odd': one does not fit the others ([odd]).
 */
export interface Crossing { state: 'none' | 'one' | 'close' | 'narrow' | 'apart' | 'odd' | 'ok'; at: Place | null; /** Give or take, m. */ doubtM: number | null; area: [number, number][] | null; odd: string | null }

const RAD = Math.PI / 180, M_DEG = 111_320;
/** Closer together than this, two places are one, m. */
const APART_M = 30;
const wrap = (d: number): number => ((d + 540) % 360 + 360) % 360 - 180;

/** The point that lies [km] from a place, that way. */
export function rayTo(p: Place, deg: number, km: number): [number, number] {
  const r = km / 6371, a = deg * RAD, la = p.lat * RAD, lat = Math.asin(Math.sin(la) * Math.cos(r) + Math.cos(la) * Math.sin(r) * Math.cos(a));
  const lon = p.lon + Math.atan2(Math.sin(a) * Math.sin(r) * Math.cos(la), Math.cos(r) - Math.sin(la) * Math.sin(lat)) / RAD;
  return [lat / RAD, wrap(lon)];
}

export function crossBearings(bs: readonly Bearing[]): Crossing {
  const say = (state: Crossing['state'], more: Partial<Crossing> = {}): Crossing => ({ state, at: null, doubtM: null, area: null, odd: null, ...more });
  if (!bs.length) return say('none');
  if (bs.length === 1) return say('one');
  // a flat piece of ground around them, in m east and north
  const o = bs[0], w = Math.cos(o.lat * RAD), P = bs.map(b => ({ x: wrap(b.lon - o.lon) * M_DEG * w, y: (b.lat - o.lat) * M_DEG, b }));
  const span = Math.max(...P.flatMap(p => P.map(q => Math.hypot(p.x - q.x, p.y - q.y))));
  if (span < Math.max(APART_M, 2 * Math.max(...bs.map(b => b.acc)))) return say('close');
  type Q = typeof P[number];
  /** How far (x, y) is off a bearing (radians), how far away, and how sure the bearing is from there. */
  const miss = (p: Q, x: number, y: number) => {
    const dx = x - p.x, dy = y - p.y, d = Math.max(1, Math.hypot(dx, dy)), t = Math.atan2(dx, dy) / RAD, a = wrap(t - p.b.deg);
    return { off: (p.b.both && Math.abs(a) > 90 ? wrap(a + 180) : a) * RAD, d, dx, dy, sd: Math.hypot(p.b.spread * RAD, p.b.acc / d) };
  };
  const cost = (x: number, y: number) => P.reduce((n, p) => { const m = miss(p, x, y); return n + (m.off / m.sd) ** 2; }, 0);
  // begin where two of them cross, in front of both
  let best: { x: number; y: number; c: number } | null = null, behind = false;
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const a = P[i], b = P[j], ax = Math.sin(a.b.deg * RAD), ay = Math.cos(a.b.deg * RAD), bx = Math.sin(b.b.deg * RAD), by = Math.cos(b.b.deg * RAD), det = ax * by - ay * bx;
    if (Math.abs(det) < 0.02) continue;
    const ta = ((b.x - a.x) * by - (b.y - a.y) * bx) / det, tb = ((b.x - a.x) * ay - (b.y - a.y) * ax) / det;
    if ((ta < 0 && !a.b.both) || (tb < 0 && !b.b.both)) { behind = true; continue; }
    const x = a.x + ta * ax, y = a.y + ta * ay, c = cost(x, y); if (!best || c < best.c) best = { x, y, c };
  }
  if (!best) return say(behind ? 'apart' : 'narrow');
  let { x, y } = best, A = 0, B = 0, C = 0;
  for (let k = 0; k < 30; k++) {
    let gx = 0, gy = 0; A = B = C = 0;
    for (const p of P) { const m = miss(p, x, y), jx = m.dy / m.d ** 2 / m.sd, jy = -m.dx / m.d ** 2 / m.sd, r = m.off / m.sd; A += jx * jx; B += jx * jy; C += jy * jy; gx += jx * r; gy += jy * r; }
    const det = A * C - B * B; if (!(det > 0)) return say('narrow');
    let sx = -(C * gx - B * gy) / det, sy = -(A * gy - B * gx) / det; const was = cost(x, y);
    let n = 0; while (n++ < 12 && cost(x + sx, y + sy) > was) { sx /= 2; sy /= 2; }
    if (n > 12) break;
    x += sx; y += sy; if (Math.hypot(sx, sy) < 0.1) break;
  }
  if (P.length > 2) {
    // one that does not fit: the one without which the rest agree best
    const off = P.map(p => { const m = miss(p, x, y); return Math.abs(m.off / m.sd); });
    if (Math.max(...off) > 2.5) {
      let odd = off.indexOf(Math.max(...off));
      if (P.length > 3) { let low = Infinity; P.forEach((_, i) => { const c = crossBearings(bs.filter((_, k) => k !== i)); if (c.at) { const cx = wrap(c.at.lon - o.lon) * M_DEG * w, cy = (c.at.lat - o.lat) * M_DEG, sum = P.reduce((n, p, k) => { const m = miss(p, cx, cy); return k === i ? n : n + (m.off / m.sd) ** 2; }, 0); if (sum < low) { low = sum; odd = i; } } }); }
      return say('odd', { odd: P[odd].b.id });
    }
  }
  // where it may be: 2 standard deviations around, an ellipse
  const det = A * C - B * B, vx = C / det, vy = A / det, vxy = -B / det, mid = (vx + vy) / 2, dev = Math.hypot((vx - vy) / 2, vxy), long = 2 * Math.sqrt(mid + dev), short = 2 * Math.sqrt(Math.max(0, mid - dev)), turn = 0.5 * Math.atan2(2 * vxy, vx - vy);
  const reach = Math.min(...P.map(p => miss(p, x, y).d));
  if (!(long < Math.max(reach, span) * 1.5)) return say('narrow');
  const place = (e: number, n: number): [number, number] => [o.lat + n / M_DEG, wrap(o.lon + e / (M_DEG * w))];
  const area = Array.from({ length: 48 }, (_, i) => { const t = 2 * Math.PI * i / 48, u = long * Math.cos(t), v = short * Math.sin(t); return place(x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn)); });
  const [lat, lon] = place(x, y);
  return say('ok', { at: { lat, lon }, doubtM: long, area });
}
/** How far the lines are drawn, km: past the crossing, or past where the places lie. */
export function reachKm(bs: readonly Bearing[], at: Place | null): number {
  const d = at ? Math.max(...bs.map(b => wayTo(b, at).km)) * 1.25 : 3 * Math.max(0, ...bs.map(b => wayTo(bs[0], b).km));
  return Math.max(at ? 0.05 : 2, Math.min(200, d));
}

/** Kept through a reload: a phone drops the page while you drive on. After a day a fox has moved. */
const KEEP_MS = 86_400_000;
export const saveBearings = (bs: readonly Bearing[]): string => JSON.stringify(bs);
export function loadBearings(text: string | null, now: number): Bearing[] {
  try {
    const v = JSON.parse(text ?? '[]') as Bearing[], num = (...n: number[]) => n.every(x => typeof x === 'number' && Number.isFinite(x));
    return !Array.isArray(v) ? [] : v.filter(b => b && typeof b.id === 'string' && num(b.lat, b.lon, b.acc, b.deg, b.spread, b.hz, b.ms) && Math.abs(b.lat) <= 90 && Math.abs(b.lon) <= 180 && b.spread > 0 && b.acc >= 0 && now - b.ms < KEEP_MS && b.ms < now + 60_000).map(b => ({ ...b, both: b.both === true }));
  } catch { return []; }
}
