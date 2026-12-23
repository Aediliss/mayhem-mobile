/**
 * FORK: push-to-talk only sends while the button is held. The microphone opens on the press and takes a moment (or a
 * question from the browser), so a quick tap used to start the transmitter after the button was already up, with
 * nothing left to stop it. This keeps track of the press; main.ts starts the transmitter only on 'go'. No DOM.
 */
/** What opening the microphone came to; 'asked' means the browser had to ask, so the press that asked is not sent. */
export type MicOpened = 'open' | 'asked' | 'failed';
export type PressResult = 'go' | 'released' | 'asked' | 'nomic';

export class PttHold {
  held = false;
  private press_ = 0;
  private opening: Promise<MicOpened> | null = null;
  /** `open` opens the microphone, `close` lets go of it (safe to call when it is not open). */
  constructor(private open: () => Promise<MicOpened>, private close: () => void) {}

  /** The button went down. 'go' only if this same press is still held once the microphone is open. */
  async press(): Promise<PressResult> {
    const me = ++this.press_;
    this.held = true;
    this.opening ??= this.open().catch((): MicOpened => 'failed').finally(() => { this.opening = null; });   // two quick presses share one opening
    const mic = await this.opening;
    const mine = this.held && me === this.press_;
    if (mic === 'open' && mine) return 'go';
    if (mic !== 'open' && mine) this.held = false;       // the button's release can be lost to the browser's question
    if (!this.held) this.close();
    return mic === 'failed' ? 'nomic' : mic === 'asked' ? 'asked' : 'released';
  }

  /** The button came up (or the page, the app or the window went away). */
  release(): void {
    this.held = false; this.press_++;
    if (!this.opening) this.close();                     // still opening: press() closes it when it is done
  }
}
