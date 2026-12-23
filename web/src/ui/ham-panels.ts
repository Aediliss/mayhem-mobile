/**
 * FORK: what Ham Radio → DIGITAL shows for weather fax and the options of the weak-signal modes. Kept out of main.ts so
 * an upstream merge can only drop one marked line there (test/ham-panels.test.ts fails if it does). Pure strings.
 */

/** HF weather fax stations and their published carriers, kHz. */
export const WEFAX_STATIONS: [string, number[]][] = [
  ['NMF Boston', [4235, 6340.5, 9110, 12750]], ['NMG New Orleans', [4317.9, 8503.9, 12789.9, 17146.4]],
  ['NMC Pt Reyes', [4346, 8682, 12786, 17151.2, 22527]], ['DWD Hamburg', [3855, 7880, 13882.5]], ['JMH Tokyo', [3622.5, 7795, 13988.5]],
];
/** Where to put the USB dial for a published fax carrier: 1.9 kHz below it. */
export const wefaxDialHz = (carrierKhz: number): number => Math.round(carrierKhz * 1000 - 1900);

/** Station and speed buttons, shown while WEFAX is picked. */
export function wefaxTilesHtml(): string {
  const lpm = `<div class="row" style="margin:6px 0"><span class="info">LINES A MINUTE</span>${[60, 90, 120, 240].map(n => `<button class="chip" data-wflpm="${n}">${n}</button>`).join('')}</div>`;
  const tiles = WEFAX_STATIONS.flatMap(([st, ks]) => ks.map(k => `<button class="tl" data-wefaxf="${wefaxDialHz(k)}"><b>${k}</b><small>${st} · kHz</small></button>`)).join('');
  return `<div id="wefax-tiles" hidden><div class="caption">WEATHER FAX STATIONS</div><div class="hs"><div class="hs-in"><div class="tiles wide">${tiles}</div></div></div>${lpm}<p class="info" style="white-space:normal;line-height:1.5;margin:8px 2px">Tap a station. Charts go out on each station's own schedule, most at 120 lines a minute, and draw over 10 to 20 minutes. Needs a long HF antenna and a HackRF, or an RTL-SDR that can hear HF.</p></div>`;
}

/** After a chart's stop signal the decoder runs free on whatever comes next, usually noise: true while the finished chart
 *  on screen should stay. A new chart's start signal, another station or CLEAR ends that. */
export const keepChart = (shown: string, incoming: string): boolean => /^WEFAX \d/.test(shown) && incoming.startsWith('WEFAX (free-running)');
