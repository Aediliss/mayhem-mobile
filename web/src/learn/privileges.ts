/**
 * FORK (learn): US amateur privileges by license class, for the license-aware band plan.
 *
 * From the ARRL's "US Amateur Radio Frequency Allocations" (arrl.org/frequency-allocations, updated 14 April 2022),
 * which restates FCC §97.301 and §97.305. Novice and Advanced are left out: no new licenses of either are issued.
 * ARRL has petitioned the FCC for wider Technician HF privileges; if that is granted, the change is an edit here.
 *
 * Pure data and lookups, no DOM: test/privileges.test.ts covers them.
 */

export type LicenseClass = 'tech' | 'general' | 'extra';

/** What a segment allows. HF voice segments carry no data; HF data segments carry no voice. */
export type Modes = 'cw' | 'data' | 'phone' | 'all';

/** [lo Hz, hi Hz, modes] */
export type Grant = [number, number, Modes];

export const CLASSES: LicenseClass[] = ['tech', 'general', 'extra'];

export const CLASS_NAME: Record<LicenseClass, string> = { tech: 'Technician', general: 'General', extra: 'Amateur Extra' };
export const CLASS_SHORT: Record<LicenseClass, string> = { tech: 'TECH', general: 'GENERAL', extra: 'EXTRA' };

export const MODES_TEXT: Record<Modes, string> = {
  cw: 'CW (Morse) only',
  data: 'CW and data (RTTY, FT8, packet)',
  phone: 'CW and voice (and images)',
  all: 'every mode: CW, voice, images, data',
};

const M = 1_000_000;
const k = (mhz: number) => Math.round(mhz * M);
const g = (lo: number, hi: number, m: Modes): Grant => [k(lo), k(hi), m];

/** Every class the same: 6 m and up. */
const everyone = (grants: Grant[]): Record<LicenseClass, Grant[]> => ({ tech: grants, general: grants, extra: grants });

/** Privileges by band id (the ids in bands.ts). A class with no entry may only listen there. */
export const PRIVILEGES: Record<string, Record<LicenseClass, Grant[]>> = {
  '160m': { tech: [], general: [g(1.8, 2.0, 'all')], extra: [g(1.8, 2.0, 'all')] },
  '80m': {
    tech: [g(3.525, 3.6, 'cw')],
    general: [g(3.525, 3.6, 'data'), g(3.8, 4.0, 'phone')],
    extra: [g(3.5, 3.6, 'data'), g(3.6, 4.0, 'phone')],
  },
  '40m': {
    tech: [g(7.025, 7.125, 'cw')],
    general: [g(7.025, 7.125, 'data'), g(7.175, 7.3, 'phone')],
    extra: [g(7.0, 7.125, 'data'), g(7.125, 7.3, 'phone')],
  },
  '30m': { tech: [], general: [g(10.1, 10.15, 'data')], extra: [g(10.1, 10.15, 'data')] },
  '20m': {
    tech: [],
    general: [g(14.025, 14.15, 'data'), g(14.225, 14.35, 'phone')],
    extra: [g(14.0, 14.15, 'data'), g(14.15, 14.35, 'phone')],
  },
  '17m': { tech: [], general: [g(18.068, 18.11, 'data'), g(18.11, 18.168, 'phone')], extra: [g(18.068, 18.11, 'data'), g(18.11, 18.168, 'phone')] },
  '15m': {
    tech: [g(21.025, 21.2, 'cw')],
    general: [g(21.025, 21.2, 'data'), g(21.275, 21.45, 'phone')],
    extra: [g(21.0, 21.2, 'data'), g(21.2, 21.45, 'phone')],
  },
  '12m': { tech: [], general: [g(24.89, 24.93, 'data'), g(24.93, 24.99, 'phone')], extra: [g(24.89, 24.93, 'data'), g(24.93, 24.99, 'phone')] },
  '10m': {
    tech: [g(28.0, 28.3, 'data'), g(28.3, 28.5, 'phone')],
    general: [g(28.0, 28.3, 'data'), g(28.3, 29.7, 'phone')],
    extra: [g(28.0, 28.3, 'data'), g(28.3, 29.7, 'phone')],
  },
  '6m': everyone([g(50.0, 50.1, 'cw'), g(50.1, 54.0, 'all')]),
  '2m': everyone([g(144.0, 144.1, 'cw'), g(144.1, 148.0, 'all')]),
  '1.25m': everyone([g(222.0, 225.0, 'all')]),
  '70cm': everyone([g(420.0, 450.0, 'all')]),
  '33cm': everyone([g(902.0, 928.0, 'all')]),
  '23cm': everyone([g(1240.0, 1300.0, 'all')]),
};

/** The class typed in Settings → Station (free text there): "Technician", "tech", "T", "General", "Extra"… */
export function parseClass(text: string | null | undefined): LicenseClass | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return null;
  if (/extra/.test(t) || t === 'e' || t === 'ae') return 'extra';
  if (/gen/.test(t) || t === 'g') return 'general';
  if (/tech/.test(t) || t === 't') return 'tech';
  return null;
}

/**
 * What `cls` may do at `hz` on band `bandId`: the grant that covers it, or null (listen only). Where two grants meet
 * (Extra's 7.125 MHz, the top of CW/data and the bottom of voice) the one that starts there wins, as a chart reads.
 */
export function grantAt(bandId: string, cls: LicenseClass, hz: number): Grant | null {
  const grants = PRIVILEGES[bandId]?.[cls] ?? [];
  return grants.find(([lo, hi]) => hz >= lo && hz < hi) ?? grants.find(([, hi]) => hz === hi) ?? null;
}

/** The power rule a learner should know for this band, in one line. */
export function powerNote(bandId: string, hiHz: number): string {
  if (bandId === '30m') return '30 m: 200 W PEP for every class.';
  if (hiHz <= 30 * M) return 'On HF a Technician may run at most 200 W PEP; General and Extra up to 1500 W PEP.';
  if (['70cm', '33cm', '23cm'].includes(bandId)) return 'Up to 1500 W PEP; some areas have lower limits on this band.';
  return 'Up to 1500 W PEP for every class.';
}
