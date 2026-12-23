import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakePortaPack } from './lib/fake-portapack.js';
import { PpShell, PpSilent, openPortaPack, serialLink, usbLink } from '../src/ppshell.js';
import { copyApps, type AppsHooks, type AppsPlan } from '../src/firmware-apps.js';

const V = 0x1234;
/** An app as Mayhem's build makes one: header version and firmware version where the loader looks, any bytes after. */
function app(name: string, size: number, seed: number, version = V): { name: string; data: Uint8Array } {
  const d = new Uint8Array(size); let x = seed;
  for (let i = 0; i < size; i++) { x = (x * 1103515245 + 12345) >>> 0; d[i] = x >>> 16; }
  const v = new DataView(d.buffer);
  if (name.endsWith('.ppmp')) v.setUint32(0, 2, true); else { v.setUint32(8, 3, true); v.setUint32(12, version, true); }
  const at = name.endsWith('.ppmp') ? 4 : 16, title = `${name === 'acars_rx.ppma' ? 'Not snake' : `The ${name.slice(0, 6)}`}\0`;   // one title names another app
  for (let i = 0; i < title.length; i++) d[at + i] = title.charCodeAt(i);
  return { name: `APPS/${name}`, data: d };
}
const apps = [app('acars_rx.ppma', 9001, 1), app('pacman_app.ppmp', 5000, 2), app('snake.ppma', 1456, 3), app('adult_toys_controller.ppma', 2048 + 64, 4), app('tiny.ppma', 1025, 5)];
const pkg = { apps, kind: 'one' as const, version: 'v2.4.0' };
const hooks = (o: Partial<AppsHooks> = {}) => {
  const h = { said: [] as string[], plan: null as AppsPlan | null, steps: [] as number[], log: (m: string) => { h.said.push(m); }, progress: (d: number, t: number) => { h.steps.push(d / t); }, confirm: async (p: AppsPlan) => { h.plan = p; return true; }, stopped: () => false, ...o };
  return h;
};
const shell = async (pp: FakePortaPack) => new PpShell(await serialLink(pp.port()), 5);
const holdsAll = (pp: FakePortaPack) => { for (const a of apps) assert.deepEqual(Buffer.from(pp.sd.get(`/${a.name}`)!), Buffer.from(a.data), a.name); };

test('a card without an APPS folder gets every app, byte for byte, and nothing else', async () => {
  const pp = new FakePortaPack(), h = hooks(), sh = await shell(pp);
  const r = await copyApps(sh, pkg, h);
  await sh.shut();
  assert.equal(r.ok, true, r.detail); assert.equal(r.copied, 5);
  holdsAll(pp); assert.deepEqual([...pp.sd.keys()].sort(), ['/APPS/', ...apps.map(a => `/${a.name}`)].sort());
  assert.deepEqual(h.plan, { files: 5, bytes: apps.reduce((n, a) => n + a.data.length, 0), replaced: 0, added: 5, others: 0 });
  assert.ok(h.steps.every((s, i) => s >= (h.steps[i - 1] ?? 0) && s <= 1)); assert.equal(h.steps.at(-1), 1);
  assert.ok(!pp.lines.some(l => /crc32/.test(l)), 'crc32 costs a PortaPack on v2.4.0 memory');
});
test('old apps, longer or shorter, are replaced; ones already right are not written; other files stay', async () => {
  const pp = new FakePortaPack(), wrote = new Set<string>();
  pp.sd.set('/APPS/ACARS_RX.ppma', app('x.ppma', 12000, 9, 1).data);                       // longer, other case
  pp.sd.set('/APPS/snake.ppma', app('x.ppma', 300, 9, 1).data);
  pp.sd.set('/APPS/tiny.ppma', apps[4].data.slice());
  pp.sd.set('/APPS/mine.ppmp', Uint8Array.of(1, 2, 3)); pp.sd.set('/CAPTURES/a.c16', Uint8Array.of(4));
  pp.onWrite = p => wrote.add(p);
  const h = hooks(), sh = await shell(pp), r = await copyApps(sh, pkg, h); await sh.shut();
  assert.equal(r.ok, true, r.detail); assert.deepEqual([r.copied, r.same], [4, 1]); assert.match(r.detail, /1 other file in APPS left as it was/);
  assert.deepEqual(h.plan && [h.plan.replaced, h.plan.added, h.plan.others], [3, 2, 1]);
  assert.deepEqual(Buffer.from(pp.sd.get('/APPS/ACARS_RX.ppma')!), Buffer.from(apps[0].data));
  assert.ok(!wrote.has('/APPS/tiny.ppma')); assert.equal(pp.sd.get('/APPS/mine.ppmp')!.length, 3); assert.equal(pp.sd.get('/CAPTURES/a.c16')!.length, 1);
});
test('nothing is written without a yes, without a card, or on another board', async () => {
  const cases: [(p: FakePortaPack) => void, Partial<AppsHooks>, RegExp][] = [
    [() => {}, { confirm: async () => false }, /^Canceled/], [p => { p.card = false; }, {}, /No SD card.*SD card not ready/],
    [p => { p.type = 'HPRO'; }, {}, /for a HackRF One, and this PortaPack is on a HackRF Pro/], [p => { p.type = 'PORTARF'; }, {}, /on a PortaRF/], [p => { p.type = ''; }, {}, /does not say which board/]];
  for (const [set, o, want] of cases) {
    const pp = new FakePortaPack(); set(pp);
    const sh = await shell(pp), r = await copyApps(sh, pkg, hooks(o)); await sh.shut();
    assert.equal(r.ok, false); assert.match(`${r.title}: ${r.detail}`, want); assert.match(r.detail, /Nothing was written/);
    assert.equal(pp.sd.size, 0); assert.ok(!pp.lines.some(l => /^(fopen|fwb|mkdir|unlink)/.test(l)));
  }
});
test('a Mayhem of another version is found out before any app is touched', async () => {
  const pp = new FakePortaPack(); pp.version = 0x9999;
  const old = app('snake.ppma', 700, 8, 0x9999).data; pp.sd.set('/APPS/snake.ppma', old);
  const sh = await shell(pp), r = await copyApps(sh, pkg, hooks()); await sh.shut();
  assert.equal(r.ok, false); assert.match(r.detail, /is not v2\.4\.0.*None of your files were changed/);
  assert.deepEqual([...pp.sd], [['/APPS/snake.ppma', old]]);
});
test('a file of yours that has the test file\'s name is neither written nor deleted', async () => {
  const pp = new FakePortaPack(), mine = app('x.ppma', 2000, 77).data; pp.sd.set('/APPS/MMCHECK.ppma', mine);
  const sh = await shell(pp), r = await copyApps(sh, pkg, hooks()); await sh.shut();
  assert.equal(r.ok, true, r.detail); assert.equal(pp.sd.get('/APPS/MMCHECK.ppma'), mine); assert.ok(!pp.sd.has('/APPS/mmcheck2.ppma')); holdsAll(pp);
});
test('nor is an empty one, one that is the same as the test app, or one of another length that begins blank', async () => {
  for (const mine of [new Uint8Array(0), apps[4].data.slice(), new Uint8Array(500).fill(0xff)]) {
    const pp = new FakePortaPack(); pp.sd.set('/APPS/mmcheck.ppma', mine);
    const sh = await shell(pp), r = await copyApps(sh, pkg, hooks()); await sh.shut();
    assert.equal(r.ok, true, r.detail); assert.equal(pp.sd.get('/APPS/mmcheck.ppma'), mine);
  }
});
test('an app Mayhem does not list is told, even when another app\'s title has its name in it', async () => {
  const pp = new FakePortaPack(); pp.hidden = ['snake'];
  const r = await copyApps(await shell(pp), pkg, hooks());
  assert.equal(r.ok, false); assert.match(r.detail, /does not list snake\.ppma\./); holdsAll(pp);
});
test('a bad write is written again; a card that keeps failing says so and leaves no half app', async () => {
  const once = new FakePortaPack(); once.spoilWrites = 3;
  let sh = await shell(once), r = await copyApps(sh, pkg, hooks()); await sh.shut();
  assert.equal(r.ok, true, r.detail); holdsAll(once);
  const always = new FakePortaPack(); always.spoilWrites = Infinity;
  sh = await shell(always); r = await copyApps(sh, pkg, hooks()); await sh.shut();
  assert.equal(r.ok, false); assert.match(r.detail, /after two writes/); assert.deepEqual([...always.sd.keys()], ['/APPS/']);
});
test('one bad read is looked at again, not written again', async () => {
  const pp = new FakePortaPack(); let n = 0; pp.onWrite = () => n++;
  const a = await shell(pp); await copyApps(a, pkg, hooks()); await a.shut(); const clean = n;
  const p2 = new FakePortaPack(); let m = 0; p2.onWrite = () => m++; p2.spoilReads = 1;
  const b = await shell(p2), r = await copyApps(b, pkg, hooks()); await b.shut();
  assert.equal(r.ok, true); assert.equal(m, clean);
});
test('unplugged at any moment, no app cut short can be started, and a second go finishes the job', async () => {
  const right = new Map(apps.map(a => [a.name.slice(5).replace(/\.\w+$/, ''), a]));
  for (let at = 700; at < 26_000; at += 797) {
    const pp = new FakePortaPack(); pp.dropAfter = at;
    pp.sd.set('/APPS/acars_rx.ppma', app('x.ppma', 12000, 9, 1).data);
    const sh = await shell(pp), r = await copyApps(sh, pkg, hooks()); await sh.shut();
    if (r.ok) { holdsAll(pp); continue; }
    assert.match(r.detail, /unplugged or restarted/);
    // an empty .ppmp, cut between its fopen and the first write, is listed too; it holds nothing to start
    for (const name of pp.listed().filter(x => x !== 'mmcheck' && pp.sd.get(`/${right.get(x)!.name}`)!.length)) assert.deepEqual(Buffer.from(pp.sd.get(`/${right.get(name)!.name}`)!), Buffer.from(right.get(name)!.data), `${name}, cut at ${at}`);
    const back = new FakePortaPack(); back.sd = pp.sd;
    const s2 = await shell(back), r2 = await copyApps(s2, pkg, hooks()); await s2.shut();
    assert.equal(r2.ok, true, `${at}: ${r2.detail}`); holdsAll(back);
    const left = back.sd.get('/APPS/mmcheck.ppma'); if (left?.length) assert.deepEqual(Buffer.from(left), Buffer.from(apps[4].data));   // only when cut in the moment it was whole
  }
});
test('a full card stops the copy in plain words', async () => {
  const pp = new FakePortaPack(); pp.roomLeft = 9000;
  const flat = { ...pkg, apps: [apps[2], app('big.ppma', 20_000, 6)] };   // every byte value, the ones that end the shell too
  const sh = await shell(pp), r = await copyApps(sh, flat, hooks()); await sh.shut();
  assert.equal(r.ok, false); assert.match(r.detail, /card is full: no room for big\.ppma\. 1 of 2 apps are on the card.*big\.ppma was taken off/s);
  assert.ok(pp.lines.every(l => /^(|getdevtype|applist|ftruncate|fsync|fclose|(filesize|ls|mkdir|fopen|unlink|fseek|fwb|frb) \S+)$/.test(l)), 'no app data was read as a command');
  assert.deepEqual(pp.listed(), ['snake']);
});
test('STOP ends between two files', async () => {
  const pp = new FakePortaPack(); let n = 0;
  const sh = await shell(pp), r = await copyApps(sh, pkg, hooks({ stopped: () => n++ >= 2 })); await sh.shut();
  assert.equal(r.title, 'Stopped'); assert.match(r.detail, /2 of 5/); assert.equal(pp.listed().length, 2);
});
test('a page closed in the middle of a write, or of a command, leaves nothing that stops the next one', async () => {
  const pp = new FakePortaPack(), a = await serialLink(pp.port());
  await a.write(new TextEncoder().encode('fopen /APPS/half.ppma\rfwb 1024\rabc')); await a.close();
  let sh = await shell(pp); await sh.sync(); assert.equal(await sh.cmd('fclose'), 'no open file'); await sh.shut();
  const b = await serialLink(pp.port()); await b.write(new TextEncoder().encode('unlink /APPS/half.ppma')); await b.close();
  sh = await shell(pp); await sh.sync(); await sh.shut();
  assert.ok(pp.sd.has('/APPS/half.ppma'), 'a half-typed command is wiped, not run');
});
test('a shell that never answers is given up on', async () => {
  const pp = new FakePortaPack(); pp.feed(Uint8Array.of(4));
  const quiet = { write: async () => {}, read: async () => null, close: async () => {} };
  let now = 0; const real = Date.now; Date.now = () => now += 200;
  try { await assert.rejects(new PpShell(quiet, 1).sync(), PpSilent); } finally { Date.now = real; }
});
test('names that would not fit the shell are refused before anything is sent', async () => {
  for (const name of ['../x.ppma', 'a b.ppma', `${'x'.repeat(60)}.ppma`, 'readme.txt']) {
    const pp = new FakePortaPack(), sh = await shell(pp), r = await copyApps(sh, { ...pkg, apps: [...apps, app(name, 500, 1)] }, hooks()); await sh.shut();
    assert.match(r.detail, /cannot take.*Nothing was written/); assert.equal(pp.lines.length, 0);
  }
});
test('over WebUSB too, with the control interface free or kept by the system', async () => {
  for (const mac of [false, true]) {
    const pp = new FakePortaPack(), d = pp.usb(mac), sh = new PpShell(await usbLink(d), 5), r = await copyApps(sh, pkg, hooks()); await sh.shut();
    assert.equal(r.ok, true, r.detail); holdsAll(pp); assert.deepEqual(d.control, ['32:0:', '34:3:'].map(c => c + (mac ? 'device' : 'interface'))); assert.equal(d.opened, false);
  }
});
test('Web Serial on a computer, WebUSB on Android; a device already allowed is not asked for again', async () => {
  const pp = new FakePortaPack(); let asked = 0, usbs = 0;
  const nav = (ua: string) => ({ userAgent: ua, serial: { getPorts: async () => [pp.port()], requestPort: async () => { asked++; return pp.port(); } }, usb: { getDevices: async () => { usbs++; return [pp.usb()]; } } }) as unknown as Navigator;
  await (await openPortaPack(nav('Mozilla/5.0 (Macintosh)'))).close(); assert.deepEqual([asked, usbs], [0, 0]);
  await (await openPortaPack(nav('Mozilla/5.0 (Linux; Android 16)'))).close(); assert.deepEqual([asked, usbs], [0, 1]);
});
