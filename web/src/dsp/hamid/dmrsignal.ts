/**
 * The DMR signaling blocks one radio sends another outside a call (CSBK): call alert, radio check and the emergency
 * alarm, in their standard form (feature set 0) and Motorola's (0x10), and the answers to them. The layouts are from
 * RadioFoundry's DMR notes (MIT, see the credits): the opcode, the feature set, two octets of options, then who it is for
 * and who sent it. No DOM.
 */
export interface DmrSignal { kind: 'alert' | 'alert-ack' | 'check' | 'check-ack' | 'emergency'; emergency: boolean; group: boolean; dst: number; src: number; text: string }

/** A CSBK's ten octets (its CRC already checked) as one of these, or null. */
export function csbkSignal(b: ArrayLike<number>): DmrSignal | null {
  if (b.length < 10 || (b[1] !== 0 && b[1] !== 0x10)) return null;
  const op = b[0] & 0x3f, dst = (b[4] << 16) | (b[5] << 8) | b[6], src = (b[7] << 16) | (b[8] << 8) | b[9];
  const make = (kind: DmrSignal['kind'], name: string, back = false, group = false): DmrSignal =>
    ({ kind, emergency: kind === 'emergency', group, dst, src, text: `${name} · ${group ? 'TG' : 'ID'} ${dst} ${back ? '→' : '←'} ${src}` });
  switch (op) {
    case 0x1f: return make('alert', 'CALL ALERT');
    case 0x20: return make('alert-ack', 'CALL ALERT ANSWERED');
    // the checked radio's answer repeats the request's addresses, with the request bit off
    case 0x24: return b[3] === 0x80 ? make('check', 'RADIO CHECK') : b[3] === 0 ? make('check-ack', 'RADIO CHECK ANSWERED', true) : null;
    case 0x27: return make('emergency', 'EMERGENCY ALARM', false, (b[2] & 0x80) === 0);
    default: return null;
  }
}
