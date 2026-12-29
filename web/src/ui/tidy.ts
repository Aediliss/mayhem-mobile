/**
 * FORK: every page on a wide screen, tidied the way Dispatch is: what the page hears comes first, and what is set once
 * (bands, spans, channel grids, the Wichita-area lists) sits behind one button that says what is set now.
 *
 * It runs after a page has drawn itself and only MOVES the page's own rows into a drop-down, inside the same column, so
 * their handlers and the page's own refreshes keep working. A phone gets the button too (PHONE), opening in place, so the
 * bands and channel grids no longer fill its first screen; nothing else is moved there. PAGES says what goes where; a page that isn't in it only gets the compact card (styles.css, .view.td).
 */
export const TIDY_WIDE = '(min-width: 1000px), (min-width: 720px) and (max-height: 700px)';   // the second: a car's browser window

export interface Page {
  /** What the button says: words, or with a leading '@' where to read it: the lit button's text inside this. */
  label?: string;
  /** What it says while nothing in there is lit (a scan is stepping through). */
  or?: string;
  /** A lit choice that means nothing is chosen yet: the button says [or], and the drop-down starts open. */
  none?: string;
  /** Choosing one of these closes the drop-down: what was chosen shows its results right away. */
  picks?: string;
  /** What goes in the drop-down. A selector takes the whole row its match is in; '.row@1' is the second such row, '=' the match alone. */
  tuck?: string[];
  /** What stays beside the button, on its line. */
  beside?: string[];
  /** The Wichita-area cards go in the drop-down too. */
  near?: boolean;
  /** The page is about its map, and the map is in the right column: that column gets the larger share. */
  map?: boolean;
  /** Rows that share one line. */
  join?: string[];
  /** Goes to the left column, under the waterfall. */
  left?: string;
}

export const PAGES: Record<string, Page> = {
  // voice
  hamplus: { label: '@[data-hpband]', tuck: ['[data-hpband]', '[data-hpspan]'], beside: ['#hp-head'], join: ['#hp-listen', '.hp-audio'], near: true },
  gmrs: { label: '@.ctlrow@0', tuck: ['.ctlrow@0'], beside: ['#gm-head'], join: ['#gm-listen', '.hp-audio'], near: true },
  cb: { join: ['#cb-listen', '.hp-audio'] },
  airband: { label: 'Airports', beside: ['#ab-bandrow'], near: true },
  prowl: { label: '@[data-prate]', tuck: ['[data-prate]', '#prowl-sweep'], beside: ['=#prowl-go', '=#prowl-skip'] },
  audio: { label: 'Local stations', tuck: ['[data-sca]'], beside: ['.seg@0'], near: true },
  // maps
  adsb: { label: 'Airports', beside: ['.countrow@0'], near: true, map: true },
  uat: { label: 'Airports', beside: ['#ua-sum'], near: true },
  aprs: { label: '@.hs@0', tuck: ['.hs@0'], beside: ['.hm-layers'], near: true, map: true },
  ais: { map: true },
  acars: { label: '@.hs@0', tuck: ['.hs@0'], beside: ['.ctlrow@0'], map: true },
  hfdl: { label: '@.hs@0', tuck: ['.hs@0'], beside: ['.ctlrow@0'], map: true }, vdl2: { map: true },
  ert: { label: '@.hs@0', tuck: ['.hs@0', '.ctlrow@1'], beside: ['#mt-sum'], map: true },
  sondes: { label: '@.ctlrow@2', tuck: ['.ctlrow@2', '#sd-about'], beside: ['#sd-sum'], map: true },
  sat: { label: 'Details', tuck: ['#sat-what', '#sat-how', '#sat-note', '[data-satsq]', '#sat-ptt', '#sat-rxonly'], beside: ['=#sat-track', '=#sat-log', '=#sat-refresh'], left: '#sat-map' },
  'ham-rx': { label: '@div@1', tuck: ['div@1'], beside: ['div@2'] },
  'ham-digi': { label: '@#digi-modes', or: 'Pick a mode', none: 'OFF', picks: '[data-digi]', tuck: ['#digi-modes'], beside: ['[data-hmode]'] },
  'ham-log': { left: '#log-map' },
  analyzer: { label: '@.hs@0', tuck: ['.hs@0', '.note@0'], beside: ['#an-stats'] },
  beacons: { map: true }, iridium: { map: true }, droneid: { map: true }, adsl: { map: true }, dsc: { map: true },
  // the rest
  devices: { label: '@.hs@0', tuck: ['.hs@0'], beside: ['#r433-stats'] },
  js8: { label: '@.hs@0', tuck: ['.hs@0', '.ctlrow@0'], beside: ['#j8-auto'] },
  atsc: { label: 'Local TV', beside: ['.ctlrow@0'], near: true },
  cell: { label: '@.ctlrow@1', tuck: ['.ctlrow@0', '.ctlrow@1'], beside: ['#cl-head'] },
  trains: { label: '@.ctlrow@0', tuck: ['.ctlrow@0'], beside: ['#tr-lamps'] },
  lora: { map: true },
  btle: { label: 'Channels', tuck: ['.row@0', '.row@1', '.ctlrow@0'], beside: ['.ctlrow@1'] },
  wlan: { label: '@.wl-chs', or: 'Channels', tuck: ['.wl-chs'], beside: ['=.wl-sweep', '#wl-stats'] },
  atsc3: { label: '@#atsc3-grid', or: 'Channels', tuck: ['#atsc3-grid'], beside: ['=#atsc3-scan', '=#atsc3-now'] },
  atvx: { label: '@#atv-grid', or: 'Channels', tuck: ['.ctlrow@0', '#atv-grid'], beside: ['=#atv-scan', '#atv-now'] },
  fpv: { label: '@#fpv-grid', or: 'Channels', tuck: ['#fpv-grid'], beside: ['=#fpv-scan', '=#fpv-now'] },
  nr: { label: '@.chipgrid@0', or: 'Bands', tuck: ['.chipgrid@0', '#nr-gscn'], beside: ['=#nr-scan', '#nr-stats'] },
  dect: { label: '@.chipgrid@0', or: 'Channels', tuck: ['.ctlrow@0', '.chipgrid@0'], beside: ['=#dect-scan', '#dect-stats'] },
  halow: { label: '@.chipgrid@0', or: 'Channels', tuck: ['.ctlrow@0', '.chipgrid@0'], beside: ['=#hl-scan', '#hl-stats'] },
};
/** The pages whose setup rows go behind the button on a phone as well. */
export const PHONE = new Set(['js8', 'ham-digi', 'ham-rx', 'hamplus', 'aprs', 'acars', 'hfdl', 'ert', 'cell', 'btle', 'wlan', 'atsc3', 'atvx', 'fpv', 'nr', 'dect', 'halow', 'devices', 'analyzer']);
/** Pages with a layout of their own that this leaves alone. */
const PLAIN = new Set(['launcher', 'settings', 'firmware', 'transmit', 'troll', 'spectrum']);

/** The Wichita-area cards' classes (local/*-ui.ts). */
const NEAR = ['lw-row', 'lc-card', 'mr-card', 'la-card', 'lb-tv', 'lb-card', 'lq-card', 'lg-card'];
const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>';

/** The button's words for a lit choice: a bare frequency gets its unit, 'n41 · 30 kHz' stays whole. */
export function labelOf(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return /^\d+(\.\d+)?$/.test(s) && Number(s) > 80 ? `${s} MHz` : /^\d{1,2}$/.test(s) ? `CH ${s}` : s;
}

function find(c: HTMLElement, sel: string): HTMLElement | null {
  const at = /^(.*)@(\d+)$/.exec(sel);
  if (at) return [...c.querySelectorAll<HTMLElement>(`:scope > ${at[1]}`)][Number(at[2])] ?? null;
  return c.querySelector<HTMLElement>(sel);
}
/** The row of the column that holds [el]. */
function rowOf(c: HTMLElement, el: HTMLElement): HTMLElement {
  let e = el;
  while (e.parentElement && e.parentElement !== c) e = e.parentElement;
  return e;
}

let openFor = '', listening = false;
/** Puts back what the last tidy moved, last first. */
let undo: (() => void)[] = [];
/** Moves [el] with [how], leaving a marker where it was. */
function move(el: HTMLElement, how: () => void): void {
  const mark = document.createComment('');
  el.before(mark); how();
  undo.push(() => mark.replaceWith(el));
}
/** The page as it drew itself: for a window made narrow. Nothing is redrawn, so nothing typed or running is lost. */
export function untidy(view: HTMLElement): void {
  const near = view.querySelector('.td-near'), c = view.querySelector(':scope > section.controls');
  if (near && c) c.prepend(...near.children);
  for (const u of undo.reverse()) u();
  undo = []; close = null; openFor = '';
  view.querySelectorAll('.td-box, .td-join').forEach(e => e.remove());
  view.classList.remove('td', 'tp', 'tdmap', 'tdleft');
}
let close: (() => void) | null = null;

/** Tidies the page just drawn. [app] is its id; [wide] whether the screen has two columns. */
export function tidy(view: HTMLElement, app: string, wide = matchMedia(TIDY_WIDE).matches): void {
  close = null; undo = [];
  if (openFor !== app) openFor = '';
  const id = PAGES[`${app}-${view.dataset.tab}`] ? `${app}-${view.dataset.tab}` : app, p = PAGES[id], phone = !wide && PHONE.has(id), c = view.querySelector<HTMLElement>(':scope > section.controls');
  const v = view.querySelector<HTMLElement>(':scope > section.visual');
  view.classList.remove('td', 'tp', 'tdmap', 'tdleft');   // a window resized since, drawn afresh
  if ((!wide && !phone) || PLAIN.has(app) || !c || !v) return;
  view.classList.add(phone ? 'tp' : 'td');
  view.classList.toggle('tdmap', !phone && !!p?.map);
  const div = (cls: string) => { const d = document.createElement('div'); d.className = cls; return d; };
  const under = !phone && p?.left && c.querySelector<HTMLElement>(p.left);
  if (under) {
    const h = under.previousElementSibling as HTMLElement | null;   // its heading goes with it
    if (h?.classList.contains('caption') && !h.id) move(h, () => v.append(h));
    move(under, () => v.append(under)); view.classList.add('tdleft');
  }
  if (!phone && p?.join) {
    const js = p.join.map(s => find(c, s)).filter((e): e is HTMLElement => !!e), one = div('td-join');
    if (js.length > 1) { js[0].before(one); js.forEach(e => move(e, () => one.append(e))); }
  }
  if (!p?.label) return;

  // find everything first: once rows move, '.row@1' would mean another row
  const pick = (sels: string[] = []) => sels.map(s => { const alone = s.startsWith('='), e = find(c, alone ? s.slice(1) : s); return e && (alone ? e : rowOf(c, e)); }).filter((e): e is HTMLElement => !!e);
  const from = p.label.startsWith('@') ? find(c, p.label.slice(1)) : null, group = from && rowOf(c, from);
  const all = pick(p.beside), beside = phone ? pick(p.beside?.filter(s => s.startsWith('='))) : all, rows = [...new Set(pick(p.tuck))].filter(r => !all.includes(r));
  const near = !phone && p.near;
  if (!rows.length && !near) return;

  const box = div('td-box'), line = div('td-line'), panel = div('td-panel'), b = document.createElement('button');
  b.className = 'fl-setupb td-b'; b.type = 'button'; b.setAttribute('aria-controls', 'td-panel'); panel.id = 'td-panel';
  // a heading right over a row that moves goes with it; the row a lone button left goes if nothing is left in it
  for (const r of rows) { const h = r.previousElementSibling as HTMLElement | null; if (h?.classList.contains('caption') && !h.id && !beside.includes(h)) move(h, () => panel.append(h)); move(r, () => panel.append(r)); }
  if (near) {
    const cards = div('td-near'); panel.append(cards);
    cards.append(...[...c.children].filter(e => NEAR.some(k => e.classList.contains(k))));   // there already when a narrow window grew
  }
  const left = new Set(beside.map(e => e.parentElement).filter((e): e is HTMLElement => !!e && e !== c));
  line.append(b);
  for (const e of beside) move(e, () => line.append(e));
  for (const e of left) if (!e.children.length && !e.textContent?.trim()) move(e, () => e.remove());
  box.append(line, panel);
  const tabs = c.querySelector(':scope > .sattabs, :scope > .hamtabs');
  if (tabs) tabs.after(box); else c.prepend(box);

  const name = () => {
    let t = group ? labelOf((group.querySelector<HTMLElement>('.on > b') ?? group.querySelector<HTMLElement>('.on > span.on') ?? group.querySelector<HTMLElement>('.on'))?.textContent ?? '') : '';
    if (!t || t === p.none) t = p.label!.startsWith('@') ? p.or ?? 'Setup' : p.label!;
    if (b.dataset.drawn !== t) { b.innerHTML = `<b></b>${CHEVRON}`; b.firstElementChild!.textContent = t; b.dataset.drawn = t; }
  };
  const show = (on: boolean) => {
    openFor = on ? app : '';
    panel.hidden = !on; b.setAttribute('aria-expanded', String(on));
    if (on && !phone) { c.scrollTop = 0; panel.style.maxHeight = `${Math.max(160, c.getBoundingClientRect().bottom - line.getBoundingClientRect().bottom - 14)}px`; }
  };
  b.onclick = () => show(panel.hidden);
  close = () => { if (!panel.hidden) { show(false); if (panel.contains(document.activeElement)) b.focus(); } };
  if (p.picks) panel.addEventListener('click', e => { if ((e.target as HTMLElement).closest(p.picks!)) close?.(); });
  name(); show(openFor === app || (!!p.none && labelOf(group?.querySelector('.on > b')?.textContent ?? '') === p.none));
  if (group) new MutationObserver(name).observe(group, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  if (listening) return;
  listening = true;
  // Esc or a tap elsewhere in the page closes it; the app's own dialogs are outside the view
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openFor && document.querySelector('.td-panel:not([hidden])')) { close?.(); e.stopPropagation(); } }, true);
  // (not on a phone, where it opens in place: closing would move what is under the finger)
  document.addEventListener('pointerdown', e => { const t = e.target as HTMLElement; if (openFor && document.querySelector('#view.td') && t.closest('#view') && !t.closest('.td-box')) close?.(); }, true);
}

/** Where a Wichita-area card goes: the drop-down's own place on a wide screen, else null (the top of the column). */
export const nearHost = (controls: HTMLElement): HTMLElement | null => controls.querySelector<HTMLElement>('.td-near');
