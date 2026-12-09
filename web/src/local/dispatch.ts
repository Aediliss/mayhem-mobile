/**
 * FORK (local): what the Wichita-area police and fire radio system is, from Sedgwick County's own pages, so the
 * Dispatch app can say what a listener here will and won't hear. Data only; dispatch-ui.ts draws it.
 *
 * No frequencies or talkgroup IDs: the county doesn't publish them, and the lists that do (RadioReference) don't allow
 * copying. Dispatch's AUTO finds the control channel on the air anyway.
 */

export const CHECKED = '2026-12-09';

export const SYSTEM = {
  name: 'Sedgwick County radio system',
  runBy: 'Sedgwick County Emergency Communications (911) and the County Radio Shop',
  kind: 'P25 Phase 1 trunked, 800 MHz',
  facts: [
    'Live since 2013: 10 simulcast sites with 20 repeaters each, plus a 9-site conventional system.',
    'The Motorola service agreement ends in 2028; the county may stay on its own or join the state system (KSICS).',
  ],
  /** Dispatch's band button for it. */
  band: '800',
  source: 'https://sedgwickcounty.org/media/67904/24-0077.pdf',
};

export const ENCRYPTION = {
  since: '2026-04-28',
  what: 'Law enforcement channels (Sheriff, Wichita Police and other local agencies) are encrypted, to meet the FBI\'s CJIS Security Policy. They show as encrypted with no audio; this app does not decode encryption.',
  clear: 'Fire and EMS channels stay in the clear, and the county says pertinent safety information is still broadcast there.',
  source: 'https://www.sedgwickcounty.org/communications/news-releases/sedgwick-county-to-encrypt-law-enforcement-radio-channels-to-meet-federal-requirements/',
};

/**
 * The state's own system: from KDOT's KSICS page (read in a browser; KDOT's documents block scripted downloads), and
 * KDOT's KSICS System FAQ (a PDF the user downloaded and supplied; it was written around 2022).
 */
export const KSICS = {
  name: 'KSICS, the Kansas Statewide Interoperable Communication System',
  runBy: 'KDOT (patching on it needs written permission from KDOT and the Kansas Highway Patrol)',
  facts: [
    '76 towers across the state, in 14 radio zones, used by over 1,400 city, county, state and federal agencies.',
    'A Motorola P25 trunked system on 700 and 800 MHz, running both Phase 1 (FDMA) and Phase 2 (TDMA), with integrated voice and data; simulcast sites send CQPSK.',
    'Regional talkgroups (PSAP, MED, TAC1, TAC2) are available statewide; Highway Patrol dispatch talkgroups are no longer in the state template.',
    'AES is the only encryption it allows, so some agencies on it may be encrypted too.',
  ],
  source: 'https://www.ksdot.gov/about/our-organization/divisions/field-operations/kansas-statewide-interoperable-communication-system-ksics',
  faq: 'https://ksdot.gov/home/showpublisheddocument/824/638732220195000000',
  /** Dispatch's band buttons that cover it. */
  bands: ['700', '800'],
  /** Dispatch notes Phase 2 channels and their syncs, but doesn't play Phase 2 voice yet (upstream dsp/fleet/fleet.ts). */
  phase2Note: 'Dispatch recognizes Phase 2 channels but cannot play their voice yet.',
};
