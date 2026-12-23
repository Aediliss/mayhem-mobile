/**
 * FORK: what to tell someone whose radio did not connect, or stopped, in plain words. Pure (no DOM):
 * test/connect-help.test.ts. Chrome lists a radio it may not open, so the step that failed says why:
 *  - open() refused ("Access denied"): Linux has no permission rule, Windows has a driver that is not WinUSB
 *  - claimInterface() refused: another program has it, or an RTL-SDR's TV driver (Windows, Linux) does
 * Nothing here changes how a radio is claimed.
 */
export type Os = 'windows' | 'mac' | 'linux' | 'android' | 'other';
export type RadioName = 'HackRF' | 'RTL-SDR' | 'Pluto';
/** The error name used when open() or claimInterface() has not settled after some seconds. */
export const NO_ANSWER = 'NoAnswer';
/** Shown as a link by the message box. */
export const ZADIG_SITE = 'zadig.akeo.ie';

const ZADIG: Record<RadioName, string> = { HackRF: 'your HackRF', 'RTL-SDR': '"Bulk-In, Interface (Interface 0)"', Pluto: '"IIO (Interface 5)"' };
const PACKAGE: Record<RadioName, string> = { HackRF: 'hackrf', 'RTL-SDR': 'rtl-sdr', Pluto: 'libiio' };

/** `restarting`: a PortaPack was told to switch to HackRF mode moments ago and may not be back yet. */
export function connectHelp(err: { name: string; message: string }, os: Os, radio: RadioName, restarting = false): string {
  const denied = err.name === 'SecurityError', refused = denied || err.name === 'NetworkError';
  // before "nothing picked": a cable pulled while connecting is a NotFoundError too
  if (/disconnected/i.test(err.message)) return `Your ${radio} was unplugged. Plug it back in${radio === 'Pluto' ? ', then tap CONNECT' : ' and it reconnects by itself'}.`;
  if (err.name === 'NotFoundError' || err.name === 'AbortError') {
    if (restarting) return 'Your PortaPack may still be restarting. Wait a few seconds, tap CONNECT again and pick the HackRF.';
    return `No radio was picked. If yours was not in the list, try another USB cable (many only charge) or another USB port.${os === 'windows' ? ` A new RTL-SDR also needs a driver first, from ${ZADIG_SITE}.` : ''}`;
  }
  const silent = err.name === NO_ANSWER;
  if (os === 'windows' && (denied || (radio === 'RTL-SDR' && (refused || silent)))) return `Windows has the wrong driver on your ${radio}. Fix it once: get Zadig from ${ZADIG_SITE}, open Options, List All Devices, pick ${ZADIG[radio]}, choose WinUSB, Replace Driver, then ${silent ? 'unplug it, plug it back in and ' : ''}tap CONNECT.${denied ? '' : ' Already done? Close SDR++ or SDR#.'}`;
  if (silent) return `Your ${radio} is not answering. Unplug it, plug it back in, then tap CONNECT.`;
  if (os === 'android' && refused) return `Another app has your ${radio}. When Android asks "Choose an app for the USB device", tap Cancel, or close the app that took it. Then unplug the radio, plug it back in and tap CONNECT.`;
  if (os === 'linux' && denied) return `Linux is not letting the browser use your ${radio}. Install the "${PACKAGE[radio]}" package, unplug the radio, plug it back in, then tap CONNECT.`;
  if (refused && /claim|open/i.test(err.message)) {
    if (os === 'linux' && radio === 'RTL-SDR') return 'Another program, or the TV driver built into Linux, is using your RTL-SDR. Close SDR++ or GQRX. If that does not help, install the "rtl-sdr" package and plug the stick back in.';
    return `Another program is using your ${radio}. Close it (SDR++, GQRX, another Mayhem tab), then tap CONNECT.`;
  }
  return `Your ${radio} stopped answering. Unplug it, plug it back in, then tap CONNECT. If it happens again, try another cable or USB port. (${err.message})`;
}
