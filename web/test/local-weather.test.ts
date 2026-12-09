import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NWR_STATIONS, NWR_CHANNELS_HZ, LOCAL_COUNTIES, HOME_COUNTY, alertAreaTag } from '../src/local/weather-radio.js';
import { localSameTag, rowHtml } from '../src/local/weather-radio-ui.js';

test('every station and county fits the NWR rules (catches typos)', () => {
  const calls = new Set<string>();
  for (const s of NWR_STATIONS) {
    assert.ok(NWR_CHANNELS_HZ.includes(s.hz), `${s.call}: ${s.hz} is not an NWR channel`);
    assert.match(s.call, /^[KW][A-Z0-9]{3,6}$/, s.call);
    assert.ok(!calls.has(s.call), `duplicate ${s.call}`); calls.add(s.call);
    assert.match(s.source, /^https:\/\/www\.weather\.gov\//, `${s.call} has no NWS source`);
    for (const c of s.serves) assert.ok(LOCAL_COUNTIES.some(k => k.name === c), `${s.call} serves unknown county ${c}`);
  }
  const codes = new Set<string>();
  for (const k of LOCAL_COUNTIES) {
    assert.match(k.same, /^020\d{3}$/, k.name);                      // whole county, Kansas
    assert.equal(Number(k.same.slice(3)) % 2, 1, `${k.name}: county FIPS codes are odd`);
    assert.ok(!codes.has(k.same), `duplicate ${k.same}`); codes.add(k.same);
    assert.ok(NWR_STATIONS.some(s => s.serves.includes(k.name)), `${k.name} has no station`);
  }
  assert.equal(HOME_COUNTY.same, '020173');
  assert.equal(NWR_STATIONS[0].call, 'KEC59');
  assert.equal(NWR_STATIONS[0].hz, 162_550_000);
});

test('the banner tag says whether an alert covers Wichita', () => {
  assert.equal(alertAreaTag([]), '');
  assert.match(alertAreaTag(['020173']), /INCLUDES SEDGWICK/);
  assert.match(alertAreaTag(['020015', '020173']), /INCLUDES SEDGWICK/);
  assert.match(alertAreaTag(['520173']), /PART OF SEDGWICK/);
  assert.match(alertAreaTag(['020000']), /INCLUDES SEDGWICK/);           // all of Kansas
  assert.match(alertAreaTag(['000000']), /INCLUDES SEDGWICK/);           // the whole US
  assert.equal(alertAreaTag(['020015', '020079']), ' · NEARBY: BUTLER, HARVEY · NOT SEDGWICK');
  assert.equal(alertAreaTag(['040071']), ' · NOT THE WICHITA AREA');     // Kay County, Oklahoma
  assert.equal(localSameTag([{ code: '020173', portion: 0 }, null, { code: 'x' }]), alertAreaTag(['020173']));
});

test('the hooks it relies on are still in main.ts', () => {
  const main = readFileSync('src/main.ts', 'utf8');
  assert.match(main, /id="same-alert"/);
  assert.match(main, /localSameTag\(h\.locations\)/);
  assert.match(main, /aria-label="Hz digit"|'Hz digit'|Hz digit/);
  assert.match(rowHtml(162_550_000), /class="on"[^>]*>162\.550<small>KEC59/);
});
