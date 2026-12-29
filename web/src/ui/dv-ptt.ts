/** FORK: the digital voice modes on the PTT page: which mode, who is called, with which key. main.ts sends it. */
import { DV_MODES, dvMode, type DvMode } from '../dsp/dvtx/modulator.js';
import type { CallSetup } from '../dsp/dvtx/frames.js';
import { DvPtt, dvProblem, type MicSource } from '../dsp/dvtx/ptt.js';
import { type DmrSendJob } from '../dsp/dvtx/dmrsend.js';
import { cleanDtmf, loadFmTones, FM_PLAIN, type FmTones } from '../dsp/dvtx/fmover.js';
import { findKey, keyLabel, kindOf, type VoiceKey } from '../dsp/voicekey/keyring.js';

/** What the page remembers between visits. A key is remembered by its place in the key list (kind and ID), never itself. */
export interface DvPttPrefs { mode: string; src: string; dst: string; group: boolean; code: Record<string, string>; to: string; rpt1: string; rpt2: string; text: string; key: string; /** A DMR message, and the form it goes in. */ msg: string; tms: boolean; fm: FmTones }
const KEY = 'mm.dvptt', FRESH: DvPttPrefs = { mode: 'fm', src: '', dst: '', group: true, code: {}, to: '', rpt1: '', rpt2: '', text: '', key: '', msg: '', tms: false, fm: FM_PLAIN };
export function loadDvPtt(): DvPttPrefs {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (v && typeof v === 'object') { const o = { ...FRESH }; for (const k of ['mode', 'src', 'dst', 'to', 'rpt1', 'rpt2', 'text', 'key'] as const) if (typeof v[k] === 'string') o[k] = v[k].slice(0, 40); o.group = v.group !== false; o.tms = v.tms === true; o.fm = loadFmTones(v.fm); if (typeof v.msg === 'string') o.msg = v.msg.slice(0, 140); if (v.code && typeof v.code === 'object') o.code = Object.fromEntries(Object.entries(v.code).filter(([, x]) => typeof x === 'string').map(([k, x]) => [k, String(x).slice(0, 5)])); if (o.mode !== 'fm' && !dvMode(o.mode)) o.mode = 'fm'; return o; } } catch { /* storage blocked */ }
  return { ...FRESH, code: {} };
}
export function saveDvPtt(p: DvPttPrefs): void { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage full or blocked */ } }

const keyId = (k: VoiceKey) => `${k.kind}/${k.kid}`;
/** The keys a mode can be sent with. */
export const txKeys = (m: DvMode, keys: readonly VoiceKey[]) => keys.filter(k => { const d = kindOf(k.kind); return !!m.keys && d?.mode === m.keys && d.id !== 'dmr-anytone'; });
const num = (s: string, hex = false) => { const t = s.trim(); return (hex ? /^[0-9a-f]+$/i : /^\d+$/).test(t) ? parseInt(t, hex ? 16 : 10) : NaN; };
/** The call as typed. [random] gives the eight octets an encrypted transmission starts from; a new set for every press. */
export function dvSetup(p: DvPttPrefs, call: string, keys: readonly VoiceKey[], random: () => Uint8Array): { mode: DvMode; setup: CallSetup; problem: string } | null {
  const mode = dvMode(p.mode); if (!mode) return null;
  const typed = p.code[mode.id] ?? '', k = mode.keys && p.key ? txKeys(mode, keys).find(x => keyId(x) === p.key) : undefined, kind = k && kindOf(k.kind);
  const key = k && kind && findKey([k], mode.keys!, kind.alg, k.kid);
  const setup: CallSetup = {
    src: num(p.src), dst: num(p.dst), group: p.group, code: !mode.code ? 0 : typed ? num(typed, mode.code.hex) : mode.code.def, call: call.trim().toUpperCase(), to: p.to.trim().toUpperCase(),
    rpt1: p.rpt1.trim().toUpperCase(), rpt2: p.rpt2.trim().toUpperCase(), text: p.text.trim(), cipher: k && kind && key ? { alg: kind.alg, kid: kind.digits ? k.kid : 0, key, iv: random() } : null,
  };
  // a key that was picked and is gone must not turn into a call in the clear
  return { mode, setup, problem: mode.keys && p.key && !setup.cipher ? 'The key picked for this mode is no longer in your keys. Pick another, or NO KEY.' : '' };
}
/** A message, an alert or a check as the page has it. */
export function dmrJob(p: DvPttPrefs, kind: DmrSendJob['kind']): DmrSendJob {
  const typed = p.code.dmr ?? '';
  return { kind, src: num(p.src), dst: num(p.dst), group: p.group, code: typed ? num(typed) : dvMode('dmr')!.code!.def, text: p.msg, format: p.tms ? 'tms' : 'ip' };
}
/** Everything checked: the stream to send, or why not. */
export function dvStart(p: DvPttPrefs, call: string, keys: readonly VoiceKey[], hz: number, mic: MicSource): { ptt: DvPtt; label: string } | { error: string } {
  const s = dvSetup(p, call, keys, () => crypto.getRandomValues(new Uint8Array(8))); if (!s) return { error: 'Pick a mode.' };
  const why = s.problem || dvProblem(s.mode, s.setup); if (why) return { error: why };
  return { ptt: new DvPtt(s.mode, s.setup, mic), label: `${s.mode.name}${s.setup.cipher ? ' encrypted' : ''} voice ${(hz / 1e6).toFixed(4)} MHz` };
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export function dvPttHtml(p: DvPttPrefs, keys: readonly VoiceKey[]): string {
  const m = dvMode(p.mode), row = (l: string, inner: string) => `<div class="ctlrow"><span class="rl">${l}</span>${inner}</div>`;
  const inp = (f: string, v: string, ph: string, max: number, numeric = false) => `<input class="txin" data-dvf="${f}" value="${esc(v)}" placeholder="${esc(ph)}" maxlength="${max}" aria-label="${esc(ph)}" autocomplete="off"${numeric ? ' inputmode="numeric"' : ''}>`;
  const tiles = [{ id: 'fm', name: 'FM', note: 'analog' }, ...DV_MODES].map(x => `<button class="tl${x.id === p.mode ? ' on' : ''}" data-dvm="${x.id}" aria-pressed="${x.id === p.mode}"><b>${x.name}</b><small>${x.note}</small></button>`).join('');
  let f = '';
  if (m) {
    if (m.ids) f += row('YOUR ID', inp('src', p.src, `1 to ${m.ids.src}`, 8, true)) + row('CALL', `<span class="seg"><button data-dvg="1" class="${p.group ? 'on' : ''}">TALKGROUP</button><button data-dvg="0" class="${p.group ? '' : 'on'}">ONE RADIO</button></span>`) + row(p.group ? 'TALKGROUP' : 'RADIO ID', `${inp('dst', p.dst, p.group ? 'talkgroup' : 'radio ID', 8, true)}`);
    if (m.code) f += row(m.code.name.toUpperCase(), inp('code', p.code[m.id] ?? '', m.code.hex ? `${m.code.def.toString(16).toUpperCase()}, hex` : `${m.code.def}`, m.code.hex ? 3 : 2, !m.code.hex));
    if (!m.ids) f += row('CALL', inp('to', p.to, m.id === 'dstar' ? 'CQCQCQ' : 'everyone', 10));
    if (m.id === 'dstar') f += row('REPEATER', inp('rpt1', p.rpt1, 'RPT1, empty for simplex', 8) + inp('rpt2', p.rpt2, 'RPT2 or gateway', 8));
    if (m.id === 'dstar' || m.id === 'm17' || m.id === 'p25') f += row(m.id === 'p25' ? 'NAME' : 'TEXT', inp('text', p.text, m.id === 'p25' ? 'shown on some radios, 8 letters' : 'sent with your voice', m.id === 'dstar' ? 20 : m.id === 'm17' ? 13 : 8));
    if (m.keys) { const ks = txKeys(m, keys); f += row('KEY', `<select class="txin" data-dvf="key" aria-label="key"><option value="">NO KEY, in the clear</option>${ks.map(k => `<option value="${esc(keyId(k))}"${keyId(k) === p.key ? ' selected' : ''}>${esc(keyLabel(k))}</option>`).join('')}${p.key && !ks.some(k => keyId(k) === p.key) && kindOf(p.key.split('/')[0])?.mode === m.keys ? `<option value="${esc(p.key)}" selected>a key that was removed</option>` : ''}</select><button class="chip" data-dvkeys="1">KEYS</button>`); }
    f += `<div class="note">${m.id === 'dmr' ? 'Simplex only: a HackRF can\'t keep a repeater\'s time slots, so this sends on the frequency you listen to. ' : ''}${m.ids ? 'Say your callsign: this mode only sends numbers.' : 'Your callsign goes out with every call.'}</div>`;
  }
  if (m?.id === 'dmr') f += `<div class="rl offers">MESSAGE</div><textarea class="txin" data-dvf="msg" rows="2" maxlength="140" placeholder="up to 140 letters" aria-label="message" style="width:100%">${esc(p.msg)}</textarea>`
    + row('FORM', `<span class="seg"><button data-dvt="0" class="${p.tms ? '' : 'on'}">STANDARD</button><button data-dvt="1" class="${p.tms ? 'on' : ''}">MOTOROLA</button></span>`)
    + `<div class="ctlrow"><button class="chip" data-dvsend="text">SEND TEXT</button><button class="chip" data-dvsend="alert">CALL ALERT</button><button class="chip" data-dvsend="check">RADIO CHECK</button></div><div class="note">Alerts and checks go to one radio. Its answer shows under DIGITAL, DMR, if you're listening there.</div>`;
  if (p.mode === 'fm') f += `<div class="rl offers">SENT AT THE START</div>` + row('BURST', `<button class="chip${p.fm.burst ? ' on' : ''}" data-fmt="burst" aria-pressed="${p.fm.burst}">1750 HZ</button>`) + row('TOUCH TONES', inp('dtmf', p.fm.dtmf, 'digits to dial', 24)) + row('MDC-1200 ID', inp('mdc', p.fm.mdc, 'your ID, up to 4 hex digits', 4))
    + row('AT THE END', `<button class="chip${p.fm.roger ? ' on' : ''}" data-fmt="roger" aria-pressed="${p.fm.roger}">ROGER BEEP</button>`);
  return `<div class="rl offers">VOICE</div><div class="tiles">${tiles}</div>${f}`;
}
/** Keeps [el] working. [changed]: something was picked; [keys]: the KEYS button. */
export function bindDvPtt(el: HTMLElement, p: DvPttPrefs, voiceKeys: () => VoiceKey[], changed: () => void, keys: () => void, send: (j: DmrSendJob) => void = () => undefined): void {
  const draw = () => {
    el.innerHTML = dvPttHtml(p, voiceKeys());
    const again = () => { saveDvPtt(p); draw(); changed(); };
    el.querySelectorAll<HTMLButtonElement>('[data-dvm]').forEach(b => b.onclick = () => { p.mode = b.dataset.dvm!; if (kindOf(p.key.split('/')[0])?.mode !== dvMode(p.mode)?.keys) p.key = ''; again(); });
    el.querySelectorAll<HTMLButtonElement>('[data-dvg]').forEach(b => b.onclick = () => { p.group = b.dataset.dvg === '1'; again(); });
    el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-dvf]').forEach(i => i.oninput = () => { const f = i.dataset.dvf!; if (f === 'code') p.code[p.mode] = i.value; else if (f === 'dtmf') p.fm = { ...p.fm, dtmf: cleanDtmf(i.value) }; else if (f === 'mdc') p.fm = { ...p.fm, mdc: loadFmTones({ mdc: i.value }).mdc }; else p[f as 'src'] = i.value; saveDvPtt(p); changed(); });
    el.querySelectorAll<HTMLButtonElement>('[data-dvt]').forEach(b => b.onclick = () => { p.tms = b.dataset.dvt === '1'; again(); });
    el.querySelectorAll<HTMLButtonElement>('[data-fmt]').forEach(b => b.onclick = () => { const k = b.dataset.fmt as 'burst' | 'roger'; p.fm = { ...p.fm, [k]: !p.fm[k] }; again(); });
    el.querySelectorAll<HTMLButtonElement>('[data-dvsend]').forEach(b => b.onclick = () => send(dmrJob(p, b.dataset.dvsend as DmrSendJob['kind'])));
    el.querySelectorAll<HTMLButtonElement>('[data-dvkeys]').forEach(b => b.onclick = keys);
  };
  draw();
}
