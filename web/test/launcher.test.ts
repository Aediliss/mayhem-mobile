// FORK: the grouped Home (ui/launcher.ts): every app in main.ts's APPS sits in exactly one group; search finds apps by
// name and by what they hear, best first; the saved choices round-trip; the bar puts recent apps before pinned ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LAUNCH_GROUPS, groupApps, searchApps, loadLaunch, saveLaunch, noteRecent, barKeys, RECENT_MAX, BAR_STARTER } from '../src/ui/launcher.js';
import { FORK_GLYPHS } from '../src/ui/glyphs-fork.js';
import { HOME_AREA } from '../src/home-area.js';

// the apps as main.ts declares them (the test cannot import main.ts: it needs a page)
const src = readFileSync(new URL('../src/main.ts', import.meta.url).pathname.replace('/.test-build/', '/'), 'utf8');
const APPS = [...src.slice(src.indexOf('const APPS: AppDef[] = ['), src.indexOf('];', src.indexOf('const APPS: AppDef[] = ['))).matchAll(/\{ id: '([a-z0-9]+)', title: (?:\w+ \? '[^']*' : )?'([^']*)', blurb: '([^']*)'/g)].map(m => ({ id: m[1], title: m[2], blurb: m[3] }));
const merged = ['vdl2', 'hfdl', 'settings'];   // vdl2 / hfdl open as bands of Flight Msgs; Settings is the gear
const shown = APPS.filter(a => !merged.includes(a.id));

test('every app sits in exactly one group, and every group names only real apps', () => {
  assert.ok(shown.length > 50, String(shown.length));
  const all = LAUNCH_GROUPS.flatMap(g => g.apps);
  assert.equal(new Set(all).size, all.length, 'an app in two groups');
  for (const a of shown) assert.ok(all.includes(a.id), `${a.id} is in no group`);
  for (const id of all) assert.ok(shown.some(a => a.id === id), `${id} is not an app`);
  const g = groupApps(shown); assert.equal(g.reduce((n, x) => n + x.apps.length, 0), shown.length); assert.ok(!g.some(x => x.group.id === 'other'));
  assert.deepEqual(groupApps([...shown, { id: 'zz', title: 'New', blurb: '' }]).at(-1)!.apps.map(a => a.id), ['zz']);   // a new app lands in OTHER
});

test('search: by name, by what it hears, every word must match, the name first', () => {
  const ids = (q: string) => searchApps(shown, q).map(a => a.id);
  assert.equal(ids('flig')[0], 'adsb');
  assert.ok(ids('planes').includes('adsb') && ids('planes').includes('uat'));
  assert.ok(ids('wifi').includes('wlan'));
  assert.ok(ids('boats').includes('ais'));
  assert.ok(ids('weather').indexOf('goes') < ids('weather').indexOf('devices'));
  assert.deepEqual(ids('5g'), ['nr']);
  assert.deepEqual(ids('bluetooth classic'), ['btbr']);
  assert.deepEqual(ids(''), []); assert.deepEqual(ids('zzzz'), []);
});

test('search: everyday words land on the app a newcomer means', () => {
  const first = (q: string) => searchApps(shown, q)[0]?.id;
  for (const [q, id] of [['planes', 'adsb'], ['airplane', 'adsb'], ['key fob', 'devices'], ['garage door', 'devices'], ['tire pressure', 'devices'], ['weather radio', 'audio'], ['fm radio', 'audio'],
    ['walkie talkie', 'gmrs'], ['walkie-talkies', 'gmrs'], ['truckers', 'cb'], ['police', 'fleet'], ['police scanner', 'fleet'], ['ambulance', 'fleet'], ['drones', 'droneid'], ['boats', 'ais'], ['weather balloons', 'sondes'],
    ['electric meter', 'ert'], ['wi-fi', 'wlan'], ['gps', 'gps'], ['lte', 'cell']]) assert.equal(first(q), id, `${q} -> ${first(q)}`);
});

test('the saved choices round-trip; recent is newest first, unique, capped; bad JSON is a fresh start', () => {
  const p = loadLaunch(null); p.hidden.add('troll'); p.folded.add('air');
  for (const id of ['a', 'b', 'c', 'a', 'd', 'e', 'f', 'g', 'h']) noteRecent(p, id);
  assert.deepEqual(p.recent, ['h', 'g', 'f', 'e', 'd', 'a'].slice(0, RECENT_MAX));
  const q = loadLaunch(saveLaunch(p)); assert.deepEqual([...q.hidden], ['troll']); assert.deepEqual([...q.folded], ['air']); assert.deepEqual(q.recent, p.recent);
  assert.deepEqual(loadLaunch('{oops').recent, []);
});

test('the bar: recent apps not already pinned, then the pinned ones; the starter set is real apps', () => {
  assert.deepEqual(barKeys(['audio', 'adsb'], ['adsb', 'dab', 'gsm']), ['dab', 'gsm', 'audio', 'adsb']);
  assert.deepEqual(barKeys(['audio'], ['a', 'b', 'c', 'd', 'e'], 2), ['a', 'b', 'audio']);
  for (const id of BAR_STARTER) assert.ok(shown.some(a => a.id === id), id);
});

test('every fork app has a glyph of its own', () => {
  const upstream = new Set(['duplex', 'doppler', 'military', 'liveeye', 'firmware', 'audio', 'hd', 'fleet', 'pager', 'lora', 'adsb', 'uat', 'acars', 'trains', 'ais', 'cell', 'devices', 'protopirate', 'js8', 'ham', 'hamplus', 'cb', 'gmrs', 'aprs', 'ert', 'btle', 'wlan', 'sat', 'satcom', 'sondes', 'atsc', 'prowl', 'spectrum', 'analyzer', 'lookingglass', 'search', 'capture', 'evilcrow', 'flipper', 'transmit', 'siggen', 'troll', 'airband']);
  for (const a of shown) if (!upstream.has(a.id)) assert.ok(FORK_GLYPHS[a.id], `${a.id} has no glyph`);
});

test('the home area: its popular apps open Home, its rare ones close it, every app still shows once', () => {
  for (const id of [...HOME_AREA.popular, ...HOME_AREA.rare]) assert.ok(shown.some(a => a.id === id), `${id} is not an app`);
  assert.ok(!HOME_AREA.popular.some(id => HOME_AREA.rare.includes(id)), 'an app both popular and rare');
  const g = groupApps(shown, HOME_AREA);
  assert.equal(g[0].group.id, 'popular'); assert.equal(g[0].group.title, `Popular near ${HOME_AREA.short}`);
  assert.deepEqual(g[0].apps.map(a => a.id), HOME_AREA.popular);
  assert.equal(g.at(-1)!.group.id, 'rare'); assert.deepEqual(g.at(-1)!.apps.map(a => a.id), HOME_AREA.rare);
  const ids = g.flatMap(x => x.apps.map(a => a.id));
  assert.equal(ids.length, shown.length); assert.equal(new Set(ids).size, ids.length);
  // the US-only standards are not tucked away, the European ones are
  for (const id of ['adsb', 'uat', 'fleet', 'hd', 'atsc']) assert.ok(HOME_AREA.popular.includes(id), id);
  for (const id of ['dab', 'adsl', 'navtex']) assert.ok(HOME_AREA.rare.includes(id), id);
});
