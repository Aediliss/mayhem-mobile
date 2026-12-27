// FORK: your own frequency lists (every format read, the shared store) and what the waterfall names from them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addChannel, addLists, changeList, channelKey, channelLists, loadChannels, modeOf, onChannels, removeList, scanLists, setNamePrefs, CHANNELS_KEY } from '../src/channels.js';
import { channelsCsv, readChannels, readHz } from '../src/channels-read.js';
import { allNames, namesBetween, nearHome, placeTags } from '../src/signal-names.js';
import { NamesInView, channelSettingsHtml, takeText } from '../src/channels-ui.js';

const evil = '<img src=x onerror=alert(1)>';
/** Run with a localStorage of our own, empty; [full] refuses to write. */
function withStore(fn: (kept: Map<string, string>) => void, full = false): void {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('full'); kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } });
  loadChannels();
  try { fn(kept); } finally { for (const l of [...channelLists()]) removeList(l.id); setNamePrefs({ on: true, builtin: true }); if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete (globalThis as Record<string, unknown>).localStorage; }
}
const read = (text: string, file = 'my list.csv') => readChannels(text, file);

test('a frequency is read with its unit, or by its size without one', () => {
  assert.deepEqual(['146.52', '146.520 MHz', '14074 kHz', '14074', '162550000', '1.09 GHz', '92', '100.28999999999999'].map(s => readHz(s)), [146_520_000, 146_520_000, 14_074_000, 14_074_000, 162_550_000, 1_090_000_000, 92_000_000, 100_290_000]);
  for (const s of ['', 'abc', '-5', '1e9', '0x10', '146.52.1']) assert.ok(Number.isNaN(readHz(s)), s);
});
test('modes: each program\'s own words, and FM is wide only in the broadcast band', () => {
  assert.deepEqual([modeOf('FM', 146e6), modeOf('FM', 92.3e6), modeOf('FMN', 460e6), modeOf('Narrow FM', 1e8), modeOf('WFM (stereo)', 1e8), modeOf('AM-Sync', 1e7), modeOf('usb', 1e7), modeOf('DSB', 1e7)], ['NFM', 'WFM', 'NFM', 'NFM', 'WFM', 'AM', 'USB', 'AM']);
  assert.deepEqual(['DMR', 'P25', 'CW-U', 'AMFM', ''].map(m => modeOf(m, 1e8)), ['', '', '', '', '']);
});
test('PortaPack FREQMAN: singles, repeaters, sidebands and widths; ranges are counted, not guessed at', () => {
  const r = read('# my file\nf=162550000,m=NFM,bw=12k5,d=NOAA Wichita\na=118000000,b=137000000,m=AM,s=25kHz,d=Airband\nr=146940000,t=146340000,c=103.5,m=NFM,d=Club\nf=14074000,m=AM,bw=USB+3k,d=FT8\nl=446000000,t=1,d=Rpt\nf=bad,d=x\n', 'FREQMAN.TXT');
  assert.equal(r.format, 'PortaPack');
  assert.deepEqual(r.lists[0].channels, [{ hz: 14_074_000, name: 'FT8', mode: 'USB' }, { hz: 146_940_000, name: 'Club', mode: 'NFM' }, { hz: 162_550_000, name: 'NOAA Wichita', mode: 'NFM', width: 12_500 }, { hz: 446_000_000, name: 'Rpt', mode: '' }]);
  assert.deepEqual([r.ranges, r.skipped, r.lists[0].name], [1, 1, 'FREQMAN']);
  assert.throws(() => read('a=1000000,b=2000000,d=x'), /only ranges/);
});
test('SDR++: one exported list, and the whole config with its lists and which are shown', () => {
  const one = read(JSON.stringify({ bookmarks: { Tower: { bandwidth: 8000.0, frequency: 118200000.0, mode: 2 }, Morse: { bandwidth: 500, frequency: 7030000, mode: 5 } } }), 'air.json');
  assert.deepEqual(one.lists, [{ name: 'air', show: true, channels: [{ hz: 7_030_000, name: 'Morse', mode: '', width: 500, note: 'CW' }, { hz: 118_200_000, name: 'Tower', mode: 'AM', width: 8000 }] }]);
  const all = read(JSON.stringify({ selectedList: 'A', lists: { A: { showOnWaterfall: false, bookmarks: { x: { frequency: 1e8, bandwidth: 1, mode: 1 } } }, B: { showOnWaterfall: true, bookmarks: { y: { frequency: 2e8, bandwidth: 1, mode: 0 } } }, Empty: { bookmarks: {} } } }));
  assert.deepEqual(all.lists.map(l => [l.name, l.show, l.channels[0].mode]), [['A', false, 'WFM'], ['B', true, 'NFM']]);
  assert.throws(() => read('{"bookmarks": '), /damaged/); assert.throws(() => read('{"a":1}'), /no SDR\+\+ bookmarks/);
});
test('SDR#: memory entries, with their escapes and group', () => {
  const r = read('<?xml version="1.0"?>\n<ArrayOfMemoryEntry><MemoryEntry><IsFavourite>false</IsFavourite><Name>Fire &amp; EMS &#60;1&gt;</Name><GroupName>County</GroupName><Frequency>154430000</Frequency><DetectorType>NFM</DetectorType><Shift>0</Shift><FilterBandwidth>12500</FilterBandwidth></MemoryEntry><MemoryEntry><Name>broken</Name></MemoryEntry></ArrayOfMemoryEntry>', 'frequencies.xml');
  assert.deepEqual([r.format, r.skipped, r.lists[0].channels], ['SDR#', 1, [{ hz: 154_430_000, name: 'Fire & EMS <1>', mode: 'NFM', width: 12_500, note: 'County' }]]);
});
test('Gqrx: the tag block is not taken for bookmarks', () => {
  const r = read('# Tag name          ;  color\nUntagged            ; #c0c0c0\nAir                 ; #ff0000\n\n# Frequency ; Name                     ; Modulation          ;  Bandwidth; Tags\n   118200000; ICT Tower                ; AM                  ;      10000; Air\n    92300000; Rock                     ; WFM (stereo)        ;     160000; Untagged\n');
  assert.deepEqual([r.format, r.skipped], ['Gqrx', 0]);
  assert.deepEqual(r.lists[0].channels, [{ hz: 92_300_000, name: 'Rock', mode: 'WFM', width: 160_000 }, { hz: 118_200_000, name: 'ICT Tower', mode: 'AM', width: 10_000, note: 'Air' }]);
});
test('tables: CHIRP, RadioReference column names, units in the heading, semicolons with decimal commas, and no heading', () => {
  const chirp = read('Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,Mode,Comment\r\n1,W0SOE,146.790000,-,0.6,Tone,103.5,88.5,FM,"Hill, north"\r\n2,DIG,442.1,+,5,,88.5,88.5,DMR,\r\n');
  assert.deepEqual([chirp.format, chirp.lists[0].channels], ['CHIRP', [{ hz: 146_790_000, name: 'W0SOE', mode: 'NFM', note: 'Hill, north' }, { hz: 442_100_000, name: 'DIG', mode: '', note: 'DMR' }]]);
  const rr = read('Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Output Tone,Mode\n154.43000,0,KAB123,Fire,Fire Dispatch,FIRE DISP,103.5 PL,FMN\n');
  assert.deepEqual([rr.format, rr.lists[0].channels[0]], ['RadioReference', { hz: 154_430_000, name: 'FIRE DISP', mode: 'NFM', note: 'Fire Dispatch' }]);
  assert.equal(read('Name,Frequency (kHz)\nWWV,5000\n').lists[0].channels[0].hz, 5_000_000);
  assert.deepEqual(read('Name;Frequency;Mode\nTurm;118,2;AM\n').lists[0].channels, [{ hz: 118_200_000, name: 'Turm', mode: 'AM' }]);
  assert.deepEqual(read('146.52,Calling,FM\n446.0,Calling 70,FM\n').lists[0].channels.map(c => [c.hz, c.name, c.mode]), [[146_520_000, 'Calling', 'NFM'], [446_000_000, 'Calling 70', 'NFM']]);
  assert.equal(read('Name,Frequency\nA,146.52\nA,146.52\nB,99999\nC,nope\n').twice, 1);
});
test('what is not a list says why', () => {
  assert.throws(() => read(''), /empty/); assert.throws(() => read('hello world\nthis is text'), /No frequency column/);
  assert.throws(() => read('Name,Frequency\nA,x\n'), /No row/);
  assert.throws(() => read('Name,Frequency\n' + Array.from({ length: 5001 }, (_, i) => `n${i},${100 + i / 100}`).join('\n')), /Too many channels/);
});
test('an exported list reads back the same, and a name cannot run as a formula', () => {
  const channels = [{ hz: 146_520_000, name: 'Calling, "2 m"', mode: 'NFM' as const, width: 12_500, note: 'simplex' }, { hz: 118_201_234, name: 'Tower', mode: 'AM' as const }];
  assert.deepEqual(read(channelsCsv(channels)).lists[0].channels, [...channels].sort((a, b) => a.hz - b.hz));
  assert.match(channelsCsv([{ hz: 1e8, name: '=1+1', mode: '' }]), /,'=1\+1,/);
});

test('the store: kept under one key, told of changes, and checked when read back', () => withStore(kept => {
  let told = 0; const stop = onChannels(() => told++);
  assert.equal(addLists([{ name: 'A', show: true, source: 'CHIRP', channels: [{ hz: 1e8, name: 'x', mode: 'WFM' }] }]), true);
  addChannel({ hz: 146_520_000, name: 'one', mode: 'NFM' }); addChannel({ hz: 146_520_000, name: 'two', mode: 'NFM' });
  assert.equal(told, 3); stop();
  const ids = channelLists().map(l => l.id);
  assert.deepEqual(loadChannels().map(l => [l.id, l.name, l.channels.map(c => c.name)]), [['hand', 'My channels', ['two']], [ids[1], 'A', ['x']]]);
  changeList(ids[1], { name: 'B', show: false }); assert.equal(told, 3);
  assert.equal(channelKey(channelLists()[0].channels[0]), '146520000|NFM');
  assert.deepEqual(scanLists([{ hz: 92.3e6, name: '92.3000 WFM', mode: 'WFM' }]).map(l => [l.id, l.show]), [['hand', true], [ids[1], false], ['fav', true]]);
  kept.set(CHANNELS_KEY, JSON.stringify([{ id: 'q', name: evil, channels: [{ hz: 'x' }, { hz: 1e8, name: 'a\u202Eb\n', mode: 'nonsense', width: -1 }, null] }, 7, { id: 'q', channels: [] }]));
  assert.deepEqual(loadChannels(), [{ id: 'q', name: evil, show: true, source: '', channels: [{ hz: 1e8, name: 'a b', mode: '' }] }]);
}));
test('a full store says so and the list still works for this visit', () => withStore(() => {
  const r = takeText('Name,Frequency\nA,146.52\n', 'a.csv');
  assert.equal(r.bad, true); assert.match(r.say, /would not store/); assert.equal(channelLists().length, 1);
}, true));
test('Settings shows every word from a file as text', () => withStore(() => {
  assert.match(takeText(`Name,Frequency\n${evil},146.52\n`, `${evil}.csv`).say, /1 channel/);
  assert.ok(!channelSettingsHtml([{ hz: 1e8, name: evil, mode: 'WFM' }]).includes('<img'));
}));

test('your name comes before the area\'s, and the area\'s before the common one', () => withStore(() => {
  const at = (hz: number) => allNames([], null).find(s => s.hz === hz)?.name;
  assert.equal(at(162_550_000), 'KEC59 WICHITA'); assert.equal(at(162_475_000), 'NOAA WEATHER'); assert.equal(at(118_200_000), 'ICT TOWER');
  addChannel({ hz: 162_550_000, name: 'Weather', mode: 'NFM' }); addChannel({ hz: 118_201_000, name: 'Tower, my way', mode: 'AM' });
  assert.equal(at(162_550_000), 'Weather');
  assert.deepEqual(namesBetween(allNames([], null), 118_190_000, 118_210_000).map(s => s.name), ['Tower, my way']);
  changeList('hand', { show: false }); assert.equal(at(162_550_000), 'KEC59 WICHITA');
  setNamePrefs({ builtin: false }); assert.deepEqual(allNames([], null), []);
  assert.deepEqual(allNames([{ hz: 162_550_000, name: '162.5500 NFM', mode: 'NFM' }], null).map(s => s.name), ['★ 162.550']);
  setNamePrefs({ builtin: true }); assert.equal(allNames([{ hz: 162_550_000, name: '162.5500 NFM', mode: 'NFM' }], null).find(s => s.hz === 162_550_000)?.name, '★ KEC59 WICHITA');
  setNamePrefs({ on: false }); assert.deepEqual(allNames([], null), []);
}));
test('Wichita\'s names are not shown to someone who is somewhere else', () => {
  assert.equal(nearHome(null), true); assert.equal(nearHome({ lat: 38.06, lon: -97.93 }), true); assert.equal(nearHome({ lat: 39.1, lon: -94.6 }), false);
  const far = allNames([], { lat: 51.5, lon: -0.1 });
  assert.ok(!far.some(s => s.rank === 1)); assert.equal(far.find(s => s.hz === 162_550_000)?.name, 'NOAA WEATHER');
});
test('names in view follow the span, and are the same array until something changes', () => withStore(() => {
  let changed = 0; const v = new NamesInView({ favorites: () => [], at: () => null, changed: () => changed++ });
  const a = v.get(162_500_000, 200_000); assert.equal(a.length, 7); assert.ok(Math.abs(a[6].frac - 0.75) < 1e-9);
  assert.equal(v.get(162_500_000, 200_000), a); assert.notEqual(v.get(162_510_000, 200_000), a);
  addChannel({ hz: 162_490_000, name: 'mine', mode: 'NFM' }); assert.equal(changed, 1);
  assert.equal(v.get(162_500_000, 200_000).length, 8);
}));
test('tags never overlap or leave the picture, and the best get the room', () => {
  const tags = Array.from({ length: 40 }, (_, i) => ({ x: i * 10, w: 60, score: i === 20 ? -1 : 2 }));
  const at = placeTags(tags, 400, 3, 3), put = at.map((p, i) => ({ p, i })).filter(t => t.p);
  assert.ok(put.length >= 12); assert.deepEqual(at[20], [0, 170]);
  for (const a of put) { assert.ok(a.p![1] >= 0 && a.p![1] + 60 <= 400); for (const b of put) if (a.i < b.i && a.p![0] === b.p![0]) assert.ok(Math.abs(a.p![1] - b.p![1]) >= 63); }
});
