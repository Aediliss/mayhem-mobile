# Mayhem SDR for CardputerZero

A native (C++ / LVGL) port of Mayhem Mobile's receivers for the [M5Stack CardputerZero](https://docs.m5stack.com/en/CardputerZero)
(Raspberry Pi CM0, 320×170 screen, keyboard). Plug a **HackRF** (One, Pro, or a PortaPack such as the H4M Pro in
HackRF mode) or an **RTL-SDR** into a USB port. Receive only.

| Home | Weather Radio | Flights | Audio | Spectrum |
|---|---|---|---|---|
| ![](screenshot/home.png) | ![](screenshot/weather.png) | ![](screenshot/flights.png) | ![](screenshot/audio.png) | ![](screenshot/spectrum.png) |

## What works (0.2.0)

- **Audio**: wideband FM (broadcast, 75 µs de-emphasis), narrow FM (scanner, 12.5 kHz steps), AM (airband, 25 kHz
  steps), with a waterfall, a level meter, typed frequencies and seek (`s`) along the US FM raster.
- **Weather Radio**: all seven NOAA channels are watched at once from one waterfall; it opens on the strongest. SAME
  headers are decoded (three copies voted, structure checked) with the 1050 Hz / 853+960 Hz attention tone; a warning
  turns the alert box red, a weekly test (RWT) does not.
- **Flights**: every aircraft heard on 1090 MHz in the last minute, from ADS-B and from Mode S replies: call sign (or
  address), altitude, speed, track, climb and squawk; Enter shows one in full, with its position. An emergency squawk
  (7500, 7600, 7700) turns red and is announced in the top bar. No map, and no distance: the app doesn't know where you are.
- **Spectrum**: 1.92 MHz of waterfall anywhere the radio tunes; Enter listens there.
- **Dispatch, Devices, Pagers**: on Home, marked *next*; they come in the following versions.

## Keys

| Where | Keys |
|---|---|
| Home | `1`–`7` open an app, ↑/↓ (or `;` / `.`) and Enter, `r` look for a radio again, hold `ESC` to quit |
| Audio | ←/→ (or `,` / `/`) tune, `m` mode, `s` seek, digits and `.` then Enter: a frequency in MHz, ↑/↓ volume, `ESC` Home |
| Weather Radio | ←/→ channel, `s` scan again, ↑/↓ volume |
| Flights | ↑/↓ choose, Enter details and back, `c` clear |
| Spectrum | ←/→ tune, ↑/↓ step (10 kHz – 10 MHz), digits: frequency, Enter: listen here |

## Install on the device

Download `mayhem-cz_<version>_arm64.deb` from the **Cardputer** workflow's artifacts (Actions tab), then:

```bash
scp mayhem-cz_0.2.0-1_arm64.deb pi@<device-ip>:/tmp/
```

```bash
ssh pi@<device-ip> "sudo apt install -y libhackrf0 rtl-sdr && sudo dpkg -i /tmp/mayhem-cz_0.2.0-1_arm64.deb"
```

`libhackrf0` and `rtl-sdr` bring the radio libraries and the USB permission rules; the package adds `pi` to
`plugdev`, which those rules use (log out and in, or reboot, once). The radios are loaded when the app starts, so it
runs without either library and says what is missing.

- **PortaPack H4M Pro**: switch it to HackRF mode (on the PortaPack: *HackRF*), then connect it. It has its own
  battery, so the Cardputer's port only carries data.
- **RTL-SDR**: the kernel's TV driver claims the dongle first; the `rtl-sdr` package blacklists it (reboot once).
- **Power**: put the Cardputer's USB switch in *Host* mode. A HackRF One without a battery draws more than a phone
  port likes; a powered hub helps.

## Build

Requirements: CMake ≥ 3.31, Ninja, a C++17 compiler. The desktop simulator also needs
`libsdl2-dev libfreetype-dev libpng-dev libjpeg-dev libfmt-dev zlib1g-dev`; the device build needs
`g++-aarch64-linux-gnu` (the CardputerZero BSP sysroot is downloaded on the first configure).

```bash
cmake --preset linux-x86-64 && cmake --build --preset linux-x86-64-rel
```

```bash
cmake --preset cp0-cross && cmake --build --preset cp0-cross-rel && (cd build/cp0-cross && cpack -C Release)
```

The `.deb` lands in `dist/`; `REMOTE_USER=pi REMOTE_HOST=<device-ip> ./deploy.sh` builds it and copies it over. The radio and DSP core builds and tests on its own, on any Linux machine:

```bash
cmake -S sdr -B build/sdr && cmake --build build/sdr && ./build/sdr/sdr_tests
```

**Without a radio**: `MAYHEM_CZ_IQ=recording.cs8 MAYHEM_CZ_IQ_HZ=<centre Hz> [MAYHEM_CZ_IQ_RATE=1920000]` plays a
signed (`.cs8`) or unsigned (`.cu8`) 8-bit IQ recording as if it were a radio; the web app's CAPTURE writes these. Flights needs one
made at 2 Msps around 1090 MHz (`MAYHEM_CZ_IQ_RATE=2000000 MAYHEM_CZ_IQ_HZ=1090000000`).

## Layout

```
sdr/            radio + DSP core, plain C++17, no LVGL (GPL-3.0-or-later)
  radio.*         Radio interface; HackRF and RTL-SDR via dlopen; recordings
  dsp.*           filters, decimators, NCO, FM/AM demodulators (ports of web/src/dsp/core.ts helpers)
  spectrum.*      FFT and waterfall rows
  same.*          SAME decoder (port of web/src/dsp/same.ts)
  modes.*, adsb.* Mode S frames and the aircraft they describe (ports of web/src/dsp/modes.ts and adsb.ts)
  receiver.*      the radio thread -> DSP thread -> audio ring; what the screens call
  audio_out.*     speaker / headphones through miniaudio
  tests/          round trips: signal -> int8 IQ -> receiver -> audio / decoded events, plus noise-only cases
src/ui/         Mayhem's screens (GPL-3.0-or-later)
src/app, src/platform, src/view, src/logger, cmake/   from the CardputerZero Template (MIT, LICENSE-template.MIT),
                app.cpp, linux_input.cpp (full keyboard) and the packaging adapted for Mayhem
```

## Licenses

Mayhem SDR is GPL-3.0-or-later (`LICENSE`), as Mayhem Mobile is. It starts from the
[CardputerZero Template](https://github.com/CardputerZero/Template) (MIT, `LICENSE-template.MIT`). At run time it
loads libhackrf and librtlsdr (both GPL-2.0-or-later) and miniaudio (public domain / MIT-0). LVGL is MIT.
The Comm-B inference in `sdr/modes.cpp` follows pyModeS (Junzi Sun, GPL-3.0); the ADS-B demodulator descends from dump1090
(Salvatore Sanfilippo) by way of Mayhem.
