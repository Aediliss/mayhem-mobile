/** FORK: copying one pager message: what the COPY button on a page puts on the clipboard, and how it gets there. */

/** The words of a page in the log ("RIC 0001234 F3 1200bps ALPHA: the words"); a page without any gives its whole line. */
export function pageWords(line: string): string {
  const at = line.indexOf(': ');
  return (at >= 0 && line.slice(at + 2).trim()) || line.trim();
}

/** Put text on the clipboard; false when the browser wouldn't. A page served without TLS (the Raspberry Pi's) has no
 *  navigator.clipboard, so there the old way is tried: copy from a selected field. */
export async function copyText(text: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch { /* the old way, below */ }
  const t = document.createElement('textarea'), had = document.activeElement as HTMLElement | null;
  t.value = text; t.readOnly = true; t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
  t.remove(); had?.focus?.({ preventScroll: true });
  return ok;
}
