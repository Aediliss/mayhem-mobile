/**
 * FORK: the original firmware's codeplug, block by block. The layout is qdmr's (lib/dm32uv_codeplug, Hannes Matuschek,
 * GPL-3.0), checked against RadioFoundry's own notes on it (MIT). A block is a 4 KB page numbered in its last byte; only
 * blocks the radio already has are written. Channels and contacts are kept without gaps, so when one goes the ones after
 * it move up and everything that names them by number follows: zones, scan lists, position reports, transmit contacts.
 */
import { freqAt, putFreq, put16, put24, putText, text, u16, u24 } from './bytes.js';
import type { Codeplug } from './cps.js';
import { DMR, FM, toneOf, toneWord, type CallType, type Caps, type Channel, type Contact, type Plug, type Setting, type Val } from './plug.js';

const PAGE = 4096, CH = 48, FIRST = 84, PER = 85, CONTACTS = 170, ZONES = 28, ZONE = 0x91, LIST = 0x6d, SCAN = 0x39;
const B = { settings: 0x04, index: 0x0b, lists: 0x0f, scan: 0x11, channels: 0x12, extra: 0x42, contacts: 0x44, zones: 0x5c, ids: 0x67 };
type Blocks = Map<number, Uint8Array>;
const blocks = (c: Codeplug): Blocks => new Map(c.pages.map(a => [c.bytes[a + PAGE - 1], c.bytes.subarray(a, a + PAGE - 1)]));
/** How many blocks in a row the radio has from [first], [most] at the most. */
const run = (b: Blocks, first: number, most: number): number => { let n = 0; while (n < most && b.has(first + n)) n++; return n; };
const channelAt = (b: Blocks, i: number): Uint8Array => { const k = i < FIRST ? 0 : 1 + Math.floor((i - FIRST) / PER), o = i < FIRST ? 0x10 + CH * i : CH * ((i - FIRST) % PER); return b.get(B.channels + k)!.subarray(o, o + CH); };
const extraAt = (b: Blocks, i: number): Uint8Array | null => b.get(B.extra + (i >> 11))?.subarray((i & 2047) * 2, (i & 2047) * 2 + 2) ?? null;
const contactAt = (b: Blocks, i: number): Uint8Array => b.get(B.contacts + Math.floor(i / CONTACTS))!.subarray(24 * (i % CONTACTS), 24 * (i % CONTACTS) + 24);
const zoneAt = (b: Blocks, i: number): Uint8Array => { const o = (i < ZONES ? 0x10 : 0) + ZONE * (i % ZONES); return b.get(B.zones + Math.floor(i / ZONES))!.subarray(o, o + ZONE); };
const TYPES: Record<number, CallType> = { 3: 'private', 4: 'group', 5: 'all' }, CODE: Record<CallType, number> = { private: 3, group: 4, all: 5 };

// ---- settings: where each is in block 4, as [byte, lowest bit, bits]
type Row = Setting & { at: [number, number, number] | null };
const pick = (group: string, key: string, label: string, at: [number, number, number], names: string[], help?: string): Row => ({ group, key, label, kind: 'pick', pick: names.map((s, i) => [i, s]), at, help });
const int = (group: string, key: string, label: string, at: [number, number, number], min: number, max: number, help?: string): Row => ({ group, key, label, kind: 'int', min, max, at, help });
const onOff = (group: string, key: string, label: string, byte: number, bit: number): Row => pick(group, key, label, [byte, bit, 1], ['off', 'on']);
const KEYS = ['nothing', 'power', 'battery voltage', 'talkaround', 'encryption', '', 'VOX', 'channel or VFO', 'alarm', 'one-touch 1', 'one-touch 2', 'one-touch 3', 'one-touch 4', 'one-touch 5', 'messages', 'contacts', 'zone up', 'zone down', 'scan', 'recording', 'previous recording', 'next recording', 'FM broadcast', 'FM broadcast scan', 'GPS information', 'monitor', 'other channel', 'lone worker', 'keypad lock', 'mute', 'tone burst', 'send position', 'channel type', 'names or frequencies', 'tone scan', '', 'silent tone', 'roaming', 'second PTT', '', 'frequency finder', 'flashlight'];
const key = (k: string, label: string, byte: number): Row => ({ group: 'KEYS', key: k, label, kind: 'pick', pick: KEYS.flatMap((s, i) => s ? [[i, s] as [number, string]] : []), at: [byte, 0, 8] });
const ROWS: Row[] = [
  { group: 'RADIO', key: 'id', label: 'Radio ID (DMR)', kind: 'int', min: 0, max: 0xffffff, at: null }, { group: 'RADIO', key: 'name', label: 'Name of the radio ID', kind: 'text', max: 12, at: null },
  { group: 'RADIO', key: 'boot1', label: 'Start screen, first line', kind: 'text', max: 14, at: null }, { group: 'RADIO', key: 'boot2', label: 'Start screen, second line', kind: 'text', max: 14, at: null },
  pick('RADIO', 'boot', 'Start screen shows', [0, 0, 8], ['picture', 'the two lines', 'battery voltage']), pick('RADIO', 'off', 'Switch off by itself after', [0x1e, 0, 8], ['never', '30 minutes', '1 hour', '2 hours', '4 hours', '8 hours']),
  pick('RADIO', 'save', 'Power save', [0xa4, 4, 2], ['off', '50 %', '66 %', '75 %']), pick('RADIO', 'leds', 'LEDs', [0xa4, 0, 1], ['on', 'off']),
  int('SCREEN', 'brightness', 'Brightness', [0x30, 0, 8], 0, 5), pick('SCREEN', 'light', 'Backlight', [0x31, 0, 8], ['always on', '5 s', '10 s', '15 s', '20 s', '25 s', '30 s', '1 min', '2 min', '3 min', '4 min', '5 min']), int('SCREEN', 'menu', 'Menu closes after (steps of 5 s, 0 never)', [0x32, 0, 8], 0, 24), onOff('SCREEN', 'clock', 'Clock', 0x33, 0),
  pick('SOUND', 'silent', 'Silent radio', [0x20, 7, 1], ['off', 'on']), onOff('SOUND', 'keyTone', 'Key tone', 0x20, 6), onOff('SOUND', 'smsTone', 'Message tone', 0x20, 5), onOff('SOUND', 'groupTone', 'Group call tone', 0x20, 4), onOff('SOUND', 'privateTone', 'Private call tone', 0x20, 3), onOff('SOUND', 'callEnd', 'Call end tone', 0x20, 2), onOff('SOUND', 'permitTone', 'Talk permit tone', 0x20, 1), onOff('SOUND', 'bootTone', 'Start tone', 0x20, 0), onOff('SOUND', 'voice', 'Voice prompts', 0x21, 7), onOff('SOUND', 'batteryTone', 'Low battery tone', 0x21, 6),
  int('TALKING', 'timeout', 'Transmit time-out (0 off, else 15 s + steps of 5 s)', [0xa0, 0, 8], 0, 97), int('TALKING', 'vox', 'VOX level (0 off)', [0xa2, 0, 8], 0, 5), int('TALKING', 'voxDelay', 'VOX delay (steps of 100 ms)', [0xa3, 0, 8], 3, 50), int('TALKING', 'micFm', 'Microphone gain on FM', [0xa6, 0, 8], 0, 4), int('TALKING', 'micDmr', 'Microphone gain on DMR', [0xa7, 0, 8], 0, 4), pick('TALKING', 'burst', 'Tone burst', [0xa5, 4, 2], ['1000 Hz', '1450 Hz', '1750 Hz', '2100 Hz']), pick('TALKING', 'tail', 'Squelch tail', [0xa5, 0, 2], ['off', '120\u00b0', '180\u00b0', '55 Hz']), int('TALKING', 'hang', 'DMR call hang time (steps of 0.5 s)', [0x61, 0, 8], 0, 60),
  key('k1', 'Side key 1', 0x87), key('k1l', 'Side key 1, held', 0x88), key('k2', 'Side key 2', 0x89), key('k2l', 'Side key 2, held', 0x8a), key('p1', 'P1', 0x8d), key('p1l', 'P1, held', 0x8e), key('p2', 'P2', 0x8f), key('p2l', 'P2, held', 0x90),
];
const bits = (b: Uint8Array, [o, s, n]: [number, number, number]): number => (b[o] >> s) & ((1 << n) - 1);
const held = (r: Row, v: number): boolean => r.kind === 'pick' ? r.pick!.some(([n]) => n === v) : v >= r.min! && v <= r.max!;

function settings(b: Blocks): { rows: Row[]; now: Record<string, Val> } {
  const now: Record<string, Val> = {}, s = b.get(B.settings), id = b.get(B.ids), rows: Row[] = [];
  for (const r of ROWS) {
    let v: Val | null = null;
    if (r.at) { if (s) { const n = bits(s, r.at); if (held(r, n)) v = n; } }   // one that holds what it can't is left alone, and not shown
    else if (r.key === 'boot1' || r.key === 'boot2') { if (s) v = text(s, r.key === 'boot1' ? 1 : 0x0f, 14); }
    else if (id) v = r.key === 'id' ? (id[0] ? u24(id, 0x10) & 0xffffff : 0) : id[0] ? text(id, 0x13, 12) : '';
    if (v !== null) { rows.push(r); now[r.key] = v; }
  }
  return { rows, now };
}

const decodeChannel = (r: Uint8Array, x: Uint8Array | null, i: number): Channel => {
  const digital = !!(r[0x18] & 0x10), name = text(r, 0, 16), rx = freqAt(r, 0x10), tx = freqAt(r, 0x14), enc = digital && !!(r[0x1f] & 0x40);
  return { id: i + 1, name, rx: rx ?? 0, tx: tx ?? 0, mode: digital ? 'dmr' : 'fm', power: Math.min(2, (r[0x18] >> 1) & 3), wide: !digital && !!(r[0x19] & 0x80), rxTone: digital ? '' : toneOf(u16(r, 0x21)), txTone: digital ? '' : toneOf(u16(r, 0x23)), squelch: r[0x1c] >> 4 & 15, cc: digital ? r[0x1d] & 15 : 1, slot: digital && r[0x1d] & 0x10 ? 2 : 1, contact: digital && x ? ((x[0] >> 4) << 8) | x[1] : 0, list: digital ? r[0x1f] & 0x3f : 0, rxOnly: false, params: {}, fixed: rx === null || tx === null, note: enc ? 'Encrypted with a key in the radio; the key stays as it is.' : '' };
};
const decodeZone = (r: Uint8Array): { name: string; channels: number[] } => ({ name: text(r, 0, 16), channels: Array.from({ length: Math.min(64, r[0x10] === 0xff ? 0 : r[0x10]) }, (_, i) => u16(r, 0x11 + 2 * i)).filter(n => n && n !== 0xffff) });
const idsOf = (r: Uint8Array): number[] => { const o: number[] = []; for (let i = 0; i < 32; i++) { const n = u24(r, 0x0b + 3 * i); if (!n || n === 0xffffff) break; o.push(n); } return o; };
const isContact = (b: Blocks, i: number): boolean => { const ix = b.get(B.index); return !!ix && !(ix[0x10 + (i >> 3)] & (1 << (i & 7))); };

export function decodeOriginal(c: Codeplug): Plug {
  const b = blocks(c), first = b.get(B.channels), chBlocks = run(b, B.channels, 48), count = first ? Math.min(u16(first, 0) === 0xffff ? 0 : u16(first, 0), chBlocks ? FIRST + PER * (chBlocks - 1) : 0) : 0;
  const cBlocks = b.has(B.index) ? run(b, B.contacts, 5) : 0, zBlocks = run(b, B.zones, 9), gl = b.get(B.lists), s = settings(b), contacts: Contact[] = [];
  for (let i = 0; i < Math.min(800, cBlocks * CONTACTS); i++) if (isContact(b, i)) { const r = contactAt(b, i), type = TYPES[r[0x16]]; if (type) contacts.push({ id: i + 1, name: text(r, 2, 16), dmr: u24(r, 0x13), type }); }
  const zoneCount = zBlocks ? b.get(B.zones)![0] : 0;
  const caps: Caps = {
    firmware: 'original', modes: [FM, DMR], powers: [[0, 'Low'], [1, 'Mid'], [2, 'High']], squelch: 9, rxOnly: false, settings: s.rows, len: { channel: 16, zone: 16, contact: 16, list: 11 }, listsNeedContacts: false,
    max: { channels: chBlocks ? FIRST + PER * (chBlocks - 1) : 0, zones: Math.min(250, zBlocks * ZONES), zoneChannels: 64, contacts: Math.min(800, cBlocks * CONTACTS), lists: gl ? 32 : 0, listIds: 32 },
  };
  return {
    caps, contacts, settings: s.now, channels: Array.from({ length: count }, (_, i) => decodeChannel(channelAt(b, i), extraAt(b, i), i)),
    zones: Array.from({ length: Math.min(zoneCount === 0xff ? 0 : zoneCount, caps.max.zones) }, (_, i) => decodeZone(zoneAt(b, i))),
    lists: gl ? Array.from({ length: 32 }, (_, i) => i).filter(i => gl[i >> 3] !== 0xff && gl[i >> 3] & (1 << (i & 7))).map(i => { const r = gl.subarray(0x11 + LIST * i, 0x11 + LIST * (i + 1)); return { id: i + 1, name: text(r, 0, 11), ids: idsOf(r) }; }) : [],
  };
}

/** [p] over the codeplug it was read from: the bytes to write. Nothing that was not edited changes. */
export function encodeOriginal(c: Codeplug, p: Plug): Codeplug {
  const out = { ...c, bytes: c.bytes.slice() }, b = blocks(out), old = blocks(c), was = decodeOriginal(c), json = JSON.stringify;
  // contacts first: the channels name them by place
  const sameContacts = json(p.contacts) === json(was.contacts), cPlace = new Map(p.contacts.map((x, i) => [x.id, sameContacts ? x.id : i + 1]));
  if (!sameContacts) {
    const ix = b.get(B.index)!, room = p.caps.max.contacts;
    p.contacts.forEach((x, i) => {
      const r = contactAt(b, i), from = was.contacts.find(w => w.id === x.id);
      if (from) r.set(contactAt(old, from.id - 1)); else r.fill(0);
      if (!from || from.name !== x.name) putText(r, 2, 16, x.name, 0); if (!from || from.dmr !== x.dmr || from.type !== x.type) { put24(r, 0x13, x.type === 'all' ? 0xffffff : x.dmr); r[0x16] = CODE[x.type]; }
    });
    for (let i = p.contacts.length; i < room; i++) if (isContact(old, i)) contactAt(b, i).fill(0xff);
    const n = p.contacts.length, entry = (i: number) => (CODE[p.contacts[i].type] << 12) | (i + 1), order = p.contacts.map((_, i) => i).sort((x, y) => p.contacts[x].dmr - p.contacts[y].dmr);
    put16(ix, 0, n); put16(ix, 2, p.contacts.filter(x => x.type === 'group').length); put16(ix, 4, p.contacts.filter(x => x.type === 'private').length);
    ix.fill(0xff, 0x10, 0x10 + 100); for (let i = 0; i < n; i++) ix[0x10 + (i >> 3)] &= ~(1 << (i & 7));
    ix.fill(0xff, 0x100, 0x740); ix.fill(0xff, 0x740, 0xd80); for (let i = 0; i < n; i++) { put16(ix, 0x100 + 2 * i, entry(i)); put16(ix, 0x740 + 2 * i, entry(order[i])); }
  }
  // channels, without a gap
  const place = new Map(p.channels.map((x, i) => [x.id, i + 1])), moved = p.channels.some((x, i) => x.id !== i + 1) || p.channels.length !== was.channels.length;
  p.channels.forEach((x, i) => {
    const r = channelAt(b, i), e = extraAt(b, i), from = was.channels.find(w => w.id === x.id), oe = from && extraAt(old, from.id - 1);
    if (from) { r.set(channelAt(old, from.id - 1)); if (e && oe) e.set(oe); } else { r.fill(0); put16(r, 0x21, 0xffff); put16(r, 0x23, 0xffff); if (e) e.set([1, 0]); }
    const chg = (k: keyof Channel) => !from || from[k] !== x[k];
    if (chg('name')) putText(r, 0, 16, x.name, 0);
    if (!x.fixed) {
      if (chg('rx')) putFreq(r, 0x10, x.rx); if (chg('tx')) putFreq(r, 0x14, x.tx);
      if (chg('power')) r[0x18] = (r[0x18] & ~6) | (x.power << 1);
      const dmr = x.mode === 'dmr', turn = chg('mode');
      if (turn) { r[0x18] = (r[0x18] & ~0x10) | (dmr ? 0x10 : 0); if (dmr) { r[0x19] &= 0x7f; put16(r, 0x21, 0xffff); put16(r, 0x23, 0xffff); } else { r[0x1d] = 0; r[0x1e] = 0; r[0x1f] = 0; } }
      if (dmr) { if (turn || chg('cc') || chg('slot')) r[0x1d] = (r[0x1d] & 0xe0) | (x.slot === 2 ? 0x10 : 0) | x.cc; if (turn || chg('list')) r[0x1f] = (r[0x1f] & 0xc0) | x.list; }
      else { if (turn || chg('wide')) r[0x19] = (r[0x19] & 0x7f) | (x.wide ? 0x80 : 0); if (turn || chg('rxTone')) put16(r, 0x21, toneWord(x.rxTone)); if (turn || chg('txTone')) put16(r, 0x23, toneWord(x.txTone)); if (chg('squelch')) r[0x1c] = (r[0x1c] & 15) | (x.squelch << 4); }
      const to = dmr && x.contact ? cPlace.get(x.contact) ?? 0 : 0; if (e && to !== (from?.mode === 'dmr' ? from.contact : 0)) { e[0] = (e[0] & 15) | ((to >> 8) << 4); e[1] = to & 255; }
    }
  });
  for (let i = p.channels.length; i < was.channels.length; i++) { channelAt(b, i).fill(0xff); extraAt(b, i)?.set([1, 0]); }
  if (p.channels.length !== was.channels.length) put16(b.get(B.channels)!, 0, p.channels.length);
  if (moved) {
    const scan = b.get(B.scan);
    if (scan) for (let i = 0; i < Math.min(31, scan[0]); i++) {
      const r = scan.subarray(1 + SCAN * i, 1 + SCAN * (i + 1)), n = Math.min(15, r[0x0b]), all = Array.from({ length: n }, (_, k) => u16(r, 0x18 + 2 * k)), keep = all.map(x => x === 0 ? 0 : place.get(x) ?? -1).filter(x => x >= 0);
      if (json(all) !== json(keep)) { r[0x0b] = keep.length; for (let k = 0; k < n; k++) put16(r, 0x18 + 2 * k, keep[k] ?? 0); }
      const rev = u16(r, 0x0f); if (rev && rev !== 0xffff) put16(r, 0x0f, place.get(rev) ?? 0);
    }
    const s = b.get(B.settings); if (s) for (let k = 0; k < 8; k++) { const n = u16(s, 0x320 + 2 * k); if (n && n <= was.channels.length) put16(s, 0x320 + 2 * k, place.get(n) ?? 0); }   // the position reports' channels; 0 is the current one
  }
  // zones
  const zs = p.zones.map(z => ({ name: z.name, channels: z.channels.map(x => place.get(x) ?? 0).filter(Boolean).slice(0, 64) }));
  zs.forEach((z, i) => { if (json(z) === json(was.zones[i])) return; const r = zoneAt(b, i); if (was.zones[i]?.name !== z.name) putText(r, 0, 16, z.name, 0); r[0x10] = z.channels.length; for (let k = 0; k < 64; k++) put16(r, 0x11 + 2 * k, z.channels[k] ?? 0); });
  if (zs.length !== was.zones.length) { const h = b.get(B.zones)!; h[0] = zs.length; for (let i = zs.length; i < was.zones.length; i++) zoneAt(b, i).fill(0xff); for (const o of [5, 7]) if (h[o] !== 0xff && h[o] > zs.length) { h[o] = 1; h[o - 4] = 1; } }
  // group lists
  const gl = b.get(B.lists);
  if (gl) for (let i = 0; i < 32; i++) {
    const now = p.lists.find(l => l.id === i + 1), had = was.lists.find(l => l.id === i + 1), bit = 1 << (i & 7), r = gl.subarray(0x11 + LIST * i, 0x11 + LIST * (i + 1));
    if (!now) { if (had) gl[i >> 3] &= ~bit; continue; } if (json(now) === json(had)) continue;
    if (!had) { r.subarray(0, LIST - 1).fill(0); if (gl[i >> 3] === 0xff) gl[i >> 3] = 0; gl[i >> 3] |= bit; } if (now.name !== had?.name) putText(r, 0, 11, now.name, 0); for (let k = 0; k < 32; k++) put24(r, 0x0b + 3 * k, now.ids[k] ?? 0);
  }
  // settings
  const s = b.get(B.settings), id = b.get(B.ids);
  for (const r of ROWS) {
    const v = p.settings[r.key]; if (v === undefined || v === was.settings[r.key]) continue;
    if (r.at) { const [o, sh, n] = r.at, m = ((1 << n) - 1) << sh; s![o] = (s![o] & ~m) | (Number(v) << sh & m); }
    else if (r.key === 'boot1' || r.key === 'boot2') putText(s!, r.key === 'boot1' ? 1 : 0x0f, 14, String(v), 0);
    else { if (!id![0] || id![0] === 0xff) { id![0] = 1; id!.subarray(0x10, 0x20).fill(0); } if (r.key === 'id') put24(id!, 0x10, Number(v)); else putText(id!, 0x13, 12, String(v), 0); }
  }
  return out;
}
