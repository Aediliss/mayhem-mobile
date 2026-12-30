/**
 * FORK: the flag of whoever is on the air. A ham's callsign prefix, a ship's MMSI and an aircraft's 24-bit address each
 * say which country gave them out; this turns that into a flag for lists, cards and maps. Nothing is looked up online,
 * and anything that does not say (an unknown prefix, a tactical name, a TIS-B track number) gets no flag, never a guess.
 *
 * Aircraft address blocks: ICAO Annex 10 Volume III, chapter 9, as kept in tar1090's flags.js (GPL-2.0-or-later).
 */
import { offlineInfo, parseCall } from './callsign.js';
import { mmsiInfo } from './ais-info.js';
import { escapeAttr } from './util/html.js';

export interface Flag { emoji: string; name: string }

/** Every place the callsign and MMSI tables name, by ISO code. A part of a country flies that country's flag; a
 *  territory with its own has its own. eng / sct / wls have flags of their own in Unicode. */
const NAMES = `us United States|USA|Hawaii|Alaska|Alaska (USA)|Guantanamo Bay|Palmyra & Jarvis|Wake Island|Baker & Howland|Johnston Island|Midway Island|Navassa Island
pr Puerto Rico|Desecheo Island;vi US Virgin Islands;gu Guam;mp Mariana Islands|Northern Mariana Islands;as American Samoa;ca Canada|Sable Island|St Paul Island;mx Mexico|Revillagigedo
eng England;sct Scotland;wls Wales;gb United Kingdom|Northern Ireland|UK Bases on Cyprus;im Isle of Man;je Jersey;gg Guernsey;ie Ireland
de Germany;fr France|Corsica;it Italy|Sardinia|Sicily;es Spain|Balearic Islands|Canary Islands|Ceuta & Melilla;pt Portugal|Madeira|Azores
nl Netherlands|Curaçao / Sint Maarten;be Belgium;lu Luxembourg;ch Switzerland;li Liechtenstein;at Austria;se Sweden;no Norway;sj Svalbard|Jan Mayen
dk Denmark;fo Faroe Islands;gl Greenland;fi Finland|Market Reef;ax Aland Islands;is Iceland;pl Poland;cz Czech Republic|Czechia;sk Slovakia
hu Hungary;ro Romania;bg Bulgaria;gr Greece|Dodecanese|Crete|Mount Athos;tr Turkey|Türkiye;cy Cyprus;mt Malta;mc Monaco;sm San Marino;va Vatican
ad Andorra;gi Gibraltar;si Slovenia;hr Croatia;ba Bosnia-Herzegovina|Bosnia & Herzegovina;rs Serbia;me Montenegro;mk North Macedonia;xk Kosovo
al Albania;lt Lithuania;lv Latvia;ee Estonia;by Belarus;md Moldova;ua Ukraine;ru Russia|Asiatic Russia|Kaliningrad|Franz Josef Land;kz Kazakhstan;kg Kyrgyzstan
tj Tajikistan;tm Turkmenistan;uz Uzbekistan;mn Mongolia;am Armenia;ge Georgia;az Azerbaijan;jp Japan|Ogasawara;kr South Korea;kp North Korea
cn China;tw Taiwan|Pratas Island;hk Hong Kong;mo Macao;in India|Andaman & Nicobar|Lakshadweep;pk Pakistan;bd Bangladesh;lk Sri Lanka;np Nepal;bt Bhutan
mv Maldives;mm Myanmar;th Thailand;la Laos;kh Cambodia;vn Vietnam;my Malaysia|West Malaysia|East Malaysia;sg Singapore;bn Brunei;id Indonesia
tl Timor-Leste;ph Philippines;au Australia|Australian territories|Lord Howe Island|Mellish Reef|Willis Island;nf Norfolk Island;aq Antarctica|Antarctica / Heard Is.;cx Christmas Island;cc Cocos Islands
nz New Zealand|Chatham Islands|Kermadec Islands|NZ Subantarctic Is.;pg Papua New Guinea;sb Solomon Islands|Temotu;vu Vanuatu;nc New Caledonia;fj Fiji
to Tonga;ws Samoa;ck Cook Islands;nu Niue;tk Tokelau;pf French Polynesia;wf Wallis & Futuna;tv Tuvalu;pn Pitcairn;nr Nauru;mh Marshall Islands;fm Micronesia;pw Palau
ki Kiribati|Western Kiribati|Central Kiribati|Eastern Kiribati|Banaba;ar Argentina;br Brazil|Fernando de Noronha|St Peter & St Paul Rocks|Trindade & Martim Vaz;cl Chile|San Felix & San Ambrosio|Easter Island|Juan Fernandez
co Colombia|San Andres|Malpelo Island;ve Venezuela|Aves Island;ec Ecuador|Galapagos;pe Peru;bo Bolivia;py Paraguay;uy Uruguay;sr Suriname;gy Guyana;gf French Guiana;fk Falkland Islands;gs South Georgia|South Sandwich Islands;io Chagos Islands;eh Western Sahara
cr Costa Rica|Cocos Island;pa Panama;ni Nicaragua;hn Honduras;sv El Salvador;gt Guatemala;bz Belize;cu Cuba;do Dominican Republic;ht Haiti;jm Jamaica
bs Bahamas;ky Cayman Islands;tc Turks & Caicos;bm Bermuda;ag Antigua & Barbuda;kn St Kitts & Nevis;gd Grenada;lc St Lucia;dm Dominica
vc St Vincent|St Vincent & Grenadines;bb Barbados;tt Trinidad & Tobago;ai Anguilla;ms Montserrat;vg British Virgin Islands;gp Guadeloupe;mq Martinique
bl St Barthelemy;mf St Martin;cw Curacao;bq Bonaire|St Eustatius|Saba;sx Sint Maarten;aw Aruba;pm St Pierre & Miquelon;za South Africa|Marion Island
na Namibia;bw Botswana;zw Zimbabwe;zm Zambia;mw Malawi;mz Mozambique;sz Eswatini;ls Lesotho;mg Madagascar;mu Mauritius|Rodrigues|Agalega & St Brandon;re Reunion|Réunion;yt Mayotte
km Comoros;sc Seychelles;tz Tanzania;ke Kenya;ug Uganda;rw Rwanda;bi Burundi;et Ethiopia;er Eritrea;dj Djibouti;so Somalia;sd Sudan;ss South Sudan
eg Egypt;ly Libya;tn Tunisia;dz Algeria;ma Morocco;mr Mauritania;ml Mali;ne Niger;td Chad;sn Senegal;gm The Gambia|Gambia;gw Guinea-Bissau;gn Guinea
sl Sierra Leone;lr Liberia;ci Cote d'Ivoire|Côte d’Ivoire;gh Ghana;tg Togo;bj Benin;ng Nigeria;bf Burkina Faso;cm Cameroon
cf Central African Republic|Central African Rep.;ga Gabon;cg Congo;cd DR Congo;gq Equatorial Guinea|Annobon;st Sao Tome & Principe|São Tomé & Príncipe;ao Angola
cv Cape Verde|Cabo Verde;sh St Helena;ac Ascension Island|Ascension;ta Tristan da Cunha;tf Crozet Islands|Kerguelen Islands|Glorioso Islands|Juan de Nova & Europa|Tromelin Island|Amsterdam & St Paul Is.|Adélie Land|St Paul & Amsterdam|Crozet|Kerguelen
il Israel;ps Palestine;jo Jordan;lb Lebanon;sy Syria;iq Iraq;ir Iran;sa Saudi Arabia;kw Kuwait;bh Bahrain;qa Qatar;ae UAE;om Oman;ye Yemen;af Afghanistan`;
const CODE = new Map<string, string>(), NAME = new Map<string, string>();
for (const e of NAMES.split(/[;\n]/)) { const at = e.indexOf(' '), cc = e.slice(0, at), all = e.slice(at + 1).split('|'); NAME.set(cc, all[0]); for (const n of all) CODE.set(n, cc); }

const TAGGED: Record<string, string> = { eng: 'gbeng', sct: 'gbsct', wls: 'gbwls' };
/** "jp" to the flag's characters: two regional letters, or a black flag spelling out a part of the UK. */
export function flagEmoji(cc: string): string {
  const t = TAGGED[cc];
  if (t) return String.fromCodePoint(0x1f3f4, ...[...t].map(c => 0xe0000 + c.charCodeAt(0)), 0xe007f);
  return String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65));
}
/** The flag for a place as the callsign or MMSI table names it. The name shown stays that one: "Hawaii" under the US flag. */
export function countryFlag(name: string | undefined): Flag | null { const cc = name ? CODE.get(name) : undefined; return cc ? { emoji: flagEmoji(cc), name: name! } : null; }

/** A ham's flag, where the call is being used from: G4ABC/4S7 is in Sri Lanka. An APRS SSID (-9) is ignored; anything not
 *  shaped like a callsign ("WINLINK", a weather station's CW1234) has none. */
export function callFlag(raw: string | undefined): Flag | null {
  const call = (raw ?? '').trim().toUpperCase().replace(/-[A-Z0-9]{1,2}$/, '');
  if (!/^[A-Z0-9/]+$/.test(call) || !/^[A-Z0-9]{1,3}\d{1,4}[A-Z]{1,5}$/.test(parseCall(call).base) || /^N0CALL$/.test(call)) return null;
  return countryFlag(offlineInfo(call).country);
}
/** The country a ship, coast station, buoy or rescue aircraft is registered in. */
export const mmsiFlag = (mmsi: number): Flag | null => countryFlag(mmsiInfo(mmsi).flag);

// start-end (hex) and code, smaller blocks before the larger ones they are cut out of
const BLOCKS = ('004000-0047FFzw 006000-006FFFmz 008000-00FFFFza 010000-017FFFeg 018000-01FFFFly 020000-027FFFma '
  + '028000-02FFFFtn 030000-0307FFbw 032000-032FFFbi 034000-034FFFcm 035000-0357FFkm 036000-036FFFcg '
  + '038000-038FFFci 03E000-03EFFFga 040000-040FFFet 042000-042FFFgq 044000-044FFFgh 046000-046FFFgn '
  + '048000-0487FFgw 04A000-04A7FFls 04C000-04CFFFke 050000-050FFFlr 054000-054FFFmg 058000-058FFFmw '
  + '05A000-05A7FFmv 05C000-05CFFFml 05E000-05E7FFmr 060000-0607FFmu 062000-062FFFne 064000-064FFFng '
  + '068000-068FFFug 06A000-06AFFFqa 06C000-06CFFFcf 06E000-06EFFFrw 070000-070FFFsn 074000-0747FFsc '
  + '076000-0767FFsl 078000-078FFFso 07A000-07A7FFsz 07C000-07CFFFsd 080000-080FFFtz 084000-084FFFtd '
  + '088000-088FFFtg 08A000-08AFFFzm 08C000-08CFFFcd 090000-090FFFao 094000-0947FFbj 096000-0967FFcv '
  + '098000-0987FFdj 09A000-09AFFFgm 09C000-09CFFFbf 09E000-09E7FFst 0A0000-0A7FFFdz 0A8000-0A8FFFbs '
  + '0AA000-0AA7FFbb 0AB000-0AB7FFbz 0AC000-0ADFFFco 0AE000-0AEFFFcr 0B0000-0B0FFFcu 0B2000-0B2FFFsv '
  + '0B4000-0B4FFFgt 0B6000-0B6FFFgy 0B8000-0B8FFFht 0BA000-0BAFFFhn 0BC000-0BC7FFvc 0BE000-0BEFFFjm '
  + '0C0000-0C0FFFni 0C2000-0C2FFFpa 0C4000-0C4FFFdo 0C6000-0C6FFFtt 0C8000-0C8FFFsr 0CA000-0CA7FFag '
  + '0CC000-0CC7FFgd 0D0000-0D7FFFmx 0D8000-0DFFFFve 100000-1FFFFFru 201000-2017FFna 202000-2027FFer '
  + '300000-33FFFFit 340000-37FFFFes 380000-3BFFFFfr 3C0000-3FFFFFde 400000-4001BFbm 4001C0-4002D8ky '
  + '400300-4003FFtc 42400A-424131bm 424135-4241F2ky 4241F4-4241FFfk 424526-424533ai 4245B9-4245BBms '
  + '4245C4-4245EBky 4245ED-4245F1vg 424200-4246FFbm 424700-4248D6ky 4248D9-424A04bm 424B00-424CE9im '
  + '43BE00-43BEFFbm 43E700-43EAFDim 43EAFE-43F184gg 43F2CE-43F2D7je 43F6B6-43F893gg 400000-43FFFFgb '
  + '440000-447FFFat 448000-44FFFFbe 450000-457FFFbg 458000-45FFFFdk 460000-467FFFfi 468000-46FFFFgr '
  + '470000-477FFFhu 478000-47FFFFno 480000-487FFFnl 488000-48FFFFpl 490000-497FFFpt 498000-49FFFFcz '
  + '4A0000-4A7FFFro 4A8000-4AFFFFse 4B0000-4B7FFFch 4B8000-4BFFFFtr 4C0000-4C7FFFrs 4C8000-4C87FFcy '
  + '4CA000-4CAFFFie 4CC000-4CCFFFis 4D0000-4D07FFlu 4D2000-4D27FFmt 4D4000-4D47FFmc 500000-5007FFsm '
  + '501000-5017FFal 501800-501FFFhr 502800-502FFFlv 503800-503FFFlt 504800-504FFFmd 505800-505FFFsk '
  + '506800-506FFFsi 507800-507FFFuz 508000-50FFFFua 510000-5107FFby 511000-5117FFee 512000-5127FFmk '
  + '513000-5137FFba 514000-5147FFge 515000-5157FFtj 516000-5167FFme 600000-6007FFam 600800-600FFFaz '
  + '601000-6017FFkg 601800-601FFFtm 680000-6807FFbt 681000-6817FFfm 682000-6827FFmn 683000-6837FFkz '
  + '684000-6847FFpw 700000-700FFFaf 702000-702FFFbd 704000-704FFFmm 706000-706FFFkw 708000-708FFFla '
  + '70A000-70AFFFnp 70C000-70C7FFom 70E000-70EFFFkh 710000-717FFFsa 718000-71FFFFkr 720000-727FFFkp '
  + '728000-72FFFFiq 730000-737FFFir 738000-73FFFFil 740000-747FFFjo 748000-74FFFFlb 750000-757FFFmy '
  + '758000-75FFFFph 760000-767FFFpk 768000-76FFFFsg 770000-777FFFlk 778000-77FFFFsy 789000-789FFFhk '
  + '780000-7BFFFFcn 7C0000-7FFFFFau 800000-83FFFFin 840000-87FFFFjp 880000-887FFFth 888000-88FFFFvn '
  + '890000-890FFFye 894000-894FFFbh 895000-8957FFbn 896000-896FFFae 897000-8977FFsb 898000-898FFFpg '
  + '899000-8997FFtw 8A0000-8A7FFFid 900000-9007FFmh 901000-9017FFck 902000-9027FFws A00000-AFFFFFus '
  + 'C00000-C3FFFFca C80000-C87FFFnz C88000-C88FFFfj C8A000-C8A7FFnr C8C000-C8C7FFlc C8D000-C8D7FFto '
  + 'C8E000-C8E7FFki C90000-C907FFvu C91000-C917FFad C92000-C927FFdm C93000-C937FFkn C94000-C947FFss '
  + 'C95000-C957FFtl C97000-C977FFtv E00000-E3FFFFar E40000-E7FFFFbr E80000-E80FFFcl E84000-E84FFFec '
  + 'E88000-E88FFFpy E8C000-E8CFFFpe E90000-E90FFFuy E94000-E94FFFbo')
  .split(' ').map(b => ({ lo: parseInt(b.slice(0, 6), 16), hi: parseInt(b.slice(7, 13), 16), cc: b.slice(13) }));
/** The country an aircraft is registered in, from its 24-bit address in hex. */
export function icaoFlag(icao: string | undefined): Flag | null {
  if (!icao || !/^[0-9a-f]{6}$/i.test(icao)) return null;
  const n = parseInt(icao, 16), b = BLOCKS.find(x => n >= x.lo && n <= x.hi);
  return b ? { emoji: flagEmoji(b.cc), name: NAME.get(b.cc) ?? b.cc.toUpperCase() } : null;
}

/** The flag as HTML to put before a name; empty when there is none. */
export const flagHtml = (f: Flag | null): string => f ? `<span class="cflag" role="img" title="${escapeAttr(f.name)}" aria-label="${escapeAttr(f.name)}">${f.emoji}</span>` : '';
/** The same for a row that is updated in place. */
export function setFlag(el: HTMLElement | null, f: Flag | null): void {
  if (!el || el.textContent === (f?.emoji ?? '')) return;
  el.textContent = f?.emoji ?? ''; el.hidden = !f; el.title = f?.name ?? ''; el.setAttribute('aria-label', f?.name ?? '');
}
