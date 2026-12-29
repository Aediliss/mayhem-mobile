// FORK: System Fusion: weaker signals (the decoder weighs how far each symbol was from its level) and the room lists that
// WIRES-X nodes send over up to four blocks. Frames built here from Yaesu's published format; the WIRES-X layouts are the
// YSFClients gateway's. Noise and damaged messages give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { YsfReceiver } from '../src/dsp/hamid/ysf.js';
import { identOf } from '../src/dsp/hamid/ident.js';
import { HamIdChannel } from '../src/dsp/hamid/channel.js';
import { gauss, rng } from './lib/iq.js';
import { wxRooms, wxStatus, ysfFrame, ysfMessage } from './lib/ysf.js';

const text = (s: string, n: number) => Array.from(s.padEnd(n), c => c.charCodeAt(0));
const push = (r: YsfReceiver, frames: number[][], sd = 0, seed = 1) => { const g = gauss(rng(seed)); for (const f of frames) for (const s of f) r.pushSymbol(s + (sd ? sd * g() : 0)); };
const ROOMS = Array.from({ length: 20 }, (_, i) => ({ id: String(20001 + i), name: `ROOM-${i + 1}`, count: i + 1 }));

test('a clean frame reads: who, to whom, through what', () => {
  const r = new YsfReceiver(); push(r, [ysfFrame({ fi: 0, sc: 12 }, [...text('ALL', 10), ...text('W1TEST', 10)], [...text('W1RPT', 10), ...text('W1TEST', 10)])]);
  assert.equal(r.id.src, 'W1TEST'); assert.equal(r.id.down, 'W1RPT'); assert.equal(r.id.dgid, 12); assert.equal(r.id.units, 2);
});

test('weak signals: at a noise where two data units in three were lost, nine in ten read', () => {
  // 200 headers, 400 units; deciding each symbol before the error correction read 130 of them, weighing it 395
  const r = new YsfReceiver(), n = 200;
  push(r, Array.from({ length: n }, () => ysfFrame({ fi: 0, sc: 12 }, [...text('ALL', 10), ...text('W1TEST', 10)], [...text('W1RPT', 10), ...text('W1TEST', 10)])), 0.8, 5);
  assert.ok(r.id.units >= 0.9 * 2 * n, `${r.id.units} of ${2 * n} units`);
  assert.equal(r.id.src, 'W1TEST');
});

test('noise reads as nothing', () => {
  const r = new YsfReceiver(), g = gauss(rng(9)); for (let i = 0; i < 480 * 600; i++) r.pushSymbol(2.2 * g());
  assert.equal(r.id.units, 0); assert.equal(r.id.wires, null);
});

test('a room list in four blocks reads whole: the node, twenty rooms, how many there are', () => {
  const r = new YsfReceiver(); push(r, ysfMessage(wxRooms(ROOMS, 57), 3));
  const w = r.id.wires!;
  assert.ok(w); assert.equal(w.kind, 'list'); assert.equal(w.nodeId, '54321'); assert.equal(w.node, 'N0NODE-ND'); assert.equal(w.total, 57);
  assert.deepEqual(w.rooms, ROOMS);
});

test('a short page and a search name only their rooms', () => {
  for (const search of [false, true]) { const r = new YsfReceiver(); push(r, ysfMessage(wxRooms(ROOMS.slice(0, 3), 3, search))); assert.deepEqual(r.id.wires?.rooms, ROOMS.slice(0, 3)); }
});

test('a list with a frame missing, or a wrong sum, gives none; the next good one does', () => {
  const m = ysfMessage(wxRooms(ROOMS, 57)), lost = m.filter((_, i) => i !== 12);
  // (a frame gone from the air still takes its time)
  const quiet = new Array(480).fill(0), r = new YsfReceiver(); push(r, m.map((f, i) => i === 12 ? quiet : f)); assert.equal(r.id.wires, null); assert.equal(lost.length, m.length - 1);
  const bad = wxRooms(ROOMS, 57); bad[100] ^= 1; push(r, ysfMessage(bad)); assert.equal(r.id.wires, null);
  push(r, m); assert.equal(r.id.wires?.rooms.length, 20);
});

test('a node says the room it is in: connected (3), and linked in its own information (5) on any model', () => {
  const one = (m: number[]) => { const r = new YsfReceiver(); push(r, ysfMessage(m)); return r.id.wires; };
  const a = one(wxStatus(false, '3', 'AMERICA-LINK', '21080'))!; assert.equal(a.kind, 'connect'); assert.equal(a.room, 'AMERICA-LINK'); assert.equal(a.roomId, '21080'); assert.equal(a.count, '012');
  const b = one(wxStatus(true, '5', 'AMERICA-LINK', '21080', 0x31))!; assert.ok(b); assert.equal(b.kind, 'node'); assert.equal(b.name, 'TEST NODE'); assert.equal(b.room, 'AMERICA-LINK');
  const c = one(wxStatus(true, '1'))!; assert.equal(c.kind, 'node'); assert.equal(c.room, '');
});

test('the HAM+ line names the rooms', () => {
  const s = new HamIdChannel(48_000).snapshot();
  s.mode = 'YSF'; s.verified = true; const r = new YsfReceiver(); push(r, ysfMessage(wxRooms(ROOMS, 57))); s.ysf = r.id;
  assert.equal(identOf(s)!.text, 'rooms 20 of 57: ROOM-1 20001, ROOM-2 20002, ROOM-3 20003, ROOM-4 20004, ROOM-5 20005, ROOM-6 20006 and 14 more');
});
