/** FORK: a DM-32's codeplug bytes to an editable codeplug and back, for either firmware. Nothing the radio can't hold is ever encoded. */
import type { Codeplug } from './cps.js';
import { decodeOriginal, encodeOriginal } from './plug-original.js';
import { decodeOpen, encodeOpen } from './plug-open.js';
import { problems, type Plug } from './plug.js';

export const decodePlug = (c: Codeplug, features: readonly string[]): Plug => c.firmware === 'open' ? decodeOpen(c, features) : decodeOriginal(c);
export function encodePlug(c: Codeplug, p: Plug, features: readonly string[]): Codeplug {
  const bad = problems(p); if (bad.length) throw new Error(bad[0].why);
  return c.firmware === 'open' ? encodeOpen(c, p, features) : encodeOriginal(c, p);
}
