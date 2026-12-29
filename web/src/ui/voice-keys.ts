/**
 * FORK: the listener's voice keys on screen and in storage. They are kept in this browser on this device and handed to
 * the page's own decoding worker; no export, recording, log, link or report has them (keyring.ts redact, and the keys'
 * place outside every settings object that is written out). A key typed in is never shown again: the list names its kind
 * and key ID only.
 */
import { cleanKeys, keyLabel, KEY_KINDS, kindOf, parseKey, type VoiceKey } from '../dsp/voicekey/keyring.js';

export const VOICE_KEYS = 'mm.voice.keys';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (): Store | null => { try { return localStorage; } catch { return null; } };
export function loadVoiceKeys(s: Store | null = store()): VoiceKey[] { try { return cleanKeys(JSON.parse(s?.getItem(VOICE_KEYS) ?? 'null')); } catch { return []; } }
/** False when the browser would not keep them. */
export function saveVoiceKeys(k: VoiceKey[], s: Store | null = store()): boolean { try { if (!s) return false; if (k.length) s.setItem(VOICE_KEYS, JSON.stringify(k)); else s.removeItem(VOICE_KEYS); return true; } catch { return false; } }

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export function voiceKeysHtml(keys: readonly VoiceKey[]): string {
  const rows = keys.map((k, i) => `<div class="ctlrow"><span class="info" style="flex:1">${esc(keyLabel(k))}</span><button class="chip" data-vkdel="${i}" aria-label="remove ${esc(keyLabel(k))}">REMOVE</button></div>`).join('');
  return `<h4 style="margin:0 0 6px">VOICE KEYS</h4>
    <p>A call opens when its system, cipher and key ID match a key here. Only keys you were given: this app has none of its own and can't find one. They stay in this browser, on this device, and are not part of any file, link or recording it makes.</p>
    ${rows || '<div class="note">No keys yet.</div>'}
    <div class="ctlrow" style="flex-wrap:wrap"><select id="vk-kind" class="txin" style="flex:1 1 170px;width:auto" aria-label="kind of key">${KEY_KINDS.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join('')}</select><input id="vk-kid" class="txin" style="flex:1 1 90px;width:auto" autocomplete="off" aria-label="key ID"></div>
    <div class="ctlrow"><input id="vk-key" class="txin" type="password" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="key"><button id="vk-show" class="chip" type="button">SHOW</button><button id="vk-add" class="chip on" type="button">ADD</button></div>
    <div id="vk-note" class="note"></div><div id="vk-err" class="note" role="alert" hidden></div>`;
}
/** What to type for a kind of key, for the fields and the line under them. */
export function kindHint(id: string): { kid: string; key: string; note: string; hasId: boolean } {
  const k = kindOf(id)!, hasId = !!(k.digits && k.max);
  return { hasId, kid: !hasId ? 'no key ID' : k.hexId ? 'key ID, hex' : `key ID, 0 to ${k.max}`, key: k.digits ? `key, ${k.digits} hex digits` : `key, 1 to ${k.max}`, note: `${k.note}.${hasId ? ' Leave the key ID empty to try the key on any.' : ''}` };
}
/** Draws the list in [el] and keeps it working; [changed] runs after each change, with the new list. */
export function bindVoiceKeys(el: HTMLElement, changed: (keys: VoiceKey[]) => void): void {
  const draw = (kind = 'p25-aes', err = ''): void => {
    const keys = loadVoiceKeys(); el.innerHTML = voiceKeysHtml(keys);
    const $ = <T extends HTMLElement>(id: string) => el.querySelector<T>(`#${id}`)!, sel = $<HTMLSelectElement>('vk-kind'), kid = $<HTMLInputElement>('vk-kid'), key = $<HTMLInputElement>('vk-key'), er = $('vk-err');
    const hint = () => { const h = kindHint(sel.value); kid.placeholder = h.kid; kid.disabled = !h.hasId; if (!h.hasId) kid.value = ''; key.placeholder = h.key; $('vk-note').textContent = h.note; };
    const say = (t: string) => { er.textContent = t; er.hidden = !t; };
    sel.value = kind; sel.onchange = hint; hint(); say(err);
    $('vk-show').onclick = () => { key.type = key.type === 'password' ? 'text' : 'password'; $('vk-show').textContent = key.type === 'password' ? 'SHOW' : 'HIDE'; };
    const add = () => { const k = parseKey(sel.value, kid.value, key.value); if ('error' in k) { say(k.error); return; } const all = cleanKeys([...keys, k]), ok = saveVoiceKeys(all); if (ok) changed(all); draw(sel.value, ok ? '' : 'This browser would not keep the key (its storage is full or blocked).'); };
    $('vk-add').onclick = add; key.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    el.querySelectorAll<HTMLButtonElement>('[data-vkdel]').forEach(b => b.onclick = () => { const all = keys.filter((_, i) => i !== Number(b.dataset.vkdel)); saveVoiceKeys(all); changed(all); draw(sel.value); });
  };
  draw();
}
