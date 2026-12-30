// FORK: callsign series and islands beyond upstream's prefix table (call-regions.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineInfo } from '../src/callsign.js';

test('callsigns the prefix table lacked or put elsewhere', () => {
  const is = (country: string, ...calls: string[]) => { for (const c of calls) assert.equal(offlineInfo(c).country, country, c); };
  is('Canary Islands', 'EB8AB', 'EC8XY', 'AM8AB', 'EA8/DL1ABC'); is('Spain', 'EA60AB', 'AO1AB', 'EB1AB'); is('Asiatic Russia', 'RA9AB', 'RW0AB', 'RK8AB', 'R8AB', 'UA0AB'); is('Russia', 'RA3AB', 'RW9FA', 'R1AB', 'UA9XA');
  is('Kaliningrad', 'RA2FA', 'UA2FA', 'RN2FA'); is('China', 'BA1AB', 'B1A', 'BY1CJ', 'XS1AB', 'BR1AB'); is('Canada', 'VE3AB', 'VG3AB', 'CF3AB', 'XM3AB'); is('Portugal', 'CS7AB', 'CT1AB', 'CR7AB'); is('Azores', 'CU2AB', 'CS8AB');
  is('Germany', 'DL1AB', 'DQ1AB', 'DL60AB'); is('North Korea', 'P5DX'); is('Chagos Islands', 'VQ9AB'); is('Pitcairn', 'VP6AB'); is('Niue', 'E6AB'); is('Norfolk Island', 'VK9NS'); is('Christmas Island', 'VK9XX'); is('Cocos Islands', 'VK9CC');
  is('Easter Island', 'CE0YAB', 'XQ0AB'); is('San Andres', 'HK0AB', 'HJ0AB'); is('Algeria', '7X2AB', '7W1AB'); is('Kenya', '5Z4AB', '5Y1AB'); is('Japan', '8N1AB', '8K1AB', 'JA1AB'); is('Sicily', 'IT9AB', 'IW9AB'); is('Italy', 'IK2AB', 'I2AB', 'IW2AB'); is('Sardinia', 'IS0AB', 'IW0UAB');
  is('West Malaysia', '9M2AB', '9W2AB'); is('East Malaysia', '9M6AB', '9W6AB'); is('Ukraine', 'UR5AB', 'U5AB'); is('Uzbekistan', 'UK8AB'); is('Kazakhstan', 'UN7AB'); is('South Korea', 'HL1AB', 'KL9KAB', '6K2AB'); is('Lakshadweep', 'VU7AB'); is('India', 'VU2AB', '8T2AB');
  is('Antarctica', 'KC4USV', 'ZL5AB'); is('New Zealand', 'ZL2AB', 'ZL50AB'); is('United States', 'K1ABC', 'W1AW', 'AA7XX');
});
