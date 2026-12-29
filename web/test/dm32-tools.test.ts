import test from 'node:test'; import assert from 'node:assert/strict';
import { Loader } from '../src/dm32/loader.js';
import { takeBackup, ownBackup, planInstall, install } from '../src/dm32/tools.js';
import { identify, installImage, makeBackup, openBackup } from '../src/dm32/files.js';
import { buildSlot, findVoice, readSlot, SLOT_AT, type VoiceCodec } from '../src/dm32/voice.js';
import { concat, crc32, le32, same, sha256 } from '../src/dm32/bytes.js';
import { CAL_PAGE, FakeDm32, noise, openImage, stockData, stockFile, stockProgram } from './lib/dm32.js';

const APP = 0xc000;
async function up(r = new FakeDm32()): Promise<{ r: FakeDm32; l: Loader }> { const l = new Loader(r), p = l.start({ wait: 3000 }); setTimeout(() => r.powerOn(), 20); await p; return { r, l }; }
async function withVoice(p = stockProgram()): Promise<{ known: VoiceCodec[]; program: Uint8Array }> {
  const code = noise(0x1400, 21), tables = noise(0x300, 22); code.set(concat(le32(354751704), le32(1959229133))); p.set(code, 0x40000); p.set(tables, 0x30010);
  return { program: p, known: [{ name: 'made up', tag: 49, code: { len: code.length, run: 93404, sha: await sha256(code) }, tables: { len: tables.length, ram: 402656936, sha: await sha256(tables), head: crc32(tables.subarray(0, 64)) }, entries: [0, 608, 180, 132, 788, 740, 7160], moves: [0x40] }] };
}
test('a backup holds the whole program memory and both codeplugs, and names its radio', async () => {
  const { r, l } = await up(), seen: number[] = [], b = await openBackup(await takeBackup(l, { all: false, progress: d => seen.push(d) }));
  assert.ok(same(b.program, r.progmem)); assert.deepEqual(b.data.map(([a, d]) => [a, d.length]), [[0, 0xc9000], [0x700000, 0xaf000]]); assert.ok(seen.every((x, i) => !i || x >= seen[i - 1]) && seen[seen.length - 1] === 1);
});
test('only a backup of the radio on the cable opens the way to a write', async () => {
  const { l } = await up(), mine = await takeBackup(l, { all: false }); assert.ok((await ownBackup(l, mine)).program);
  const d = stockData(); d[CAL_PAGE + 9] ^= 1; const theirs = await makeBackup({ at: 1, program: stockProgram(), data: [[0, d.slice(0, 0xc9000)]] });
  await assert.rejects(ownBackup(l, theirs), /another radio/); await assert.rejects(ownBackup(l, noise(4000, 1)), /backup/);
});
test('RadioFoundry\u2019s firmware goes in with the voice codec of the original one it replaces', async () => {
  const v = await withVoice(), { r, l } = await up(new FakeDm32(v.program)), own = await ownBackup(l, await takeBackup(l, { all: false })), fw = await identify(openImage());
  const plan = await planInstall(fw, own, null, v.known); assert.equal(plan.voice, 'radio'); await install(l, own, plan);
  assert.ok(same(r.progmem.subarray(APP, APP + 0x20000), openImage())); assert.equal(readSlot(r.progmem.subarray(SLOT_AT))?.tag, 49); assert.ok(same(r.progmem.subarray(0, APP), v.program.subarray(0, APP)));
  assert.ok(same(r.data, stockData())); assert.ok(r.events.includes('reset'));
});
test('a newer build keeps the codec that is there, and one is taken from the maker\u2019s file or left out with a warning', async () => {
  const v = await withVoice(), slot = buildSlot((await findVoice(v.program, v.known))!), on = stockProgram(); on.fill(0xff, APP); on.set(installImage(openImage(), slot), APP);
  const own = { at: 0, program: on, data: [] }, fw = await identify(openImage()); assert.equal((await planInstall(fw, own, null, v.known)).voice, 'kept');
  const bare = { ...own, program: stockProgram() }, file = stockFile(v.program.slice(APP, 0x60000)); assert.equal((await planInstall(fw, bare, null, v.known)).voice, 'none');
  const p = await planInstall(fw, bare, await identify(file), v.known); assert.equal(p.voice, 'file'); assert.ok(readSlot(p.image.subarray(SLOT_AT - APP)));
  assert.equal((await planInstall(await identify(file), bare, null, v.known)).voice, 'not needed');
});
test('a backup puts back the firmware it holds, and never the bootloader', async () => {
  const { r, l } = await up(), z = await takeBackup(l, { all: false }), own = await ownBackup(l, z); await install(l, own, await planInstall(await identify(openImage()), own, null));
  const again = await up(Object.assign(new FakeDm32(r.progmem, r.data)));
  await install(again.l, own, await planInstall(await identify(z), own, null)); assert.ok(same(again.r.progmem, stockProgram())); assert.ok(Math.min(...again.r.writes) >= APP);
});
test('a write is refused on a radio the backup is not of, and on one whose bootloader is another', async () => {
  const { l } = await up(), own = await ownBackup(l, await takeBackup(l, { all: false })), plan = await planInstall(await identify(openImage()), own, null);
  const d = stockData(); d[CAL_PAGE + 9] ^= 1; const other = await up(new FakeDm32(stockProgram(), d)); await assert.rejects(install(other.l, own, plan), /another radio/); assert.deepEqual(other.r.writes, []);
  const p = stockProgram(); p[0x100] ^= 1; const boot = await up(new FakeDm32(p)); await assert.rejects(install(boot.l, own, plan), /bootloader/); assert.deepEqual(boot.r.writes, []);
});
