/**
 * FORK: the callsigns upstream's prefix table (callsign.ts) leaves out or puts in the wrong country. Two kinds: whole series
 * the ITU has given a country (Radio Regulations, Appendix 42), used by special event stations and by countries with
 * several series; and islands and far-off places that count as their own in amateur radio (the ARRL's DXCC list), which
 * share a prefix with the mainland and are told apart by the digit or the letter after it. Tried before the table, first
 * match wins. Checked against AD1C's country file, as QSO Studio carries it; nothing is copied from it.
 */
const R = (re: string, country: string, continent: string): [RegExp, string, string] => [new RegExp(`^(?:${re})`), country, continent];
/** The same for a digit that names an island: DL60 and EA60 are anniversaries, not call area 6. */
const I = (re: string, country: string, continent: string): [RegExp, string, string] => R(`(?:${re})(?!\\d)`, country, continent);
export const REGIONS: [RegExp, string, string][] = [
  // ---- places told apart by what follows the prefix
  I('[AKNW]H0', 'Mariana Islands', 'OC'), I('[AKNW]H1', 'Baker & Howland', 'OC'), I('[AKNW]H2', 'Guam', 'OC'), I('[AKNW]H3', 'Johnston Island', 'OC'), I('[AKNW]H4', 'Midway Island', 'OC'),
  I('[AKNW]H5', 'Palmyra & Jarvis', 'OC'), I('[AKNW]H8', 'American Samoa', 'OC'), I('[AKNW]H9', 'Wake Island', 'OC'), I('[KNW]P1', 'Navassa Island', 'NA'), I('[KNW]P5', 'Desecheo Island', 'NA'),
  R('(3G|C[A-E]|X[QR])0X', 'San Felix & San Ambrosio', 'SA'), R('(3G|C[A-E]|X[QR])0[IZ]', 'Juan Fernandez', 'SA'), I('(3G|C[A-E]|X[QR])0', 'Easter Island', 'SA'),
  I('E[A-H]6|A[MNO]6', 'Balearic Islands', 'EU'), I('E[A-H]8|A[MNO]8', 'Canary Islands', 'AF'), I('E[A-H]9|A[MNO]9', 'Ceuta & Melilla', 'AF'),
  I('CQ[239]|CR[39]|CS[39]|CT[39]', 'Madeira', 'AF'), I('CQ[18]|CR[128]|CS[48]|CT8', 'Azores', 'EU'),
  R('I(M0|S0|W0[U-Z])', 'Sardinia', 'EU'), I('I[A-FI-Z]9', 'Sicily', 'EU'),
  I('(S[V-Z]|J4)5', 'Dodecanese', 'EU'), I('(S[V-Z]|J4)9', 'Crete', 'EU'), I('O[F-I]0', 'Aland Islands', 'EU'),
  I('(R[A-Z]?|U[A-I]?)2[FK]|[RU]A2|U[B-I]2', 'Kaliningrad', 'EU'), R('(R[A-Z]?|U[A-I]?)[89][FGX]', 'Russia', 'EU'), R('RI1F', 'Franz Josef Land', 'EU'), R('RI1AN', 'Antarctica', 'AN'), I('(R[A-Z]?|U[A-I]?)[089]', 'Asiatic Russia', 'AS'),
  R('(P[P-Y]|Z[V-Z])0Z?[FR]', 'Fernando de Noronha', 'SA'), R('(P[P-Y]|Z[V-Z])0Z?S', 'St Peter & St Paul Rocks', 'SA'), R('(P[P-Y]|Z[V-Z])0Z?T', 'Trindade & Martim Vaz', 'SA'),
  R('H[JK]0M', 'Malpelo Island', 'SA'), I('(5[JK]|H[JK])0', 'San Andres', 'NA'), I('H[CD]8', 'Galapagos', 'SA'), I('(4M|Y[V-Y])0', 'Aves Island', 'NA'), I('T[EI]9', 'Cocos Island', 'NA'),
  I('CY0', 'Sable Island', 'NA'), I('CY9', 'St Paul Island', 'NA'), I('(4[ABC]|6[D-J]|X[A-I])4', 'Revillagigedo', 'NA'), R('B[M-QU-X]9P', 'Pratas Island', 'AS'), R('9M0|B[M-QU-X]9S', 'Spratly Islands', 'AS'), I('9[MW][68]', 'East Malaysia', 'OC'), I('VU4', 'Andaman & Nicobar', 'AS'), I('VU7', 'Lakshadweep', 'AS'),
  R('(AX|V[IKZ])9(C|Y|FC|KC|ZY)', 'Cocos Islands', 'OC'), R('(AX|V[IKZ])9(X|FX|KX)', 'Christmas Island', 'OC'), R('(AX|V[IKZ])9L', 'Lord Howe Island', 'OC'), R('(AX|V[IKZ])9M', 'Mellish Reef', 'OC'), R('(AX|V[IKZ])9(W|Z|FW)', 'Willis Island', 'OC'), R('(AX|V[IKZ])9N', 'Norfolk Island', 'OC'),
  I('(AX|V[IKZ])9', 'Australian territories', 'OC'), I('(AX|V[IKZ])0', 'Antarctica / Heard Is.', 'AN'), I('Z[KLM]7', 'Chatham Islands', 'OC'), I('Z[LM]8', 'Kermadec Islands', 'OC'), I('Z[LM]9', 'NZ Subantarctic Is.', 'OC'),
  R('Z[LM]5(?!\\d)|ZS7|3Y|(CE|XR)9|FT\\dY|LU\\dZ', 'Antarctica', 'AN'), I('Z[RSTU]8', 'Marion Island', 'AF'),
  R('FT\\dG', 'Glorioso Islands', 'AF'), R('FT\\d[EJ]', 'Juan de Nova & Europa', 'AF'), R('FT\\dT', 'Tromelin Island', 'AF'),
  I('H40', 'Temotu', 'OC'), R('VP0G', 'South Georgia', 'SA'), R('VP0S', 'South Sandwich Islands', 'SA'), I('VP6', 'Pitcairn', 'OC'), I('VQ9', 'Chagos Islands', 'AF'), I('ZK3', 'Tokelau', 'OC'), I('E6|ZK2', 'Niue', 'OC'), I('ZK1', 'Cook Islands', 'OC'),
  I('3B[67]', 'Agalega & St Brandon', 'AF'), I('3C0', 'Annobon', 'AF'), R('1A', 'Order of Malta', 'EU'), I('S0', 'Western Sahara', 'AF'), I('P[5-9]', 'North Korea', 'AS'), I('PJ[078]', 'Sint Maarten', 'NA'),
  // ---- the crown dependencies and nations of the UK: each has a second letter for clubs
  R('2D|[GM]T', 'Isle of Man', 'EU'), R('[GM]N', 'Northern Ireland', 'EU'), R('2J|[GM]H', 'Jersey', 'EU'), R('2A|M[AS]|GS', 'Scotland', 'EU'), R('2U|[GM]P', 'Guernsey', 'EU'), R('[GM]C', 'Wales', 'EU'),
  // ---- whole series
  R('C[F-KYZ]|V[A-G]|VX|X[J-O]', 'Canada', 'NA'), R('4[ABC]|6[D-J]|X[A-I]', 'Mexico', 'NA'), R('C[LMO]|T4', 'Cuba', 'NA'), R('3F|H[389]', 'Panama', 'NA'), R('HT', 'Nicaragua', 'NA'), R('VQ5', 'Turks & Caicos', 'NA'),
  R('L[2-9O-W]|L1|A[YZ]', 'Argentina', 'SA'),
  R('D[A-R]|Y[2-9]', 'Germany', 'EU'), R('A[MNO]|E[A-H]\\d\\d', 'Spain', 'EU'), R('S[V-Z]\\d\\d', 'Greece', 'EU'), R('C[QRS]', 'Portugal', 'EU'), R('H[WXY]|T[HMOPQVX]', 'France', 'EU'), R('HE0', 'Liechtenstein', 'EU'), R('HE', 'Switzerland', 'EU'), R('L[A-N]', 'Norway', 'EU'), R('O[F-I]|OJ[1-9]', 'Finland', 'EU'), R('OW', 'Faroe Islands', 'EU'), R('XP', 'Greenland', 'NA'), R('TW', 'Wallis & Futuna', 'OC'),
  R('4U\\dV', 'Austria', 'EU'), R('U5|U[R-Z]|E[MNO]', 'Ukraine', 'EU'), R('U[A-I]?\\d', 'Russia', 'EU'), R('Z[BG]', 'Gibraltar', 'EU'),
  R('U[JKLM]', 'Uzbekistan', 'AS'), R('U[N-Q]', 'Kazakhstan', 'AS'), R('4[PQRS]', 'Sri Lanka', 'AS'), R('6[P-S]|A[P-S]', 'Pakistan', 'AS'), R('9[MW]', 'West Malaysia', 'AS'), R('S6|9V', 'Singapore', 'AS'), R('3[H-U]|XS|B[\\dA-LR-TYZ]', 'China', 'AS'), R('VR', 'Hong Kong', 'AS'),
  R('6[K-N]|D[7-9ST]|HL', 'South Korea', 'AS'), R('8[J-N]', 'Japan', 'AS'), R('J[TUV]', 'Mongolia', 'AS'), R('S[23]', 'Bangladesh', 'AS'), R('9[BCD]', 'Iran', 'AS'), R('8Z', 'Saudi Arabia', 'AS'), R('8[T-Y]|A[T-W]|V[T-W]', 'India', 'AS'), R('X[YZ]', 'Myanmar', 'AS'), R('HN', 'Iraq', 'AS'), R('6C', 'Syria', 'AS'),
  R('4[D-I]|D[U-Z]', 'Philippines', 'OC'), R('7[A-I]|8[A-I]|Y[B-H]|P[K-O]', 'Indonesia', 'OC'), R('V[HIJKLMNZ]', 'Australia', 'OC'), R('Z[KLM]', 'New Zealand', 'OC'),
  R('TS', 'Tunisia', 'AF'), R('5[HI]', 'Tanzania', 'AF'), R('5[NO]', 'Nigeria', 'AF'), R('5[RS]|6X', 'Madagascar', 'AF'), R('5[YZ]', 'Kenya', 'AF'), R('6[VW]', 'Senegal', 'AF'), R('7R|7[T-Y]', 'Algeria', 'AF'), R('9[IJ]', 'Zambia', 'AF'), R('9[O-T]', 'DR Congo', 'AF'), R('8O|A2', 'Botswana', 'AF'), R('C[89]', 'Mozambique', 'AF'),
  R('5[C-G]|CN', 'Morocco', 'AF'), R('D[23]', 'Angola', 'AF'), R('5[LM]|6Z|A8|D5|EL', 'Liberia', 'AF'), R('9[EF]', 'Ethiopia', 'AF'), R('6[TU]', 'Sudan', 'AF'), R('6[AB]|SU|SS[A-M]?\\d', 'Egypt', 'AF'), R('H5|S[48]|V9', 'South Africa', 'AF'),
];
