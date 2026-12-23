import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectHelp, NO_ANSWER, ZADIG_SITE } from '../src/ui/connect-help.js';
const e = (name: string, message = '') => ({ name, message });
const denied = e('SecurityError', "Failed to execute 'open' on 'USBDevice': Access denied.");
const claim = e('NetworkError', "Failed to execute 'claimInterface' on 'USBDevice': Unable to claim interface.");
const none = e('NotFoundError', "Failed to execute 'requestDevice' on 'USB': No device selected.");

test('a refused open names the permission rule on Linux and the driver on Windows, not another program', () => {
  assert.match(connectHelp(denied, 'linux', 'HackRF'), /Install the "hackrf" package/);
  assert.match(connectHelp(denied, 'linux', 'RTL-SDR'), /Install the "rtl-sdr" package/);
  assert.match(connectHelp(denied, 'windows', 'HackRF'), new RegExp(`wrong driver.*${ZADIG_SITE}`));
});
test('a refused claim is another program, or an RTL-SDR\'s TV driver', () => {
  for (const os of ['mac', 'windows', 'linux'] as const) assert.match(connectHelp(claim, os, 'HackRF'), /^Another program is using/);
  assert.match(connectHelp(claim, 'windows', 'RTL-SDR'), /Interface 0.*Already done\? Close/);
  assert.match(connectHelp(claim, 'linux', 'RTL-SDR'), /TV driver built into Linux/);
  assert.match(connectHelp(claim, 'android', 'HackRF'), /Another app/);
});
test('unplugged while connecting is not "nothing picked", though both are a NotFoundError', () => {
  assert.match(connectHelp(e('NotFoundError', "Failed to execute 'open' on 'USBDevice': The device was disconnected."), 'mac', 'HackRF'), /was unplugged.*by itself/);
  assert.match(connectHelp(e('NotFoundError', 'The device was disconnected.'), 'mac', 'Pluto'), /then tap CONNECT/);
  assert.match(connectHelp(none, 'mac', 'HackRF'), /^No radio was picked/);
});
test('an empty list while a PortaPack restarts says to wait, not to change the cable', () => {
  assert.match(connectHelp(none, 'mac', 'HackRF', true), /still be restarting/);
});
test('no answer, and a radio that stopped, keep the technical reason for whoever asks', () => {
  assert.match(connectHelp(e(NO_ANSWER), 'mac', 'HackRF'), /not answering/);
  // the attempt that hangs only ends when the radio goes, so until then another tap on CONNECT does nothing
  for (const r of ['HackRF', 'RTL-SDR'] as const) assert.match(connectHelp(e(NO_ANSWER), 'windows', r), /plug it back in.*tap CONNECT/);
  assert.match(connectHelp(e('Error', 'HackRF error: A transfer error has occurred.'), 'mac', 'HackRF'), /stopped answering.*\(HackRF error: A transfer/);
});
test('every message is short and free of browser jargon', () => {
  for (const os of ['windows', 'mac', 'linux', 'android', 'other'] as const) for (const r of ['HackRF', 'RTL-SDR', 'Pluto'] as const) for (const x of [denied, claim, none, e(NO_ANSWER)]) {
    const t = connectHelp(x, os, r); assert.ok(t.split(/\s+/).length <= 45, `${os} ${r} ${x.name}: ${t}`); assert.doesNotMatch(t, /Failed to execute|udev|claim|binding|serial mode/);
  }
});
