import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPEATERS, NETS, CALLING, CTCSS, repeaterAt, localRepeaterName, upcomingNets, whenText, offsetText } from '../src/local/repeaters.js';
import { cardHtml } from '../src/local/repeaters-ui.js';
import { hpName } from '../src/hamplus-ui.js';

test('every repeater fits the band plan (catches typos)', () => {
  const seen = new Set<number>();
  for (const r of REPEATERS) {
    const id = `${r.hz / 1e6} ${r.place}`;
    assert.ok(!seen.has(r.hz), `duplicate ${id}`); seen.add(r.hz);
    if (r.hz >= 144e6 && r.hz <= 148e6) assert.equal(Math.abs(r.offset), 600_000, `${id}: 2 m offset is 600 kHz`);
    else if (r.hz >= 420e6 && r.hz <= 450e6) assert.equal(r.offset, 5_000_000, `${id}: 70 cm offset is +5 MHz here`);
    else assert.fail(`${id}: not on 2 m or 70 cm`);
    assert.equal(r.hz % 5_000, 0, `${id}: off the 5 kHz raster`);
    if (r.tone != null) assert.ok(CTCSS.includes(r.tone), `${id}: ${r.tone} is not a CTCSS tone`);
    if (r.mode === 'FM') assert.ok(r.tone !== undefined, `${id}: an FM repeater needs a tone or an explicit null`);
    if (r.call) assert.match(r.call, /^[KNWA][A-Z]?0[A-Z]{1,3}$/, `${id}: ${r.call} is not a 0-district call`);
    assert.match(r.source, /^https:\/\//, `${id} has no source`);
    assert.doesNotMatch(r.source, /repeaterbook|radioreference/, `${id}: copied from a site that forbids it`);
  }
  for (const n of NETS) {
    assert.ok(REPEATERS.some(r => r.hz === n.hz), `${n.name}: no repeater on ${n.hz}`);
    assert.ok(n.day >= 0 && n.day <= 6 && n.at >= 0 && n.at < 1440, n.name);
    assert.match(n.source, /^https:\/\//);
  }
  assert.deepEqual(CALLING.map(c => c.hz), [146_520_000, 446_000_000]);
});

test('names and offsets read right', () => {
  assert.equal(localRepeaterName(146_790_000), 'W0SOE WICHITA');
  assert.equal(localRepeaterName(146_851_000), 'WICHITA ARC DERBY');       // within 2.5 kHz
  assert.equal(localRepeaterName(146_520_000), '');                         // simplex, not a repeater
  assert.equal(repeaterAt(146_946_000), undefined);
  assert.equal(offsetText(-600_000), '−600 kHz');
  assert.equal(offsetText(5_000_000), '+5 MHz');
  // a Repeaters tile: a CW ID still wins, then the local name, then the band plan
  const tile = { hz: 146_940_000, callsign: '', label: '2M REPEATER OUTPUTS' } as unknown as Parameters<typeof hpName>[0];
  assert.equal(hpName(tile), 'WA0RJE COLWICH');
  assert.equal(hpName({ ...tile, callsign: 'W0XYZ' } as typeof tile), 'W0XYZ');
  assert.equal(hpName({ ...tile, hz: 147_000_000 } as typeof tile), '2M REPEATER OUTPUTS');
});

test('the next net is counted on Wichita time', () => {
  // Saturday 2026-12-12 12:00 CST = 18:00 UTC: Sunday 6:30 PM is 30.5 h away
  const sat = new Date('2026-12-12T18:00:00Z');
  const up = upcomingNets(sat);
  assert.equal(up[0].net.name, 'Sedgwick County RACES net');
  assert.equal(up[0].inMin, 30 * 60 + 30);
  assert.equal(whenText(up[0].inMin, up[0].net), 'Sun 6:30 PM');
  // Sunday 6:45 PM CST: RACES (6:30) is on the air
  const on = upcomingNets(new Date('2026-12-14T00:45:00Z'));
  assert.equal(on[0].inMin, 0);
  assert.equal(whenText(0, on[0].net), 'on the air now');
  // Reno County skips the 2nd Tuesday: Tue 2026-12-08 is the 2nd, so from Mon 12-07 noon the next is Tue 12-15
  const reno = NETS.filter(n => n.name.startsWith('Reno'));
  assert.equal(upcomingNets(new Date('2026-12-07T18:00:00Z'), reno)[0].inMin, 8 * 1440 + 7 * 60);
  assert.match(cardHtml(sat, false), /Sedgwick County RACES net · 146\.940/);
  assert.match(cardHtml(sat, true), /W0BZN · Newton/);
  assert.match(cardHtml(sat, true), /KB0VAC · El Dorado[\s\S]*?no tone/);
  assert.doesNotMatch(cardHtml(sat, true), /DMR · DMR|C4FM · C4FM/);
});

test('SKYWARN: only sourced repeaters, no times', async () => {
  const { SKYWARN, SKYWARN_INFO } = await import('../src/local/repeaters.js');
  const { skywarnHtml } = await import('../src/local/repeaters-ui.js');
  assert.ok(SKYWARN.length > 0);
  for (const s of SKYWARN) {
    assert.ok(REPEATERS.some(r => r.hz === s.hz), `${s.hz}: not in REPEATERS`);
    assert.match(s.source, /^https:\/\//);
    assert.doesNotMatch(s.source, /repeaterbook|radioreference/);
  }
  assert.ok(!SKYWARN.some(s => s.hz === 145_130_000), '145.13 is WARC digital-only; the third-party "liaison" claim stays out');
  for (const u of [SKYWARN_INFO.site, SKYWARN_INFO.linkedFrom, SKYWARN_INFO.report]) assert.match(u, /^https:\/\//);
  const html = skywarnHtml();
  assert.match(html, /SKYWARN/);
  for (const s of SKYWARN) assert.ok(html.includes(`data-lchz="${s.hz}"`));
  assert.doesNotMatch(html, /\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\b|\d{1,2}:\d{2}|\bin \d+ ?(min|h)/, 'no day or time: there is no schedule');
  assert.ok(cardHtml(new Date(), false).includes('lc-sky'));
});
