/**
 * FORK: Home's app menu. A search box, the apps used lately, then every app in a plain-language group (launcher.ts)
 * that folds shut with a tap on its name; EDIT hides the apps you never use (they wait, folded, under HIDDEN, and
 * search still finds them). main.ts hands in what it knows (the apps, their glyphs and colors, how to open one) and
 * stores the choices this changes.
 */
import { groupApps, searchApps, toggleIn, type LaunchApp, type LaunchArea, type LaunchPrefs } from './launcher.js';

export interface LauncherDeps {
  apps: (LaunchApp & { cat: string })[];
  glyph: (id: string, color: string, size: number) => string;
  tint: (cat: string) => string;
  prefs: LaunchPrefs;
  save: () => void;
  open: (id: string) => void;
  /** Where Home is used: its popular apps first, its rare ones folded at the bottom. */
  area?: LaunchArea;
  /** Called after the tiles are redrawn (main.ts dims the ones the connected radio cannot serve). */
  after?: () => void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const EYE = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z M4 4 L20 20" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

/** The menu's frame: the search row and an empty body that mount() fills. */
export const launcherHtml = (n: number) => `<div class="fl">
  <div class="fl-top"><input id="fl-q" class="fl-q" type="search" autocomplete="off" spellcheck="false" placeholder="Search ${n} apps: planes, Wi-Fi, weather…" aria-label="search apps"><button id="fl-edit" class="chip fl-edit" title="choose which apps Home shows">EDIT</button></div>
  <div id="fl-body" class="fl-body"></div></div>`;

export function mountLauncher(root: HTMLElement, d: LauncherDeps): void {
  const body = root.querySelector<HTMLElement>('#fl-body')!, q = root.querySelector<HTMLInputElement>('#fl-q')!, edit = root.querySelector<HTMLButtonElement>('#fl-edit')!;
  let editing = false;
  const byId = new Map(d.apps.map(a => [a.id, a]));
  const tile = (a: LaunchApp & { cat: string }) => {
    const hid = d.prefs.hidden.has(a.id);
    return `<button class="tile ftile${hid ? ' fl-hid' : ''}" data-app="${a.id}" style="--tint:${d.tint(a.cat)}" title="${esc(a.title)} · ${esc(a.blurb)}">`
      + `<span class="badge">${d.glyph(a.id, 'currentColor', 26)}</span><span class="tile-title">${esc(a.title)}</span><span class="tile-blurb" data-blurb="${esc(a.blurb)}">${esc(a.blurb)}</span>`
      + (editing ? `<i class="fl-eye" aria-label="${hid ? 'hidden: tap to show' : 'shown: tap to hide'}">${hid ? EYE_OFF : EYE}</i>` : '') + '</button>';
  };
  const group = (id: string, title: string, apps: (LaunchApp & { cat: string })[], foldable = true) => {
    const shut = foldable && d.prefs.folded.has(id);
    return `<section class="fl-g${shut ? ' shut' : ''}" data-g="${id}" data-apps="${apps.map(a => a.id).join(' ')}"><button class="fl-h" data-fold="${id}"${foldable ? '' : ' disabled'} aria-expanded="${!shut}"><b>${esc(title)}</b><span>${apps.length}</span>${foldable ? '<i>▾</i>' : ''}</button>`
      + (shut ? '' : `<div class="fl-tiles">${apps.map(tile).join('')}</div>`) + '</section>';
  };
  const draw = () => {
    const query = q.value.trim();
    if (query) {
      const found = searchApps(d.apps, query) as (LaunchApp & { cat: string })[];
      body.innerHTML = found.length ? group('found', `${found.length === 1 ? 'One app' : found.length + ' apps'} for “${query}”`, found, false)
        : `<div class="fl-none">No app for “${esc(query)}”. Try what it listens to: planes, boats, phones, weather, keys…</div>`;
    } else {
      const shown = editing ? d.apps : d.apps.filter(a => !d.prefs.hidden.has(a.id));
      const recent = editing ? [] : d.prefs.recent.flatMap(id => { const a = byId.get(id); return a && !d.prefs.hidden.has(id) ? [a] : []; });
      const hidden = d.apps.filter(a => d.prefs.hidden.has(a.id));
      body.innerHTML = (editing ? '<div class="fl-note">Tap an app to hide it from Home or bring it back. Search still finds hidden apps. Tap DONE when finished.</div>' : '')
        + (recent.length ? group('recent', 'Recent', recent) : '')
        + groupApps(shown, d.area).map(g => group(g.group.id, g.group.title, g.apps as (LaunchApp & { cat: string })[])).join('')
        + (!editing && hidden.length ? group('hidden', 'Hidden', hidden) : '');
    }
    body.querySelectorAll<HTMLButtonElement>('[data-fold]').forEach(b => b.onclick = () => { toggleIn(d.prefs.folded, b.dataset.fold!); d.save(); draw(); });
    body.querySelectorAll<HTMLButtonElement>('.ftile[data-app]').forEach(b => b.onclick = () => {
      const id = b.dataset.app!;
      if (editing) { toggleIn(d.prefs.hidden, id); d.save(); draw(); } else d.open(id);
    });
    d.after?.();
  };
  // the folded HIDDEN group starts shut the first time something is hidden
  if (!d.prefs.folded.has('hidden:seen')) { d.prefs.folded.add('hidden'); d.prefs.folded.add('hidden:seen'); }
  // and so does RARELY HEARD, once: a tap on its name opens it
  if (d.area && !d.prefs.folded.has('rare:seen')) { d.prefs.folded.add('rare'); d.prefs.folded.add('rare:seen'); d.save(); }
  q.oninput = draw;
  q.onkeydown = e => {
    if (e.key === 'Enter') { const first = body.querySelector<HTMLButtonElement>('.ftile[data-app]'); if (first) d.open(first.dataset.app!); }
    if (e.key === 'Escape') { q.value = ''; draw(); }
  };
  edit.onclick = () => { editing = !editing; edit.textContent = editing ? 'DONE' : 'EDIT'; edit.classList.toggle('on', editing); root.classList.toggle('fl-editing', editing); draw(); };
  draw();
}
