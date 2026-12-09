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
