/**
 * FORK: your telescopic antenna, drawn at the length to set it to. antenna.ts picks the length; whip-chart.ts knows the
 * sections and the marks printed on the antenna. Twice: a small rod in the ANTENNA line, always there, and the whole
 * antenna when the line is opened, with the printed marks big and lit, for setting the real one in the dark. Tap a mark to
 * see its length; tap it again, close the line, tune somewhere that wants another length, or open another app to come back.
 *
 * All positions are percentages of the full length, so the drawing fits any width while its text keeps its size.
 */
import type { AntennaTip } from '../antenna.js';
import { byFeel, chartOf, inches, markName, sectionsAt, type Whip, type WhipMark } from '../whip-chart.js';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fullCm = (w: Whip) => Math.max(w.maxCm, ...(chartOf(w)?.sections ?? []));
const share = (w: Whip, cm: number) => 100 * Math.min(1, cm / fullCm(w));
const pct = (n: number) => `${n.toFixed(2)}%`;
const bands = (m: WhipMark, to: string) => `${m.bands.map(([lo, hi]) => `${lo}${to}${hi}`).join(' and ')} MHz`;

/** The rod in the ANTENNA line, and the place for the drawing inside it. */
export const WHIP_MINI = '<i class="wh-mini" aria-hidden="true" hidden></i>';
export const WHIP_BOX = '<div class="whip" hidden></div>';

/** The words beside the small rod. The name goes last: that is what a narrow phone cuts off. */
export function whipLine(tip: AntennaTip): string {
  const p = tip.pick;
  return p?.cm === undefined ? tip.short : `${Math.round(p.cm)} cm (${inches(p.cm)} in), ${tip.level ? 'level' : 'upright'} · ${p.ant.name}`;
}

/** Widths, in % of the full length, of the fixed tube and of each pull-out section with the tip at `cm`. */
export function rodWidths(w: Whip, cm: number): number[] {
  const c = chartOf(w);
  if (!c) return [share(w, w.minCm), share(w, Math.max(w.minCm, cm)) - share(w, w.minCm)];
  const { out, part } = sectionsAt(c, w.minCm, cm), ends = [w.minCm, ...c.sections];
  return [share(w, w.minCm), ...c.sections.map((end, i) => (share(w, end) - share(w, ends[i])) * (i < out ? 1 : i === out ? part : 0))];
}

/** Everything that does not change with the frequency; [drawWhip] fills in the rest. */
export function whipHtml(w: Whip): string {
  const c = chartOf(w);
  // two rows of labels, turn about: side by side they would touch on a phone
  const marks = (c?.marks ?? []).map((m, i, all) => `<button type="button" class="wh-mark r${i % 2}${i === all.length - 1 ? ' end' : ''}" style="left:${pct(share(w, m.cm))}" aria-pressed="false" `
    + `aria-label="${esc(`${markName(m)}, ${m.cm} cm (${inches(m.cm)} in): ${m.what}, ${bands(m, ' to ')}. ${byFeel(w, m.cm)}`)}">${esc(m.label).replace('MHz', '<small>MHz</small>')}</button>`).join('');
  const n = c ? c.sections.length : 1;
  return `<div class="wh-say"><b></b><span></span></div><p class="wh-feel"></p>`
    + `<div class="wh-draw${c ? '' : ' plain'}">${marks}<div class="wh-rod" aria-hidden="true"><i class="wh-tube"></i>${'<i class="wh-sec"></i>'.repeat(n)}<i class="wh-knob"></i></div>`
    + (c ? `<div class="wh-nums" aria-hidden="true"><i></i>${c.sections.map((_, i) => `<i>${i + 1}</i>`).join('')}</div>` : '') + '</div>'
    + '<p class="wh-what" hidden></p>'   // under the drawing: above it, a tap would push the marks away from the finger
    + (c ? '<p class="wh-how">Pull it all the way out first, then push the thin end back in, one section at a time.</p>' : '');
}

/** The mark being looked at, if any, and what was suggested when it was tapped. */
let peek: WhipMark | null = null, peekAt = '';

/** Bring both drawings up to date with the tip. Hidden when the tip is not about a telescopic whip of yours. */
export function drawWhip(strip: HTMLElement, tip: AntennaTip, app: string | null | undefined): void {
  const mini = strip.querySelector<HTMLElement>('.wh-mini'), box = strip.querySelector<HTMLElement>('.whip');
  if (!mini || !box) return;
  const p = tip.pick, w = p && p.cm !== undefined && p.ant.kind === 'whip' ? p.ant : null;
  mini.hidden = box.hidden = !w;
  if (!w || !p || p.cm === undefined) { peekAt = ''; return; }
  const cm = p.cm, at = `${app ?? ''} ${w.name} ${cm.toFixed(1)}`;
  if (at !== peekAt) { peek = null; peekAt = at; }
  mini.style.setProperty('--in', pct(share(w, w.minCm))); mini.style.setProperty('--at', pct(share(w, cm)));

  const sig = `${w.name}|${w.minCm}|${w.maxCm}`, marks = chartOf(w)?.marks ?? [];
  if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.innerHTML = whipHtml(w); }
  const paint = (): void => {
    const show = peek?.cm ?? cm, mark = peek ?? p.mark, say = box.querySelector('.wh-say')!;
    say.querySelector('b')!.textContent = `${Math.round(show)} cm`;
    say.querySelector('span')!.textContent = `${inches(show)} in`;
    const what = box.querySelector<HTMLElement>('.wh-what')!; what.hidden = !mark;
    what.textContent = mark ? `${markName(mark)}: ${mark.what}${peek ? `, ${bands(mark, '–')}. Tap it again to go back.` : ''}` : '';
    box.querySelector('.wh-feel')!.textContent = `${byFeel(w, show)} Hold it ${tip.level && (!peek || peek === p.mark) ? 'level' : 'upright'}.`;
    const how = box.querySelector<HTMLElement>('.wh-how'); if (how) how.hidden = !/section/.test(byFeel(w, show));
    const widths = rodWidths(w, show);
    for (const row of box.querySelectorAll('.wh-rod, .wh-nums')) widths.forEach((x, i) => { const e = row.children[i] as HTMLElement; e.style.width = pct(x); e.classList.toggle('in', x < 4); });
    box.querySelectorAll<HTMLButtonElement>('.wh-mark').forEach((b, i) => { const on = marks[i] === mark; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(marks[i] === peek)); });
  };
  box.querySelectorAll<HTMLButtonElement>('.wh-mark').forEach((b, i) => { b.onclick = () => { peek = peek === marks[i] ? null : marks[i]; paint(); }; });
  // closed and opened again it shows the suggestion, never the mark someone looked at an hour ago
  strip.ontoggle = () => { if (!(strip as HTMLDetailsElement).open && peek) { peek = null; paint(); } };
  paint();
}
