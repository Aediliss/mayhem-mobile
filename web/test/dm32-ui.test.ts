import test from 'node:test'; import assert from 'node:assert/strict';
import { Dm32Desk } from '../src/dm32/desk.js';
import { applyEdit, dm32Html, type Look } from '../src/ui/dm32-ui.js';
import { FakeDm32, openData, openImage, stockProgram } from './lib/dm32.js';

const look = (o: Partial<Look> = {}): Look => ({ view: 'radio', open: -1, find: '', page: 0, all: false, serial: true, ask: '', ...o });
async function read(stock = false): Promise<{ d: Dm32Desk; r: FakeDm32 }> {
  const p = stockProgram(); let r = new FakeDm32(); if (stock) r.start(); else { p.fill(255, 0xc000); p.set(openImage(), 0xc000); r = new FakeDm32(p, openData()); r.start(); }
  const d = new Dm32Desk({ cable: async () => r, save: () => undefined, changed: () => undefined, log: () => undefined, pace: { answer: 60, pause: 0 } }); await d.readRadio(); return { d, r };
}
test('without Web Serial the page says which browser to use, and offers nothing that needs a cable', () => {
  const d = new Dm32Desk({ cable: async () => { throw new Error(); }, save: () => undefined, changed: () => undefined, log: () => undefined }), h = dm32Html(d, look({ serial: false }));
  assert.match(h, /Chrome or Edge on a computer/); assert.match(h, /data-d="read" disabled/); assert.ok(!/data-d="open" disabled/.test(h));
});
test('the channel list shows each channel, and one opened shows the fields its mode has', async () => {
  const { d } = await read(); const l = dm32Html(d, look({ view: 'channels' })); for (const s of ['Repeater', '443.100', '+5', 'City P25', 'P25']) assert.ok(l.includes(s), s);
  const p25 = dm32Html(d, look({ view: 'channels', open: 3 })); assert.match(p25, /RX NAC/); assert.match(p25, /value="123"/); assert.ok(!/Color code/.test(p25)); assert.match(dm32Html(d, look({ view: 'channels', open: 2 })), /Color code/); assert.match(dm32Html(d, look({ view: 'channels', open: 1 })), /RX tone/);
  assert.ok(!dm32Html(d, look({ view: 'channels', find: 'metro' })).includes('Repeater'));
});
test('a name from a radio or a file is text, never markup', async () => {
  const { d } = await read(); d.plug!.channels[0].name = '<img src=x>"'; d.plug!.zones[0].name = '<b>z'; d.plug!.contacts[0].name = '<i>c'; d.plug!.lists[0].name = '<u>l'; d.plug!.settings['boot1'] = '"><s>';
  for (const view of ['channels', 'zones', 'contacts', 'lists', 'settings', 'radio'] as const) for (const open of [-1, 0, 1]) assert.ok(!/<img|<b>z|<i>c|<u>l|"><s>/.test(dm32Html(d, look({ view, open }))), view);
});
test('typing in a field changes the codeplug, and what can\u2019t be is said on the page', async () => {
  const { d } = await read(), p = d.plug!; applyEdit(p, 'ch.1.rx', '443.25'); applyEdit(p, 'ch.1.txTone', 'd23'); applyEdit(p, 'ch.1.wide', '0'); applyEdit(p, 'ch.3.rxNac', 'F7E'); applyEdit(p, 'ch.2.slot', '1'); applyEdit(p, 'set.id', '3100001'); applyEdit(p, 'set.splash', '-1'); applyEdit(p, 'ct.1.name', 'Earth');
  assert.deepEqual([p.channels[0].rx, p.channels[0].txTone, p.channels[0].wide, p.channels[2].params.rxNac, p.channels[1].slot, p.settings['id'], p.settings['splash'], p.contacts[0].name], [443_250_000, 'D023N', false, 0xf7e, 1, 3100001, -1, 'Earth']);
  applyEdit(p, 'ct.1.dmr', '92'); assert.deepEqual(p.lists[0].ids, [92], 'a list follows its contact'); applyEdit(p, 'ls.1.ids', '92, 3101234'); assert.deepEqual(p.lists[0].ids, [92, 3101234]);
  applyEdit(p, 'ch.1.rx', 'abc'); const h = dm32Html(d, look({ view: 'channels' })); assert.match(h, /RX has to be a frequency/); assert.match(h, /data-d="write" disabled/);
  applyEdit(p, 'ch.1.mode', 'ysf'); assert.equal(p.channels[0].mode, 'ysf'); applyEdit(p, 'zn.0.name', 'Work'); assert.equal(p.zones[0].name, 'Work');
});
test('the firmware page walks from a backup to a write, and warns when digital voice would be mute', async () => {
  const r = new FakeDm32(); let file = new Uint8Array(0); const d = new Dm32Desk({ cable: async () => r, save: (_n, b) => { file = b as Uint8Array<ArrayBuffer>; }, changed: () => undefined, log: () => undefined }), v = look({ view: 'firmware' });
  assert.match(dm32Html(d, v), /data-d="loader"/); assert.match(dm32Html(d, v), /data-d="install" disabled/);
  const on = d.startLoader(); setTimeout(() => r.powerOn(), 30); await on; assert.match(dm32Html(d, v), /data-d="backup"/); await d.pickFirmware(openImage()); assert.match(dm32Html(d, v), /data-d="install" disabled/);
  await d.takeBackup(false); assert.match(dm32Html(d, v), /data-d="check"/); await d.checkBackup(file); const h = dm32Html(d, v); assert.ok(!/data-d="install" disabled/.test(h)); assert.match(h, /DMR voice/); assert.match(h, /data-d="maker"/);
  assert.match(dm32Html(d, look({ view: 'firmware', ask: 'install' })), /data-d="yes"/); await d.close();
});
test('the original firmware\u2019s page offers what it has', async () => { const { d } = await read(true); const h = dm32Html(d, look({ view: 'channels', open: 1 })); assert.ok(!/Receive only/.test(h)); assert.ok(!/value="p25"/.test(h)); assert.match(dm32Html(d, look({ view: 'settings' })), /Side key 1/); });
