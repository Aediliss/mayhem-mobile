/**
 * FORK: what a DMR radio sends without voice, on one frequency: a text message (over IP on the standard port, or in
 * Motorola's TMS form), a call alert, a radio check. Nothing here waits for an answer: a HackRF can't listen while it
 * sends, and the DMR page shows what comes back. The formats follow ETSI TS 102 361-1, -2 and -3 and RadioFoundry's DMR notes
 * (MIT, see the credits): sixteen announcing blocks, a header, then rate 1/2 blocks. No DOM.
 */
import { crcCcitt } from '../fleet/codes.js';
import { dmrCrc32 } from '../hamid/dmrpdu.js';
import { DmrFramer, type Levels } from './frames.js';
import { DvModulator, dvMode } from './modulator.js';
import { IqOut } from './ptt.js';

export interface DmrSendJob { kind: 'text' | 'alert' | 'check'; src: number; dst: number; group: boolean; code: number; text: string; format: 'ip' | 'tms' }
const MAX_ID = 16_776_415, MAX_TEXT = 140, PREAMBLES = 16;

/** Why this can't be sent as it stands, or ''. */
export function dmrSendProblem(j: DmrSendJob): string {
  const id = (v: number) => Number.isInteger(v) && v > 0 && v <= MAX_ID;
  if (!(Number.isInteger(j.code) && j.code >= 0 && j.code <= 15)) return 'Color code goes from 0 to 15.';
  if (!id(j.src)) return `Enter your radio ID, 1 to ${MAX_ID}.`;
  if (j.kind !== 'text' && j.group) return 'Alerts and checks go to one radio. Pick ONE RADIO and enter its ID.';
  if (!id(j.dst)) return `Enter the ${j.group ? 'talkgroup' : 'radio ID to call'}, 1 to ${MAX_ID}.`;
  if (j.kind === 'text' && !j.text.trim()) return 'Write a message first.';
  if (j.text.length > MAX_TEXT) return `A message holds ${MAX_TEXT} letters. This one has ${j.text.length}.`;
  return '';
}

const id3 = (v: number) => [(v >> 16) & 255, (v >> 8) & 255, v & 255], u16 = (v: number) => [(v >> 8) & 255, v & 255];
const checked = (b: number[], mask: number) => { const c = crcCcitt(b, 10) ^ (mask * 0x101); return [...b, ...u16(c)]; };
let serial = 0;
/** The datagram a text goes in, and the IP packet around it, addressed the way DMR radios map their IDs. */
function packet(j: DmrSendJob): number[] {
  const t = Array.from({ length: j.text.length }, (_, i) => j.text.charCodeAt(i)), n = ++serial;
  const tms = [...[13, 10, ...t].flatMap(c => [c & 255, c >> 8])], port = j.format === 'tms' ? 4007 : 5016;
  // TMS: length, a text that asks for no answer, no address, the sequence number, the encoding
  const body = j.format === 'tms' ? [...u16(tms.length + 4), 0xa0, 0, 0x80 | (n & 31), 4, ...tms] : t.flatMap(u16);
  const ip = [0x45, 0, ...u16(28 + body.length), ...u16(n), 0, 0, j.group ? 1 : 64, 17, 0, 0, 12, ...id3(j.src), j.group ? 225 : 12, ...id3(j.dst)];
  let s = 0; for (let i = 0; i < 20; i += 2) s += (ip[i] << 8) | ip[i + 1];
  while (s > 0xffff) s = (s & 0xffff) + (s >>> 16);
  [ip[10], ip[11]] = u16(~s & 0xffff);
  return [...ip, ...u16(port), ...u16(port), ...u16(8 + body.length), 0, 0, ...body];
}
/** The whole transmission as symbols. */
export function dmrSendLevels(j: DmrSendJob): Levels {
  const f = new DmrFramer({ src: j.src, dst: j.dst, group: j.group, code: j.code, call: '', to: '', rpt1: '', rpt2: '', text: '', cipher: null }), who = [...id3(j.dst), ...id3(j.src)];
  if (j.kind !== 'text') {
    const b = f.data(3, checked(j.kind === 'alert' ? [0x9f, 0, 0, 0, ...who] : [0xa4, 0x10, 0, 0x80, ...who], 0xa5)); return [...b, ...b, ...b];
  }
  const d = packet(j), blocks = Math.ceil((d.length + 4) / 12), pad = 12 * blocks - 4 - d.length, all = [...d, ...new Array<number>(pad).fill(0)], c = dmrCrc32(all, all.length), o: Levels = [];
  all.push(c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24);
  for (let i = 0; i < PREAMBLES; i++) o.push(...f.data(3, checked([0xbd, 0, 0x80 | (j.group ? 0x40 : 0), PREAMBLES - 1 - i + 1 + blocks, ...who], 0xa5)));
  o.push(...f.data(6, checked([(j.group ? 0x80 : 0) | (pad & 0x10) | 2, 0x40 | (pad & 15), ...who, 0x80 | blocks, 0], 0xcc)));
  for (let i = 0; i < blocks; i++) o.push(...f.data(7, all.slice(12 * i, 12 * i + 12)));
  return o;
}
/** The transmission as the radio's IQ; it ends by itself. */
export class DmrSend extends IqOut {
  private at = 0; private readonly s: { hz: Float32Array; on: Float32Array };
  constructor(j: DmrSendJob) { super(); this.s = new DvModulator(dvMode('dmr')!).push([...dmrSendLevels(j), ...new Array<number>(16).fill(NaN)]); }
  protected next(): boolean { if (this.at >= this.s.hz.length) return false; this.set(this.s.hz[this.at], this.s.on[this.at++]); return true; }
}
