// FORK (learn): the transmit lock. Callsign check, the reason text, and that a locked Tx never reaches the radio while
// an unlocked one does, through the real Tx class.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Tx } from '../src/tx.js';
import type { HackRf } from '../src/hackrf.js';
import { initTxLock, looksLikeCallsign, stationLine, txLockReason } from '../src/learn/tx-lock.js';

test('callsigns: real shapes pass, blanks and words do not', () => {
  for (const c of ['KD0ABC', 'w1aw', 'N0X', 'VE3XYZ', 'KD0ABC/P', 'VE3/KD0ABC', ' kd0abc ']) assert.ok(looksLikeCallsign(c), c);
  for (const c of ['', 'MAYHEM', '12345', 'KD0', 'TOOLONGCALL1', undefined]) assert.ok(!looksLikeCallsign(c), String(c));
});

test('the reason names what is missing, and is null once both are set', () => {
  assert.match(txLockReason('', '')!, /a callsign and a license class/);
  assert.match(txLockReason('KD0ABC', '')!, /your license class/);
  assert.match(txLockReason('', 'Technician')!, /your callsign/);
  assert.match(txLockReason('', '')!, /Listening is legal/);
  assert.equal(txLockReason('KD0ABC', 'Technician'), null);
  assert.equal(txLockReason('kd0abc', 'extra'), null);
  assert.equal(stationLine('kd0abc', 'general'), 'KD0ABC · General');
});

test('a locked Tx never calls the radio; setting the station unlocks it', () => {
  let sends = 0;
  const radio = { running: true, transmit: () => { sends++; return true; }, abortTx: () => {} } as unknown as HackRf;
  const tx = new Tx(() => radio);
  tx.acknowledgeSafety();
  tx.enabled = true;
  const station = { call: '', license: '' };
  const status: string[] = [];
  tx.onStatus = s => status.push(s);
  initTxLock({ tx, call: () => station.call, license: () => station.license });

  assert.equal(tx.sigGen(146_520_000, 'cw'), false);
  assert.equal(sends, 0);
  assert.match(status.at(-1)!, /receive only: a callsign and a license class needed/);

  station.call = 'KD0ABC'; station.license = 'Technician';
  assert.equal(tx.sigGen(146_520_000, 'cw'), true);
  assert.equal(sends, 1);
});
