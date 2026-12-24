/**
 * FORK: asks the browser to keep this site's saved data (captures, the logbook, firmware backups). Without it a browser
 * may clear them when the disk runs low, and Safari after a week without a visit. Asked once a visit, and only when there
 * is something to keep, because some browsers put the question to the user.
 */
let asked = false;
export function keepStorage(): void {
  if (asked) return;
  asked = true;
  try { void navigator.storage?.persist?.().catch(() => undefined); } catch { /* not in this browser */ }
}
