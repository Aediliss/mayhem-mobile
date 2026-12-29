import test from 'node:test'; import assert from 'node:assert/strict';
import { Dm32Desk } from '../src/dm32/desk.js';
import { openBackup } from '../src/dm32/files.js';
import { openCodeplug } from '../src/dm32/cps.js';
import { FakeDm32, openData, openImage, stockProgram } from './lib/dm32.js';
import { same } from '../src/dm32/bytes.js';

const openRadio = () => { const p = stockProgram(); p.fill(255, 0xc000); p.set(openImage(), 0xc000); const r = new FakeDm32(p, openData()); r.start(); return r; };
function desk(r: FakeDm32) {
  const saved: { name: string; data: Uint8Array }[] = [], d = new Dm32Desk({ cable: async () => { r.closed = false; r.clear(); return r; }, save: (name, data) => { saved.push({ name, data }); }, changed: () => undefined, log: () => undefined, pace: { answer: 60, pause: 0 } });
  return { d, saved };
}
test('a radio is read, edited and written, and a copy of what it held is saved first', async () => {
  for (const r of [openRadio(), Object.assign(new FakeDm32(), { state: 'stock' as const })]) {
    const { d, saved } = desk(r), was = r.data.slice(); await d.readRadio(); assert.equal(d.error, ''); assert.equal(r.closed, true); assert.equal(d.plug!.channels[0].name, 'Repeater'); assert.equal(d.changes(), 0);
    d.plug!.channels[0].name = 'Hilltop'; assert.equal(d.changes(), 1); assert.equal(saved.length, 0); await d.writeRadio(); assert.equal(d.error, '');
    assert.equal(saved.length, 1); const copy = await openCodeplug(saved[0].data); const at = copy.firmware === 'open' ? 0x3790 : 0x5010, base = copy.firmware === 'open' ? 0x700000 : 0;
    assert.ok(same(copy.bytes.subarray(at, at + 16), was.subarray(base + at, base + at + 16))); assert.equal(String.fromCharCode(...r.data.subarray(base + at, base + at + 7)), 'Hilltop'); assert.equal(d.changes(), 0);
    d.plug!.channels[0].name = 'Again'; await d.writeRadio(); assert.equal(saved.length, 2, 'the copy is of what the radio holds now');
  }
});
test('what the radio can\u2019t hold stops the write before the cable is touched', async () => {
  const r = openRadio(), { d, saved } = desk(r); await d.readRadio(); d.plug!.channels[0].name = ''; await d.writeRadio(); assert.match(d.error, /name/); assert.deepEqual([r.writes.length, saved.length], [0, 0]);
});
test('a saved codeplug opens without a radio, and goes into one after the radio\u2019s own is saved', async () => {
  const a = desk(openRadio()); await a.d.readRadio(); a.d.plug!.channels[0].name = 'From file'; await a.d.saveCodeplug();
  const r = openRadio(), b = desk(r); await b.d.openFile(a.saved[0].data); assert.equal(b.d.error, ''); assert.equal(b.d.plug!.channels[0].name, 'From file'); assert.equal(b.d.fromRadio, false);
  await b.d.writeRadio(); assert.equal(b.d.error, ''); assert.equal(b.saved.length, 1); assert.equal(String.fromCharCode(...r.data.subarray(0x703790, 0x703799)), 'From file');
});
test('a radio that goes quiet leaves the edits and says so', async () => {
  const r = openRadio(), { d } = desk(r); await d.readRadio(); d.plug!.channels[0].name = 'Kept'; r.state = 'dead'; await d.writeRadio(); assert.match(d.error, /did not answer/); assert.equal(d.plug!.channels[0].name, 'Kept'); assert.equal(d.busy, '');
});
test('firmware waits for a backup of this radio that was saved and opened again', async () => {
  const r = new FakeDm32(), { d, saved } = desk(r); const on = d.startLoader(); setTimeout(() => r.powerOn(), 30); await on; assert.equal(d.error, ''); assert.equal(d.step(), 'backup');
  await d.pickFirmware(openImage()); await d.install(); assert.match(d.error, /backup/); assert.equal(r.writes.length, 0);
  await d.takeBackup(false); assert.equal(saved.length, 1); assert.equal(d.step(), 'check'); await d.install(); assert.match(d.error, /backup/); assert.equal(r.writes.length, 0);
  const wrong = saved[0].data.slice(); wrong[9000] ^= 1; await d.checkBackup(wrong); assert.match(d.error, /damaged/); assert.equal(d.step(), 'check');
  await d.checkBackup(saved[0].data); assert.equal(d.error, ''); assert.equal(d.step(), 'write'); assert.equal(d.plan!.voice, 'none');
  await d.install(); assert.equal(d.error, ''); assert.ok(same(r.progmem.subarray(0xc000, 0xc000 + 0x20000), openImage())); assert.equal(d.step(), 'start'); assert.equal(r.closed, true); assert.ok(same((await openBackup(saved[0].data)).program, stockProgram()));
});
test('a wrong file is refused, and a stop during a backup leaves nothing half done', async () => {
  const r = new FakeDm32(), { d, saved } = desk(r); const on = d.startLoader(); setTimeout(() => r.powerOn(), 30); await on; await d.pickFirmware(openImage('DB25-D')); assert.match(d.error, /DB25-D/); assert.equal(d.firmware, null);
  const b = d.takeBackup(false); d.stop(); await b; assert.equal(saved.length, 0); assert.equal(d.step(), 'backup'); assert.match(d.note, /Stopped/); await d.leaveLoader(); assert.equal(d.step(), 'start');
});
