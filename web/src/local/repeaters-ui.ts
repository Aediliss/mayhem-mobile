/**
 * FORK (local): a WICHITA-AREA REPEATERS & NETS card at the top of the Repeaters app's controls: the next nets with
 * a countdown and LISTEN (Audio, NFM, tuned), where to take the exam, and a fold-out list of every local repeater
 * with its offset and tone. Names for Repeaters tiles come from repeaters.ts through hamplus-ui.ts's hpName.
 *
 * Attached from outside like learn/: main.ts has an import and an init line.
 */
import { REPEATERS, CALLING, CALLING_SOURCE, EXAMS, CHECKED, SKYWARN, SKYWARN_INFO, upcomingNets, whenText, offsetText, type Repeater } from './repeaters.js';

export interface RepeatersDeps { open(app: string): void; tune(hz: number): void; setMode(mode: string): void }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mhz = (hz: number) => (hz / 1e6).toFixed(3);

const CSS = `
.lc-card { margin: 0 0 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); font-size: 11.5px; }
.lc-card .lc-h { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; letter-spacing: 1.5px; color: var(--muted); }
.lc-card .lc-h b { flex: 1; color: var(--ink); font-weight: 600; }
.lc-net { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.lc-net div { flex: 1; line-height: 1.35; }
.lc-net small, .lc-rp small { display: block; color: var(--muted); font-size: 10px; }
.lc-net em { font-style: normal; color: var(--accent); }
.lc-card button { font: inherit; font-size: 10.5px; letter-spacing: 1px; padding: 4px 8px; color: var(--accent); background: none; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line)); border-radius: var(--r); }
.lc-card .lc-more { margin-top: 7px; color: var(--muted); border-color: var(--line); }
.lc-sky { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--line); }
.lc-sky .lc-sk { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.lc-sky .lc-sk div { flex: 1; line-height: 1.3; }
.lc-sky small { display: block; color: var(--muted); font-size: 10px; }
.lc-sky .lc-sl { margin-top: 5px; color: var(--muted); font-size: 10px; line-height: 1.4; }
.lc-sky a { color: var(--accent); }
.lc-exam { margin-top: 7px; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
.lc-list { margin-top: 6px; border-top: 1px solid var(--line); }
.lc-rp { display: flex; align-items: center; gap: 8px; padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.lc-rp b { min-width: 62px; font-variant-numeric: tabular-nums; }
.lc-rp div { flex: 1; line-height: 1.3; }
.lc-src { margin-top: 6px; font-size: 10px; color: var(--muted); }
.lc-src a { color: var(--muted); }
`;

let installed = false;
let deps: RepeatersDeps | null = null;
let listOpen = false;

const listenable = (r: Repeater) => r.mode === 'FM' || r.mode === 'FM/DMR';
const toneText = (r: Repeater) => r.tone === null ? 'no tone' : r.tone ? `tone ${r.tone.toFixed(1)}` : '';

const a = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;

/** SKYWARN: repeaters local groups name for storm spotting. No schedule exists to show, so no times. */
export function skywarnHtml(): string {
  return `<div class="lc-sky"><div class="lc-h"><b>SKYWARN · STORM SPOTTING</b></div>
    ${SKYWARN.map(s => `<div class="lc-sk"><div>${mhz(s.hz)} · ${esc(s.who)}<small>${esc(s.says)} (${a(s.source, 'source')})</small></div>
      <button data-lchz="${s.hz}" title="listen in Audio, NFM">LISTEN</button></div>`).join('')}
    <div class="lc-sl">No group publishes a SKYWARN net schedule, so no times are shown. ${esc(SKYWARN_INFO.training)}
      ${a(SKYWARN_INFO.site, 'Wichita SKYWARN')} (linked from ${a(SKYWARN_INFO.linkedFrom, 'NWS Wichita')}) · ${a(SKYWARN_INFO.report, 'Send NWS a storm report')}</div></div>`;
}

/** The card's HTML at a moment; exported for the test. */
export function cardHtml(now: Date, open: boolean): string {
  const nets = upcomingNets(now).slice(0, 3);
  const netRows = nets.map(({ net, inMin }) => `<div class="lc-net"><div>${esc(net.name)} · ${mhz(net.hz)}
      <small><em>${esc(net.after && inMin > 0 ? `${whenText(inMin, net)}, after ${net.after}` : whenText(inMin, net))}</em>${net.note ? ' · ' + esc(net.note) : ''}</small></div>
      <button data-lchz="${net.hz}" title="listen in Audio, NFM">LISTEN</button></div>`).join('');
  const rows = open ? `<div class="lc-list">${REPEATERS.map(r => `<div class="lc-rp"><b>${mhz(r.hz)}</b><div>${esc(r.call ? r.call + ' · ' : '')}${esc(r.place)}
      <small>${esc([offsetText(r.offset), toneText(r), r.mode !== 'FM' ? r.mode : '', r.club, r.intertie ? 'intertie' : '', r.note ?? ''].filter(Boolean).join(' · '))}</small></div>
      ${listenable(r) ? `<button data-lchz="${r.hz}" title="listen in Audio, NFM">LISTEN</button>` : ''}</div>`).join('')}
      ${CALLING.map(c => `<div class="lc-rp"><b>${mhz(c.hz)}</b><div>Simplex<small>${esc(c.what)}</small></div><button data-lchz="${c.hz}">LISTEN</button></div>`).join('')}</div>
      <div class="lc-src">From each club's own page, checked ${CHECKED}: <a href="https://www.warc1.org/our-repeaters/" target="_blank" rel="noopener">Wichita ARC</a> ·
        <a href="https://tec-ni-chat.net/" target="_blank" rel="noopener">Tec-Ni-Chat</a> · <a href="https://racesofsedgwickcounty.org/repeaters/" target="_blank" rel="noopener">RACES</a> ·
        <a href="${CALLING_SOURCE}" target="_blank" rel="noopener">Flint Hills ARC</a> · <a href="https://www.rckara.org/?page_id=14" target="_blank" rel="noopener">Reno County ARA</a> ·
        <a href="https://www.newtonarc.org/" target="_blank" rel="noopener">Newton ARC</a>. Transmitting needs your license.</div>` : '';
  return `<div class="lc-h"><b>WICHITA-AREA REPEATERS &amp; NETS</b><span>${REPEATERS.length} REPEATERS</span></div>
    ${netRows}
    ${skywarnHtml()}
    <div class="lc-exam">Exam: ${esc(EXAMS.text)}</div>
    <button class="lc-more" data-lcmore="1">${open ? 'HIDE THE LIST ▴' : `ALL ${REPEATERS.length} REPEATERS, OFFSETS AND TONES ▾`}</button>${rows}`;
}

function decorate(): void {
  const view = document.getElementById('view');
  const controls = view?.classList.contains('hamplus') ? view.querySelector<HTMLElement>('section.controls') : null;
  document.querySelectorAll<HTMLElement>('.lc-card').forEach(el => { if (!controls?.contains(el)) el.remove(); });
  if (!controls) return;
  let card = controls.querySelector<HTMLElement>('.lc-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'lc-card';
    const first = [...controls.children].find(c => !(c.tagName === 'I' && c.classList.contains('sh')) && !c.classList.contains('ah-box') && !c.classList.contains('ah-chip'));
    controls.insertBefore(card, first ?? null);
  }
  // redraw once a minute (the countdown) or when folded / unfolded
  const key = `${listOpen}|${Math.floor(Date.now() / 60_000)}`;
  if (card.dataset.key !== key) { card.innerHTML = cardHtml(new Date(), listOpen); card.dataset.key = key; }
}

/** Start it. Call once. */
export function initLocalRepeaters(d: RepeatersDeps): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  deps = d;
  const style = document.createElement('style');
  style.dataset.fork = 'local-repeaters';
  style.textContent = CSS;
  document.head.appendChild(style);

  document.addEventListener('click', e => {
    const t = e.target as HTMLElement | null;
    if (t?.closest('[data-lcmore]')) { listOpen = !listOpen; decorate(); return; }
    const b = t?.closest<HTMLElement>('[data-lchz]');
    if (!b || !deps) return;
    deps.open('audio');
    deps.setMode('NFM');
    deps.tune(Number(b.dataset.lchz));
  });

  let queued = false;
  new MutationObserver(muts => {
    if (muts.every(m => (m.target as HTMLElement).closest?.('.lc-card'))) return;
    if (queued) return; queued = true; queueMicrotask(() => { queued = false; decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  setInterval(decorate, 30_000);
  decorate();
}
