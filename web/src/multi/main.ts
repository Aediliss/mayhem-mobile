/**
 * FORK: the several-radios page (multi.html). Each radio gets a panel: a copy of the app in a frame of its own, with its own
 * decoder worker. This page keeps which panel has which radio, which one is heard, and the list of everything they decode.
 */
import { HACKRF_FILTERS, MAYHEM_SERIAL_FILTER, isHackRf, isMayhemSerial } from '../hackrf.js';
import { PLUTO_FILTERS, isPluto } from '../pluto.js';
import { APP_NEEDS } from '../radio.js';
import { RTLSDR_FILTERS, RTLSDR_READY, isRtlSdr } from '../rtlsdr.js';
import { loadSkin } from '../theme.js';
import type { DeckApi, Shell } from './deck.js';
import { FIRST_APP } from './entry.js';
import { ESP_FILTERS, type SerialLike } from './espsdr.js';
import { HeardList, comesBack, familyOf, heldBy, isSerialId, listenerFor, openingPanels, radioIds, readPanels, runnerFor, type DeckState, type Panel } from './plan.js';
import { Watcher } from './watcher.js';

/** Panels at most: each is a whole receiver. */
const MAX = 4;
const KEY = 'mm.multi';
interface Live extends Panel { el: HTMLElement; frame: HTMLIFrameElement; state: DeckState | null; closing?: boolean }

const $ = (id: string) => document.getElementById(id)!;
const q = (s: string, el: ParentNode = document) => el.querySelector<HTMLElement>(s)!;
/** ESP32 boards watching 2.4 / 5 GHz; numbered with the radios, not reopened by themselves (opening a port can restart a board). */
let boards: Watcher[] = [];
let panels: Live[] = [], heardPanel = 0, front = 0, nextN = 1;
const heard = new HeardList();
let listDirty = false;

const api = (p: Live): DeckApi | undefined => { try { return (p.frame.contentWindow as unknown as { mmDeck?: DeckApi } | null)?.mmDeck; } catch { return undefined; } };
const by = (n: number) => panels.find(p => p.n === n);
const nameOf = (p: Live) => p.state?.label || (isSerialId(p.radio) ? 'PortaPack' : { hackrf: 'HackRF', rtlsdr: 'RTL-SDR', pluto: 'PlutoSDR' }[familyOf(p.radio)]);
function save(): void { try { localStorage.setItem(KEY, JSON.stringify(panels.map(({ n, radio, app }) => ({ n, radio, app })))); } catch { /* storage blocked */ } }

const usable = (d: USBDevice) => isHackRf(d) || isMayhemSerial(d) || isPluto(d) || (RTLSDR_READY && isRtlSdr(d));
/** The ids are counted over every allowed device, as the panels count them. */
async function here(): Promise<string[]> { const ds = await navigator.usb.getDevices(), ids = radioIds(ds); return ids.filter((_, i) => usable(ds[i])); }

let sayTimer = 0;
function say(text: string, yes?: [string, () => void], ms = 0): void {
  const box = $('say'), b = q('[data-yes]', box);
  clearTimeout(sayTimer);
  q('span', box).textContent = text; b.hidden = !yes; b.textContent = yes?.[0] ?? '';
  b.onclick = () => { box.hidden = true; yes?.[1](); };
  box.hidden = false;
  if (ms) sayTimer = window.setTimeout(() => { box.hidden = true; }, ms);
}

/** Bring a panel (or the list, 0) to the front on a phone. */
function show(n: number): void { front = n; draw(); }
function hear(n: number): void { heardPanel = n; for (const p of panels) api(p)?.sound(); draw(); }

function add(radio: string, app: string | null): Live {
  const n = nextN++, el = document.createElement('section');
  el.className = 'pn';
  el.innerHTML = `<div class="ph" title="hear this radio"><span class="no">${n}</span><div><b></b><small></small></div><button data-hear></button><button data-send title="listen to this frequency on another radio">SEND</button><button data-close aria-label="close panel ${n}">✕</button></div><iframe title="radio ${n}" allow="usb; serial; microphone; geolocation; fullscreen; clipboard-write; screen-wake-lock"></iframe>`;
  const p: Live = { n, radio, app, el, frame: q('iframe', el) as HTMLIFrameElement, state: null };
  panels.push(p);
  if (!heardPanel) heardPanel = n;
  if (!front) front = n;
  $('stage').insertBefore(el, $('list'));
  q('.ph', el).onclick = () => hear(n);
  q('[data-send]', el).onclick = e => { e.stopPropagation(); const s = p.state; if (s && !send(n, s.hz, s.mode)) say(noneReaches(s.hz), undefined, 6000); };
  q('[data-close]', el).onclick = e => { e.stopPropagation(); void close(p); };
  p.frame.src = `./?panel=${n}`;
  save(); draw();
  return p;
}
const noneReaches = (hz: number) => `No other radio that is running reaches ${(hz / 1e6).toFixed(3)} MHz.`;
/** Close a panel once its radio has let go, so it can be opened again straight away. */
async function close(p: Live): Promise<void> {
  if (p.closing) return;
  p.closing = true;
  await Promise.race([api(p)?.stop(), new Promise(r => setTimeout(r, 6000))]);
  p.frame.remove(); p.el.remove();
  panels = panels.filter(x => x !== p); heard.drop(p.n); listDirty = true;
  if (front === p.n) front = panels[0]?.n ?? boards[0]?.n ?? 0;
  save();
  if (heardPanel === p.n) hear(panels[0]?.n ?? 0); else draw();
}
/** Have another radio listen to `hz`; the sound follows it. */
function send(from: number, hz: number, mode: string): boolean {
  const n = listenerFor(panels, from, hz), p = n === null ? undefined : by(n);
  if (!p) return false;
  api(p)?.listen(hz, mode === 'NONE' ? 'NFM' : mode);
  hear(p.n);
  say(`${(hz / 1e6).toFixed(3)} MHz is playing on radio ${p.n} (${nameOf(p)}).`, ['SHOW IT', () => show(p.n)], 6000);
  return true;
}

const shell: Shell = {
  radioOf: n => by(n)?.radio ?? '',
  appOf: n => by(n)?.app ?? null,
  take: (n, id) => {
    const other = heldBy(panels, n, id), p = by(n);
    if (other !== '') return other;
    if (p) { p.radio = id; save(); }
    return 0;
  },
  holder: (n, id) => heldBy(panels, n, id) || 0,
  comesBack: (n, id, switching) => comesBack(panels, n, id, switching, panels.filter(p => !api(p)?.state().running).map(p => p.n)),
  heard: (n, evs) => { for (const ev of evs) listDirty = heard.add(n, ev) || listDirty; },
  handOff: send,
  offer: (n, app, title) => {
    const m = runnerFor(panels, n, APP_NEEDS[app]), p = m === null ? undefined : by(m), me = by(n);
    if (!p || !me) return false;
    say(`${title} won't work on radio ${n} (${nameOf(me)}). Radio ${p.n} (${nameOf(p)}) can run it.`, [`OPEN ON RADIO ${p.n}`, () => { api(p)?.open(app); show(p.n); }]);
    return true;
  },
  wantsSound: n => n === heardPanel,
};
(window as unknown as { mmShell: Shell }).mmShell = shell;

function draw(): void {
  $('none').hidden = panels.length + boards.length > 0;
  const listOn = $('all').classList.contains('on');
  for (const p of panels) {
    const s = p.state, on = p.n === heardPanel;
    p.el.classList.toggle('live', !!s?.running); p.el.classList.toggle('heard', on);
    p.el.classList.toggle('back', p.n !== front);
    q('.ph b', p.el).textContent = nameOf(p);
    q('.ph small', p.el).textContent = !s ? 'opening…' : `${s.title} · ${s.running ? `${(s.hz / 1e6).toFixed(3)} MHz` : 'not connected'}`;
    const h = q('[data-hear]', p.el); h.textContent = on ? 'SOUND ON' : 'HEAR'; h.classList.toggle('on', on); h.setAttribute('aria-pressed', String(on));
    q('[data-send]', p.el).hidden = panels.length < 2 || !s?.running;
  }
  for (const w of boards) w.el.classList.toggle('back', w.n !== front);
  $('list').hidden = !listOn; $('list').classList.toggle('back', front !== 0);
  const tabs = $('tabs'), want = [...panels.map(p => [p.n, `${p.n} ${nameOf(p)}`] as const), ...boards.map(w => [w.n, `${w.n} ${w.name}`] as const), ...(listOn ? [[0, 'Combined list'] as const] : [])];
  while (tabs.children.length > want.length) tabs.lastChild!.remove();
  want.forEach(([n, text], i) => {
    const b = (tabs.children[i] ?? tabs.appendChild(document.createElement('button'))) as HTMLButtonElement;
    if (b.textContent !== text) b.textContent = text;
    b.classList.toggle('on', n === front); b.onclick = () => show(n);
  });
}
function drawList(): void {
  if (!listDirty || $('list').hidden) return;
  listDirty = false;
  const box = $('rows');
  box.replaceChildren(...heard.list().slice(0, 150).map(r => {
    const el = document.createElement('div'), no = document.createElement('span'), t = document.createElement('div'), sm = document.createElement('small');
    el.className = 'row'; no.className = 'no'; no.textContent = String(r.panel);
    sm.textContent = `${new Date(r.at).toLocaleTimeString()} · ${r.what}${r.times > 1 ? ` · ${r.times}×` : ''}`;
    t.append(r.text, document.createElement('br'), sm); el.append(no, t);
    return el;
  }));
  if (!box.children.length) box.textContent = '  Nothing yet. What the radios decode shows up here.';
}

async function addRadio(): Promise<void> {
  if (panels.length + boards.length >= MAX) { say(`${MAX} radios is the most this page runs.`, undefined, 6000); return; }
  let d: USBDevice;
  try { d = await navigator.usb.requestDevice({ filters: [...HACKRF_FILTERS, MAYHEM_SERIAL_FILTER, ...(RTLSDR_READY ? RTLSDR_FILTERS : []), ...PLUTO_FILTERS] }); } catch { return; /* chooser closed */ }
  const ds = await navigator.usb.getDevices(), id = radioIds(ds)[ds.indexOf(d)];
  const has = id && heldBy(panels, 0, id);
  if (!id) { say('That radio went away. Plug it in again.', undefined, 6000); return; }
  if (has) { say(`Radio ${has} is that one already.`, undefined, 6000); return; }
  front = add(id, null).n; draw();
}

type Serial = { requestPort(o: unknown): Promise<SerialLike>; getPorts(): Promise<(SerialLike & { connected?: boolean })[]> };
const serial = (navigator as unknown as { serial?: Serial }).serial;
const inUse = new WeakSet<SerialLike>();
/** The port to try again with: Chrome can give a board that was plugged in again a new one, and the old one never opens. */
async function portAgain(old: SerialLike): Promise<SerialLike> {
  const all = await serial!.getPorts(), was = old.getInfo?.(), here = all.find(p => p === old);
  if (here && here.connected !== false) return old;
  const next = all.find(p => !inUse.has(p) && p.connected !== false && p.getInfo?.().usbVendorId === was?.usbVendorId && p.getInfo?.().usbProductId === was?.usbProductId)
    ?? await serial!.requestPort({ filters: ESP_FILTERS });
  if (next !== old && inUse.has(next)) throw new Error('That board has a panel already.');
  inUse.delete(old); inUse.add(next);
  return next;
}
async function addBoard(): Promise<void> {
  if (panels.length + boards.length >= MAX) { say(`${MAX} panels is the most this page runs.`, undefined, 6000); return; }
  let port: SerialLike;
  try { port = await serial!.requestPort({ filters: ESP_FILTERS }); } catch { return; /* chooser closed */ }
  if (inUse.has(port)) { say('That board has a panel already.', undefined, 6000); return; }
  inUse.add(port);
  const n = nextN++, w: Watcher = new Watcher(n, port, text => { listDirty = heard.add(n, { t: new Date().toISOString(), app: 'esp32', kind: 'line', text }) || listDirty; }, () => draw(), portAgain, async () => {
    await w.close(); inUse.delete(w.port); w.el.remove(); boards = boards.filter(x => x !== w); heard.drop(n); listDirty = true;
    if (front === n) front = panels[0]?.n ?? boards[0]?.n ?? 0;
    draw();
  });
  boards.push(w); front = n; $('stage').insertBefore(w.el, $('list')); w.start(); draw();
}

async function start(): Promise<void> {
  loadSkin();
  $('add').onclick = $('add2').onclick = () => void addRadio();
  $('esp').hidden = !serial; $('esp').onclick = () => void addBoard();
  $('back').onclick = async () => { await Promise.all([...boards.map(w => w.close()), ...panels.map(p => Promise.race([api(p)?.stop(), new Promise(r => setTimeout(r, 4000))]))]); location.href = './'; };
  $('all').onclick = () => { const on = $('all').classList.toggle('on'); front = on ? 0 : panels[0]?.n ?? boards[0]?.n ?? 0; listDirty = true; draw(); drawList(); };
  $('clear').onclick = () => { heard.clear(); listDirty = true; drawList(); };
  q('[data-no]', $('say')).onclick = () => { $('say').hidden = true; };
  if (!('usb' in navigator)) { $('none').hidden = false; q('#none p').textContent = 'This browser cannot talk to USB radios. Use Chrome or Edge.'; ($('add') as HTMLButtonElement).disabled = ($('add2') as HTMLButtonElement).disabled = true; return; }
  let saved: string | null = null, first: { app: string | null; radio: string } | null = null;
  try { saved = localStorage.getItem(KEY); first = JSON.parse(sessionStorage.getItem(FIRST_APP) ?? 'null'); sessionStorage.removeItem(FIRST_APP); } catch { /* storage blocked */ }
  const open = openingPanels(readPanels(saved), await here(), MAX);
  for (const p of open) add(p.radio, first && first.radio === p.radio ? first.app : p.app);
  draw();
  // a radio plugged in later that no panel is waiting for gets one of its own
  navigator.usb.addEventListener('connect', () => setTimeout(async () => {
    const switching = panels.some(p => isSerialId(p.radio));
    for (const id of await here()) if (heldBy(panels, 0, id) === '' && panels.length + boards.length < MAX && !(switching && familyOf(id) === 'hackrf')) add(id, null);
  }, 1500));
  setInterval(() => {
    let changed = false;
    for (const p of panels) {
      const s = api(p)?.state() ?? null;
      if (JSON.stringify(s) !== JSON.stringify(p.state)) { p.state = s; changed = true; if (s && !p.closing && p.app !== s.app) { p.app = s.app; save(); } }
    }
    if (changed) draw();
    drawList();
  }, 400);
}
void start();
