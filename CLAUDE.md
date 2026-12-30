# CLAUDE.md — Aedilihem (web), Aediliss's fork of Mayhem Mobile

Web-only fork of [RocketGod-git/mayhem-mobile](https://github.com/RocketGod-git/mayhem-mobile) (GPL-3.0), plus a
native CardputerZero port in `cardputer/` (see below). Web work goes in `web/`. **Leave `app/` (Android/Kotlin)
alone** unless a shared file forces it; never write Kotlin twins.
Backlog and license findings: `docs/ROADMAP.md`.

## Commands (run from `web/`)

| | |
|---|---|
| `npm ci` | install (devDeps only: typescript, esbuild, jsdom, @types/w3c-web-usb) |
| `npm run check` | `tsc --noEmit` over `src/` |
| `npm run build` | `tsc` → `dist/` (used by `test-capture/`), then esbuild → `build/app.js`, `build/dsp-worker.js` |
| `npm test` | esbuild bundles `test/**/*.test.ts` → `.test-build/`, then `node --test` |
| `node scripts/smoke.mjs .` | opens the built app in headless Chrome; fails if Home shows fewer than 40 apps (CI runs it before every publish) |
| `npm run serve` | build, then `node scripts/serve.mjs` → http://localhost:8080 (WebUSB works on localhost without TLS) |

All three of check / build / test must pass before an item is marked done. CI: `.github/workflows/web.yml`
(check/build/test on every push and PR; deploys Pages on `main`, Pages source = "GitHub Actions").

## Architecture in one screen

- `src/main.ts` (~16.7k lines): launcher, every app screen, WebUSB connect, the worker bridge. UI thread.
- `src/dsp.worker.ts`: owns the active `IqProcessor`, the FFT waterfall, audio demod, capture. Receives
  `{type:'iq', buf}` from the radio driver, posts results back with `emit(...)`.
- `src/radio.ts`: the `Radio` interface (`open/run/stop/setGain`, `limits`, `caps`, `targetFreqHz/targetRateHz`,
  events `onIq(Int8Array)`, `onLog`, `onStatus`). Drivers: `hackrf.ts` (HackRF / Pro / PortaPack in HackRF mode),
  `rtlsdr.ts`. Both deliver **signed int8 interleaved IQ**. `APP_NEEDS` + `blockedBecause()` grey out apps a radio
  can't do. `fileradio.ts` (kind `'file'`) plays recordings through the same interface; formats and metadata in
  `src/filesrc/`. OPEN REC lives in the no-radio strip (`#rm-openrec`); `#playbar` shows while a file plays.
- Export bus (`src/export/`): listens to the worker beside the page (`exportBus.attach` in `ensureWorker`), turns
  messages into `DecodeEvent`s (`event.ts`), sends them to sinks (`sinks.ts`) in wire formats (`formats.ts`). A new
  decoder is exported for free as `line` events; for a structured kind, map its worker message in `EventAdapter`.
- Audio in (`audioradio.ts`, kind `'audio'`): audio → IQ (`audiosrc/audio2iq.ts`) in the mode the app's demodulator
  undoes (`modForMode`), at the app's channel (`state.ham.freq` in Ham Radio, else `state.freq`). AUDIO IN: `#rm-audioin`.
- Radio on a Raspberry Pi: `pi/` (Python standard library + librtlsdr, installed by `pi/install.sh`) serves the published app and
  its dongle's IQ at `/iq`; `piradio.ts` is the page's side, an `RtlSdr` whose bottom layer is a WebSocket (`piDevice()` stands in for
  the USB device; null unless the page came from a Pi). Tests: `python3 -m unittest discover -s pi`; try it with `mayhem_pi.py --fake`.
- iPhone app (`ios/`, see its README): a WKWebView on the PUBLISHED site, so web changes reach it with no new build. `iosapp.ts` (imported first in main.ts, inert
  elsewhere) gives the page a `navigator.usb` of the app's radios over byte pipes the shell provides; `netrf.ts` is a HackRF on USB-C (NetRF firmware, receive only)
  behind the ordinary `HackRf` driver. Keep radio knowledge on the web side; the pipe messages (`ShellOp`, `REC`) must keep working with apps already installed. CI: `ios.yml`.
- Several radios (`multi/`): `multi.html` holds one iframe of the app per radio (`?panel=N`). `multi/deck.ts` is the panel's
  side (null on the ordinary page, imported FIRST in main.ts: it gives the panel per-radio saved settings), `multi/main.ts`
  the page, `multi/plan.ts` the rules, `multi/espsdr.ts` + `watcher.ts` an ESP32 board's panel (Web Serial, not a `Radio`). Panel-only behaviour in main.ts hangs off `deck?.`; keep it that way.
- Your own frequency lists: `channels.ts` holds the one stored list (`scanLists()` adds favorites and MY REPEATERS; `onChannels()` tells of changes); `channels-read.ts` reads other programs' files,
  `signal-names.ts` decides the names the waterfall draws (`Scope`'s `names` / `onName`). A feature that needs saved channels reads these; don't make another list.
- FIND STATIONS in Ham Radio and AUTO BAND in its DIGITAL tab (`hamfind/`): `look.ts` runs in the worker and says where voices, Morse and FT8 are in a band's samples; `find.ts` / `hop.ts` decide, `bands.ts` ranks
  the bands (band report + what was heard at this hour), `ui.ts` draws. main.ts moves the radio for them inside `hamMove()`; any other `hamTune` ends them.
- The same `HopPanel` is AUTO BAND for WSPR, JT65, JT9 and JS8 (`HOP` in `hop.ts` holds each mode's timing). `js8-words.ts` puts JS8 messages in plain words; `js8-ui.ts` keeps each one with the dial it was heard on. HFDL leaves a silent span (`dsp/hfdl/silence.ts`);
  Military takes turns on HF with a narrow radio (`dsp/military/turns.ts`). `ui/tidy.ts` folds a page's setup rows behind one button: `PAGES` on wide screens, those also in `PHONE` on phones.
- JS8's decoder in use is `dsp/js8/deep.ts` (ported from QSO Studio); upstream's `ModeDecoder` stays in `decoder.ts`, unused: on a sync, bring its fixes over by hand. `ham-contacts.ts` holds who is working whom (lines on Ham Map and the JS8 map); `call-regions.ts` the callsign series and islands tried before the prefix table.
- SCAN in Audio (`scanner/`): `scan.ts` decides (views, stops), `ui.ts` is its card; the worker posts every watched channel's level (`scanWatch` -> `scan`) and is silent while `scanning`.
- Voice recording (`voice/`): taps the player node in `ensureAudio` (before MUTE); `voiceMeta()` in main.ts says
  what each app has on the air (Dispatch: `nowPlaying`; Repeaters: the playing tile). Files in OPFS `voice/`.
- Capture: upstream's worker recorder writes `.c8` + `.txt`; `capture-sigmf.ts` adds `.sigmf-meta` and the `.sigmf`
  archive download from the page (`sigmf.ts` builds both).
- `src/dsp/`: one decoder per file or folder. `src/credits.ts`: the credits roll.

## Pattern: a decoder (DSP side)

1. Implement `IqProcessor` (`src/dsp/core.ts:6`): `reset(rate)`, `onIq(iq: Int8Array, rate)`; optionally
   `wantsFm = true` + `onFm(samples, n, rate)` to get the worker's NFM discriminator instead of raw IQ.
   Constructor takes `emit: Emit`; publish `emit({ type: 'packet', line })` for the log and an app-specific
   message (e.g. `{type:'stations', rows}`) for cards. Optional `clear()` / `tuned()` are called by the worker.
   Helpers in `core.ts`: `DiscFilter`, `BitSync`, `BitReader`, `HdlcFramer`, `popcount32`.
2. Instantiate it once at the top of `src/dsp.worker.ts` (e.g. `ais` at :85, `btle` at :124) and return it from
   `makeProcessor()` (`dsp.worker.ts:502`), keyed by the app id. App-specific commands are extra `case`s in
   `self.onmessage` (e.g. `'btleChannel'` at ~:433).
3. Reference decoders end to end: `dsp/btle.ts` (raw IQ, GFSK, CRC-24) and `dsp/ais.ts`, `dsp/aprs.ts` (own
   channelizer + AFSK + `HdlcFramer`).

Trunking control channels: upstream's own, in `src/dsp/fleet/` (EDACS, MPT 1327, LTR / Passport, DMR short LC, Connect Plus,
XPT, Capacity Max); the fork's plug-in hook was removed in the 2026-11-29 merge. `test/trunking.test.ts` covers them.

rtl_433-style OOK/FSK devices: a file in `src/dsp/r433/devices/` that calls `register({...})` from
`dsp/r433/device.ts` (see `ambient.ts`), imported in `devices/index.ts` (order = priority).

## Pattern: an app (UI side, `src/main.ts`)

Copy how `btle`, `ais` or `pager` are wired:
- `type AppId` union (:94) and the `APPS: AppDef[]` array (:97): `{ id, title, blurb, cat }`.
- `open()` (:967) → `switch (app)` calls `configure(mode, freq, rate, lna, vga, amp, workerAppId)` (:766),
  e.g. `case 'ais': configure('NFM', 161_975_000, 2e6, 32, 32, false, 'ais')`.
- `render()` (:1955) → `switch` to the app's `renderX(view)`; packet apps share `renderPacket()` (:3933).
- `EMPTY` (:1742): empty-state text and tips. `WF_HIDE` (:4515): apps that hide the waterfall on phones.
- `redraw()` (:8996) and `clearApp()` (:9019): per-app refresh and CLEAR.
- `worker.onmessage` in `ensureWorker()` (:9490): route the decoder's messages to the app's refresh.
- Radio limits: `APP_NEEDS` in `radio.ts`; say in the app's about/empty text when the hardware can't do it.
- Look: existing CSS classes (`panel`, `chip`, `row`, `kv`, `li`, cards + log, waterfall left, controls right).
  No UI framework. Line numbers drift with upstream; grep for the symbol.

## Tests (`web/test/`)

- `node:test` + `node:assert/strict`, TypeScript, bundled by esbuild (no new deps). Import sources from `../src/...js`.
- Synthetic IQ helpers: `test/lib/iq.ts` (seeded noise, AFSK, FM modulation, int8 quantize, `feed()` in 128 KiB
  buffers). Every decoder ships with an encoder → modulator → decoder round trip and a negative case (noise /
  corrupted frame decodes nothing). Fixtures go in `test/fixtures/` only if their license allows redistribution;
  otherwise document the download URL in the test.
- Upstream's root `.gitignore` ignores `web/test/` (their tests live in a private repo); the fork re-includes it.

## Fork rules

1. **Web only.** New work in `web/` (or `cardputer/` for the CardputerZero port, `pi/` for the Raspberry Pi's server, `ios/` for the iPhone app's shell). No Kotlin.
2. **Stay mergeable.** Prefer new files (`src/dsp/<name>/`, new UI modules, `src/fork.ts`) plus small registry
   edits in upstream files. **Every edit to an upstream file carries a `// FORK:` comment** (`<!-- FORK -->` in
   HTML; `${'' /* FORK */}` inside template literals; JSON can't — list those below). `grep -rn FORK web/src`
   must show every touch point.
3. Follow existing patterns before inventing new ones.
4. **Licenses:** check the reference project's LICENSE and file headers yourself before porting; GPL-2.0-only is
   NOT compatible. Record it in `docs/ROADMAP.md`. Unclear → implement from the spec. Every port gets a line in
   `src/credits.ts` (project, authors, license).
5. **Transmit is allowed** (the maintainer lifted the receive-only rule on 2026-12-24: the app may carry upstream's TX, e.g.
   ProtoPirate EMULATE, the Evil Crow flasher). Voice marked encrypted is played only with a key the
   user typed in that matches its key ID (the maintainer's ask of 2026-12-29); no built-in keys, no key search or recovery, and
   keys stay on the device (never in logs, exports, links or recordings). DECT / cellular stay identity and metadata only.
   No transmitting on trunked systems (registration, affiliation, requests). (Testing on the maintainer's own radio is still receive-only: don't actually transmit.)
6. Every decoder: a test in `web/test/` (synthetic round trip and/or a redistributable recording).
7. One roadmap item per commit / small branch. Tick it in `docs/ROADMAP.md` with a verification note and the
   real-hardware test to run.
8. **Ask first:** large refactors of upstream files, any new runtime dependency, any change to how WebUSB
   devices are claimed.
9. Hardware limits in UI text: HackRF 1 MHz–6 GHz, ≤20 Msps, 8-bit. RTL-SDR ~24–1766 MHz (HF via V3 direct
   sampling / V4 upconverter), ~2.4 Msps. PortaPack H4M must be in HackRF mode (the app switches it over serial).

Fork touch points outside `// FORK:` comments: `web/version.json` (release URL), `web/package.json` (the bundle script also builds `multi`; the test script runs both kinds of test), deleted workflows (`android-*.yml`, `play-*.yml`, `release.yml`),
the fork-only `cardputer/`, `pi/` and `ios/` folders and `.github/workflows/cardputer.yml`, `ios.yml`.
Name: the fork is called **Aedilihem** (the maintainer renamed it on 2026-12-25); upstream is Mayhem Mobile. New user-facing text takes the name from `FORK_NAME` in
`web/src/fork.ts`, which also holds where this build's source lives (GPL-3.0). HTML, the manifest and `ios/` spell it out. Keep "Mayhem" where it means the PortaPack
firmware, upstream, its Chat, the skin of that name or the credits. The repository, its site address and the bundle id still say mayhem-mobile.

## CardputerZero port (`cardputer/`)

Native C++17 / LVGL 9.5 app for the M5Stack CardputerZero (Pi CM0, 512 MB, 320x170 fbdev, evdev keyboard), started
from [CardputerZero/Template](https://github.com/CardputerZero/Template) (MIT: `src/app`, `src/platform`, `src/view`,
`src/logger`, `cmake/`, `.agents/` keep its headers; `LICENSE-template.MIT`). Mayhem's own code is GPL-3.0-or-later.
Upstream has no such folder, so it never conflicts on sync.

- `cardputer/sdr/`: radio + DSP, no LVGL. HackRF / RTL-SDR via **dlopen** (no build-time headers; the BSP sysroot has
  neither), recordings via `MAYHEM_CZ_IQ`. `Receiver` = radio thread -> SPSC ring -> DSP thread -> audio ring ->
  miniaudio. Decoders are **ports of `web/src/dsp/*.ts`** (say which in the file header); keep them in step.
- `cardputer/src/ui/`: screens (`Screen::build/key/tick`), all keyboard; switch screens through `Ui::open/home`
  (deferred to the next tick).
- Commands (from `cardputer/`): `cmake -S sdr -B build/sdr && cmake --build build/sdr && ./build/sdr/sdr_tests`;
  simulator `cmake --preset linux-x86-64 && cmake --build --preset linux-x86-64-rel`; device + `.deb`
  `cmake --workflow --preset cp0-cross-package` (`dist/`). CI: `.github/workflows/cardputer.yml`.
- Every decoder: a round trip in `sdr/tests/` (signal -> int8 IQ -> `Receiver::feed` -> output) and a noise case.
- Store manifest `app-builder.json` (package `mayhem-cz` = CMake project); check it with the template's
  `.agents/skills/cardputerzero-package-release/scripts/validate_app_builder.cmake`. No root services.

## Upstream sync (before every phase)

```bash
git fetch upstream
git merge upstream/main
```
- `upstream` = https://github.com/RocketGod-git/mayhem-mobile.git (add with `git remote add upstream ...` if missing).
- Conflicts: take upstream's side everywhere except where a fork feature needs its line; re-apply `// FORK:` edits
  on top of upstream's new code rather than keeping stale copies.
- `release.yml` also publishes upstream's website. Before `git rm`, and before committing the merge, run
  `git diff HEAD...MERGE_HEAD -- .github/workflows/release.yml` and copy anything the site needs into `web.yml`
  (dropping it unread once cost the fork its offline copy).
- A modify/delete conflict on an Android/Play/release workflow: `git rm <file>` (the fork keeps them deleted). A
  brand-new upstream workflow that builds Android: delete it in the merge commit.
- Upstream's transmit features are IN as of 2026-12-24 (receive-only rule lifted): ProtoPirate EMULATE + `.sub` export + encoders, the Evil Crow flasher (`esptool-js` dep).
  `tools/pp_keys_gen.py` is still NOT run for the web build: upstream's manufacturer keys are private and not in this repo, so `web/src/dsp/pp-keys.gen.ts` stays a
  committed empty blob and keyed decoders/EMULATE show "Unknown". Don't adopt upstream's `prebuild`/`precheck` key generator (the fork's `web.yml` CI has no Python).
- Upstream's own tests are `web/test/*.test.mjs` (they need `jsdom`, dev only); `npm test` runs them after the fork's.
- After merging: `npm ci && npm run check && npm run build && npm test` in `web/`, then push.
