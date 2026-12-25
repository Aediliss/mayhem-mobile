/**
 * FORK: "Start here", a card at the top of Home for someone new to radio: plug in, put on the antenna, try one of four
 * apps that hear something almost anywhere. Hidden with GOT IT; Settings, HOW IT WORKS brings it back.
 * No DOM beyond the element it is given.
 */
import { inIosApp } from '../iosapp.js';   // FORK

const KEY = 'mm.startHere.done';

/** The four that work for a beginner with the antenna on the radio, indoors, anywhere in North America. */
const TRY: { app: string; title: string; what: string }[] = [
  { app: 'audio', title: 'FM radio', what: 'tap FM, then any bright line on the waterfall' },
  { app: 'adsb', title: 'Flights', what: 'planes overhead on a map, best near a window' },
  { app: 'devices', title: 'Devices', what: 'press your car key fob near the antenna' },
  { app: 'ert', title: 'Utility Meters', what: 'the electric and water meters around you' },
];

export function startHereShown(): boolean {
  try { return localStorage.getItem(KEY) !== '1'; } catch { return true; }
}
export function setStartHere(shown: boolean): void {
  try { if (shown) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ }
}

/** The card, or '' once dismissed. `connected`: a radio is already connected, so step 1 shows as done. */
export function startHereHtml(connected: boolean): string {
  if (!startHereShown()) return '';
  const step = (n: number, done: boolean, title: string, body: string) =>
    `<li class="sh-step${done ? ' done' : ''}"><b class="sh-n">${done ? '✓' : n}</b><div><b>${title}</b><span>${body}</span></div></li>`;
  return `<section class="sh-card" id="start-here" aria-label="Start here">
    <div class="sh-top"><b>START HERE</b><button class="chip" data-sh-close>GOT IT</button></div>
    <ol class="sh-steps">
      ${step(1, connected, 'Plug in your radio, then tap CONNECT', inIosApp()   // FORK: the iPhone app has radios of its own
        ? 'A HackRF on the USB-C port, with the iPhone support firmware (from the Firmware tool in Chrome on a computer), or an RTL-SDR on a Raspberry Pi on the same Wi-Fi. CONNECT shows both.'
        : 'A HackRF, a PortaPack H4M (it switches itself to HackRF mode; the first time, tap CONNECT once more when it is back) or an RTL-SDR, by USB. Use Chrome or Edge; Safari and Firefox cannot talk to USB radios.')}
      ${step(2, false, 'Put the antenna on', 'The ANTENNA line under the top bar shows which of your antennas to use for what you are tuned to, and how far to pull it out. Tap it for a big picture. Have a different one? List it there, under YOUR ANTENNAS.')}
      ${step(3, false, 'Try one of these first', 'They hear something almost anywhere, indoors:')}
    </ol>
    <div class="sh-try">${TRY.map(t => `<button class="sh-app" data-sh-app="${t.app}"><b>${t.title}</b><span>${t.what}</span></button>`).join('')}</div>
    <p class="sh-foot">GOT IT hides this card; Settings, HOW IT WORKS brings it back. Hearing nothing? Each app's empty screen has tips. Most signals come in better at a window or outdoors. Nothing is transmitted until you add a callsign and license class in Settings.</p>
  </section>`;
}

/** Wire the card's buttons: `open` opens an app, `redraw` draws Home again once the card is dismissed. */
export function wireStartHere(root: HTMLElement, open: (app: string) => void, redraw: () => void): void {
  const card = root.querySelector<HTMLElement>('#start-here');
  if (!card) return;
  card.querySelector<HTMLButtonElement>('[data-sh-close]')!.onclick = () => { setStartHere(false); card.remove(); redraw(); };
  card.querySelectorAll<HTMLButtonElement>('[data-sh-app]').forEach(b => b.onclick = () => open(b.dataset.shApp!));
}

/** Step 1 follows the radio while Home is on screen: ticked when one connects, a 1 again when it goes. */
export function tickStartHere(connected: boolean): void {
  const li = document.querySelector('#start-here .sh-step');
  if (!li || li.classList.contains('done') === connected) return;
  li.classList.toggle('done', connected); li.querySelector('.sh-n')!.textContent = connected ? '✓' : '1';
}
