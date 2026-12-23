/** FORK: the panel of an ESP32 watching 2.4 / 5 GHz: a line, a waterfall, what is strongest. Plain HTML in multi.html. */
import { EspBoard, quiet, strongest, whatIs, type SerialLike } from './espsdr.js';

/** Where to look: [name, centre MHz]. */
const PLACES: [string, number][] = [['WI-FI 1', 2412], ['WI-FI 6', 2437], ['WI-FI 11', 2462], ['ALL 2.4 GHz', 2442], ['5 GHz LOW', 5210], ['5 GHz MID', 5530], ['5.8 GHz', 5785]];
const INSTALLER = 'https://espargos.net/espsdr/app/flash.html';
const LUT = Array.from({ length: 256 }, (_, i) => { const t = i / 255, c = (x: number) => Math.round(255 * Math.max(0, Math.min(1, x))); return (255 << 24) | (c(0.7 - Math.abs(t - 0.5) * 1.3) << 16) | (c(t * 1.5 - 0.5) << 8) | c(t * 2 - 0.7); });

export class Watcher {
  readonly el = document.createElement('section');
  name = 'ESP32';
  private board: EspBoard; private mhz = 2442; private rate = 0; private closing = false; private again = false; private loop: Promise<void> = Promise.resolve();
  private row: Float32Array | null = null; private peak: Float32Array | null = null; private said = 0;
  constructor(readonly n: number, public port: SerialLike, private readonly heard: (text: string) => void, private readonly changed: () => void, private readonly portAgain: (old: SerialLike) => Promise<SerialLike>, onClose: () => void) {
    this.board = new EspBoard(port);
    this.el.className = 'pn esp';
    this.el.innerHTML = `<div class="ph" style="cursor:default"><span class="no">${n}</span><div><b>ESP32</b><small></small></div><button data-close aria-label="close panel ${n}">✕</button></div>
      <div class="ebody"><p class="esay" role="status"></p><div class="chips" data-places></div><div class="chips" data-rates></div>
      <p class="etop"></p><canvas class="eline" width="1024" height="180"></canvas><canvas class="efall" width="1024" height="300"></canvas><div class="eaxis"><span></span><span></span><span></span></div>
      <p class="enote">It listens in snatches, so a short signal can slip past. It shows how busy the band is; it doesn't decode.</p></div>`;
    this.q('[data-close]').onclick = onClose;
  }
  private q<T extends HTMLElement = HTMLElement>(s: string): T { return this.el.querySelector<T>(s)!; }
  private say(t: string): void { this.q('.esay').textContent = t; this.q('.esay').hidden = !t; }
  get status(): string { return this.q('small').textContent ?? ''; }
  private head(t: string, live: boolean): void { this.q('.ph b').textContent = this.name; this.q('small').textContent = t; this.el.classList.toggle('live', live); this.changed(); }

  start(): void { this.loop = this.run(); }
  private async run(): Promise<void> {
    this.el.classList.add('off'); this.head('connecting…', false); this.say('Talking to the board. This can take a few seconds.');
    try {
      await this.board.connect();
      this.name = this.board.chip; const rates = this.board.rates();
      if (!rates.includes(this.rate)) this.rate = rates[rates.length - 1];
      if (!this.board.canTune(this.mhz)) this.mhz = 2437;
      this.el.classList.remove('off'); this.say('');
      while (!this.closing) {
        this.again = false; this.row = this.peak = null; this.controls();
        this.head(`${this.mhz} MHz · ${this.rate / 1e6} MHz wide`, true);
        let at = 0;
        await this.board.watch(this.mhz, this.rate, r => {
          if (!this.row || this.row.length !== r.db.length) this.row = r.db; else for (let i = 0; i < r.db.length; i++) if (r.db[i] > this.row[i]) this.row[i] = r.db[i];
          const now = performance.now(); if (now - at < 60) return;
          at = now; this.draw(this.row); this.row = null;
        }, () => this.closing || this.again);
      }
    } catch (e) {
      if (!this.closing) this.trouble(e as Error);
    }
    await this.board.close().catch(() => {});
  }
  private trouble(e: Error): void {
    this.el.classList.add('off'); this.head('not connected', false);
    const busy = e.name === 'InvalidStateError' || e.name === 'NetworkError';
    this.say(busy ? 'Another program or tab has this board open. Close it there, then try again.' : e.message);
    const go = document.createElement('button'); go.textContent = 'TRY AGAIN'; go.className = 'on'; go.onclick = async () => {
      try { await this.loop; const p = await this.portAgain(this.port); if (this.closing) return; this.port = p; this.board = new EspBoard(p); this.start(); } catch { /* chooser closed: the button is still there */ }
    };
    const p = document.createElement('p'), a = document.createElement('a'); a.href = INSTALLER; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'ESP-SDR installer';
    p.append('No firmware yet? The ', a, ' puts it on from the browser. It replaces whatever the board runs now, so keep a copy of anything you want back, and pick a spare board.');
    this.q('.esay').append(document.createElement('br'), go, p);
  }
  private controls(): void {
    const chips = (at: string, list: [string, number][], now: number, set: (v: number) => void) => this.q(at).replaceChildren(...list.map(([t, v]) => {
      const b = document.createElement('button'); b.textContent = t; b.classList.toggle('on', v === now); b.onclick = () => { set(v); this.again = true; }; return b;
    }));
    chips('[data-places]', PLACES.filter(p => this.board.canTune(p[1])), this.mhz, v => { this.mhz = v; });
    chips('[data-rates]', this.board.rates().map(r => [`${+(r / 1e6).toFixed(1)} MHz WIDE`, r]), this.rate, v => { this.rate = v; });
    const [lo, mid, hi] = this.el.querySelectorAll('.eaxis span'), half = this.rate / 2e6;
    lo.textContent = (this.mhz - half).toFixed(0); mid.textContent = `${this.mhz} MHz`; hi.textContent = (this.mhz + half).toFixed(0);
    this.q<HTMLCanvasElement>('.efall').getContext('2d')!.clearRect(0, 0, 1024, 300);
  }
  private draw(db: Float32Array): void {
    const s = strongest(db, this.mhz, this.rate), now = Date.now();
    this.q('.etop').textContent = s ? `Strongest: ${whatIs(s)} · +${s.over.toFixed(0)} dB` : 'Nothing stands out';
    if (s && s.over >= 18 && now - this.said > 3000) { this.said = now; this.heard(`Busy: ${whatIs(s)} (${s.mhz < 3000 ? '2.4' : '5'} GHz)`); }
    if (document.hidden) return;
    const n = db.length, floor = quiet(db) - 5, span = 50;
    if (!this.peak || this.peak.length !== n) this.peak = db.slice(); else for (let i = 0; i < n; i++) this.peak[i] = Math.max(db[i], this.peak[i] - 0.4);
    const line = this.q<HTMLCanvasElement>('.eline'), g = line.getContext('2d')!, W = line.width, H = line.height;
    g.clearRect(0, 0, W, H);
    for (const [v, c] of [[this.peak, '#ffaf00'], [db, '#4c8dff']] as const) {
      g.strokeStyle = c; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i < n; i++) g.lineTo((i + 0.5) * W / n, H - Math.max(0, Math.min(1, (v[i] - floor) / span)) * (H - 4) - 2);
      g.stroke();
    }
    const fall = this.q<HTMLCanvasElement>('.efall'), f = fall.getContext('2d')!, img = f.createImageData(fall.width, 2), px = new Uint32Array(img.data.buffer);
    f.drawImage(fall, 0, 2);
    for (let x = 0; x < fall.width; x++) px[x] = px[x + fall.width] = LUT[Math.round(255 * Math.max(0, Math.min(1, (db[Math.floor(x * n / fall.width)] - floor) / span)))];
    f.putImageData(img, 0, 0);
  }
  async close(): Promise<void> { this.closing = true; await Promise.race([this.loop, new Promise(r => setTimeout(r, 5000))]); }
}
