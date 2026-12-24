/** FORK: Ham Radio → DIGITAL → HAMDRM: the digital SSTV panel (status, the file being received, the pictures received). */
export interface DrmFileEntry { name: string; mime: string; url: string; size: number; at: number }
const files: DrmFileEntry[] = [];
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Types the browser shows as a picture (JPEG 2000 is not one: it is offered as a download). */
const SHOWN = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/bmp', 'image/webp']);

export function hamdrmPanelHtml(): string {
  return `<div id="hamdrm-panel" class="panel" style="padding:10px" hidden><div class="row"><b>DIGITAL SSTV</b><span class="dim" id="hamdrm-stat">listening (USB, EasyPal / QSSTV HamDRM: modes A, B, E)</span></div>
    <div class="dim" id="hamdrm-prog"></div><div id="hamdrm-files" class="tiles wide"></div></div>`;
}
export function hamdrmInfo(i: Record<string, unknown>): void {
  const st = document.getElementById('hamdrm-stat'), pr = document.getElementById('hamdrm-prog');
  if (st) st.textContent = i.mode ? `${i.callsign || '(call not yet)'} · mode ${i.mode} · ${i.qam ? `${i.qam}-QAM` : '?'} · ${i.interleave || '?'} interleave · SNR ${i.snrDb} dB · ${i.facOk}/${i.frames} frames` : 'listening (USB, EasyPal / QSSTV HamDRM: modes A, B, E)';
  if (pr) pr.textContent = i.file || i.have ? `receiving ${i.file || '…'}: ${i.have}${i.total ? ` of ${i.total}` : ''} segments` : '';
}
export function hamdrmFile(m: Record<string, unknown>): void {
  const bytes = m.bytes as Uint8Array, mime = String(m.mime), name = String(m.name || 'hamdrm.bin');
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: SHOWN.has(mime) ? mime : 'application/octet-stream' }));
  files.unshift({ name, mime, url, size: bytes.length, at: Date.now() });
  while (files.length > 12) URL.revokeObjectURL(files.pop()!.url);
  renderFiles();
}
function renderFiles(): void {
  const el = document.getElementById('hamdrm-files'); if (!el) return;
  el.innerHTML = files.map(f => `<div class="panel" style="padding:8px;overflow-wrap:anywhere">${SHOWN.has(f.mime) ? `<img src="${f.url}" alt="${esc(f.name)}" style="max-width:100%;display:block">` : ''}<a href="${f.url}" download="${esc(f.name)}">${esc(f.name)}</a> <span class="dim">${(f.size / 1024).toFixed(1)} kB${SHOWN.has(f.mime) ? '' : ` · ${esc(f.mime)}${f.mime === 'image/jp2' ? ' (JPEG 2000: save and open in an image viewer)' : ''}`}</span></div>`).join('');
}
/** After the DIGITAL view is drawn again. */
export function hamdrmRedraw(): void { renderFiles(); }
