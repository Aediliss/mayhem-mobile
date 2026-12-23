# Several radios at once

**Why.** One radio does one job at a time. With a HackRF and an RTL-SDR plugged in, one can find signals while the other
listens, or each can run its own app, with everything heard in one list.

**Goals.** Any receive app on any radio, side by side. A signal found on one opens on another. One combined list. An app a
radio can't run is offered to one that can. With one radio, nothing changes.
**Not goals.** Phase-coherent work (direction finding, TDOA): separate radios have separate clocks. New transmit.

## Approaches
1. **One copy of the app per radio, in same-origin frames under a small page** (picked). Every app works as it is and
   upstream's `main.ts` (one global radio, state and worker) needs only small hooks. Costs memory.
2. Make `main.ts` handle several radios. A rewrite of upstream's file, in conflict with every sync.
3. A second radio as a background decoder in the one page. Small, but only for hand-picked apps.

Measured first with simulated radios: HackRF at 20 Msps in Spectrum beside an RTL-SDR in Flights, one page: no samples lost,
60 frames a second, longest stall 3 ms.

## Design
- `web/multi.html` + `src/multi/main.ts`: the page around the panels (radios, sound, combined list, phone tabs).
- `src/multi/deck.ts`: the side inside a panel. Imported first by `src/main.ts`; `deck` is null on the ordinary page.
- `src/multi/plan.ts`: the rules, no DOM (ids, who owns which radio, where a signal goes, the list). Tested.
- The page and its panels are the same origin and call each other directly (`mmShell`, `mmDeck`); no messages to check.
- **Ownership.** The page keeps who has which radio. A panel connects on its own only to its radio; taking one that
  another panel has is refused before the device is opened. An H4M in Mayhem mode comes back as another USB device: only
  the panel that switched it takes it. Two dongles with the same serial number are told apart by their order.
- **Saved settings.** Gain, dial and antennas are kept per radio type (`key@rtlsdr`), starting from the ordinary page's.
- **Sound.** One panel is heard. The speaker button or a tap on a panel's title moves it; tapping inside a panel does not,
  so a scan can be steered while another radio is listened to.
- **Hidden in panels.** Transmit, Troll, Antenna, Radar and Firmware: open those on the ordinary page.
- Phones show one panel at a time; the others stay laid out behind it, so they keep decoding.

## Order
1. Panels, ownership, sound. 2. Find then listen, the combined list, the other radio offered. 3. ESP32 boards.

## ESP32 boards (step 3)
With [ESP-SDR](https://github.com/ESPARGOS/esp-sdr) firmware (GPL-3.0-or-later) an ESP32 is a 2.4 GHz (C5: also 5 GHz)
watcher. It sends snapshots with gaps, or finished spectra, over Web Serial, so it gets a spectrum panel of its own and
does not feed the decoders. Its firmware replaces what is on the board: the page says so and never flashes one.
