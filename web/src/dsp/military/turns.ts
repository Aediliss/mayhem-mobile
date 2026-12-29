/**
 * FORK: a radio too narrow for every picked HFGCS frequency takes turns: the picks as spans it can hold, and which span
 * is due. A span on a band that is open now comes round more often than one on a closed band. No radio, no DOM.
 */
import { hfgcsFit } from './hfgcs.js';
export interface HfTurn { centerHz: number; covered: number[] }
/** The fewest spans that hold every pick, the best filled first (hfgcsFit's own preference). */
export function hfTurns(picked: number[], rate: number): HfTurn[] {
  const out: HfTurn[] = []; let left = picked.slice();
  while (left.length) {
    const f = hfgcsFit(left, [rate]); if (!f.covered.length) break;
    out.push({ centerHz: f.centerHz, covered: f.covered }); left = f.missing;
  }
  return out;
}
/** The turn most overdue: its age against how good its band is (`merit` 0 to 1, by frequency). `last`: when each was up. */
export function nextTurn(turns: HfTurn[], cur: number, last: number[], merit: (hz: number) => number, now: number): number {
  if (turns.length < 2) return 0;
  let best = -1, top = -1;
  turns.forEach((t, i) => {
    if (i === cur) return;
    const due = (last[i] ? now - last[i] : 3_600_000) * Math.max(0.1, ...t.covered.map(merit));
    if (due > top) { top = due; best = i; }
  });
  return best;
}
