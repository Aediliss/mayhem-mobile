// FORK: the ham apps' own rules: US island calls, a contact's way through ADIF, the fox that is somewhere else now, orbits that
// are not orbits, and a pass already under way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineInfo, toAdif, fromAdif } from '../src/callsign.js';
import { FoxPlot } from '../src/foxhunt.js';
import { Sgp4, fetchTles, look, passes, tleState, SATS, type Tle } from '../src/sat.js';

test('US calls whose letters or suffix say an island or a base', () => {
  const c = (s: string) => offlineInfo(s)?.country ?? '';
  for (const [call, want] of [['KG4AB', 'Guantanamo Bay'], ['KG4ABC', 'United States'], ['KC4USV', 'Antarctica'], ['KC4ABC', 'United States'], ['NH7AB', 'Hawaii'], ['WL7ABC', 'Alaska'], ['KP3AB', 'Puerto Rico'], ['NP2AB', 'US Virgin Islands'], ['W1AW', 'United States'], ['K0ABC', 'United States']]) assert.equal(c(call), want, call);
});
test('a contact comes back from ADIF as it went out', () => {
  const q = { id: '1-W1TEST', call: 'W1TEST', ts: Date.UTC(2026, 11, 23, 6, 53, 23), freq: 146_940_000, mode: 'FM', rstS: '59', rstR: '59', name: '', qth: '', grid: '', notes: '' };
  const back = fromAdif(toAdif([q], 'N0CALL', 'FN31'))[0];
  assert.deepEqual([back.call, back.ts, back.freq, back.mode], [q.call, q.ts, q.freq, q.mode]);
});
test('turning past an old bearing again takes what is heard now', () => {
  const f = new FoxPlot(); let t = 0;
  const turn = (at: number, db: number) => { for (let d = 0; d < 360; d += 5) f.add(d, db - Math.abs(((d - at + 540) % 360) - 180) / 6, t += 200); };
  turn(90, -50); assert.ok(Math.abs(f.best(t)!.deg - 90) <= 10);
  turn(270, -70); turn(270, -70); assert.ok(Math.abs(f.best(t)!.deg - 270) <= 10);
});

// the ISS element set of the 2008 two-line-element example (public data)
const ISS: Tle = { name: 'ISS', line1: '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927', line2: '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' };
test('orbits are replaced only by orbits: a refusal, an error page and a dead network leave the ones in hand', async () => {
  const kept = new Map<string, string>(), g = globalThis as unknown as Record<string, unknown>, was = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: g.fetch };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
  try {
    const old = JSON.stringify({ at: Date.now() - 3 * 86_400_000, absent: [], list: [{ norad: 25544, ...ISS }] });
    for (const answer of [async () => new Response('too many requests', { status: 403 }), async () => new Response('No GP data found', { status: 200 }), async () => { throw new TypeError('Failed to fetch'); }]) {
      kept.set('mayhem.tle', old); g.fetch = answer;
      assert.equal((await fetchTles([25544])).get(25544)?.line2, ISS.line2); assert.notEqual(tleState.error, ''); assert.equal(kept.get('mayhem.tle'), old);
    }
    const line2 = ISS.line2.replace('325.0288', '145.0288'); g.fetch = async () => new Response(`ISS (ZARYA)\r\n${ISS.line1}\r\n${line2}\r\n`);
    assert.equal((await fetchTles([25544])).get(25544)?.line2, line2); assert.equal(tleState.error, '');
  } finally { g.fetch = was.fetch; if (was.localStorage) Object.defineProperty(globalThis, 'localStorage', was.localStorage); else delete g.localStorage; }
});
test('a pass already under way keeps its rise and its height', () => {
  const sgp = new Sgp4(ISS), lat = 40, lon = -100, p = passes(sgp, lat, lon, Date.UTC(2008, 8, 20, 12), 24, 0).find(x => x.maxEl > 20)!;
  const late = passes(sgp, lat, lon, p.los - 60_000, 2, 0)[0];
  assert.ok(look(sgp, p.los - 60_000, lat, lon).el < p.maxEl - 5, 'nearly over');
  assert.ok(Math.abs(late.aos - p.aos) < 60_000 && Math.abs(late.maxEl - p.maxEl) < 4 /* looked at every 30 s */, `${late.maxEl} for ${p.maxEl}`);
});
test('the satellite list: one entry a bird, frequencies in the satellite bands', () => {
  assert.equal(new Set(SATS.map(s => s.norad)).size, SATS.length);
  for (const s of SATS) for (const v of s.services) assert.ok(v.down > 100e6 && v.down < 11e9, `${s.name} ${v.name}`);
});
