/** The key list and the digital modes on the PTT page: a key is never on the page or in the page's own settings, and one that is gone never becomes a clear call. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { kindHint, loadVoiceKeys, saveVoiceKeys, VOICE_KEYS, voiceKeysHtml } from '../src/ui/voice-keys.js';
import { dvPttHtml, dvSetup, dvStart, txKeys, type DvPttPrefs } from '../src/ui/dv-ptt.js';
import { dvMode } from '../src/dsp/dvtx/modulator.js';
import { parseKey, KEY_KINDS, type VoiceKey } from '../src/dsp/voicekey/keyring.js';
import { secText } from '../src/dsp/fleet/view.js';

const HEX = 'C0FFEE00'.repeat(8), k = (kind: string, kid: string, key: string) => parseKey(kind, kid, key) as VoiceKey;
const ks = [k('p25-aes', '4D2', HEX), k('dmr-aes256', '7', HEX), k('p25-adp', '', 'C0FFEE0011'), k('dmr-basic', '', '77')];
const P: DvPttPrefs = { mode: 'p25', src: '7001', dst: '1201', group: true, code: {}, to: '', rpt1: '', rpt2: '', text: '', key: '', msg: '', tms: false, fm: { burst: false, roger: false, dtmf: '', mdc: '' } };
const iv = () => Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8), mic = { available: () => 0, read: () => 0 };

test('keys are kept, read back checked, and never written on the page', () => {
  const m = new Map<string, string>(), s = { getItem: (a: string) => m.get(a) ?? null, setItem: (a: string, v: string) => { m.set(a, v); }, removeItem: (a: string) => { m.delete(a); } };
  assert.equal(saveVoiceKeys(ks, s), true); assert.deepEqual(loadVoiceKeys(s), ks); assert.ok(m.has(VOICE_KEYS));
  m.set(VOICE_KEYS, 'nonsense'); assert.deepEqual(loadVoiceKeys(s), []); saveVoiceKeys([], s); assert.equal(m.size, 0); assert.equal(saveVoiceKeys(ks, null), false);
  for (const h of [voiceKeysHtml(ks), dvPttHtml({ ...P, key: 'p25-aes/1234' }, ks), JSON.stringify(P)]) assert.ok(!/C0FFEE/i.test(h));
  assert.match(voiceKeysHtml(ks), /P25 AES-256 · key ID 4D2/); for (const x of KEY_KINDS) assert.ok(kindHint(x.id).key);
});
test('a mode offers its own system\'s keys only, and sends with the one picked', () => {
  assert.deepEqual(txKeys(dvMode('p25')!, ks).map(x => x.kind), ['p25-aes', 'p25-adp']); assert.deepEqual(txKeys(dvMode('m17')!, ks), []);
  const s = dvSetup({ ...P, key: 'p25-aes/1234' }, 'n0call', ks, iv)!; assert.equal(s.setup.cipher?.alg, 0x84); assert.equal(s.setup.cipher?.kid, 0x4d2); assert.equal(s.setup.code, 0x293); assert.equal(s.setup.call, 'N0CALL'); assert.equal(s.problem, '');
  assert.equal(dvSetup({ ...P, mode: 'dmr', key: 'p25-aes/1234' }, 'N0CALL', ks, iv)!.setup.cipher, null);
  assert.equal(dvSetup({ ...P, code: { p25: 'F7E' } }, '', ks, iv)!.setup.code, 0xf7e); assert.equal(dvSetup({ ...P, mode: 'fm' }, '', ks, iv), null);
});
test('a key that is gone, or belongs to another mode, stops the call instead of sending it in the clear', () => {
  assert.match((dvStart({ ...P, key: 'p25-aes/9' }, 'N0CALL', ks, 155e6, mic) as { error: string }).error, /no longer/);
  assert.match((dvStart({ ...P, mode: 'dmr', key: 'p25-aes/1234' }, 'N0CALL', ks, 155e6, mic) as { error: string }).error, /no longer/);
  for (const hz of [146.52e6, 446e6]) assert.ok('ptt' in dvStart({ ...P, key: 'p25-aes/1234' }, 'N0CALL', ks, hz, mic), 'the 2 m and 70 cm bands are no exception');
  assert.match((dvStart({ ...P, key: 'p25-adp/-1' }, 'N0CALL', ks, 155e6, mic) as { error: string }).error, /key ID/);
  const ok = dvStart({ ...P, key: 'p25-aes/1234' }, 'N0CALL', ks, 155e6, mic); assert.ok('ptt' in ok && /encrypted/.test(ok.label)); assert.ok('ptt' in dvStart(P, 'N0CALL', ks, 446e6, mic));
});
test('every mode draws its own fields, and typed text is not markup', () => {
  for (const m of ['fm', 'p25', 'dmr', 'nxdn48', 'ysf-dn', 'm17', 'dstar']) assert.ok(dvPttHtml({ ...P, mode: m }, []).includes(`data-dvm="${m}"`));
  assert.ok(!dvPttHtml({ ...P, mode: 'm17', text: '"><img src=x>' }, []).includes('<img')); assert.match(dvPttHtml({ ...P, mode: 'dmr' }, []), /Simplex only/);
});
test('a call opened with a key says so', () => {
  assert.equal(secText({ encrypted: false, sec: 'clear', algId: 0x84, keyId: 1, pi: '', proto: 'P25', opened: 'AES-256 · KEY 0x0001' }), 'DECRYPTED · AES-256 · KEY 0x0001');
});
