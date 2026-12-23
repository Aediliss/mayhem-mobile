/** FORK: the way in from the ordinary page: a strip that shows when two or more allowed radios are plugged in. */
const HIDE = 'mm.multi.hide';
export const FIRST_APP = 'mm.multi.first';

/** Leave for the several-radios page, which carries on with the radio and app that were open here. */
export function openSeveral(app: string | null, radioId: string): void {
  try { sessionStorage.setItem(FIRST_APP, JSON.stringify({ app, radio: radioId })); } catch { /* it opens on Home */ }
  location.href = './multi.html';
}
export function initSeveral(count: () => Promise<number>, go: () => void): void {
  const bar = document.createElement('div');
  bar.id = 'several'; bar.className = 'radiomiss'; bar.hidden = true;
  bar.style.cssText = 'background:color-mix(in srgb,var(--ok) 12%,transparent);border-color:color-mix(in srgb,var(--ok) 35%,transparent)';   // good news, not the no-radio strip's red
  bar.innerHTML = '<i style="background:var(--ok);box-shadow:none"></i><span></span><button class="tog" data-go>USE THEM TOGETHER</button><button class="tog" data-no aria-label="hide this">✕</button>';
  document.getElementById('playbar')!.after(bar);
  bar.querySelector<HTMLElement>('[data-go]')!.onclick = go;
  bar.querySelector<HTMLElement>('[data-no]')!.onclick = () => { bar.hidden = true; try { sessionStorage.setItem(HIDE, '1'); } catch { /* shown again next time */ } };
  const look = async () => {
    let n = 0; try { n = await count(); } catch { /* no WebUSB */ }
    let off = false; try { off = !!sessionStorage.getItem(HIDE); } catch { /* storage blocked */ }
    bar.querySelector('span')!.textContent = `${n} radios are plugged in`;
    bar.hidden = off || n < 2;
  };
  void look();
  for (const ev of ['connect', 'disconnect'] as const) navigator.usb?.addEventListener(ev, () => setTimeout(() => void look(), 500));
}
