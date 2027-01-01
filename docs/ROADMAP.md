# Mayhem Mobile (web fork) roadmap

Web-only decoding work on top of upstream Mayhem Mobile. Phases are in build order: infrastructure first, because it
makes every later decoder testable without a live signal. ★ = priority.

**How to use this file.** Tick `[x]` when an item is done (`npm run check`, `npm run build` and `npm test` all pass),
and add a line under *Verification notes* at the bottom: what the test proves and what still needs real hardware.

**License column.** "✔" means checked on the date shown against the project's LICENSE file and/or source headers.
GPL-3.0-compatible: GPL-3.0(-or-later), GPL-2.0-**or-later**, LGPL-2.x, AGPL-3.0 (combinable under GPLv3 §13; the
combined work then carries AGPL terms for network use), Apache-2.0, MIT, BSD, ISC, public domain. **Not compatible:
GPL-2.0-only.** "check" means not verified yet: verify before porting any code; if unclear, implement from the spec.

## Phase 0 — Orient and set up

| Done | Item | Notes |
|---|---|---|
| [x] | `CLAUDE.md` (commands, patterns, FORK rules, upstream sync) | |
| [x] | This roadmap with reference licenses | licenses checked 2026-11-26 |
| [x] | `npm ci && npm run build` works; `npm run serve` on http://localhost:8080 | `web/scripts/serve.mjs`, no new deps |
| [x] | `npm test` (node:test, bundled by the existing esbuild) + seed APRS round-trip test | `web/test/` |
| [x] | CI: Android/Play/release workflows removed; `web.yml` runs check/build/test, deploys Pages on `main` | |
| [x] | Branding: the fork is called **Aedilihem** (2026-12-25); About and the footer link this build's source | was "Mad Mobile" 2026-11-26 to 2026-11-30, then upstream's Mayhem Mobile; names come from `web/src/fork.ts` |
| [x] | `upstream` remote added, first sync | level with upstream at setup |

## Phase 1 — Decoding infrastructure

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | **Test harness**: `web/test/lib/iq.ts` grown into tones, FSK/GFSK, OOK/ASK, PSK, AWGN at a set SNR, `.cu8/.cs8/.cs16` writers | own code | — |
| [x] | ★ | **File source** `FileRadio`: `.c8/.cs8`, `.cu8`, `.cs16`, `.wav` IQ, Mayhem `.C8/.C16` + `.txt`, SigMF; real-time or as-fast-as-possible; Capture → replay round trip. UI: an "Open recording…" button beside CONNECT (approved 2026-11-26); WebUSB claiming untouched | SigMF spec (sigmf.org) | spec, CC-BY-SA-4.0 text (implementing it is fine) |
| [x] | ★ | **SigMF recording** from Capture: frequency, rate, datetime, gain, radio, app, GPS | SigMF core spec v1.x | spec |
| [x] | | **Decode export bus**: JSON-lines + download, webhook, MQTT/WebSocket (+ HA discovery), Beast/SBS, NMEA, APRS-IS text/KISS, rtl_433 JSON. Off by default; Settings | Beast/SBS formats (readsb docs), rtl_433 JSON field names | readsb GPL-3.0 ✔ (code); formats are facts |
| [x] | | **Audio-in source** (mic/line-in/discriminator) for FT8, RTTY, PSK, SSTV, APRS, POCSAG/FLEX, SAME, ACARS | upstream `mic-worklet.js` | in-repo |
| [x] | | **Voice recording** to WAV with TG/unit/time metadata (Dispatch, Repeaters, Prowl) | WAV `LIST/INFO` chunks | spec |
| [x] | | **Analyzer protocol library** export/import JSON | `analyzer-store.ts` | in-repo |

## Phase 2 — Quick wins and corrections

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | Satellites: NOAA 15/18/19 decommissioned (grey out, keep) | NOAA OSPO notices | facts |
| [x] | ★ | Full Mode-S in `dsp/adsb.ts`: DF0/4/5/11/16/20/21, Comm-B BDS 1,0/2,0/4,0/5,0/6,0, AP recovery vs known ICAOs, 1–2 bit CRC fix (DF11/17/18), "Mode-S only" aircraft | ICAO Annex 10 Vol IV, Doc 9871; pyModeS; readsb; dump1090-fa | pyModeS GPL-3.0 ✔ · readsb GPL-3.0 ✔ · dump1090-fa GPL-2.0-or-later ✔ · antirez dump1090 BSD-3 ✔ |
| [x] | | Mode A/C replies (≥2 Msps), unassociated tracks | dump1090-fa `mode_ac.c` | GPL-2.0-or-later ✔ |
| [x] | | BLE: auto-rotate 37/38/39, extended adv headers, PHY per packet (coded PHY: own row below) | Bluetooth Core 5.x Vol 6 | spec only |
| [x] | | BLE LE Coded PHY receiver (125 / 500 kbit/s), beside the 1M receiver in the BLE app on the same advertising channel (`dsp/blecoded.ts`, hooked into btle.ts).
  - Detection: per sample phase the discriminator is integrated over each symbol. A running period-8 correlation flags the 80-symbol coded preamble. The coded access address is then confirmed.
  - Timing and bias: the phase that integrates the most energy is chosen, then where on it the address ends. The bias from a carrier offset comes from the balanced preamble.
  - FEC block 1 (AA, CI, TERM1) is de-spread at S = 8 and Viterbi decoded (K = 4, 1 + x + x² + x³ / 1 + x² + x³). Block 2 at the CI's S: header first, then the whole PDU, dewhitened and CRC-checked; the other S is tried if the CRC fails.
  - Reports ADV_EXT_IND as "Coded S8 / S2" in the log and the device cards.

  Verified: `test/blecoded.test.ts`. The K = 4 Viterbi corrects errors. ADV_EXT_IND at S = 8 and at S = 2, GFSK at 2 MS/s, through noise and a 30 kHz offset, decodes with a good CRC. Noise gives nothing. **Caveat:** written from the Core specification's structure as summarised publicly (the SIG PDF was not downloaded here); the code generators, pattern mapper and CI coding are standard knowledge but are checked only by self-consistent tests. Hardware: an nRF52840 dongle or phone advertising on Coded PHY (nRF Connect → Advertiser → Coded); the first real packet confirms it. | Bluetooth Core 5.x Vol 6 Part B 2.2, 3.3 (summaries) | spec (facts) |
| [x] | | BLE tracker-following alert (AirTag/Find My/Tile/SmartTag/Find Hub) over time + GPS distance | IETF draft-ietf-dult-accessory-protocol-01 (Apple, Google) | spec only (IETF Trust, BCP 78); no code used |

## Phase 3 — Drones

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | Remote ID: BLE legacy (UUID 0xFFFA, message pack) · map with drone + operator | ASTM F3411, ASD-STAN prEN 4709-002; opendroneid-core-c | opendroneid-core-c Apache-2.0 ✔ |
| [x] | | Remote ID over Bluetooth 5 long range: BLE app → LONG RANGE (HackRF, 20 MS/s: channel 37 + AUX packets on data channels 0–6, 1M and Coded) (see the BLE long range note) | ASTM F3411; Bluetooth Core 5.x | written from the specifications |
| [ ] | | BLE long range: AUX packets on 2M, on data channels outside the span, AUX chains (AuxPtr in an AUX packet) | Bluetooth Core 5.x | — |
| [–] | | Remote ID over Wi-Fi beacon / NAN — new Wi-Fi app: 802.11 OFDM (a / g, 6–54 Mbit/s) on one channel (1, 6, 11, 36, 44, 149, 157), access points and Remote ID drones (see the Wi-Fi note) | ASTM F3411; IEEE 802.11-2020 cl. 17; opendroneid-core-c wifi.c for the layout **Removed in the upstream merge of 2026-11-29: upstream ships its own Wi-Fi app (networks, clients, Zigbee); the fork's Wi-Fi and Zigbee apps and their decoders removed at the owner's choice.** | written from the specification · opendroneid-core-c Apache-2.0 ✔ |
| [-] | | Wi-Fi: CCK (5.5 / 11 Mbit/s), HT / VHT frames, channel scan — superseded: the fork's Wi-Fi app was dropped for upstream's in the 2026-11-29 merge | IEEE 802.11-2020 cl. 16, 19 | — |
| [x] | ★ | DJI DroneID (OcuSync 2.4 GHz OFDM): detect, demod, serial + drone/pilot/home GPS | proto17/dji_droneid; 3GPP TS 36.211 / 36.212 | dji_droneid MIT ✔ (file LICENSE) · turbofec GPL-3.0-or-later ✔ (one table row checked) · DroneSecurity not used |
| [ ] | | DJI DroneID at 5.8 GHz, and the newer encrypted DroneID (detect only) | channel survey | needs recordings |
| [x] | | FPV analog video detect at 5.8 GHz (raceband/A/B/E/F), NTSC/PAL frames if bandwidth allows | channel tables (public) | facts |
| [x] | | Digital FPV + control-link fingerprinting: ExpressLRS by its published parameters; digital video measured as OFDM | ExpressLRS `src/src/common.cpp`, `src/lib/FHSS` | ExpressLRS GPL-3.0 ✔ (LICENSE) |
| [ ] | | Naming digital FPV systems (DJI O3/O4, Walksnail, HDZero) and TBS Crossfire | — | no published air parameters or redistributable recordings: needs measurements |

## Phase 4 — Aviation

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | HFDL (2.9–22 MHz), many channels per span, feeds ACARS cards | dumphfdl (Tomasz Lemiech): hfdl.c, mpdu/lpdu/hfnpdu/acars.c, etc/systable.conf; liquid-dsp conventions checked against liquid-dsp 1.6 | GPL-3.0-or-later ✔ (spdu.c GPL-2.0-or-later ✔); libacars MIT ✔ (format only) |
| [x] | | ADS-C (and the ARINC 622 envelope: CPDLC named) inside ACARS/VDL2/HFDL | libacars (Tomasz Lemiech): arinc.c, adsc.c, acars.c | MIT ✔ |
| [x] | | CPDLC message bodies (FANS-1/A, ASN.1 PER: clearances, requests, free text) | libacars (asn1/ generated from the FANS-1/A ASN.1; asn1-format-cpdlc-text.c); asn1c 0.9.28 runtime PER rules | libacars MIT ✔ · asn1c runtime BSD-2-Clause ✔ |
| [x] | | Iridium (1616–1626.5 MHz): bursts, frame types, ring alerts, sat/beam IDs, ACARS | gr-iridium (burst tagger, burst_downmix, qpsk_demod; test-data/prbs15-2M-20dB); iridium-toolkit (bitsparser.py, bch.py, reassembler ida.py / sbd.py) | gr-iridium GPL-3.0-or-later ✔ (headers) · iridium-toolkit BSD-2-Clause ✔ (README: "unless otherwise noted"; the RS files with their own notice are not used) |
| [x] | | VOR bearing + Morse ID; ILS LOC/GS DDM; DME pulse pairs | Mayhem `proc_vor_rx` (the VOR bearing); ICAO Annex 10 Vol. I signal parameters (ILS, idents, DME); LOC/GS/DME pairing checked against the FAA/RadioReference table | Mayhem GPL-3.0 ✔ · ICAO and FAA: facts (frequencies, tones, depths) only |
| [x] | | Inmarsat AERO / STD-C (needs LNA + patch; say so in UI) — **done upstream**: the Satcom app (0.9.76, dsp/lband/: Inmarsat-C NCS EGC, Aero P-channel 600/1200 bps ACARS to Flight Msgs; the UI says an LNA and patch are needed) | upstream | — |
| [x] | | Inmarsat Aero 10.5 kbps P-channel (OQPSK, ground → aircraft): Satcom's AERO 10.5K mode | JAERO (aerol.cpp/.h: framing, 64×78 interleaver, K=7 code 109/79, 15-bit scrambler, SU CRC, ISU reassembly and ACARS parse; oqpskdemodulator / coarsefreqestimate: RRC roll-off 1, the squared-signal line pair); samples/10.5k_sample.ogg (5.6 s cut as a test fixture) | JAERO MIT ✔ (LICENSE, Jonathan Olds 2015-2019; the files used carry no other notice) |
| [x] | | Inmarsat Aero 10.5k R/T burst channels (aircraft → ground, OQPSK bursts): in AERO 10.5K beside the P channel | JAERO (burstoqpskdemodulator: carrier opening and symbol tone; aerol RTChannelDeleaveFECScram, RISUData, T-packet SUs); samples/10.5k_burst_sample.mp3 (two bursts cut as a test fixture) | MIT ✔ |
| [x] | | Inmarsat Aero 600/1200 bps R/T bursts (MSK): in AERO 600 / AERO 1200 beside upstream's P-channel decoder | JAERO (burstmskdemodulator: MSK as offset QPSK + differential decoding = the frequency's sign each bit; aerol deinterleaveMSK, RTChannelDeleaveFECScram.updateMSK); samples 1200bps_burst_sample1/2.wav (sample 2's two bursts as a test fixture) | MIT ✔ |
| [x] | | FLARM / OGN receive — as **ADS-L** (the Gliders app): both M-band channels (868.2/868.4 MHz) at once; Traffic (position, altitude, speed, climb, track, category, emergency) and Status payloads; OGN tracker packets counted, not read; FLARM's own protocol not read | EASA ADS-L 4 SRD-860 Issue 2 (1 Dec 2025, ED Decision 2022/024/R): physical layer, packet, XXTEA key-0 scrambling, CRC-24, payloads; OGN wiki (OGN sync word) | EASA spec: "open to any interested party for implementation" (A.3), written from the spec, no code ported ✔ · OGN wiki CC BY-SA 3.0 (a fact: the sync word) ✔ · FLARM air protocol: closed and obfuscated, decrypting it may be unlawful in the EU ✘ (not read) · OGN tracker firmware (pjalocha, glidernet): no license ✘ (not used; OGN's LDPC code and whitening are not published, so OGN packets are counted only) |
| [x] | | MLAT feeder (Beast over WebSocket) via export bus: Mode-S frames carry 12 MHz ticks from the sample clock | Beast format; dump1090/readsb's 12 MHz free-running counter (what mlat-client's `dump1090` input type expects) | facts ✔ (no code ported) |

## Phase 5 — Marine and emergency

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | Marine DSC ch 70 (156.525 MHz, 1200 Bd FSK); link MMSIs to Ships | ITU-R M.493-16 (12/2023): Annex 1 (ten-bit code, time diversity, phasing, format specifiers, call tables A1-4.x, Table A1-5 channels, ECC) | ITU-R recommendation: implemented from the spec, no code ported ✔ |
| [x] | ★ | EPIRB/PLB/ELT 406 MHz (BCH, hex ID, country, protocol, position) + 121.5 MHz homing | Mayhem `epirb_rx` (external/epirb_rx: beacon.hpp, location.cpp, BEACON.RES; baseband/proc_epirb: the signal) and its sdcard/EPIRB/BEACONS.TXT reference frames; C/S T.001 bit layout; ICAO 121.5 homer sweep (≥700 Hz within 1600–300 Hz, 2–4 Hz) | Mayhem's EPIRB files: GPL-2.0-or-later (Frederic Borry, ADRASEC 31) ✔ — checked in each file's header |
| [x] | | NAVTEX / SITOR-B (518/490 kHz), both at once | ITU-R M.625-4 (mode B: 7-unit code Table 1, Table 2 phasing signals, §4 time diversity and phasing), M.540-2 (ZCZC B1B2B3B4 … NNNN) | ITU-R recommendations: implemented from the specs, no code ported ✔ |
| [x] | | Inmarsat-C EGC / SafetyNET — **done upstream**: the Satcom app's EGC mode (0.9.76, dsp/lband/stdc.ts: NCS TDM, EGC messages with priority, service and area) | upstream | — |

## Phase 6 — Public safety trunking (extends Dispatch)

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [–] | ★ | EDACS (standard + networked), ProVoice identification only — in Dispatch via the plug-in hook **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch / the Wi-Fi app); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | TIA/EIA TSB-69.3; DSD-FME `edacs-fme.c`; edacs-fm; ledacs | DSD-FME ISC ✔ (COPYRIGHT: all but the D-STAR files) · edacs-fm GPL-3.0 ✔ · ledacs Unlicense ✔ · Morelos-Zaragoza BCH code "non-commercial only" ✘ not used |
| [–] | ★ | LTR / LTR Passport — in Dispatch via the plug-in hook **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch / the Wi-Fi app); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | SDRTrunk `module/decode/ltrstandard`, `passport`, `edac/CRCLTR`, `CRCPassport` | SDRTrunk GPL-3.0-or-later ✔ (file headers); no public spec |
| [–] | ★ | MPT1327 — in Dispatch via the plug-in hook **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch / the Wi-Fi app); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | SDRTrunk `module/decode/mpt1327`, `edac/CRCFleetsync` | SDRTrunk GPL-3.0-or-later ✔ (file headers) · MPT1327 spec PDF not reachable (Ofcom 403) |
| [–] | | DMR Tier III: Connect Plus, Hytera XPT (control blocks; see notes for what is left) | SDRTrunk `module/decode/dmr/message/data/csbk/motorola/ConnectPlus*`, `.../hytera/Hytera*` **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | SDRTrunk GPL-3.0-or-later ✔ (file headers) · DSD-FME not used (its BCH routine is non-commercial only, see EDACS) |
| [–] | | DMR short LC (CACH): Connect Plus network/site, Hytera XPT free repeater | ETSI TS 102 361-1 (BPTC(68,36), CRC-8); SDRTrunk `lc/shorty`, `bptc/BPTC_68_36` **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | SDRTrunk GPL-3.0-or-later ✔ |
| [–] | | Hytera XPT channel grant (full LC opcode 9 under FID 0x68): which repeater a call moves to | SDRTrunk `lc/full/hytera/HyteraXptChannelGrant` **Superseded in the upstream merge of 2026-11-29: upstream ships its own (Dispatch); the fork's code and tests removed, upstream's covered by `test/trunking.test.ts`.** | SDRTrunk GPL-3.0-or-later ✔ |
| [x] | | Two-tone sequential receive named: Motorola Quick Call II (reeds, cap code, call kind, group call), GE Type 99 | Midian Electronics tone signaling charts (tables, timings); PGHscanner/qsl.net k3fs QC-II table (cross-check) | facts (frequencies, timings) only; no code copied |
| [ ] | | GE Star (digital ANI) — **blocked** | the only frame description found is Matthew Kaufman's STAR Encoder/Decoder Library (github.com/atmatthewat/star-encode-decode) | **GPL-2.0-only ✘** ("version 2 of the GNU General Public License", no "or later"; README offers commercial terms on request) · no published spec |
| [x] | | Alias import (RadioReference CSV / OP25 tags / SDRTrunk XML) → names in Dispatch | file formats only (RadioReference CSV export, OP25 tag TSV, SDRTrunk playlist XML) | no code used; formats implemented from their layout |
| [x] | ★ | P25 Motorola patches (supergroups) in Dispatch: their calls, the talkgroups in them, and FOLLOW through them | layouts on which OP25, SDRTrunk, DSD-FME and the DM32-nxdn-p25 firmware agree | facts only, no code copied |
| [x] | | P25 talker names in the low speed data, and Motorola's position link control (06) | RadioFoundry `docs/spec/p25.md` 4.2 and `p25_lsd.c`, through the DM32-nxdn-p25 firmware (`p25-soft-id.patch`) | RadioFoundry MIT ✔ (file headers); firmware GPL-3.0-or-later ✔ (LICENSE) |
| [x] | | NXDN Type-C direct frequency assignment (DFA) in Dispatch | layouts as SDRTrunk `ChannelAccessInformation`, DSD-FME `nxdn_element.c` and the firmware's `nxdn-trunking.patch` agree | facts only, no code copied |
| [x] | ★ | Encrypted DMR, P25 and NXDN voice with keys the user types in (Dispatch → KEYS): AES-256/128, and the older DES, ADP / Enhanced Privacy, basic privacy and NXDN scrambler | the DM32-nxdn-p25 firmware `docs/aes256.md`, `core/*/…aes*`; RadioFoundry; DSD-FME basic privacy table | GPL-3.0-or-later ✔ · MIT ✔ · ISC ✔ |
| [x] | ★ | Digital voice transmit: P25, DMR simplex, NXDN, Fusion, M17, D-STAR (Ham Radio → TX), clear or with a typed key; DMR texts, call alerts and radio checks; FM 1750 Hz burst, touch tones, MDC-1200 ID, roger beep | RadioFoundry `core/{p25,dmr,nxdn,ysf,dstar,mdc}`; the DM32-nxdn-p25 firmware; OP25 `ambe_encoder`; Codec 2 | MIT ✔ · GPL-3.0-or-later ✔ · LGPL-2.1 ✔ |
| [x] | ★ | DM-32 radio app (Tools): backup, restore, firmware install, channels, zones, contacts, lists and settings over USB serial, for the original and the open firmware | RadioFoundry protocol notes and universal loader; the web flasher; qdmr `lib/dm32uv*` | MIT ✔ · GPL-3.0-or-later ✔ |
| [x] | | DMR data the firmware reads: compressed UDP/IP headers, IP text, ARS registration, UDT positions, shared zones, alarms / call alerts / radio checks by name; Fusion's position record | RadioFoundry `docs/spec/{dmr-data,dmr-emergency,zone-share,position}.md` | MIT ✔ |
| [ ] | | P25 link control words that announce patches on a voice channel (MFID 90, 01 / 03 / 04) | as the patches row | — |

## Phase 7 — Ham radio digital (extends Ham Radio → DIGITAL)

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | FT4 (reuses FT8's LDPC, OSD, CRC and unpacking) in Ham Radio → DIGITAL | ft8_lib (constants.c FT4 Costas/Gray/XOR, encode.c ft4_encode, decode.c ft4 sync and symbols); its C encoder run to give the test vectors | ft8_lib MIT ✔ (LICENSE, Kārlis Goba) |
| [x] | ★ | WSPR-2 in Ham Radio → DIGITAL (2-minute beacons: call, grid, dBm, SNR, DT, drift) | WSJT-X lib/wsprd (wsprd.c, wsprd_utils.c, wsprsim_utils.c); its wsprsim built and run for the test vectors | WSJT-X GPL-3.0 ✔ (COPYING is GPLv3; wsprd.c, wsprd_utils.c and nhash.c say GPL v3 or later). fano.c (Phil Karn, 1994) carries no licence line, so the sequential decoder is written here from the textbook stack algorithm instead; nhash is lookup3 (Bob Jenkins, public domain) |
| [-] | | WSPRnet spot upload — **skipped** (owner's decision, 2026-11-28: nothing is sent to wsprnet.org) (off by default; needs the STATION call and grid, and Settings' "nothing is sent anywhere else" text changed) | WSJT-X WSPRNet.cpp (form fields to check) | GPL-3.0 ✔ |
| [x] | ★ | FST4W-120 in Ham Radio → DIGITAL (the 2-minute beacons on WSPR's dials) | WSJT-X lib/fst4 (genfst4, get_crc24, ldpc_240_74_*, decode240_74, get_fst4_bitmetrics), lib/fst4_decode.f90, lib/77bit/packjt77.f90 (type 0.6) | GPL-3.0 ✔ (WSJT-X COPYING; these files carry no header of their own) |
| [x] | ★ | MSK144 (meteor scatter) in Ham Radio → DIGITAL | WSJT-X lib/genmsk_128_90, encode_128_90, crc13.cpp, ldpc_128_90_*, bpdecode128_90, msk144spd / msk144sync / msk144_freq_search / msk144decodeframe | GPL-3.0 ✔ (WSJT-X COPYING) |
| [x] | ★ | FST4 (15 s to 30 min) and FST4W-300/900/1800 in Ham Radio → DIGITAL | WSJT-X lib/fst4 (ldpc_240_101_*, genfst4's message scrambling), lib/fst4_decode.f90 (the periods' timing) | GPL-3.0 ✔ |
| [x] | ★ | JT65 (A, B, C) in Ham Radio → DIGITAL | WSJT-X lib/gen65, setup65, interleave63, igray.c, wrapkarn.c, packjt.f90; Karn's init_rs / encode_rs / decode_rs | WSJT-X GPL-3.0 ✔; Karn's RS: "may be used under the terms of the GNU General Public License (GPL)" (no version: any, so 3 ✔) |
| [x] | ★ | MSK40 short messages (in MSK144) | WSJT-X lib/genmsk40, encode_msk40, bpdecode40, msk40decodeframe | GPL-3.0 ✔ |
| [x] | ★ | JT9 (JT9-1) in Ham Radio → DIGITAL | WSJT-X lib/gen9, jt9sync, entail, encode232 / conv232, interleave9, symspec2, jt9fano | GPL-3.0 ✔ |
| [x] | ★ | Q65 (T/R 15-120 s, submodes A-E) in Ham Radio → DIGITAL | WSJT-X lib/qra/q65 (q65.c, qracodes.c, qra15_65_64_irr_e23.c by Nico Palermo IV3NWV), genq65.f90, q65.f90 | GPL-3.0-or-later ✔ (file headers) |
| [x] | ★ | FreeDV 1600 (FDMDV modem + Codec 2 1300, text channel) — Ham Radio → DIGITAL → FREEDV (see the FreeDV note) | codec2 | LGPL-2.1 ✔ (COPYING) |
| [x] | ★ | FreeDV 700D/700E (codec2's OFDM modem, LDPC, Codec 2 700C newamp1) — own item | codec2 | LGPL-2.1 ✔ (COPYING) |
| [x] | | PSK63, PSK125, QPSK31 in Ham Radio → DIGITAL | fldigi src/psk/psk.cxx, src/filters/viterbi.cxx (QPSK) | GPL-3.0-or-later ✔ (COPYING GPLv3; file headers "version 3 or later") |
| [x] | | Feld Hell in Ham Radio → DIGITAL | the mode's definition (fldigi, the Feld Hell Club); nothing ported | — |
| [x] | | Olivia and Contestia in Ham Radio → DIGITAL | fldigi src/include/jalocha/pj_mfsk.h, pj_fht.h, pj_gray.h, src/olivia/olivia.cxx | GPL-3.0 ✔ (fldigi COPYING; pj_mfsk.h has no header of its own) |
| [x] | | MFSK16 and MFSK32 in Ham Radio → DIGITAL | fldigi src/mfsk/mfsk.cxx, interleave.cxx, mfskvaricode.cxx, src/include/mfsk.h | GPL-3.0-or-later ✔ (file headers) |
| [x] | | DominoEX and Thor in Ham Radio → DIGITAL | fldigi src/dominoex/dominoex.cxx, dominovar.cxx, src/thor/thor.cxx, thorvaricode.cxx | GPL-3.0-or-later ✔ (file headers) |
| [x] | | D-STAR slow data + DPRS → Ham Map; Fusion data | JARL spec (already decoded upstream in hamid/dstar.ts, ysf.ts) | spec ✔ |
| [x] | ★ | Fusion on weak signals (soft-decision Viterbi); WIRES-X room lists of several blocks | the DM32-nxdn-p25 firmware's `ysf-wiresx-directory.patch` for the list; the soft decoder is textbook | firmware GPL-3.0-or-later ✔ (file headers: Jeff Gustafson) |
| [x] | | HF packet (300 Bd AX.25) in Ham Radio → DIGITAL; KISS / TNC2 out via the export bus | AX.25 2.2; the HF 1600/1800 Hz convention | spec only (Dire Wolf GPL-2.0-or-later: not ported) |
| [x] | | ARDOP monitor: every frame named; 1-carrier 4FSK frames decoded (ACK/NAK, control, ID, ConReq, Ping, ConAck, PingAck, 4FSK data) — Ham Radio → DIGITAL → ARDOP (see the ARDOP note) | ardopcf (pflarue/ardop) | MIT ✔ (LICENSE: Rick Muething, John Wiseman, Peter LaRue); RS from Simon Rockliff's rrs.c (free with attribution, lib/rockliff/rrs.txt) |
| [ ] | | ARDOP PSK / QAM data frames (4PSK / 8PSK / 16QAM, 1–8 carriers) and the 600 baud 4FSK frames | ardopcf | MIT ✔ |
| [x] | | WEFAX (HF radiofacsimile) in Ham Radio → DIGITAL | the published broadcast parameters (NOAA's radiofacsimile schedules; WMO practice); Mayhem's `wefax_rx` not used | written from the parameters, nothing ported |
| [x] | | digital SSTV (HamDRM: EasyPal / QSSTV) — Ham Radio → DIGITAL → HAMDRM: modes A / B / E, both bandwidths, 4 / 16 / 64-QAM, both interleavers, MOT files; JPEG / PNG shown, others saved (see the HamDRM note) | QSSTV transmitter (Dream) | GPL-2.0-or-later ✔ (drmtx/common file headers; QSSTV asks for a "based on QSSTV" statement: in credits). Its receiver (RXAMADRM, unstated GPL version, Numerical Recipes) is not used: the receiver is written here |
| [ ] | | HamDRM follow-ups: QSSTV's RS-coded files (.rs1–.rs4), BSR (bad segment) lists, JPEG 2000 display | QSSTV | GPL-3.0 ✔ |
| [x] | | 2G ALE (MIL-STD-188-141A) in Ham Radio → DIGITAL | NTIA/ITS "HF ALE Simulator" (fec.c, golay.c, ALEmodem.c, test output) | US Government work, public domain ✔ (written from it, nothing copied but the Golay generator, a fact of the standard) |
| [x] | | HF DSC and CCIR 493-4 selcall (CODAN / Barrett 4- and 6-digit) in Ham Radio → DIGITAL | ITU-R M.493 (HF: 100 Bd, 1615 / 1785 Hz); dsc.ts | spec only |

## Phase 8 — Security and situational awareness

| Done | ★ | Item | Reference | License |
|---|---|---|---|---|
| [x] | ★ | Jamming detection (319.5/345/433.92/915 MHz, GNSS L1): sustained floor rise / CW carrier → alert card + bus event | own | — |
| [x] | ★ | GPS L1 C/A monitor: acquisition (PRN, Doppler, C/N0), jamming + spoofing flags; fix = stretch (not done) | IS-GPS-200; GNSS-SDR | spec · GNSS-SDR GPL-3.0 ✔ |
| [x] | ★ | Rogue cell heuristics on the LTE decoder (identity/metadata only) | 3GPP TS 36.331; SeaGlass/Crocodile Hunter papers | spec · ideas from the SeaGlass and Crocodile Hunter papers, no code used ✔ |
| [x] | | RF baseline per site + new-emitter alerts, JSON + printable HTML report | own | — |
| [ ] | | PowerG presence + supervision timing only (encrypted) — **blocked**: no public air interface and no recording to build or check against; needs our own measurements of a PowerG panel and sensors | own measurements | — |
| [x] | | Fox hunt / DF: RSSI vs compass bearing plot | own design (no Mayhem code used) | — |

## Phase 9 — Everything else

| Done | Item | Reference | License |
|---|---|---|---|
| [x] | Horus Binary v1 / v2 (balloon telemetry) in Ham Radio → DIGITAL, positions to Ham Map | horusdemodlib (horus_l2.c, golay23.c, decoder.py) | LGPL-2.1 ✔ (LICENSE) |
| [x] | NRF24 (nRF24L01+ Enhanced ShockBurst / ShockBurst, promiscuous) as its own app | Nordic nRF24L01+ Product Specification v1.0 | spec only (no Mayhem code used) |
| [x] | Analog broadcast TV (NTSC-M / PAL-B/G picture, black and white) as its own app | FCC 47 CFR 73.603 and CEPT channel plans (facts); the FPV app's video code | own |
| [x] | Mayhem parity: AFSK RX — DIGITAL mode AFSK in Ham Radio, presets Bell 202 (1200 Bd 1200/2200), Bell 103 originate / answer (300 Bd 1270/1070, 2225/2025), V.23 (1200 Bd 1300/2100) and its 75 Bd back channel (390/450); async serial 8N1, one-bit sliding DFTs at mark and space, the start edge times each character, a framing error drops it; the squelch opens on five letters or digits in a row that frame well and shows them. Verified: `test/afsk.test.ts` (every preset: clean text whole, and through noise 10 Hz off — 12 dB SNR in 3 kHz at 1200 Bd, 6 dB slower; noise alone prints nothing). Hardware: an APRS / Bell 202 signal (144.390 / 144.800 MHz NFM, preset BELL 202 shows the raw bytes) or a dial-up modem's audio played into AUDIO IN; Bell 103 from an acoustic coupler or a TTY. | Mayhem (own code, from the modem standards) | facts ✔ |
| [-] | Mayhem parity: Sigfox (`ui_sigfrx`) — nothing to port: Mayhem's Sigfox RX is a stub (its baseband `proc_sigfrx.cpp` `execute()` is empty; the UI only marks the strongest bin of 868.11 MHz ± 384 kHz). A real uplink decoder (DBPSK 100 bit/s ultra-narrowband, frame CRC-16; payloads are authenticated, not decodable beyond ID / sequence) needs the frame format: candidates are Sigfox's published radio specification and Florian Euchner's renard (licence not yet checked). Deferred until one is checked. | Mayhem | Mayhem GPL-3.0 ✔ (stub) |
| [ ] | Pagers: GSC — **blocked**: no published specification found. Patents (US 4,427,980 / 4,423,416 and others) give the outline: 300 / 600 bit/s NRZ, 28 comma bits, a preamble word sent 18 times, a start code, two-word addresses from a 100-word subset of the Golay (23,12) code, BCH (15,7) data blocks, an inverted preamble for batch mode. They do not give the address-to-codeword tables, so addresses cannot be read. The full description is Motorola's "A Guide to the Golay Sequential Code" (not found online). More on-site pagers: needs recordings | Motorola GSC guide (not found); patents | — |
| [x] | CubeSat telemetry: FUNcube (AO-73, EO-88 / Nayif-1, UKube-1, JY1Sat) — DIGITAL mode FUNCUBE in Ham Radio (USB). Our own DBPSK 1200 Bd modem: the carrier comes from the x² line, the 8 sample phases are detected differentially, and the distributed sync is searched. AO-40 FEC is ported from gr-satellites: the 80×65 deinterleaver, the K=7 Viterbi (0x4F / 0x6D inverted, terminated), the CCSDS descrambler, and 2 × RS(160,128) from the CCSDS RS(255,223) in conventional basis. FUNcube-1 / Nayif-1 real-time fields: sequence number, battery, solar current, RF temperature, eclipse / safe mode, fitter messages. Verified: `test/funcube.test.ts`. gr-satellites' AO-73 test frame decodes to its reference: the Viterbi output and the frame bytes. The RS repairs bursts. DBPSK audio decodes at 3 dB SNR in 2.4 kHz with the carrier found. Noise decodes nothing. Hardware: AO-73 on 145.935 MHz USB (or EO-88 145.940, JY1Sat 145.840) on a sunlit pass with a 2 m antenna; tune so the signal sits in the audio passband, retuning for Doppler every minute or two. | gr-satellites (ao40_fec_deframer, telemetry/funcube.py) | GPL-3.0-or-later ✔ (LICENSE; SPDX headers) |
| [x] | CubeSat telemetry: GMSK 9600 beacons — already upstream. The Satellites app's packet view has 40-odd 9600 / 4800 Bd satellites (`packet-sats.ts`, from SatNOGS), with SGP4 passes and Doppler tracking, decoded by `dsp/g3ruh.ts`. Fork part: AO-73's and JO-97's (JY1Sat) FUNcube telemetry beacons in the Satellites app now tune USB with Doppler, switch on the FUNCUBE decoder and list its frames under PACKETS HEARD (`SatService.digi`). Verified: Chromium; AO-73 → TELEMETRY BEACON shows the list and "decoded (FUNCUBE)"; JO-97 lists its 145.840 MHz beacon; no console errors. The decoder's tests are under FUNcube. Hardware: a sunlit AO-73 pass in the Satellites app with LISTEN · TRACK DOPPLER on. | upstream; gr-satellites | GPL-3.0 ✔ |
| [x] | GOES HRIT / EMWIN: new GOES HRIT app (BPSK 927 kbaud, K=7, NRZ-M, RS dual basis, CCSDS packets, LRIT files, Rice images, admin text, EMWIN ZIP); dish + LNA said in the UI (see the GOES HRIT note) | NOAA LRIT Mission Specific Data (in goestools' docs); CCSDS 121.0 (Rice), 101.0 (RS dual basis); goestools as the guide; upstream's LRPT Viterbi / RS / derandomiser reused | goestools BSD-2-Clause ✔ (LICENSE) · SatDump GPL-3.0 ✔ (not used) |
| [x] | Meteor HRPT: new Meteor HRPT app (PM 665.4 kbit/s Manchester, CADUs, MSU-MR six channels, RGB composites); dish / helix + LNA + HackRF said in the UI (see the Meteor HRPT note) | SatDump's Meteor-M pipeline, CADU deframer, MSU-MR reader and the instruments module's CADU slices | SatDump GPL-3.0 ✔ (LICENSE) |
| [x] | Broadcast: WWV / WWVH time code. DIGITAL mode WWV in Ham Radio switches to AM. The 100 Hz subcarrier is detected synchronously and each pulse's width measured: 170 ms = 0, 470 ms = 1, 770 ms = identifier. Pulses are put on a 1 s grid. A frame is read when there is a hole at second 0, an identifier every tenth second, the blank bits are zero and every field is in range. Output: date, day of year, UTC hour:minute at the frame's start, DST status (both bits), the leap-second warning, UT1 ± tenths. Verified: `test/wwv.test.ts`. Three minutes across midnight decode through noise as strong as the code. DST / leap / UT1 are read. Out-of-range fields, a missing identifier or a filled hole are refused. Noise and a keyed 100 Hz tone decode nothing. Hardware: WWV 10 MHz (or 5 / 15 MHz) AM on a HackRF with an HF wire; WWVH from the Pacific. WWVB (60 kHz) is below the HackRF's 1 MHz. | NIST SP 432 (1990) Appendix B | US Government work (public domain) ✔ |
| [x] | Broadcast: FM SCA subcarriers (67 / 92 kHz) — Audio app, WFM, SCA OFF / 67 kHz / 92 kHz: the subcarrier's audio replaces the main programme. Each discriminator sample at the wide stage is mixed down, box-averaged to ~125 kHz, filtered by a 95-tap windowed sinc (6.5 kHz) at every second sample, FM-demodulated and de-emphasised at 150 µs. Presence (shown beside the chips) is the band's power against a band 13 kHz above it. Verified: `test/sca.test.ts`. A composite with mono audio, pilot, an RDS-like signal and a 67 kHz SCA carrying 800 Hz is FM-modulated at 30 dB C/N and discriminated: the SCA audio is the 800 Hz tone with the main audio over 25 dB under it, and presence is over 15 dB. 92 kHz on that station, and 67 kHz on one without, read no subcarrier. Chromium: the chips toggle with no console errors. Hardware: a US station known to carry a 67 kHz SCA (reading services, some ethnic programming; lists at the FCC / fmscan.org), on a HackRF at 2+ Msps. | FCC 47 CFR 73.319 (facts) | own |
| [x] | Broadcast: DAB ensembles — new app DAB Radio (Band III 5A-13F, SCAN). Transmission mode I at 2.048 MS/s.
  - Null symbol by power. Fraction of a carrier from the guard intervals; whole carriers from the phase reference's carrier-to-carrier products. Timing from the impulse response; every offset taken out in time.
  - π/4 D-QPSK symbol against symbol, frequency de-interleaving.
  - FIC: depuncture (PI 16 × 21, PI 15 × 3, VT), full Viterbi (133/171/145/133), PRBS, FIB CRC.
  - FIGs 0/0, 0/1 (UEP table 8, EEP A/B), 0/2, 1/0, 1/1 → ensemble label and EId; each service's label, DAB / DAB+, bit rate, protection.

  Verified: `test/dab.test.ts`. The PRBS's first 16 bits are table 12; the frequency map is table 25 (both ends); the FIC code round-trips with 1 in 23 bits flipped. FIBs parse and a bad CRC is refused. Four frames of a synthetic ensemble decode with every FIB good, through a 6.3 kHz offset, an arbitrary delay and 10 dB SNR in int8. Noise yields nothing. Chromium: the app opens with 41 channels, no console errors. Not yet checked against an off-air recording. Hardware: any radio at 2.048 MS/s in Europe / UK / Australia: SCAN, or tap a local multiplex (e.g. UK 12B, 11D). | ETSI EN 300 401 V2.1.1 | spec (facts, tables) ✔ |
| [x] | Broadcast: DAB+ audio — tap a DAB+ service in DAB Radio.
  - The OFDM receiver gives all 72 MSC symbols. The service's sub-channel is cut from each CIF and time de-interleaved over 16 CIFs (table 21).
  - EEP-A / B depuncturing (tables 17-20), full Viterbi, PRBS.
  - Five logical frames make a super frame, found by RS (120, 110) per virtual row and the Fire code. Each AU's CRC is checked.
  - AUs go to WebCodecs (AudioSpecificConfig from the header: explicit SBR / PS, 960-sample frames), resampled to 48 kHz from 32, out as stereo.

  Verified: `test/dabplus.test.ts`. Every EEP profile's punctured length equals its sub-channel size. Super frames come back through byte errors (RS) from any frame offset. A 72 kbit/s 3-A sub-channel round-trips through coding and interleaving with 1 in 41 soft bits flipped. Ten OFDM frames at ~11 dB SNR deliver every AU (none bad). The ASC bytes for HE-AAC 48 kHz stereo / HE-AAC v2 / AAC-LC 32 kHz are checked. Chromium's WebCodecs accepts the configs; actual 960-sample AAC decoding is not checked here (no encoder for it), and Safari / Firefox may lack it. Classic DAB (MP2, UEP) is listed but not played. Hardware: a DAB+ multiplex in Europe / UK / Australia; tap a DAB+ service. | ETSI EN 300 401 V2.1.1; ETSI TS 102 563 V2.1.1; ISO/IEC 14496-3 (ASC syntax) | spec ✔ |
| [x] | Broadcast: classic DAB (MP2) audio — tap a DAB service. UEP sub-channels: table 15's 64 profiles (L1-L4, PI1-PI4, padding); EEP ones as DAB+. Logical frames → `Mp2Framer` (sync word and header length) → `Mp2Decoder` (a port of kjmp2 1.1: integer Layer II, MPEG-1 and MPEG-2 LSR) → 48 kHz stereo (resampled when 24 / 32 kHz). Verified: `test/mp2.test.ts`. An ffmpeg MP2 file of two sines made here (1 kHz left, 440 Hz right) decodes to those tones, each under the other by over 20 dB. Every UEP profile punctures to its table 8 size (all 64). 21 MP2 frames through a UEP 3 sub-channel with 1 in 37 soft bits flipped come back byte-exact after the interleaver delay. Hardware: a classic DAB service (most UK BBC national services are MP2 at 128 kbit/s). | kjmp2 1.1 (Martin J. Fiedler); ETSI EN 300 401 table 15 | zlib ✔ (kjmp2.c header) · spec ✔ |
| [x] | Broadcast: DRM robustness modes A / B — new app DRM (enter kHz).
  - 2.4 MS/s brought to 48 kHz complex at the reference frequency.
  - Guard-interval correlation gives the mode, timing and the fraction of a carrier. Time references (tables 53 / 54) give symbol 0 and the whole-carrier offset. Gain references (table 58 and the phase formula, tables 59 / 60, Z / W / Q) give the channel.
  - The 65 FAC cells (tables 62 / 63) → 4-QAM → bit de-interleave (t0 = 21) → depuncture 3/5 → Viterbi (133 / 171) → PRBS → CRC-8.
  - FAC fields: bandwidth, interleaver, MSC / SDC modes, service count; per service its ID, language, audio / data, programme type, CA.

  Verified: `test/drm.test.ts`. PRBS table 26; the interleaver is a permutation; the FAC code corrects errors and the CRC refuses a changed bit. The gain / frequency / time reference positions are checked. Synthetic frames in mode A and in mode B decode through 37 Hz offset, a delay and 12 dB SNR. The whole app path at 2.4 MS/s with the station 100 kHz off centre works. Noise gives no FAC. Chromium: the app opens, tunes, no console errors. Not checked against an off-air recording (the pilot phases are transcribed from the spec, and only a real signal confirms them). Hardware: a DRM shortwave broadcast (schedules on drmrx.org) on a HackRF with an HF antenna. | ETSI ES 201 980 V4.2.1 | spec ✔ |
| [ ] | Broadcast: DRM SDC (labels, time, alternative frequencies: 16-QAM multilevel coding) and audio (AAC: WebCodecs; xHE-AAC: no browser decoder), modes C / D / E | ETSI ES 201 980 | spec |
| [x] | Broadcast: AM HD Radio station information — new app AM HD Radio (enter kHz).
  - IQ at 64 × 46 511.7 S/s → a boxcar and a 192-tap filter → 46 511.7 Hz.
  - Acquisition: the carrier found by a long FFT and mixed out, then timing and the fraction of a subcarrier from the shaped cyclic prefix. The carrier then serves as each symbol's phase reference, and the lower sideband is folded onto the upper.
  - The reference subcarriers' 32-bit system control word: sync, parities, block count, service mode MA1 / MA3, PLI / HPPI / AABI / RDBI.
  - PIDS (subcarriers 27 / 53, 16-QAM scaled by the training rows) → de-interleave (10.3.2, figure 10-5) → K = 9 tail-biting Viterbi (561 / 753 / 711) → descramble → upstream's SIS parser and voter: call sign, long name, slogan, message, facility.

  Verified: `test/amhd.test.ts`. The E3 code corrects errors; PIDS interleaving round-trips; the control word carries its sync and block count. 16 MA1 blocks decode through 300 Hz offset (two subcarriers and a fraction), a delay and noise. The app path at 2.98 MS/s with the station 100 kHz off centre gives the call sign. Noise gives nothing. The receiver structure follows nrsc5's AM path; no off-air recording checked. Hardware: a US AM HD station (hdradio.com lists them) at night, on an RTL-SDR with direct sampling (HackRF only from 1000 kHz). | NRSC SY_IDD_1012s rev G; nrsc5 (acquire.c, sync.c, decode.c) | spec ✔ · nrsc5 GPL-3.0-or-later ✔ (LICENSE) |
| [ ] | Broadcast: AM HD Radio audio (P1 / P3: PU / PL / S / T interleavers, E1 / E2 codes, upstream's HDC decoder) | SY_IDD_1012s; nrsc5 | as above |
| [x] | Broadcast: ATSC 3.0 bootstrap — new app ATSC 3.0 (channels 2-36, SCAN; 6.144 MS/s, a HackRF).
  - Symbol 0 (CAB) is found by its C part's correlation with the end of A (followed to its peak, queued until its symbols arrive). It is identified by correlation with each version's ZC × PN sequence (roots 137 / 197, the 16 PN seeds of tables 6.1 / 6.6), which also gives timing. The fraction of a subcarrier comes from the aligned C / A.
  - Symbols 1-3 (BCA): each A part against its sequence gives the absolute cyclic shift. The differences are Gray-decoded to 8 bits (5.3.2), and the phase inversion marks the last symbol.
  - Fields (6.1.1.1 / 6.2.1.1): EA wake-up bits, min time to next frame (table 6.3), system bandwidth, post-bootstrap sample rate (16 or 10 + N × 0.384 MHz), preamble structure.

  Verified: `test/atsc3.test.ts`. Every 8-bit value round-trips through the cyclic shift coding, tolerating ±3 samples of error. Bootstraps of versions 0.0 and 1.0, built from the standard's formulas, are found among noise-like signal through 1.2 kHz offset at 3 dB SNR and their fields read exactly. Noise gives none. Chromium: the app opens, tunes, no console errors. The L1 basic / detail (A/322: LDPC, BCH) and everything after are not decoded. Hardware: a US NextGen TV station (most metro areas), HackRF at 6.144 MS/s. | ATSC A/321:2026-06 (supplied by the owner) | spec ✔ |
| [ ] | Broadcast: ATSC 3.0 L1 basic / detail (A/322: preamble OFDM, LDPC + BCH, the L1 fields: what PLPs carry what) | ATSC A/322 | spec |
| [–] | Wireless · Wi-Fi b/g beacons: 802.11b DSSS 1 / 2 Mbit/s (long and short preamble) beside the 802.11a/g OFDM receiver in the Wi-Fi app (see the Wi-Fi note) | IEEE 802.11-2020 cl. 15–17 **Removed in the upstream merge of 2026-11-29: upstream ships its own Wi-Fi app (networks, clients, Zigbee); the fork's Wi-Fi and Zigbee apps and their decoders removed at the owner's choice.** | written from the specification |
| [–] | Wireless · Zigbee / Thread: new Zigbee / Thread app, IEEE 802.15.4 O-QPSK on channels 11–26 (see the Zigbee note) | IEEE 802.15.4-2020 cl. 7, 12 **Removed in the upstream merge of 2026-11-29: upstream ships its own Wi-Fi app (networks, clients, Zigbee); the fork's Wi-Fi and Zigbee apps and their decoders removed at the owner's choice.** | written from the specification |
| [x] | Wireless · BT Classic LAP: new BT Classic app, the LAP of each piconet heard on one channel (see the BT Classic note) | Bluetooth Core Vol 2 Part B 6.3.3; libbtbb sync word generator | libbtbb GPL-2.0-or-later ✔ (file headers) |
| [x] | Wireless · Reticulum / RNode: in the LoRa app, verified announces (aspect, LXMF name) and packets to announced destinations (see the Reticulum note) | Reticulum manual (packet format, announces) | written from the manual (Reticulum is MIT) |
| [x] | Wireless · DECT RFPI only: new DECT app, base stations by their RFPI (Europe 0–9, US DECT 6.0 23–27), the B-field never read (see the DECT note) | ETSI EN 300 175-2 / -3; gr-dect2 for the R-CRC detail | gr-dect2 GPL-3.0 ✔ (file headers) |
| [x] | Wireless · GSM BCCH: new GSM Cells app, 2G base stations by BSIC, network, LAC and cell ID from the FCCH, SCH and System Information (see the GSM BCCH note) | 3GPP TS 45.002 / 45.003 / 44.018; gr-gsm, libosmocore for bit orders and the SCH field layout | gr-gsm GPL-3.0-or-later ✔ · libosmocore gsm0503_coding.c GPL-2.0+ ✔ (file headers; layouts only, no code) |
| [x] | Wireless · 5G NR SSB / MIB: new 5G NR Cells app, cells by PCI, beams (SSB index) and MIB from the SS/PBCH block; polar CA-SCL decoder (see the 5G NR note) | 3GPP TS 38.211 / 38.212 / 38.213 / 38.331 / 38.104; the polar reliability sequence via Sionna's polar_5G.csv; py3gpp's MATLAB known-answer BCH vector as a test | Sionna Apache-2.0 ✔ (a spec table) · py3gpp AGPL-3.0: used only to check output, no code taken |
| [x] | Wireless · 5G NR SIB1: READ SIB1 on a 5G NR cell: CORESET#0 / Type0-PDCCH, DCI 1_0 (SI-RNTI), PDSCH (LDPC base graph 2), SIB1 UPER → networks, TAC, NR cell identity (see the 5G NR SIB1 note) | 3GPP TS 38.211 / 212 / 213 / 214 / 331 (tables checked against ETSI TS 138 21x V15.3.0); base graph 2 via Sionna's 5G_bg2.csv | Sionna Apache-2.0 ✔ (a spec table) |
| [x] | Wireless: Wi-Fi HaLow (802.11ah) — written from IEEE Std 802.11-2024 clause 23 (S1G PHY) and 9.3.4.3 (S1G Beacon), supplied by the owner (IEEE GET Program); no third-party code (gr-wifi-halow has no LICENSE file; ns-3 is GPL-2.0-only) | IEEE 802.11-2024 cl. 23 | ✔ (own implementation) |
| [x] | Home area (Wichita, KS): POPULAR NEAR WICHITA first on Home, RARELY HEARD folded at the bottom, bar starter Ships → Satellites (`src/home-area.ts`, `ui/launcher.ts`) | own | n/a |
| [x] | US defaults and scan on open: DECT, GSM, HaLow, analog TV start on the US plan; Devices HOP, Bluetooth HOP, Jamming SCAN ALL, analog TV / DAB / ATSC 3.0 / FPV SCAN, Drones AUTO, HD AUTO, Prowl HUNT + sweep, ORBCOMM hunt start on | own | n/a |
| [x] | Satellites · UP NOW & NEXT: every live satellite above the horizon now, then the next to rise (above 15°, 3 h), from your fix or the home area; picks the highest one up until you pick by hand (`src/sat-sky.ts`) | own (uses upstream's SGP4 in `sat.ts`) | n/a |
| [x] | Antenna strip: under the top bar, the antenna for what is tuned (¼-wave length as cut, polarization), the open app's special needs (dish, patch, Yagi, V-dipole, circular), the radio's limits and bias tee; tap for how and why (`src/antenna.ts`) | own | n/a |
| [x] | Your antennas: the strip picks from the antennas you own (starts with the H4M Pro's silver and black whips, editable in the strip): a fixed antenna made for the band first, else a whip at ¼, ¾ or 5/4 wave with how far to pull it out in cm and inches | own | n/a |
| [x] | Main antenna: the Comet SMA-W100RX2 (receive-only telescopic, rated 25–1300 MHz, 21.6 cm collapsed / 100.2 cm out by the maker's sheet) is the default and ★ main antenna, picked first wherever it is rated and can be set to ¼, ¾ or 5/4 wave; a fixed antenna made for a narrower range (an ADS-B whip) still wins on its band; outside its rating the strip says to expect weaker signals. Saved lists get the Comet once. ★ in YOUR ANTENNAS moves the main flag. Verified: `test/antenna.test.ts`. Hardware: measure the Comet tip to connector base collapsed and extended and fix the numbers in YOUR ANTENNAS; open Ham on 146.52 (strip: 53 cm) and Flights (1090: ¾ wave = collapsed) | own | n/a |
| [x] | Antenna picture: the ANTENNA line has a small rod at the suggested length; opened, the whip is drawn to scale with the length in big type, how to set it by feel ("4 sections out, then not quite half of the 5th") and the seven marks printed on the Comet, lit, each a button that shows its length (`src/whip-chart.ts`, `src/ui/whip-picture.ts`). On a band the Comet has a mark for, the mark is the suggestion; elsewhere 2 cm of connector is added to the wave. It only receives: not suggested on the screens that work by transmitting (Transmit, Troll, and Antenna / Radar on a Pluto), and on Ham, JS8, Mesh and Satellites it comes with a note to change antennas first. Search, Looking Glass and a sweeping Spectrum go by the middle of the range. Other whips get a plain rod. Verified: `test/whip-chart.test.ts`; Chromium at 360, 390, 844×390 and 1440 px in the GLASS, GREEN, RED and DARK skins. Hardware: set the Comet to V-Air and to 2m/70cm by its own print, count the sections that are out and compare with the picture | own (figures: Comet's instruction sheet) | n/a |
| [x] | Start here: a beginner card at the top of Home (`src/ui/start-here.ts`): plug in and CONNECT (ticked when a radio is connected), put the antenna on (points at the ANTENNA line), then four apps that hear something almost anywhere indoors (FM radio, Flights, Devices, Utility Meters), each one tap away. GOT IT hides it; Settings → HOW IT WORKS → Start here SHOW brings it back (the footer link that was to do this is hidden on every layout, so it went). On a phone the card comes before the waterfall. Verified in Chromium at desktop and 390 px: the card shows, GOT IT hides it, SHOW brings it back at the top | own | n/a |
| [x] | Transmitting stops when you let go or leave (`src/learn/ptt-hold.ts`, `web/test/ptt-hold.test.ts`): PUSH TO TALK sends only if the button is still held once the microphone is open, and ends when the window loses focus or the app redraws; the press that only answers the browser's microphone question is not sent; leaving an app stops whatever it was sending and drops JS8 frames still queued; a HackRF send cancelled before it began never switches to transmit. Verified in Chromium with a stand-in HackRF: a hold sends and stops on release, 60 ms taps send nothing, a CW carrier stops on Home. Hardware, into a dummy load: quick taps and a hold on 2 m while a second receiver listens; a CW carrier, then Home | own | n/a |
| [x] | Ham Radio → DIGITAL tiles set the receiver up again (`digiRxMode` in `src/ui/digi-groups.ts`, `web/test/digi-groups.test.ts`): sideband for the fork's text, weak-signal and data modes, AM for WWV; lost in the December 8 merge. Bluetooth's LONG RANGE button is back (lost December 14). Both sit on lines of their own, and a test fails if a merge drops them. Hardware: PSK63 on 14.070 MHz; LONG RANGE with a Remote ID drone or a Bluetooth 5 long range beacon | own | n/a |
| [x] | Weather Balloons asks SondeHub with the position rounded to 0.1° (about 11 km), and the privacy page says how this copy differs from upstream's | own | n/a |
| [x] | The published site saves itself for use with no signal (`precache.json` in `web.yml`, as upstream's release.yml does), and `web/scripts/smoke.mjs` opens the built app in Chrome before every publish. Verified: the site opens with its server stopped; a build that throws at start fails the check | upstream / own | GPL-3.0 |
| [x] | Home: icons in the tile's own color (they were blue on blue), and search finds everyday words, singular or plural (key fob, walkie talkie, weather radio, drones; "planes" puts Flights first) | own | n/a |
| [x] | Controls lost in the December 8 merge, back (`src/ui/ham-panels.ts`, `web/test/ham-panels.test.ts`, which fails if a merge drops them again): WEFAX's stations and lines-a-minute buttons, HAMDRM's picture panel, the FST4 / FST4W / Q65 / JT65 options, and the Analyzer's EXPORT PROTOCOLS and IMPORT of that .json. A finished fax chart stays until CLEAR, another station or the next chart (noise used to wipe it). Checked in Chrome by playing made-up fax and HamDRM audio through AUDIO IN. Hardware: WEFAX from NMG 8503.9 kHz or NMC 8682 kHz on an HF antenna; HAMDRM on 14.233 MHz | own | n/a |
| [x] | CONNECT explains itself (`src/ui/connect-help.ts`, `web/test/connect-help.test.ts`): one short sentence on what went wrong and what to do, by the step that failed and the computer, until a radio connects or it is closed; also a PortaPack restarting and its second tap, a radio unplugged, stopped or not answering, and sound waiting for a click. The no-radio line is shorter with CONNECT its one bright button, Home names the connected radio, and open cards stop saying NO RADIO once one is there. How radios are claimed is unchanged. Checked in Chrome with stand-in USB radios. Hardware: an H4M in Mayhem mode in a browser that never saw it; pull the cable while listening | own | n/a |
| [x] | Band report on the band buttons (`src/band-report.ts`, `src/ui/band-shade.ts`, `web/test/band-report.test.ts`): Ham Radio's bands, FT8 / FT4 / WSPR / JT65, SSTV and WEFAX buttons, JS8's dials and Military's HFGCS frequencies are green, amber or red with Good, Fair or Poor, below 30 MHz only; the band plan says why. From NOAA's measured ionosphere (GloTEC) and absorption (D-RAP) maps, and a rule of thumb for daytime absorption. Checked against live NOAA data in Chrome, phone and Mac sizes, no radio. Hardware, not yet run: compare the words with what 80, 40, 20 and 10 m really sound like at noon and after dark | NOAA SWPC (public domain) | n/a |

## CardputerZero port (`cardputer/`)

Native C++ / LVGL app for the M5Stack CardputerZero, HackRF and RTL-SDR, in the order Wichita uses them.

| Done | Item | Reference | License |
|---|---|---|---|
| [x] | Scaffold from CardputerZero/Template; radios via dlopen (HackRF, RTL-SDR, recordings); receiver threads; miniaudio out; `.deb` + store manifest; CI | [CardputerZero/Template](https://github.com/CardputerZero/Template), libhackrf / librtlsdr (dlopen), miniaudio | MIT ✔, GPL-2.0-or-later ✔ (run-time load), public domain / MIT-0 ✔ |
| [x] | Audio (WFM / NFM / AM, seek, typed frequency), Spectrum (1.92 MHz waterfall) | own | n/a |
| [x] | Weather Radio: 7 NOAA channels watched at once, SAME decoder (port of `web/src/dsp/same.ts`), attention tone | own (upstream web code, GPL-3.0) | GPL-3.0 ✔ |
| [x] | Flights: ADS-B and Mode S on 1090 MHz (ports of `web/src/dsp/adsb.ts` and `modes.ts`; 2 Msps centred on 1090, its own rate) | own (upstream web code, GPL-3.0); Comm-B inference after [pyModeS](https://github.com/junzis/pyModeS) | GPL-3.0 ✔ |
| [ ] | Pagers: POCSAG / FLEX (port `pocsag.ts`, `flex.ts`, `pagerhunt.ts`) | own | |
| [ ] | Devices: 315 / 433 MHz OOK/FSK (port `web/src/dsp/r433/` with the US devices first) | own | |
| [ ] | Dispatch: P25 control channel (port `web/src/dsp/fleet/`); voice later | own | |

## Notes on upstream code already in the tree

Upstream's credits name two GPL-2.0 sources "after the frame layout" (fsync by Matthew Kaufman; YSFClients). Using a
documented frame layout is not copying code, but if this fork ever ports code from either, check the file headers
for "or later" first.

## Verification notes

- **Phase 0 · seed test** (`web/test/aprs.roundtrip.test.ts`): the Transmit app's AX.25 encoder → Bell 202 AFSK →
  FM (±3 kHz) → int8 IQ at 960 ksps → `AprsDecoder`. Proves: a clean packet decodes to the exact text; it still
  decodes with a 2 kHz carrier offset at 10 dB SNR; pure noise decodes nothing; a one-bit corruption is rejected by
  the FCS. Hardware: none needed for this item.
- **Phase 1 · test harness** (`web/test/lib/iq.ts`, `lib/ble.ts`, `harness.test.ts`, `btle.roundtrip.test.ts`):
  tone, FSK/GFSK (Gaussian BT), OOK from rtl_433-style pulse lists, M-PSK, AWGN at an SNR measured against the
  signal's own active power, and `.cs8` / `.cu8` / `.cs16` / WAV-IQ writers. The harness tests itself: tone energy at
  the right offset (and >40 dB down at its mirror), FSK symbol centres at ±deviation and GFSK never overshooting,
  OOK edges exact to the sample, QPSK phases exact, measured SNR within 0.2 dB, writer byte layouts. A BLE
  transmitter written from the Core Spec (whitening, CRC-24) round-trips through the existing `BtleDecoder` on
  channels 37/38/39, including at 15 dB SNR; wrong-channel whitening, a flipped bit and pure noise decode nothing.
  Hardware: none needed for this item.
- **Phase 1 · FileRadio** (`web/src/fileradio.ts`, `web/src/filesrc/`, `test/fileradio.test.ts`): a recording plays as a
  radio through the same `{type:'iq'}` worker path. Formats: `.cs8/.c8`, `.cu8`, `.cs16/.c16`, `.cf32/.cfile/.raw`
  (gqrx), WAV IQ (8/16-bit, float; SDR#/HDSDR `auxi` centre frequency), Mayhem `.C8/.C16` + `.TXT`, SigMF (ci8, cu8,
  ci16_le/be, cf32_le/be). Metadata order: SigMF meta, `.txt` sidecar, WAV header, file name (rtl_433, this app,
  gqrx, SDR#, HDSDR naming); asks for the rate if nothing gives it. 16-bit and float are scaled to ~16 counts RMS int8.
  Pacing 1×/2×/4×/8×/MAX with worker acks (`iqAck`, ≤3 buffers in flight). A digital LO honours any tune inside the
  recording's span, so apps that park their LO off the channel (Ham Map, Ships: +250 kHz) still decode.
  Tests prove: an APRS packet recorded in each of the six container types decodes when played; real-time playback
  of 0.5 s takes 0.43–0.9 s and 8× under 0.25 s; the digital LO makes a centre-recorded packet decode in Ham Map's
  +250 kHz setup, and without it nothing decodes. Browser check (headless Chromium, real worker, desktop and phone
  widths): OPEN REC → a 5 s `.c8` + `.txt` → all three packets in Ham Map's log, playback strip shown and removed.
  Hardware: none needed to play files. Real-recording check: record in Capture (HackRF or H4M in HackRF mode) on a
  busy channel, download the `.c8` + `.txt`, OPEN REC both in the matching app; the same packets should decode.
- **Phase 1 · SigMF in Capture** (`web/src/sigmf.ts`, `web/src/capture-sigmf.ts`, `test/sigmf.test.ts`): REC writes
  `<name>.sigmf-meta` (SigMF 1.0: ci8, sample rate, centre, ISO datetime, `core:hw` radio, `core:recorder`,
  `core:geolocation` when the page has a fix, gain/AGC/amp and app under a declared `madmobile` extension) beside
  upstream's `.c8` + `.txt`, without touching the worker's recorder. Each capture row gains a **SigMF** download: one
  `.sigmf` archive (ustar, assembled lazily so big captures are not copied); captures from before this rebuild their
  metadata from the `.txt`. OPEN REC reads `.sigmf` archives. Also fixed (upstream bug): REC recorded the channel
  (`state.freq`) as the centre; it now records the radio's LO (`spanCenter()`), so a capture made after sliding the
  channel inside the span replays at the right frequency.
  Tests prove: the metadata fields and GeoJSON order; GNU tar 1.35 lists the archive and extracts both files byte for
  byte; a `.sigmf` archive plays and decodes; upstream's real `IqRecorder` (against an in-memory OPFS) records IQ
  that plays back and decodes both as `.c8` + `.txt` and as `.sigmf`. Browser check (headless Chromium, real OPFS):
  OPEN REC a file in Capture, REC, SigMF download, OPEN REC that archive in Ham Map → all three packets decode.
  Not done here: validating against the official `sigmf` Python validator (installing it was blocked in this
  environment). To check locally: `pip install sigmf`, then
  `python -c "import sigmf; sigmf.sigmffile.fromfile('X.sigmf').validate()"`.
  Hardware: record 30 s of a busy channel in Capture with a HackRF (or H4M in HackRF mode), with location allowed;
  download SigMF; open it in inspectrum or `sigmf` tools: frequency, rate, time, hw and position should match.
- **Phase 1 · export bus, part A** (`web/src/export/`, `test/export.test.ts`): Settings → EXPORT (off by default):
  JSON-lines log with download, webhook (batched JSON POST, retry with backoff), WebSocket stream in one of JSONL,
  SBS, Beast, NMEA !AIVDM, TNC2, KISS or rtl_433 JSON. Events come from the worker's existing messages, plus three
  one-line raw-frame emits (ADS-B `modes`, AIS `aisRaw`, APRS `ax25`). Tests prove: NMEA checksums of published
  sentences (gpsd's AIVDM examples: *5C, *1C, *25); a published sentence → bytes → the real `AisDecoder` (MMSI
  477553000) → the identical sentence; long messages split ≤82 chars and reassemble; Beast framing and 0x1a escape;
  SBS 22-field lines and change-only updates; TNC2 incl. digipeater `*`; KISS escapes; rtl_433 time/field order;
  table rows reported only when they change; webhook batching and retry; WebSocket buffering until connected; an
  APRS packet decoded from IQ leaves as TNC2 text and a KISS frame. Browser check (Chromium): EXPORT on, settings
  survive reload, the APRS recording played in Ham Map → a local WebSocket server receives the three TNC2 lines, a
  local CORS webhook one POST of 9 events, and DOWNLOAD gives the same 9 as JSON lines.
  Beast timestamps were 0 here at first (no sample clock); Phase 4's MLAT item added them (see below).
- **Phase 1 · export bus, part B: MQTT** (`web/src/export/mqtt.ts`, `test/mqtt.test.ts`): MQTT 3.1.1 over WebSockets
  written from the OASIS spec (CONNECT with optional user/password, PUBLISH QoS 0, keep-alive PINGREQ, DISCONNECT;
  no client library added). Topics: `<prefix>/events/<kind>` (log lines under `events/line/<app>`), and each
  rtl_433-style device's latest fields at `<prefix>/devices/<model_channel_id>`. Optional Home Assistant discovery:
  one retained `homeassistant/<sensor|binary_sensor>/madmobile_<uid>_<field>/config` per field it understands
  (temperature °C/°F, humidity, pressure, wind, rain, light, UV, moisture; `battery_ok` as a battery binary sensor
  that is "on" when low), announced once per device per connection. Tests prove: the remaining-length boundaries
  from §2.2.3; CONNECT and PUBLISH bytes; CONNACK handled when split across WebSocket messages; a refused CONNACK
  reported and not retried; discovery topics, retain flags, templates and units for an Ambient F007TH report.
  Browser check (Chromium against a fake broker doing a real WebSocket handshake): the `mqtt` subprotocol is
  negotiated, CONNECT/CONNACK, keep-alive, and the APRS recording's events published under `madmobile/events/…`.
  Hardware/infra to test: Mosquitto with `listener 9001` + `protocol websockets`, Home Assistant's MQTT integration
  on the same broker, the Devices app on 433.92 MHz near a weather sensor: the sensor should appear in HA by itself.
- **Phase 1 · audio in** (`web/src/audiosrc/audio2iq.ts`, `web/src/audioradio.ts`, `test/audio2iq.test.ts`): AUDIO IN
  beside OPEN REC: a microphone / line-in / virtual cable (echo cancellation, noise suppression and AGC off) or an
  audio file (WAV, MP3, FLAC, OGG … decoded by the browser). The audio becomes a radio of kind `audio`: it is
  modulated onto IQ at the open app's channel the way that app's demodulator expects (USB/CW → upper sideband via a
  Hilbert filter, LSB, AM, NFM ±3 kHz, WFM ±75 kHz), re-aimed before every block, so every audio-domain decoder
  works with no decoder changes. Files play at 1×, 4× or MAX with the same worker acks as recordings; a mono WAV
  given to OPEN REC now says to use AUDIO IN. Tests prove: one second of audio is one second of IQ and 128-sample
  blocks join exactly; an APRS packet as audio decodes in the real decoder on-channel and at Ham Map's -250 kHz LO
  offset, and 25 dB quieter; USB/LSB put a tone on the right side with the mirror >30 dB down (measured ~78 dB);
  AM carries the tone on its envelope; RTTY audio → USB IQ → product detector → the real RTTY decoder reads the text.
  Browser checks (Chromium, real worker): APRS audio WAV via AUDIO FILE → all three packets in Ham Map; the same
  audio as a live microphone (Chromium's fake capture device) → all three; RTTY audio WAV in Ham Radio → DIGITAL →
  RTTY → the exact text, through the worker's own USB demodulator.
  Note: RttyDecoder's header comment says 2125/2295 Hz, but it listens for space at mark − shift (1955 Hz), i.e. mark
  is the higher tone, as on air in USB. Left as upstream wrote it.
  Hardware: (1) a handheld's speaker or a scanner's discriminator output into a line-in (or a USB sound card),
  Ham Map, AUDIO IN → that input, tuned to 144.39 MHz APRS on the handheld: packets should appear. (2) An HF rig's
  USB audio into the line-in, Ham Radio → DIGITAL → FT8 or RTTY with the rig on 14.074 / 14.080 MHz. Use headphones
  or MUTE with a microphone. Audio → IQ runs on the page at up to 2.4 Msps; on a slow phone pick a lower span.
- **Phase 1 · voice recording** (`web/src/voice/`, `test/voice.test.ts`): Settings → VOICE RECORDING (off by
  default). The speaker audio of the receiver apps (Dispatch, Repeaters, Prowl, CB, Ham Radio, Audio) is tapped
  after the decoder and before MUTE, cut into calls (starts on sound with 200 ms pre-roll; ends after 2 s quiet or
  at once when the talkgroup / unit / channel changes; blips under 0.5 s dropped; split at 10 min) and saved as
  16-bit mono WAV in the browser's private storage, named `YYYYMMDD_HHMMSS_<label>.wav` and tagged with RIFF INFO:
  INAM (e.g. "TG 1234 · unit 5678"), ICRD, ISFT, and ICMT holding JSON (app, talkgroup, group, unit, system, site,
  protocol, frequency, emergency; for Repeaters frequency, tone and callsign; start, end, seconds). Only what the
  app already plays is recorded, so encrypted calls (never voiced) are never recorded. Settings lists, downloads
  and deletes them. Tests prove: two transmissions 3 s apart → two calls of the right length; a gap under the hang
  time stays one call; a talkgroup change splits at once; blips dropped; flush and long-call splitting; WAV format,
  INFO tags and samples round-trip. Browser check (Chromium): AUDIO IN fed a two-burst WAV into the Audio app →
  two WAVs in OPFS, ~2.5 s each, tagged with app, frequency and mode, listed in Settings.
  Hardware: Dispatch on a P25 or DMR system near you (HackRF / H4M in HackRF mode, a 700/800 MHz or UHF antenna)
  with VOICE RECORDING on: each call should become its own WAV named with its talkgroup and unit; open one in an
  audio player and check the tags (title, comment).
- **Phase 6 · EDACS decoder** (`web/src/dsp/fleet/edacs.ts`, `test/edacs.test.ts`): standard and networked control
  channel, receive only. Sync 0x555557125555, two 40-bit messages × 3 copies (middle inverted), soft-voted, then a
  BCH(40,28) check built from its definition (GF(64) on x^6+x+1, g = m1·m3). Messages per TSB-69.3: group voice
  assignment (analog / ProVoice, emergency, message vs transmission trunking), channel updates, individual and
  interconnect calls, data calls, login, status / ack, system-assigned ID, unkey / drop, adjacent site, site ID,
  system all-call; LCNs 26+ reported as queued / busy / denied; optional ESK mask. ProVoice is identified, never
  voiced. Receiver: 9600 bd (wideband) or 4800 bd (narrowband), either polarity. Tests prove: g(x) equals the
  textbook BCH(63,51) generator (octal 12471) and divides x^63+1; every 1-4 bit error is detected; the vote fixes
  an error in any one copy and two bad copies fail; every layout parses; frames decode from FSK at 18 dB SNR in
  both polarities at 9600 and 4800 bd; noise finds nothing. Not yet verified on a real EDACS capture: the bit order
  of the check (data high, parity low) follows DSD-FME's working decoder. Still to do: wiring into Dispatch (it
  needs a 25 kHz channel for 9600 bd, wider than Dispatch's 24 kHz / 5.5 kHz channels, and a per-system LCN →
  frequency plan, which EDACS does not broadcast). EA (extended addressing) is not implemented.
- **Phase 6 · plug-in hook + EDACS in Dispatch** (`dsp/fleet/plugins.ts`, `edacs-plugin.ts`, `trunk-ui.ts`,
  `test/edacs.dispatch.test.ts`): a small control-channel plug-in interface in Dispatch (agreed 2026-11-26), so EDACS,
  MPT1327 and LTR live in their own files. Every Dispatch channel runs each plug-in's receiver (EDACS on its own
  25 kHz / 48 kS/s down-converter); a carrier becomes the protocol's control channel after 3 good frames; events
  become systems, sites, calls, units and log rows through Dispatch's own paths; analog calls are followed and voiced
  by its FM voice path. ProVoice calls are granted with a codec nothing decodes (`provoice`): listed ("identified,
  not voiced"), never followed or voiced. Settings → TRUNKING PLANS: one site per line, frequencies in LCN order; a
  plan is used only once the site's control channel is heard where the plan puts the LCN its Site ID announces.
  Also fixed: a recording that cannot follow an app's tune now tells the worker its real centre, so decoders that
  name absolute frequencies (Dispatch) are right while Dispatch scans its own bands.
  Tests prove (Dispatch's real engine on synthetic IQ, simulated time): the control channel is found and classed;
  the site is identified; the typed plan is proved; an analog group call lands on LCN 3 = 852.0125 MHz with FM voice,
  a ProVoice call on LCN 2 with the `provoice` codec; the unit is known. Browser check (Chromium): plan typed in
  Settings, the recording played in Dispatch → "EDACS · SITE 21", TG 1234 (unit 4242, 852.0125 MHz, LCN 3), TG 777
  "ProVoice digital voice: identified, not voiced". Limitation: while a recording plays, Dispatch's dial and waterfall
  labels still show the band it is scanning, not the recording's; the decoded frequencies are right.
  Hardware: an EDACS site near you (RadioReference lists the frequencies in LCN order): put them in Settings →
  TRUNKING PLANS, open Dispatch with a HackRF (or H4M in HackRF mode) and an 800 MHz antenna. The control channel
  should become "EDACS · SITE n", calls should appear with talkgroup, LID and frequency, analog calls should be heard,
  ProVoice ones listed only.
- **Phase 6 · MPT1327** (`dsp/fleet/mpt1327.ts`, `mpt1327-plugin.ts`, `test/mpt1327*.test.ts`): 1200 bit/s FFSK
  (1200 Hz = 1, 1800 Hz = 0) on the channel's own 24 kS/s baseband: sliding single-bin DFTs at both tones over one
  bit, a bit clock on their difference, REVS+SYNC (0xC4D7; French 0xB433) in either polarity, the 64-bit address
  codeword checked (15-bit check from its generator with the last bit inverted, even parity; one bit corrected), and
  the system identity from the CCSC ahead of the sync, believed once seen twice running (its own check is not in the
  reference). Messages: GTC (calls; data calls logged, not voiced), ALOHA family, ACK, AHOY, MAINT, CLEAR, MOVE,
  BCAST. Channel plans gain a linear form for band plans: `MPT1327 <name>: ch0=<MHz> step=<kHz>`, proved by the
  control channel sitting on the grid. Tests prove: the derived check table equals SDRTrunk's published entries;
  parity and single-error correction; message layouts; slots decode from FM at 15 and 9 dB SNR in either slicer
  polarity with the CCSC identity; noise finds nothing; Dispatch's real engine finds and classes the control
  channel, reads SYS 2A5B, proves the linear plan and lists a GTC on channel 52 = 169.6375 MHz with FM voice.
  Browser check (Chromium): the same as a recording in Dispatch with the plan typed in Settings. Found and fixed on
  the way: MOVE's channel field overlaps IDENT1, so no identity is read from a MOVE; a system announced once could be
  lost before Dispatch accepted the carrier, so the identity is now sent with every codeword that carries it.
  Not confirmed on air: the CCSC layout (SYS in bits 2-16, REVS + SYNC as its last 32 bits) follows SDRTrunk's framing;
  group vs individual addresses are not told apart (the fleet plan decides), so calls are shown by IDENT.
  Hardware: an MPT1327 system (taxi, utility or public-transport fleets in Europe / Asia / Australia; VHF or UHF): put
  its band plan in Settings → TRUNKING PLANS, open Dispatch with a HackRF (or H4M in HackRF mode). The control channel
  should become "MPT1327 · SYS xxxx", calls should list with IDENT and frequency, analog voice should be heard.
- **Phase 6 · LTR / LTR Passport** (`dsp/fleet/ltr.ts`, `ltr-plugin.ts`, `test/ltr*.test.ts`): no control channel; every
  repeater sends 300 bit/s sub-audible NRZ data under its own voice. Receiver on the channel's 24 kS/s baseband: FM
  discriminator averaged to ~2400 S/s, two bit-long moving averages (matched filter; first null at 300 Hz keeps voice
  out), sliced at the middle of the recent highs and lows (absorbs the carrier's frequency offset), a bit clock on the
  crossings, sync 101011000 in either polarity, then the 40-bit LTR word and the 68-bit Passport word behind it checked.
  The checks are built from their generators: LTR = a 6-bit shift register (feedback from its top two stages) + even
  parity; Passport = CRC-7 x^7+x^3+1 + even parity. No correction (7-8 check bits leave none to spare). One plug-in
  serves both: each busy repeater becomes a site, learns its own LCN as the channel its calls name most (go-to words for
  other repeaters do not move it), a call on its own LCN is placed on the carrier itself (plan or not) and its FM voice
  followed there. LTR Standard sends no system identity, so the proved plan names the system (else the frequency);
  Passport's site number does. Groups are A-HH-GGG, listed as A·100000 + HH·1000 + GGG (0-03-045 → 3045); LTR Standard
  sends no unit IDs. Dispatch change (FORK): a plug-in call with FM voice turns the voice on at grant time even when its
  channel is already open (it is, for LTR); a system event may carry `planned` and `site`.
  Tests prove: both derived tables equal SDRTrunk's published ones; word layouts and kinds; a flipped bit fails;
  LTR words decode under a 2.5 kHz voice tone at 10 dB, with a 1.8 kHz carrier offset, in either polarity (at most the
  first two words of a keyup go to settling); Passport words decode; noise and voice alone decode nothing; the plug-in
  learns its LCN, treats repeats as updates and ends the right call; Dispatch's real engine classes a busy repeater,
  proves the plan by its LCN, lists the call on 461.0375 MHz and follows over a second of its voice; without a plan the
  call still sits on the repeater. Browser check (Chromium): a recording in Dispatch plays "LTR · Shop net", TG 3045,
  REPEATER 3, 461.0375 MHz with voice.
  Not confirmed on air: that a busy repeater names itself most often (the LTR scheme says so); Passport's channel-number
  to frequency rule (its band field is logged, not used: a plan gives the frequencies); idle repeaters send nothing, so
  only repeaters that carry a call while Dispatch is looking are found.
  Hardware: an LTR or Passport system (business / utility trunking, often 450-470 MHz or 800/900 MHz) with an RTL-SDR or
  HackRF. Put the site's repeaters in Settings → TRUNKING PLANS in LCN order (`LTR <name>: <MHz> <MHz> …`, RadioReference
  lists them), open Dispatch. As repeaters key up, each should show as "REPEATER n" under "LTR · <name>", calls should list
  by group with their frequency, and the voice should be heard.
- **Phase 6 · DMR Tier III vendors** (`dsp/fleet/csbk-vendor.ts`, `test/dmr-vendor.test.ts`): the CSBKs of Motorola
  Connect Plus (feature set 0x06) and Hytera (0x68) parsed into the kinds Dispatch already acts on, so no new call logic:
  CON+ VOICE CHANNEL USER is a grant (logical slot → LCN and slot as SDRTrunk reads it: LSN = field - 1, LCN =
  (LSN-1)/2+1, slot = (LSN-1) mod 2), which lists the call and lets Dispatch learn the granted repeater's carrier from the
  voice header that follows; TALKGROUP AFFILIATION puts the radio in the group; REGISTRATION, DATA CHANNEL GRANT and
  TERMINATE touch the unit; NEIGHBOR REPORT lists site numbers. Hytera ALOHA (the ETSI layout) and ANNOUNCEMENT carry the
  system identity code; the XPT PREAMBLE names caller, group or radio and the free repeater; XPT SITE STATE gives the free
  repeater and the repeater states. The system is labelled CONNECT PLUS / HYTERA XPT. Upstream touch points (FORK): one
  line in `csbk.ts` hands those feature sets to the new module and a `trunk` field on `Csbk`; in `fleet.ts` the vendor
  trunk is taken onto the system, two new kinds handled (affiliation, XPT preamble) and the system label extended.
  Hytera group/unit voice LCs (FLCO 0/3 under 0x68) were already read upstream.
  Tests prove: CRC'd blocks of each kind parse to the right fields; other feature sets are left alone; Dispatch's real
  engine, fed a Connect Plus control channel (4FSK) and a second repeater sending the granted call's voice headers on
  TS2, classes the control channel, labels the system CONNECT PLUS · COLOR CODE 1 and lists TG 4321 from 1234567 on the
  repeater's frequency, TS2. Browser check (Chromium): the same from a recording, the affiliation counted as a unit.
  Not done (new row above): the short LC in the CACH, which carries Connect Plus's network and site (so a Connect Plus
  system is keyed by its color code for now) and XPT's free repeater; Hytera's full-LC XPT channel grant. Not confirmed
  on air: SDRTrunk's LSN offset (it says it was found on air); which XPT repeater numbers are which frequencies (calls
  are still placed by the voice LC heard on each repeater, as upstream did).
  Hardware: a Connect Plus or Hytera XPT site (business / utility DMR, often UHF 450-470 MHz) with an RTL-SDR or HackRF,
  Dispatch on the band. A Connect Plus control channel should be labelled CONNECT PLUS · COLOR CODE n, grants should list
  with talkgroup and source, and after a few calls each LCN should show its repeater's frequency; Hytera XPT repeaters
  should be labelled HYTERA XPT with preamble callers listed as units.
- **Phase 6 · DMR short LC** (`dsp/fleet/slc.ts`, tests in `test/dmr-vendor.test.ts`): the 24-bit CACH at the head of
  every base-station burst: TACT checked by its Hamming(7,4) (Hytera XPT's flipped access-type bit accepted), the four
  17-bit fragments put together by their LCSS (first, continuation, continuation, last; a single fragment carries no
  check and is not read), de-interleaved (17 mod 67), each Hamming(17,12) row corrected (the code built from its
  generator x^5+x^2+1), the column-parity row checked (one column off = a bad parity bit), then the CRC-8
  (x^8+x^2+x+1). Read: Connect Plus control / traffic channel (network, site), Hytera XPT channel (free repeater,
  priority call), control / traffic system parameters, Capacity Plus rest channel; anything else is logged.
  On a carrier already classed DMR: Connect Plus puts its network on the system (label CONNECT PLUS NETWORK n) and its
  site on the site row (site n); XPT marks the system HYTERA XPT. Upstream touch points (FORK): `rx.ts` DmrFramer gains
  `onCach` (one line where each burst is emitted); `fleet.ts` wires it in `open()`, a FORK block reads it, and the DMR
  site label prefers the short LC's site.
  Tests prove: the derived Hamming table equals SDRTrunk's; round trip; one bad bit in any fragment corrected (rows and
  parity row); a burst of bad bits rejected, not miscorrected; a missing fragment yields nothing and the next whole
  message still decodes; XPT with the scrambled TACT; Dispatch's real engine labels a Connect Plus control channel
  CONNECT PLUS NETWORK 5, site 12. Browser check (Chromium): the system and call card read CONNECT PLUS NETWORK 5.
  Seen on the way (upstream, not changed): a traffic repeater's voice header heard before Dispatch has mapped its
  logical channel makes a short-lived call with no system beside the granted one.
  Hardware: as for Connect Plus / XPT above. A Connect Plus control channel should become CONNECT PLUS NETWORK n with its
  site number; the log should show SHORT LC rows on Connect Plus and XPT repeaters.
- **Phase 6 · two-tone paging named** (`dsp/twotone.ts`, `test/twotone.test.ts`): upstream's analog reader
  (`hamid/analog.ts`) already found a page (tone A ≥ 350 ms then tone B ≥ 600 ms) and printed its two frequencies. Now
  each page is matched (within 1.2 %) against the Motorola Quick Call II reed table (80 tones, groups 1-6, 10, 11) and
  GE Type 99 (groups A-C), and named the way a dispatch card reads: reed codes (114/127), the 3-digit cap code where
  Motorola's general encoding plan gives one (groups 1-5), and the call kind from the timing (individual A 1 s + B 3 s,
  tone only, battery save). A single tone held 6 s or more on a reed is the Quick Call II group call. GE Type 99 vs a
  Quick Call II page in the range where both tables have tones close together: GE's timing (A 1 s + B 1.5 s) decides.
  Upstream touch points (FORK, `hamid/analog.ts`): the import, `TwoTone.id`, the id filled where a page is found, the
  long-tone group call after it, and the summary line. Shown wherever upstream shows analog signaling: Ham Radio's
  identity panel (any frequency the radio tunes, so a fire / EMS paging channel works) and Ham Plus.
  Tables: Midian Electronics' chart; its Quick Call II table equals the PGHscanner (qsl.net/k3fs) one except reed 109
  (313.0 vs 313.8 Hz): both are matched. Tests prove: every cap code of the plan (11 × 100, same-tone pairs aside) comes
  back from its own tones 0.8 % off; reed codes; call kinds by timing; reed 109 either way; off-table tones give
  nothing; the group call; GE codes; GE vs QC-II by timing; end to end through upstream's analog reader on synthetic
  squelched audio: an individual page reads "2-tone page … Motorola QC-II individual call cap code 347 (reeds
  114/127)", an 8 s tone the group call, a GE page its code, and speech nothing.
  Not done: GE Star (a digital ANI with no published description found; new row). No browser check (the text is an
  existing line in an existing panel).
  Hardware: a fire / EMS dispatch channel that pages by two-tone (often VHF high band 150-160 MHz) with an RTL-SDR or
  HackRF in Ham Radio, tuned to it in FM. A page should list as "2-tone page A and B Hz, Motorola QC-II individual call
  cap code nnn (reeds xxx/yyy)"; compare with the department's tone-out list (RadioReference often has it).
- **Phase 6 · alias import** (`src/aliases.ts`, `src/aliases-ui.ts`, `test/aliases.test.ts`): Settings → ALIASES imports
  talkgroup and unit names: RadioReference talkgroup CSV (read by its header: Decimal, Alpha Tag or Description, Mode E
  noted as encrypted, Tag, Category; quoted commas; LTR A-HH-GGG ids), OP25 tag files (id, tab, name; the import says
  whether the file is talkgroups or radio IDs), SDRTrunk playlist XML (alias name, talkgroup / radio ids and ranges,
  protocol mapped, LTR ids converted to Dispatch's A·100000 + HH·1000 + GGG). Each list applies to every system or to
  one protocol (a scoped list wins); several lists, each removable; kept in localStorage. Dispatch shows the name on
  the on-air card and call rows ("TG 4321 · FD Main"), the talkgroup tile (name, then TG number), grant rows, the
  talkgroup and unit detail cards, and in voice recordings' labels. Upstream touch points (FORK, `main.ts`): imports,
  the Settings section and its jump entry, `dispatchWho` and a `flAlias` helper, the tile, grant row, the two detail
  heads and the voice label.
  Tests prove: each format parses (made-up names in each layout), bad lines are counted and skipped, ids in decimal,
  hex and A-HH-GGG, scoping (a P25 list over an ALL list; other protocols fall back; unit vs talkgroup kept apart).
  Browser check (Chromium): a RadioReference CSV scoped to DMR and an OP25 radio-ID file imported in Settings; the
  Connect Plus recording in Dispatch shows "TG 4321 · FD Main" on the call card and "FD Main" on its tile.
  Hardware: none needed; with any system Dispatch hears, import its RadioReference talkgroup CSV (Database → the
  system → talkgroups → download), scoped to its protocol, and the talkgroups should read by name.
- **Phase 6 · Hytera XPT channel grant** (`parseXptGrant` in `dsp/fleet/csbk-vendor.ts`, tests in
  `test/dmr-vendor.test.ts`): the full LC with opcode 9 under Hytera's feature set (repeater 4 bits, talkgroup, caller),
  checked by the LC's Reed-Solomon(12,9), which upstream's `parseLc` dropped (it reads opcodes 0 and 3 only). Logged
  always; on a carrier already in a DMR system it marks the system HYTERA XPT, lists a grant with the repeater number as
  its logical channel, and lets Dispatch learn that repeater's carrier from the voice header that follows there (as for
  DMR logical channels). The grant does not carry a time slot: it is listed on the slot it was heard on and matched to
  a voice header on either. Upstream touch points (FORK, `fleet.ts`): an import, one line after `parseLc` in
  `dmrBurst`, and `xptGrant` in a FORK block.
  Tests prove: fields; a corrupted LC fails its check; a plain Hytera group voice LC is not taken for a grant;
  Dispatch's real engine, with repeater A sending an XPT site state and grants to repeater 2 and repeater 2 carrying
  TG 601's voice headers, maps repeater 2 to its carrier and lists TG 601 from 1201 in the HYTERA XPT system.
  Not confirmed on air: the time slot of the call a grant sends to (taken from the burst it came in); an XPT repeater
  whose carrier sent no CSBK has no system yet, so its grants are only logged.
  Hardware: as for Hytera XPT above; after a few calls the system's logical channels should list repeater numbers with
  their frequencies.
- **Phase 6 · GE Star: blocked on license** (searched 2026-11-26). What is public: vendor sheets (Midian CAD-400 /
  CAD-MF, Cimarron CIM-1000 / CIM-2200, C Plus I) give the physical layer only: PSK at 400 bit/s on a 1600 Hz (±1.5 %)
  carrier, unit IDs of 11 to 14 bits (to 16383), about 320 ms per ANI. No sync word, field layout or check is published.
  The only source with the frame is Matthew Kaufman's STAR library, licensed GPL-2.0-only, which rule 4 excludes (and
  writing a decoder from it would be a port, not an implementation from a spec). Not implemented. Ways forward: the
  author offers other license terms (matthew@eeph.com); or a published spec / a redistributable recording with known IDs
  to work the layout out from.
- **Phase 1 · Analyzer protocol library** (`src/dsp/analyzer/library.ts`, `test/analyzer-library.test.ts`): upstream
  shared protocols only inside a session file (binary, with every captured burst). Now the PROTOCOLS panel has EXPORT
  PROTOCOLS: a small JSON file (format `mad-mobile.analyzer-protocols`, version 1) of the saved protocols alone; IMPORT
  reads it back (also a bare array, or any JSON with a `protocols` array). Imported files are untrusted: every protocol is
  checked field by field (sync bits, modulation, coding, symbol time, up to 64 fields with known kinds and ordered
  bounds, the checksum's kind and numbers) and rebuilt from checked values only; malformed ones are skipped and counted.
  Merge: an identical protocol is skipped, a taken name gets "(2)". Upstream touch points (FORK, `analyzer-ui.ts`): the
  import, `.json` on the file input, one line in the IMPORT handler, the EXPORT PROTOCOLS button and its case, and
  `exportLibrary` / `importLibrary` in a FORK block.
  Tests prove: round trip; bare-array and session-JSON forms; eleven kinds of malformed entry skipped; extra keys
  (`__proto__`, handlers) dropped without polluting objects; merge counts and renaming; an imported protocol recognizes
  a frame with its sync word and not one of another modulation. Browser check (Chromium): IMPORT in the Analyzer saves
  two protocols to IndexedDB, reports one unreadable, an HTML-laden name stays text, no page errors.
  Hardware: none needed. Save a protocol from a remote in the Analyzer, EXPORT PROTOCOLS, clear the browser's data (or
  use another browser), IMPORT the file: the remote's next press should be recognized by name.
- **Phase 2 · NOAA 15/18/19 retired** (`sat.ts`, `main.ts`, `test/sat-retired.test.ts`): upstream already called them
  retired in their notes. They are still in orbit, so CelesTrak still gives their TLEs and the app listed passes as for
  a working satellite. Now `SatDef.retired` holds NOAA OSPO's decommissioning dates (NOAA-18 6 Jun 2025, NOAA-19 13 Aug
  2025, NOAA-15 19 Aug 2025); their tiles are dimmed and read RETIRED (the date on hover), and choosing one says
  "Decommissioned … · no longer transmitting · tuned so you can confirm the silence" with no pass list. They stay in the
  list and still tune 137.62 / 137.9125 / 137.10 MHz. Upstream touch points (FORK): `sat.ts` (the field, `retiredText`,
  the three dates), `main.ts` (import, tile, the info panel's early return). Tests prove the dates and that Meteor and
  the amateur satellites are not marked. Browser check (Chromium): the NOAA 19 tile is dimmed with RETIRED, the panel
  shows the message and no passes, Meteor M2-3 is unchanged, no page errors.
- **Phase 2 · full Mode-S** (`src/dsp/modes.ts`, `test/modes.test.ts`): upstream read DF17/18 with an exact CRC only.
  Now every downlink format, short (56-bit) frames included: DF17/18 with one-bit repair, two-bit repair for an aircraft
  already heard; DF11 all-call with the interrogator code (II / SI) in its parity, one-bit repair when that code is 0
  and the address is known; DF0/4/5/16/20/21 by address / parity (the syndrome is the address), taken only for an
  aircraft heard in the last minute. Fields: altitude (25 ft, and the Gillham 100 ft code), squawk, flight status
  (alert, SPI, on the ground), and the DF20/21 Comm-B register inferred among BDS 1,0 / 2,0 / 4,0 / 5,0 / 6,0 from fixed
  bits, status bits and ranges, named only when exactly one fits (pyModeS's approach). An aircraft never heard on ADS-B
  is marked Mode-S only; with no ADS-B, BDS 5,0's track and ground speed stand in. The CRC (generator 0x1FFF409), the
  syndrome tables and the Gillham code are built here. Flights' aircraft card gains SQUAWK (7500 / 7600 / 7700 named,
  changed, IDENT, on the ground), SELECTED ALT (with QNH) and AIR DATA (heading, IAS, TAS, Mach, roll), and says
  "Mode-S only" where a position would be. Raw frames of every format go to the export bus (Beast takes 7 and 14 bytes).
  Upstream touch points (FORK, `adsb.ts`): the import, the `Aircraft` fields, the frame loop (short frames, the checks),
  the log line's per-DF counts, `es` on ADS-B, the merge of the new fields, `modeSApply` in a FORK block,
  `CRC_TABLE` exported (its `checksum()` replaced by modes.ts); `main.ts`: the card's three rows and its position text.
  Tests prove: the derived syndromes equal upstream's per-bit table; a public DF17 frame (KLM1023, 4840D6) is clean;
  every one-bit error (bits 5-111) repaired back to the frame; a two-bit error repaired only for a known address; DF11
  with interrogator codes 0-127 and rejected otherwise; address / parity gated on a known address; 25 ft altitude; every
  Gillham 100 ft step from -1000 to 62 700 ft decoded by exactly one code; squawks; each Comm-B register and an empty one;
  end to end through upstream's decoder on 2 Msps pulse-position IQ (callsign, DF4 altitude, DF5 7700, DF20 BDS 4,0,
  a Mode-S only aircraft from DF11 + DF5); noise makes no aircraft. Browser check (Chromium): a recording in Flights
  shows both aircraft and the card rows (7700 · EMERGENCY, 36 000 ft · QNH 1013.2, HDG 90° · IAS 250 kt · M0.60,
  "Mode-S only" for the other), no page errors.
  Not done: Comm-B registers beyond the five (BDS 1,7 capability, 3,0 ACAS, 4,4/4,5 meteo); BDS 5,0 vs 6,0 ambiguity is
  left unnamed rather than settled against ADS-B as pyModeS can.
  Hardware: Flights at 1090 MHz with an RTL-SDR or HackRF (2 Msps), near an airport with Mode-S radar coverage: the log's
  "by DF" counts should show 4, 5, 11, 20 and 21 as well as 17; aircraft cards should gain squawks, and under en-route
  radar (EHS airspace, e.g. most of Europe) selected altitude and air data.
- **Phase 2 · Mode A/C replies** (`src/dsp/modeac.ts`, `test/modeac.test.ts`): written from ICAO Annex 10 Vol IV (pulse
  positions; dump1090-fa's mode_ac.c, GPL-2.0-or-later, was the reference named here and not needed). On the same 2 Msps
  magnitudes Flights already has: F1, 13 slots on a 1.45 µs grid and F2 at 20.3 µs, each slot read at its own time (the
  larger of the two samples around it), set when over half the framing pulses; F1 and F2 at least 12 dB over the mean
  and within 6 dB of each other, the X slot empty, nothing just before F1, SPI read. Spans read as Mode-S are skipped.
  A code becomes a track after three replies within 10 s and drops after a minute of silence. Each code is read both
  ways (squawk; Mode C Gillham altitude when D1 is clear) and tied to a Mode-S aircraft reporting that squawk or an
  altitude within 200 ft. Flights' header counts MODE A/C and a caption under the list shows the codes no Mode-S
  aircraft accounts for ("1200 (or … ft) ×12") and how many were matched. Upstream touch points (FORK): `adsb.ts` (import,
  detector and tracks, the Mode-S spans, the scan after the frame loop, the `modeac` message in `publish` and `clear`),
  `main.ts` (the message, the header count, the caption element and its text, CLEAR).
  Tests prove: squawk reading; every 100 ft step -1000..62 700 ft is exactly one Mode C code, D1 set is no altitude;
  32 replies of 8 codes at offsets of 0, ¼, ½ and ¾ sample with noise all decoded, SPI included; X set rejected; 0.1 s
  of noise gives nothing; tracks need three replies, associate by squawk and by altitude, expire; end to end through
  the ADS-B decoder among Mode-S frames (7700 tied to the aircraft squawking it, 1200 on its own). Browser check
  (Chromium): a recording with both shows "2 MODE A/C", both matched (7700 → KLM1023, 1200 → the Mode-S only aircraft).
  Not confirmed on air: real replies' pulse shapes at 2 Msps (0.45 µs pulses are under one sample; a receiver's filter
  spreads them, which the "larger of two samples" read allows for); garbling from overlapping replies is not resolved.
  Hardware: Flights at 1090 MHz, 2 Msps, within reach of an SSR radar (most airports): MODE A/C should appear in the
  header; general-aviation squawks such as 1200 / 7000 / 2000 with no Mode-S aircraft should be listed on their own.
- **Phase 2 · BLE: AUTO, extended advertising, PHY** (AUTO was dropped at the upstream merge of 2026-11-29: upstream's HOP
  does the same, with per-channel tags and a SHOW filter; LONG RANGE stops HOP) (`src/dsp/ble-ext.ts`, `test/ble-ext.test.ts`): written from
  Bluetooth Core 5.x Vol 6 (no code used). AUTO steps the receiver through channels 37 → 38 → 39, 1.5 s each, until a
  channel is picked or the app is left. The receiver reads BLE 5's full 8-bit length and accepts ADV_EXT_IND (type 7,
  1-255 bytes; legacy PDUs stay 6-37), its buffer grown to 260 bytes. The Common Extended Advertising header is read:
  AdvMode, AdvA, TargetA, CTEInfo, ADI (set and data IDs), AuxPtr (secondary channel, clock accuracy, offset in µs, the
  PHY the data goes on), SyncInfo, TX power, then any AD data. The packet log gives it a line; a device card keys it by
  AdvA (or "ANON SET n") and shows an Extended advertising row; every packet carries the PHY it was heard on (1M on the
  primary channels) into the card and the export bus. Upstream touch points (FORK): `btle.ts` (import, PDU names,
  buffer, length rule, the ADV_EXT_IND report, `phy` on `ble`), `ble.ts` (import, PDU names, `BleAdv.phy/ext`,
  `parseAdv`'s `phy` and type 7, the AD loop moved into `readAd`, the card rows), `main.ts` (AUTO chip on both control
  rows, `setBtleAuto`, `phy` passed), `export/event.ts` (`phy` in `ble.adv`).
  Tests prove: every header field (2M and Coded AuxPtr, 30 and 300 µs units, anonymous); a header claiming too much is
  refused; ADV_EXT_IND through the GFSK receiver, and one of 83 bytes (past the old 48); the device record (AdvA,
  anonymous set, AD name, PHY); legacy PDUs unchanged and over-long legacy ones still refused. Browser check (Chromium):
  AUTO steps 38 → 39 → 37 → 38, picking 39 stops it, no page errors.
  Not done: the auxiliary packets (AUX_ADV_IND on data channels 0-36, often on 2M) are not followed; LE Coded PHY (own
  row).
  Hardware: Bluetooth app with a HackRF (2 Msps), AUTO on, near phones and BLE 5 devices (recent phones, Find My / Find
  Hub trackers, smart watches): ADV_EXT_IND lines should appear with their set and aux channel, and device cards gain an
  Extended advertising row.
- **Phase 2 · tracker alert: owner state** (`src/ble-dult.ts`, `test/ble-dult.test.ts`): upstream already alerted on a
  tracker heard for 20 minutes or after you moved 500 m with it, for every tracker kind, so a friend's AirTag travelling
  with its owner raised the same alarm as one following you. The IETF DULT draft (draft-ietf-dult-accessory-protocol-01)
  has the accessory say whether it is with its owner. Now each tracker's own word is read: DULT service data 0xFCB2
  (Network ID, then the near-owner bit, LSB); Find My's payload length (the long, full-key payload when away from its
  owner); Find Hub's frame 0x41 (unwanted-tracking protection on). A tracker that says it is near its owner never alerts;
  one that says it is separated alerts with "· SEPARATED FROM ITS OWNER"; one that says nothing (Tile, SmartTag) is judged
  by time and distance as before. DULT-only accessories are a new tracker kind, and every tracker card gains an Owner
  row. A separated DULT accessory keeps one address for 24 hours (15 minutes near its owner), so the per-address record
  holds for a whole encounter. Upstream touch points (FORK, `ble.ts`): the import, the `dult` kind (union, label,
  tracker kinds, classify), `BleDevice.owner`, the state taken in `add`, `trackerAlert`'s two rules, the Owner row.
  Tests prove: each state reading; with its owner (Find My short, DULT bit 1) no alert after 40 min and 2 km; separated
  Find My after 25 min and separated DULT after 1 km alert with the suffix; Tile alerts at 25 min and not at 10; the DULT
  kind, owner and card row.
  Not done: the draft's platform detection guidance is still a TODO in it, so the time / distance thresholds stay
  upstream's (20 min, 500 m); trackers that rotate addresses near their owner are not linked across addresses (not
  needed: those do not alert).
  Hardware: Bluetooth app (AUTO on) while carrying, or travelling near, an AirTag: with its owner's phone nearby its card
  should read "with its owner … not following you" and stay quiet; one left separated from its owner for a while
  should read "separated" and alert after 20 minutes or 500 m.
- **Phase 3 · Remote ID over Bluetooth** (`src/dsp/remoteid.ts`, `test/remoteid.test.ts`): ASTM F3411 / ASD-STAN EN
  4709-002 messages, the layouts as opendroneid-core-c (Apache-2.0) encodes them, written from those definitions. The
  Bluetooth app reads service data 0xFFFA (application code 0x0D, counter, one 25-byte message, or a Message Pack):
  Basic ID (ID type, UA type, UAS ID), Location (status, direction, horizontal speed with its multiplier, vertical speed,
  latitude / longitude, pressure and geodetic altitude, height and its reference, accuracies, time past the hour),
  Authentication (noted), Self-ID, System (operator position and how it is known, area, EU category and class,
  operator altitude), Operator ID; values the standard marks unknown are left out. Bluetooth 4 sends one message per
  advertisement, so each drone's card puts its messages together. Drones are their own kind ("Drone (Remote ID)", not a
  tracker); a map appears over the cards once a drone has a position: the drone (pointing its way, with its height),
  its operator, and a line between them. Upstream touch points (FORK): `ble.ts` (import, the `drone` kind and label,
  classify, `BleDevice.rid`, the messages read in `add`, the card rows), `main.ts` (the map element, the map, the drone
  and operator markers and lines in `refreshBle`).
  Tests prove: each message read back (both speed ranges, the heading past 180°, altitudes, accuracies, time, EU class);
  unknown values left out; a bad pack and a foreign application code read nothing; a Message Pack; four advertisements
  make one drone card with every field; a Remote ID advertisement through the BLE receiver over GFSK. Browser check
  (Chromium): a recording in the Bluetooth app gives the drone card, the map with the drone and its operator joined by
  a line, no page errors.
  Not done (rows above): Bluetooth 5 long range (the drone's AUX packets on LE Coded), Wi-Fi beacon / NAN.
  Hardware: Bluetooth app with a HackRF, AUTO on, near a drone that broadcasts Remote ID (most DJI and other drones sold
  since 2023 in the US and EU broadcast it over Bluetooth 4 and Wi-Fi): a "Drone (Remote ID)" card with its serial number
  and position, and the map with the drone and its pilot.
- **Phase 3 · DJI DroneID** (`src/dsp/droneid.ts`, `src/dsp/lte-turbo.ts`, `test/droneid.test.ts`): a new Drones app
  (HackRF, 2.4 GHz, 15.36 MS/s; APP_NEEDS keeps it off an RTL-SDR). The burst structure and frame layout after
  proto17/dji_droneid (MIT): nine OFDM symbols on a 1024-point FFT, 600 carriers around DC, CPs 80 / 72 / … / 80,
  Zadoff-Chu symbols 4 and 6 (roots 600, 147), symbol 1 the bare scrambler, six data symbols of QPSK scrambled by the
  LTE Gold sequence (c_init 0x12345678), an LTE turbo code (K = 1408) rate-matched to 7200 bits, CRC-24A, and the frame
  (serial, drone / pilot / home positions in radians × 1e7, height, altitude, velocities, yaw, app time, product type,
  UUID, CRC-16). Written here: the LTE turbo code from TS 36.212 (QPP interleaver, encoder with trellis termination,
  sub-block interleaving and circular-buffer rate matching, max-log-MAP decoder, 8 iterations; the K = 1408 QPP row
  f1 = 43, f2 = 88 checked against turbofec), the Gold sequence from TS 36.211, and the receiver: a 3 dB energy trigger
  on 256-sample blocks, timing by FFT correlation with symbol 4, the frequency offset from all nine cyclic prefixes
  plus a whole-carrier search on symbol 4, the channel from both Zadoff-Chu symbols (smoothed over 9 carriers,
  interpolated across the burst), channel-weighted soft QPSK, descrambling, de-matching, decoding, CRC-24A. The app:
  the four known channels and AUTO (1.5 s each), one card per serial number (drone, pilot and home positions, height,
  altitude, velocities, yaw as sent, sequence, the measured frequency offset, the frame CRC), and a map with the drone,
  its pilot (joined by a line) and its home point. Upstream touch points (FORK): `main.ts` (AppId, APPS, open, render,
  worker messages, EMPTY, CLEAR, the import, the Drones view in a FORK block), `radio.ts` (APP_NEEDS),
  `dsp.worker.ts` (import, processor, makeProcessor).
  Tests prove: CRC-24A's catalogue check value 0xCDE703; QPP(1408) a permutation with its first values; turbo +
  rate matching round trip clean and at -1 dB; the frame CRC equals the reference's table (entries 1, 128, 255) and
  initial value; the frame layout round trips; whole bursts decode at 25, 15, 8, 4 and 1 dB with frequency offsets of
  0 to 40 kHz and fractional timing, the offset measured within 500 Hz; noise gives no bursts; a burst at -9 dB is seen
  but gives no frame; the processor warns at the wrong rate. Browser check (Chromium): a recording in Drones gives
  "1 DRONE · 3 FRAMES DECODED · 3 BURSTS SEEN", the card, and the map with drone, pilot and home, no page errors.
  Not confirmed on air: no real DroneID recording was available (the reference does not publish its own, as it holds a
  location); field units for height, altitude, velocity and yaw are not given by the reference, so they are shown as
  sent; newer DJI models encrypt DroneID, and 5.8 GHz is not scanned (new row).
  Hardware: Drones with a HackRF and a 2.4 GHz antenna near a DJI drone that sends DroneID in the clear (Mini 2,
  Mavic Air 2 / 2S and others of that age): bursts should be counted within seconds; with AUTO on, frames should decode
  and the card and map show the drone, its pilot and its home point. Check the drone's position against the pilot app.
- **Phase 3 · analog FPV video** (`src/dsp/fpv.ts`, `test/fpv.test.ts`): a new FPV app (HackRF, 5.8 GHz, 20 MS/s). The
  48 channels of bands A, B, E, F / IRC, R raceband and L lowband (published tables). On a channel: the FM
  discriminator, smoothed over 0.2 µs (video is under 5 MHz); video is told by its line rate, the discriminator
  correlating with itself 16 lines later (NTSC 63.556 µs and PAL 64 µs lines are 7 µs apart over 16, so the standards
  are told apart) well above lags that are no whole line, and with itself one line later (which a tone whose period
  happens to fit does not); the sync polarity from the averaged line's 4.7 µs extreme; the picture cut at each sync's
  leading edge and sampled across the 52.6 µs active line, black at blanking, white at the brightest. The processor
  looks at 20 ms of the channel about every 250 ms (dropping 50 ms after a retune) and sends the picture when watching.
  The app: SCAN steps through all 48 channels (350 ms each) and turns the ones with video gold with their standard; a
  tap watches one, in black and white on a canvas, with the standard, how clearly, the FM swing and the power.
  Upstream touch points (FORK): `main.ts` (AppId, APPS, open, render, worker messages, EMPTY, CLEAR, the import, the FPV
  view in a FORK block), `radio.ts` (APP_NEEDS), `dsp.worker.ts` (import, processor, makeProcessor, `fpvTune`).
  Tests prove: the channel table; NTSC and PAL found and named in either polarity, 300 kHz off centre, at 30, 15 and
  10 dB; the picture's eight bars rising black to white; noise, a 7 kHz FM tone and DJI DroneID OFDM are not video; the
  processor's looks carry the channel and pictures come only when watching. Browser check (Chromium): a PAL recording
  on R1 shows "PAL video · 98 %", R1 gold, and the bars on the canvas (23 … 255), no page errors.
  Not done: colour (the chroma subcarrier is ignored: black and white only); one field per look, not a moving picture;
  digital FPV is the next row.
  Hardware: FPV with a HackRF and a 5.8 GHz antenna near a powered analog FPV transmitter (a quad's VTX, or a goggle
  test pattern): SCAN should turn its channel gold with NTSC or PAL; tap it for the picture. Compare the channel with the
  VTX's band and channel setting.
- **Phase 3 · control links and digital video, by how they look** (`src/dsp/linkprint.ts`, `lookForOfdm` in
  `src/dsp/fpv.ts`, `test/linkprint.test.ts`): nothing is decoded. A short-time spectrum (256 points) finds LoRa packets:
  one tone sweeping linearly, frame after frame, its width the bandwidth and its least-squares slope per run
  (bandwidth² / 2^SF) the spreading factor; a burst counts only when 70 % of its steps follow that slope or wrap, so
  wideband bursts do not pass. Packets of one bandwidth and SF are one link, named after three packets, with its channels
  and the shortest common gap between packets. A link is called "consistent with ExpressLRS" only where its published
  air parameters fit (ExpressLRS GPL-3.0, its air-rate and FHSS tables): 812.5 kHz SF5-8 on the 2.4 GHz grid of 80 channels
  from 2400.4 MHz, or 500 kHz SF5-9 on the FCC915 / EU868 / AU915 grids, the rate from the intervals that SF uses.
  The Drones app runs it on its 2.4 GHz span and shows CONTROL LINKS. Digital video: when an FPV channel is not analog
  video, the FFT autocorrelation over 2^16 samples finds OFDM's cyclic-prefix lag (the useful symbol time, so the carrier
  spacing) and the spectrum its occupied width; the channel turns gold as DIG with those numbers. Upstream touch points
  (FORK): `main.ts` (the `loraBurst` message, the link tracker and CONTROL LINKS line in the Drones view, CLEAR, the FPV
  digital text and DIG chips), the Drones processor in `dsp/droneid.ts` runs the fingerprinter.
  Tests prove: ExpressLRS 2.4 GHz at SF5 / 500 Hz, SF6 / 250 Hz and SF7 / 150 Hz named with their rates; ExpressLRS
  FCC915 at SF7 / 100 Hz; a LoRa link off every grid found but not named; noise, DroneID OFDM bursts and analog FM video
  give no LoRa packets; OFDM with DJI's numerology measured as 15 kHz carriers, 66.7 µs symbols, about 9 MHz; noise is
  not OFDM. Browser check (Chromium): an ExpressLRS-like recording in Drones shows "consistent with ExpressLRS 2.4 GHz ·
  SF6 · 812.5 kHz · 250 Hz"; an OFDM recording on R1 in FPV shows "digital (OFDM) · 11.9 MHz wide · 19.53 kHz carriers ·
  51.2 µs symbols" and R1 DIG; no page errors.
  Not done (new row): naming DJI O3/O4, Walksnail or HDZero, or TBS Crossfire: none publish their air parameters and no
  redistributable recordings were found, so a name would be a guess. FLRC-mode ExpressLRS is not detected.
  Hardware: Drones with a HackRF near a powered ExpressLRS 2.4 GHz receiver and its transmitter (bound, sticks live):
  CONTROL LINKS should name ExpressLRS with the packet rate set in its Lua menu; FPV near a digital FPV system: its
  channel should show DIG with its width and carrier spacing (worth noting down per system for a future fingerprint).
- **HFDL** (`dsp/hfdl/`, `hfdl-ui.ts`, `test/hfdl.test.ts`): bursts at all eight rates (300/600/1200/1800 bps, single
  and double slot) built by the test transmitter round-trip through noise, a frequency error and an unknown phase and
  timing; 300 bps decodes at 3 dB SNR. The same bursts, written to a CF32 file, were decoded by dumphfdl 1.7 built from
  source (all eight rates; squitter, ACARS with good CRC through libacars, performance report, logon), so the scrambler,
  interleaver, code, constellations and sequences match the real thing, not only this decoder. The decoder takes every
  published HFDL frequency in a 2 MS/s span (15 at 8.9 MHz) after one shared band stage; a burst heard on two channels
  is kept once. Browser check: a 2 MS/s recording played through OPEN REC in real time gave both aircraft cards (one
  with its position on the map from a performance report) and both ground stations. Not yet tested against a real
  off-air recording (none redistributable found).
  Hardware: HackRF (or an RTL-SDR in direct sampling / V4) with an outdoor wire, Flight Msgs → HFDL HF, band 8.9 by
  night or 13 / 17 / 21 by day: squitters from ground stations within a few minutes, then aircraft ACARS; compare a few
  messages with dumphfdl on the same recording (Capture it, then run dumphfdl over the .cs8).
- **ADS-C / ARINC 622** (`dsp/arinc622.ts`, hook in `acars-insight.ts`, `test/arinc622.test.ts`): the envelope (ground
  address, IMI, registration, hex payload, CRC-16) and every ADS-C tag libacars reads, downlink and uplink. Messages
  built here were decoded by libacars 2.2 itself (built from source); the tests hold the values it printed (position to
  1e-6°, altitude, time past the hour, track, speeds, flight ID, contract number and reporting interval, meteo, airframe
  ID) and libacars found every CRC good. In Flight Msgs an ADS-C report is kind ADS-C, its position goes on the map and
  its altitude, speed and track on the card (checked in Chromium). CPDLC is only named (connect request, confirm,
  disconnect, message): its body is ASN.1 PER and is the next row.
  Hardware: ADS-C is mostly oceanic and polar, so HFDL (Flight Msgs → HFDL HF) is where to hear it; also VDL2 near
  airports with FANS-equipped long-haul traffic. Look for cards with an ADS-C chip and compare with dumphfdl / dumpvdl2
  on the same recording.
- **CPDLC (FANS-1/A)** (`dsp/cpdlc/`, `scripts/fans/`, `test/cpdlc.test.ts`): the message set's unaligned-PER schema
  (213 types, 183 uplink and 129 downlink elements) was read out of libacars' asn1c tables by a C program that walks the
  descriptors (so constraints, alphabets and CHOICE order are asn1c's own), with libacars' element phrases, labels and
  units; `fans.ts` is generated and `scripts/fans/README.md` says how to regenerate it. A decoder (and a test encoder)
  follow asn1c 0.9.28's PER rules. Messages encoded here were decoded by libacars 2.2 itself to the same values
  (header, timestamp, flight levels, QNH altitude, lat/lon, fix, free text); the tests hold those texts and values.
  In Flight Msgs a CPDLC message is kind CPDLC and its summary is the clearance or request in words (checked in
  Chromium). Not done: positions inside CPDLC position reports are not put on the map.
  Hardware: as for ADS-C (HFDL over oceans, VDL2 near busy long-haul airports): CPDLC cards should read like
  "CPDLC message from NYCODYA #12: CLIMB TO AND MAINTAIN FL360"; compare with dumphfdl / dumpvdl2.
- **Iridium** (`dsp/iridium/`, new app, `test/iridium.test.ts`, `test/fixtures/iridium-prbs15-1622M-2000k.cs8`): bursts
  found in a short-time spectrum across the span and demodulated as gr-iridium does (squared-preamble CFO, RRC 0.4, sync
  word correlation, PLL, unique word, DQPSK). On gr-iridium's own test recording (22 ms cut from test-data/prbs15, GPL)
  the bits match its README's RAW line exactly. Frames built here were read by iridium-toolkit's parser and reassembler
  to the same values (IRA satellite/beam/position/pages, IBC Iridium time in era 3, IDA fragments and CRC, SBD → ACARS
  "N512UA H1 5 HELLO IRIDIUM"); the tests hold them. In Chromium a 2 MS/s recording played in real time gave both
  satellites on the map, the broadcast time and the ACARS line. Load: 5% of a core at 2 MS/s, ~26% at 10 MS/s on noise
  (more with many bursts). Not read on purpose: voice, IP and pager messages (counted only); TMSIs in ring alerts
  (counted only). Not done: Iridium NEXT's new frame formats; ACARS from Iridium is not fed to Flight Msgs yet.
  Hardware: an L-band patch or an active GPS antenna outside with a clear sky (LNA helps); RTL-SDR or HackRF on "Ring
  alerts · 2 MS/s": satellites with positions within a minute; HackRF on "Whole band · 10 MS/s": broadcasts with
  Iridium time and, near aircraft routes, ACARS. Compare with gr-iridium + iridium-toolkit on a Capture of the same span.
- **Navaids** (`dsp/navaid.ts`, new app, `test/navaid.test.ts`): VOR radial from the 30 Hz variable AM against the 30 Hz
  reference FM on 9960 Hz (as Mayhem's proc_vor_rx), within 1° at every bearing tested and through noise; ILS 90/150 Hz
  depths into DDM and SDM (to 0.002); Morse idents on 1020 Hz (VOR, localizer, glide path) and DME ground-beacon pulse
  pairs (X 12 µs, Y 30 µs), their rate and the 1350 pair/s ident; the localizer ↔ glide path ↔ DME channel pairings
  (all 40 ILS pairs as the FAA/RadioReference table lists them). End to end: a VOR at 113.90 (bearing 211°, ident SFO)
  and a DME beacon (ident ABC) through noise; noise gives no bearing and no ident. In Chromium a VOR recording read
  "RADIAL 211° · ident SFO"; a localizer reading showed DDM, fly right and the paired glide path / DME buttons. Not done:
  DME range (it needs an interrogation, i.e. a transmitter); no check against a real off-air recording yet.
  Hardware: any radio here (RTL-SDR included) with a short antenna near an airport: tune the nearest VOR (its chart
  frequency): the radial should match where you are from the station on a map, and the ident its three letters; a
  localizer at an airport with instrument approaches (and its paired glide path) for DDM; its paired DME for pulse pairs.
- **Inmarsat AERO / STD-C**: covered by upstream's Satcom app (merged with 0.9.76): EGC from the Inmarsat-C NCS and Aero
  P-channel ACARS at 600/1200 bps. Nothing duplicated here. The fork's ARINC 622 reader applies to its ACARS lines
  ("SAT"), so ADS-C and CPDLC over Inmarsat read in words in Flight Msgs (test: arinc622.test.ts, "over Inmarsat too").
  Left as a new row: the 10.5 kbps OQPSK P-channel and the T/R bursts, which upstream does not read.
- **FLARM / OGN → ADS-L** (`dsp/adsl/`, new app "Gliders", `test/adsl.test.ts`): ADS-L written from EASA's ADS-L 4
  SRD-860 Issue 2 (the spec says it "is open to any interested party for implementation"). Both M-band channels
  (868.2 and 868.4 MHz) from one 2 MS/s span at 868.3: each mixed down, low-passed to ~4 samples a chip, FM
  discriminator, Manchester bits as second chip minus first (a carrier offset cancels), the sync word 0x72 0x4B
  searched at every sample, length byte, CRC-24, XXTEA (key 0, 6 rounds) undone; Traffic and Status payloads read
  field for field. Tests: the spec's bit-packing example and every exponential-encoding table row (altitude, ground
  speed, vertical rate); the CRC-24 checks a real ADS-B frame's parity (8D4840D6…576098, so it is the Mode-S code the
  spec names); XXTEA matches the standard zero-key test vector; Traffic/Status built and read back; end to end, three
  packets on both channels (two overlapping in time, one with a 12 kHz crystal error) through noise; a damaged packet,
  a reserved key and noise give nothing; an OGN tracker's sync is counted. Sensitivity on synthetic packets: 39/40 at
  0 dB SNR across the 2 MHz span (about 9 dB in the channel), 19/40 at −3 dB. In Chromium a 2 MS/s recording played
  through OPEN REC gave both aircraft on the map, the emergency pulsing, and the status ("also FLARM, ADS-B · Mode S")
  on the card. Not read: FLARM's own protocol (closed and obfuscated; decrypting it may be unlawful in the EU), OGN
  tracker packets (their LDPC code and whitening are unpublished; the firmware has no license), FEC (Reed-Solomon)
  packets and the O-band (869.525 MHz, PilotAware-compatible LDR and the HDR uplinks), and the secure signature
  (not checked). Note: the spec's XXTEA table says num_data_words 6, but its own text and packet layout give 5 (the
  20-byte ADS-L data of a Traffic packet, length 0x18); 5 is used. Not yet checked against a real off-air recording.
  Hardware (Europe): any radio here, 868 MHz antenna outside, near a gliding site on a soaring day; open Gliders: aircraft
  with newer FLARMs, OGN trackers or SkyEcho-type devices appear on the map within seconds. Compare positions with
  glidernet.org's live map (OGN ground stations receive ADS-L too).
- **MLAT feeder** (`dsp/adsb.ts` FORK edits, `export/event.ts`, `export/sinks.ts`, `test/mlat.test.ts`): every Mode-S
  frame now leaves the ADS-B decoder with its time in 12 MHz ticks counted from the radio's samples (the first preamble
  pulse; 6 ticks a sample at 2 MS/s, as dump1090's free-running counter) and dump1090's signal byte (√power · 255).
  The export bus puts both in `adsb.frame` events (`data.ts`, `data.sig`) and in the Beast output (it was 0 before).
  Samples the radio reports lost (DeliveryMeter gaps) move the clock on by the estimated count, and the held-back
  samples are dropped; a restart starts it at 0 (mlat-server resynchronizes a receiver whose clock jumps). Tests:
  frames at known samples across four buffers (one straddling an edge) come out exactly 6 ticks a sample apart; a gap
  of 12 345 samples shows up as 74 070 ticks; reset starts again at 0; the Beast bytes carry the ticks, the signal and
  the 0x1a escape inside a timestamp. Limits: at 2 MS/s a frame's time is to the sample (0.5 µs, ~150 m), coarser than
  readsb's 2.4 MS/s phase-corrected times, so expect MLAT positions within a few hundred meters at best; a gap's size
  is estimated from the wall clock, so after a USB stall the server has to resync (seconds). Not tried here: a real
  mlat-client session (no network to an MLAT server from this environment).
  Hardware: RTL-SDR or HackRF on ADS-B at 2 MS/s with a 1090 MHz antenna; Settings → EXPORT → WebSocket, format Beast,
  `ws://localhost:30005`; on the computer: `websockify 30005 localhost:30004`, `readsb --net-only --net-bi-port 30004
  --net-bo-port 30005`, then `mlat-client --input-type dump1090 --input-connect localhost:30005 --lat … --lon … --alt …
  --user … --server <an MLAT server you are allowed to feed>`. mlat-client should report "clock: dump1090" and, after a
  few minutes with aircraft around, synchronized peers. tar1090 on readsb shows the frames meanwhile.
- **Inmarsat Aero 10.5 kbps P-channel** (`dsp/aero105/`, Satcom FORK edits in `dsp/lband/satcom.ts` and main.ts,
  `test/aero105.test.ts`): after JAERO (MIT). OQPSK at 5250 symbols a second a rail (RRC roll-off 1): the carrier from
  the pair of lines the squared signal puts 5250 Hz either side of twice the carrier (±25 kHz search), then a Gardner
  clock on half-symbol strobes and a Costas loop. Frames of 5250 bits: header, 178 dummy bits, 4992 coded bits through
  a 64 × 78 interleaver, the UW 0xE15AE893 on both rails (each rail's polarity found from it); the K = 7 code runs on
  across frames, so each frame is decoded with the end of the one before and the start of the one after (half a
  second of latency); 15-bit scrambler; 26 signal units of 12 bytes with CRC-16/X-25; JAERO's ISU/SSU reassembly and
  ACARS check (odd parity), then upstream's `acarsLine`, so the lines read as upstream's 600/1200 ones ("SAT …") and go
  to Flight Msgs. Tests: the SU CRC's check value (0x906E); frames → bits → message through every rail polarity and a
  bit shift; OQPSK IQ end to end with a 3.2 kHz carrier error at Eb/N0 ≈ 9 dB; and a real recording: 5.6 s of JAERO's
  10.5k sample (fixture, 179 KB, 16 kS/s) gives 6+ frames with every signal unit's CRC good and three uplinks: a CPDLC
  message from Shanwick (PIKCPYA) to PH-BQI that the fork's FANS decoder reads as "THIS IS AN AUTOMATED MESSAGE TO
  CONFIRM CPDLC CONTACT WITH SHANWICK CENTER", the Frankfurt ATIS to A6-EDY, and an ADS-C periodic contract request
  to N914BA (every 832 s, with flight ID, predicted route, earth reference and meteo data). Over the whole 4-minute
  sample (not committed): 2496 signal units in 50 s, none bad; about 60× faster than real time at 48 kS/s. In
  Chromium the same signal played at 2 MS/s through OPEN REC: Satcom AERO 10.5K locked (+0.26 kHz), 468 signal units,
  GES 144, the ATIS and ADS-C lines in its log. Not done: the T/R bursts aircraft send back (new row); C-channel voice
  (never: voice).
  Hardware: an L-band patch and LNA (as for upstream's Satcom), HackRF or RTL-SDR at 2 MS/s; Satcom → AERO 10.5K; tap a
  ~10 kHz-wide carrier around 1545–1555 MHz (the 10.5k ones are the widest Aero carriers); "LOCKED" within a second or
  two and signal units counting; messages within minutes on a busy one (Atlantic/Indian Ocean satellites at peak hours).
- **Inmarsat Aero 10.5k R/T bursts** (`dsp/aero105/burst.ts`, `test/aero105.test.ts`): after JAERO (MIT). In AERO 10.5K
  a burst receiver runs beside the P-channel one, so an R/T carrier tapped on the waterfall is read too. A burst is
  found by its power (2.5× the floor for 12 symbols; it ends at 30% of its own level), its carrier from the strongest
  line in its unmodulated opening (128 symbols, then a 128-symbol timing tone), then the matched filter, Gardner and
  Costas, the UW (each rail's polarity), and a 64-row block of 5 + 3k columns: de-interleaved, Viterbi from state 0,
  descrambled; the column count is the one where every CRC checks (R: 17 bytes + CRC; T: a 6-byte header and k + 1
  units). R-channel user data (up to three 11-byte units by sequence indicator) and T-channel 0x71/0xC0 units are put
  back together into ACARS downlinks: "SAT … ↓ reg  label  blk  ack  #MSN FLIGHT" + text, so Flight Msgs reads them.
  Tests: T and R packets built and read back (the right column count found), R units reassembled into a message, a
  signalling R unit counted and not read, one coded bit in eight wrong mended, one in three not; and real bursts:
  JAERO's 10.5k burst sample (34 s) gives 9 bursts, all 9 read (CRCs good); two of them (43 KB fixture at 16 kS/s):
  D-AIHV (LH424) sending ADS-C to Gander, a waypoint change at 51.00°N 30.01°W, FL360, which the fork's ADS-C reader
  checks (its CRC good), and F-OFDF (TX542) with a position report at 46.85°N 22.23°W. In Chromium at 2 MS/s through
  OPEN REC: 5 bursts, three downlinks in the Satcom log (D-AIHV to Shanwick and Gander, G-CIVG BA287's ADS-C).
  Not done: the 600/1200 bps MSK bursts (new row); R-channel signalling units are counted, not named.
  Hardware: aircraft send these bursts up to the satellite at about 1.6 GHz, so an L-band patch on the ground hears
  them only from aircraft nearby; JAERO's users usually take them from the satellite's C-band feeder link (around
  3.6 GHz: a dish, and a HackRF, which reaches it; an RTL-SDR does not). Tap the bursty carrier in AERO 10.5K: the
  stats show BURSTS counting and downlinks appear in the log and in Flight Msgs. Check against JAERO on the same signal.
- **Inmarsat Aero 600/1200 bps R/T bursts** (`dsp/aero105/mskburst.ts`, FORK edits in `dsp/lband/satcom.ts`,
  `test/aero105.test.ts`): after JAERO (MIT). JAERO demodulates these MSK bursts coherently as offset QPSK and then
  differentially decodes each rail sample against the one before, which for MSK is the sign of the frequency in each
  bit; so here: the carrier from the squared burst (lines at twice the carrier ± half the bit rate; both lines are
  required, past the burst's opening, or the opening's own carrier line wins), mixed out, low-passed, an FM
  discriminator integrated over each bit with a clock pulled to its zero crossings. The UW (32 bits, one stream,
  either polarity) opens the data; the block is 64 × 5 and then 64 × 3 per further unit, so every length up to the
  true one checks and the longest one whose CRCs all pass is kept. T and R packets go through the same readers as the
  10.5k bursts. Runs in upstream's AERO 600 / AERO 1200 modes beside their P-channel decoder (a few lines, FORK).
  Also fixed in both burst receivers: the noise floor now starts from the mean power of the first stretch (it started
  near 0, so the first burst took the whole recording). Tests: a synthetic T packet as MSK at 1200 and at 600 bps
  through noise with a 310 Hz carrier offset, read back; noise gives nothing; and JAERO's real 1200 bps burst
  samples: sample 1 gives C-GGTS (Air Transat 281) ADS-C to Gander across two bursts (10 + 8 units), sample 2 (the
  103 KB fixture at 12 kS/s) gives 165831 (MC4666) ADS-C to Gander across two bursts, which the fork's ADS-C reader
  takes (its CRC good). Every UW matched 32 of 32. In Chromium at 2 MS/s through OPEN REC in AERO 1200: 3 bursts, the
  165831 downlink in the log. Not done: R-channel signalling units are counted, not named.
  Hardware: as the 10.5k bursts (aircraft transmit at 1.6 GHz: nearby aircraft on L band, or the C-band feeder link);
  in AERO 600 or AERO 1200, tap the bursty carrier: BURSTS counts and downlinks appear.
- **Marine DSC** (`dsp/dsc.ts`, new app "Marine DSC", `test/dsc.test.ts`): written from ITU-R M.493-16. The NFM
  discriminator → 1300 Hz (Y, 1) / 2100 Hz (B, 0) sliding correlators → bit clock → ten-bit characters (7 information
  bits LSB first, the count of B bits MSB first); phasing found from the DX 125 / RX 111…104 characters (three of four
  right, one of them an RX, which says where in the phasing we are); each information character taken from its DX
  copy or, when that fails its check bits, its RX copy four characters later; calls parsed by format specifier
  (distress alert; all-ships, individual, group and geographic calls; distress relays, acknowledgements and
  self-cancels with the distress ID and its information; telecommands; VHF channels and frequencies as Table A1-5;
  position replies) and kept only if the ECC checks. Tests: every Table A1-1 row the PDF prints (0, 1, 3, 15, 43, 63,
  99, 104, 117, 122, 125, 126, 127), every symbol's single-bit errors caught; MMSI, position (quadrant, degrees,
  minutes), time and ECC; five calls end to end as AFSK (alert, relay and acknowledgement from a coast station, an
  individual call proposing channel 72, a position reply); damaged DX copies read from their RX copies; the same
  character hit in both copies, and noise, give nothing. In Chromium an FM recording at 2 MS/s through OPEN REC: three
  calls on the cards (distress in red), the position on the map, coast station named. No off-air recording yet (none
  with a redistributable license found). The app links to Ships: a vessel AIS has heard shows its name on the DSC card
  with a SHIPS button, and its Ships card shows its last DSC call.
  Hardware: any radio here, an antenna near the water, Marine DSC: coast stations make routine and test calls through
  the day; check against a handheld DSC radio's
  log, or another DSC decoder (YaDDNet / a DSC-capable scanner) on the same channel.
- **Distress beacons: 406 MHz and 121.5 MHz homing** (`dsp/beacon406/`, new app "Beacons", `test/beacon406.test.ts`).
  406: frames ported from PortaPack Mayhem's EPIRB receiver (GPL-2.0-or-later): sync, BCH-1/BCH-2 with single-bit
  correction, protocol (user, standard, national, RLS, ELT(DT), test, orbitography), country (MID), the 15-hex beacon ID,
  positions with their fine offsets, serials, aircraft addresses and operator designators, MMSI (ship security),
  emergency codes, homers. The signal: every channel of 406.0–406.1 MHz at once from one 2 MS/s span; a new carrier
  line (26 dB over the median bin; birdies and the burst's own sidebands are not new) opens a burst; its carrier's
  frequency and phase from a line through the unwrapped phase of its unmodulated 160 ms; the phase read against it;
  bit rate (396–404 bit/s) and timing where the Manchester halves differ most; each bit the first half's mean phase
  minus the second's; the 24 sync bits (two wrong allowed), BCH, and one report per burst. Tests: Mayhem's own list of
  reference and real beacon frames reads as titled — the ADRASEC standard-location test frame at its documented
  position (49°16'32"N 3°16'32"E), EPIRB-MMSI, ship security, ELT 24-bit, RLS, national PLB, serial user EPIRB with
  an automatic capsizing emergency, orbitography; a one-bit BCH error corrected, BCH errors in both fields not
  accepted; bursts end to end on two channels at 403 and 397 bit/s through noise with its own spurious lines; noise
  alone gives nothing. 121.5: the AM envelope's strongest tone tracked in 32 ms frames; three or more downward sweeps
  of ≥ 700 Hz repeating every 0.15-0.7 s make a homer (test: 1600→300 Hz three times a second found at 3/s; a steady
  tone and silence are not). In Chromium a 2 MS/s recording through OPEN REC: two beacons on the map and cards
  (France's twice, on 406.040 and 406.028), the homing mode renders. No off-air recording yet.
  Hardware: any radio here; 406 MHz: an antenna for 400 MHz outside; beacons are tested by their owners now and then
  (a self-test burst): near a marina, airfield or outdoor shop you may catch one; a real alert is shown in red. 121.5:
  an ELT's homer is heard for miles from an aircraft; FAA guidance puts ELT tests in the first five minutes of the hour
  (in the US): turn for the highest level to find it.
- **NAVTEX** (`dsp/navtex.ts`, new app "NAVTEX", `test/navtex.test.ts`): written from ITU-R M.625-4 and M.540-2. The
  radio at 1 MHz and 2 MS/s holds 490 and 518 kHz together; each channel mixed down, a boxcar then a FIR to 2 kHz, FM
  discriminator less its slow mean (the carrier error), a 100 Bd bit clock; character sync from two phasing pairs
  (phasing signal 2 in DX, α in RX); every DX signal paired with its RX copy two slots on and the good one kept
  (four B and three Y; both good but different: mutilated; phasing 2 against α during phasing is phasing); letters and
  figures (figure-case D, F, G, H, J print nothing); a message from an error-free ZCZC B1B2B3B4 to NNNN, ended early by
  two idle α or too many mutilated signals; repeats of the same B1-B4 counted, not shown twice (serial 00 always).
  Tests: the code table (32 distinct signals, constant ratio); a message read back from bits; one bit hit in every
  third DX signal read from the RX copies; the same signal hit in both copies of the preamble gives no message; end to
  end, two messages at once on 518 and 490 kHz as 100 Bd FSK through noise with carrier errors of +40 and −25 Hz; noise
  gives nothing. In Chromium a 2 MS/s recording at 1 MHz through OPEN REC: the 518 kHz message on its card. No
  off-air recording yet.
  Hardware: a HackRF (518 kHz is under its rated 1 MHz floor: strong stations only; an upconverter or an HF-sampling
  RTL-SDR does better) with a long wire outside; NAVTEX stations send in their own ten-minute slots every four hours,
  carrying far at night; check messages against the station's published schedule (B1 letter) or another NAVTEX decoder.
- **FT4** (`dsp/ham/ft4.ts`, FORK edits in `dsp/ham/ft8.ts` (one method and one export: the shared code, CRC,
  LLR scaling, resampler and unpacking), the worker and main.ts (the DIGITAL tile; FT8's panel follows the mode:
  caption, 7.5 s countdown, FT4's dial frequencies), `test/ft4.test.ts`): after ft8_lib (MIT). Audio at 10 2/3 kHz (a
  symbol is 512 samples), a two-symbol Hann window every half symbol, half-tone bins in dB; candidates from the four
  Costas blocks (each tone against its symbol's other three); the 87 data symbols' four tone levels give two
  likelihoods each (Gray map); FT8's belief propagation, then OSD when BP comes close (then the message must be a
  plausible standard one); CRC-14 over the scrambled payload; unscrambled and unpacked by FT8's code. Tests: four
  messages' payloads and all 105 tones equal ft8_lib's own ft4_encode output (its C code built and run here); three
  signals in one slot (800, 1500, 2200 Hz; DT 0, +0.2, −0.1 s; the weakest about −7 dB in 2500 Hz) all read; a
  scrambled one and noise give nothing; the live path (48 kHz pushed as it comes, the clock stubbed) decodes in the
  right slot with DT within 0.1 s. In Chromium: Ham Radio → DIGITAL → FT4 shows the FT4 caption, countdown and dials.
  No off-air recording yet.
  Hardware: a HackRF (or an HF-capable RTL-SDR) on an FT4 frequency (20 m 14.080 MHz USB is the busiest; 40 m 7.0475)
  with a wire antenna, during contests most of all: decodes every 7.5 s; compare with WSJT-X on the same audio.
- **WSPR** (`dsp/ham/wspr.ts`; FORK edits in the worker (its own decoder, outside AUTO; its spots go to FT8's list
  with the drift after the message) and main.ts (the DIGITAL tile; FT8's panel follows the mode: caption, 120 s
  countdown, WSPR's dial frequencies, its own empty text, tap-to-log takes the first word as the call), `test/wspr.test.ts`,
  `test/fixtures/wsjtx-wspr-150426_0918-375sps.ci16`): after wsprd (GPL-3.0). USB audio mixed down from 1500 Hz to a
  375 Hz complex baseband; half-symbol-step spectra give candidates within ±110 Hz; a coarse search over frequency,
  start and drift on the spectra, then wsprd's fine searches on the samples; soft bits from each symbol's two
  allowed tones; a stack sequential decoder (written here) over the K=32 code; the message must end in the 31 zero tail
  bits and unpack to a valid call, grid and power. Decodes 115 s into each even minute, from the slot's first 114 s.
  Tests: five messages (types 1, 2 and 3) pack to the same data bytes and all 162 channel symbols as WSJT-X's wsprsim
  (built and run here); unpacking gives each back, a hashed call shows once heard in full; the decoder corrects noisy soft symbols
  (at least 10 hard errors, checked) and gives up on noise; three stations in a slot (one drifting 2 Hz, the weakest −26 dB in 2500 Hz) decode
  with their frequency (±1 Hz) and DT (±0.3 s); noise alone gives nothing; the live path (48 kHz pushed as it comes,
  the clock stubbed) decodes at the end of its slot; WSJT-X's real off-air sample (samples/WSPR/150426_0918.wav) gives
  seven stations (NM7J DM26, WD4LHT EL89, ND6P DM04, W3HH EL89, W5BIT EL09, DJ6OL JO52, KI7CI DM09). Synthetic threshold
  (6 runs each): every one at −28 dB, 4/6 at −29, 1/6 at −30; no false decodes; a slot takes well under a second.
  Not done: wsprd's multi-symbol detection, its signal subtraction (second pass) and OSD, so the deepest decodes are
  wsprd's; Ham Map spots for WSPR; WSPRnet upload (its own row). In Chromium: Ham Radio → DIGITAL → WSPR shows the
  WSPR caption, countdown and the twelve dials.
  Hardware: a HackRF (or an HF-capable RTL-SDR) with a wire antenna on 20 m (14.0956 MHz USB) or 40 m by day, 80 m by
  night: spots every two minutes; compare with WSJT-X on the same audio, or with wsprnet.org's spot list for the band.
- **FST4W-120** (`dsp/ham/fst4w.ts`, `dsp/ham/fst4w-tables.ts` (WSJT-X's LDPC(240,74) generator and parity tables,
  generated from the .f90 files); `WsprFrontEnd` takes an output rate (300 Hz here); FORK edits in the worker and
  main.ts beside WSPR's (the DIGITAL tile; WSPR's panel, dials and countdown), `test/fst4w.test.ts`): after WSJT-X
  (GPL-3.0). 160 symbols of 4-GFSK at 1.4634 Hz (8200 samples at 12 kHz), five 8-symbol sync blocks; 50 message bits
  in packjt77's 0.6 layout (WSPR's three types; the hashed type has no power), CRC-24, LDPC(240,74). A 300 Hz baseband
  around 1500 Hz; quarter-symbol spectra and the sync blocks give candidates within ±100 Hz and −1..+3 s; frequency and
  start are refined together on the five sync blocks, each correlated coherently over its eight symbols; bit metrics
  from 1, 2 and 4 symbols coherently (as get_fst4_bitmetrics: modulation index 1 keeps every tone's phase step the
  same); at least 16 of the 40 sync symbols right; belief propagation (as decode240_74) on each metric in turn; the
  CRC and the unpacking must hold. Tests: encoded codewords pass every parity check (two independent WSJT-X tables
  agree) and the CRC; a call packs to the same 28 bits as FT8's encoder (packjt77's pack28 both); all three types and
  compound calls unpack back, a hashed call shows once heard; the frame has its sync blocks; BP corrects noisy
  likelihoods (≥15 hard errors) and gives up on noise; three stations in one slot (−18, −24, −28 dB in 2500 Hz; DT 0,
  +0.6, −0.4 s) all decode with frequency (±1 Hz), DT (±0.2 s) and the strong one's SNR within 3 dB; noise alone gives
  nothing; the live path (48 kHz, clock stubbed) decodes at the end of its slot. Measured while building (4 runs each):
  4/4 at −26, −28 and −29 dB, 2/4 at −30, 1/4 at −31; 12 noise-only slots gave no false decode; ~50-100 ms a slot.
  Not done: WSJT-X's 8-symbol metrics, OSD and a-priori passes (it claims about −33 dB), FST4W-300/900/1800, FST4.
  No off-air recording to test against (WSJT-X's samples folder could not be listed from here); not checked against
  WSJT-X's own encoder (no Fortran compiler here). In Chromium: Ham Radio → DIGITAL → FST4W shows the FST4W-120
  caption, countdown and WSPR's dials.
  Hardware: as WSPR (FST4W shares its sub-band, 1400-1600 Hz above the WSPR dial): 20 m 14.0956 MHz or 40 m 7.0386
  MHz USB with a wire antenna; spots every two minutes on the even minute; compare with WSJT-X in FST4W mode, T/R 120.
- **WEFAX** (`dsp/ham/wefax.ts`; FORK edits in the worker (its rows go out as SSTV's picture messages; the LPM
  option) and main.ts (the DIGITAL tile; SSTV's picture panel with WEFAX's own station and LPM buttons in place of
  SSTV's; the caption), `test/wefax.test.ts`): written from the published parameters. USB audio, FM around 1900 Hz,
  black 1500 / white 2300 Hz; 120 LPM by default (60, 90, 240 chosen by hand); a quadrature detector; Goertzel filters
  on the frequency hear the start signal (300 Hz: IOC 576, 1810 pixels a line; 675 Hz: IOC 288) and the stop signal
  (450 Hz); the phasing lines' 5 % pulse (either polarity) sets the line start; each line's samples are averaged into
  its pixels; without a start signal the lines run free. Station buttons: NMF, NMG, NMC, DWD Hamburg, JMH (published
  carrier frequencies from memory, the dial 1.9 kHz below; check each station's schedule). Tests: a chart (smooth bands
  that drift down the lines) after 3.37 s of noise: start heard, line start found, start → phasing → image → stop, 118-123
  lines, mean pixel error under 0.08; IOC 288 told by its 675 Hz start (905 pixels); noise alone hears no start or stop.
  Measured while building: mean error 0.01 at 30 dB SNR in 2500 Hz to 0.06 at 13 dB, the line start within 2 pixels
  every time. In Chromium: a WAV of a synthetic chart through AUDIO IN (Ham Radio, USB, MAX speed) gave the start,
  phasing and stop lines and the chart (grid lines straight, left edge in place) in the picture panel.
  Not done: slant correction for a sample clock that is off (a few ppm leans the chart slightly), cropping the canvas
  to the chart's length, a manual line-start shift for charts tuned in mid-way, the schedules themselves.
  Hardware: a HackRF (or an HF-capable RTL-SDR) with a wire antenna on NMF 6340.5 or 9110 kHz (dial 6338.6 / 9108.1
  USB) or DWD Hamburg 7880 kHz, at a scheduled chart time: the start tone, phasing and a surface analysis should
  draw over ~10-20 minutes; compare with fldigi's or SeaTTY's WEFAX on the same audio.
- **MSK144** (`dsp/ham/msk144.ts`, `dsp/ham/msk144-tables.ts` (WSJT-X's LDPC(128,90) tables, generated from the .f90
  files), `dsp/ham/ldpc.ts` (belief propagation shared with FST4W, whose decoder now uses it); FORK edits in the worker
  and main.ts beside FT8/FT4/WSPR (the DIGITAL tile; FT8's list and panel: caption, the calling frequencies 50.260,
  50.280, 144.150, 144.360 MHz, its own empty text; not Ham Map spots), `test/msk144.test.ts`, fixtures
  `test/fixtures/wsjtx-msk144-181211_120500.wav` and `_120800.wav` (WSJT-X's own samples, 12 kHz, GPL-3.0)): after
  WSJT-X. USB audio to a 12 kHz baseband at 1500 Hz; every 18 ms the squared frame's spectrum looks for MSK's lines at
  ±1000 Hz (moved by twice the frequency error); a peak 3× the quarter-quantile (or 12× its neighbours) is a ping: its
  three frames in six combinations, ±8 Hz in 2 Hz steps, coherently summed; the sync word by correlation; phase from the
  two syncs; matched-filtered bits (≤4 sync bits wrong); BP (10 iterations, early stop); CRC-13; under 18 hard errors;
  the message type allowed; unpacked by FT8's code. Tests: the CRC construction agrees with FT8's CRC-14; encoded
  codewords pass every parity check (two WSJT-X tables agree); the frame has its syncs; the I/Q waveform is the same
  signal as WSJT-X's tone sequence (genmsk_128_90's tones through continuous-phase FSK at 1000/2000 Hz: match > 0.97);
  a frame decodes clean and three noisy frames decode, noise does not; a 0.4 s ping 37 Hz off in noise decodes once at
  its frequency (±2 Hz), noise alone gives nothing; WSJT-X's two real 6 m recordings give K1JT WA4CQG EM72 (120500) and
  CQ W4IMD EM84, CQ KD9VV EN71 (120800). 60 s of noise took 0.6 s of CPU (2 candidates, no decode). In Chromium: the
  120800 recording through AUDIO IN (Ham Radio, USB, real time) listed CQ KD9VV EN71 and CQ W4IMD EM84 (two pings).
  Not done: MSK40 short messages ("<CALL1 CALL2> RPT"), a-priori decoding, Ham Map spots.
  Hardware: a HackRF or RTL-SDR with a 6 m vertical or a small Yagi on 50.260 MHz USB (2 m 144.150 in North America,
  144.360 in Europe), around dawn or during a meteor shower (the Geminids in mid-December): pings decode as they come;
  compare with WSJT-X in MSK144 mode on the same audio.
- **FST4 and the FST4W periods** (`dsp/ham/fst4w.ts` now `Fst4Decoder(wspr, period, centreHz)` with `Fst4wDecoder` the
  FST4W case; `dsp/ham/fst4w-tables.ts` gains WSJT-X's LDPC(240,101) tables; `WsprFrontEnd` takes the audio centre;
  FORK edits in the worker and main.ts: an FST4 tile, the T/R period chips for both, FST4's Rx frequency box, 2200 m and
  630 m dials for FST4, the countdown per period, the list's hint now following the mode (it stayed on FT8's before),
  `test/fst4w.test.ts`, fixture `test/fixtures/wsjtx-fst4-60-210115_0058-250sps-1335hz.ci16`): after WSJT-X. Each
  period's samples a symbol (fst4_decode.f90: 720 for 15 s ... 134400 for 1800 s), the baseband at 250-375 Hz so a
  symbol is a whole number of samples, the frame nominally 1 s in (0.5 s for 15 s); the search and refinement scaled to
  the tone spacing; FST4: FT8's 77-bit message XORed with genfst4's sequence, CRC-24 over 101 bits, LDPC(240,101),
  FT8's unpacking. Tests: the (240,101) generator and parity checks agree and the CRC checks; FST4W-300 at −34 dB,
  FST4W-900 and -1800 at −38 dB (in 2500 Hz), 40 Hz off, decode with frequency and DT, noise alone gives nothing in each;
  FST4-15 through 12 kHz audio and the front end decodes a standard message 60 Hz off at −16 dB; WSJT-X's real FST4-60
  sample (samples/FST4+FST4W/210115_0058.wav) decodes CQ K9KFR EN71 at 1335 Hz (with the Rx frequency set there: the
  search covers ±100 Hz). A 1800 s period takes about 1.2 s to decode. In Chromium: the FST4 tile with its seven
  periods, the Rx box and the LF/MF dials; FST4W's four periods; captions and countdowns follow.
  Not done: WSJT-X's wider FST4 search (it can cover the whole passband), its 8-symbol metrics, OSD and a-priori passes;
  no off-air FST4W recording yet (WSJT-X's FST4W sample would not download).
  Hardware: FST4/FST4W are mostly on 2200 m (136 kHz) and 630 m (474.2 kHz), below the HackRF's 1 MHz: an RTL-SDR with
  direct sampling (or an upconverter) and a large antenna; FST4W also on the WSPR dials above 1.8 MHz with a HackRF.
  Compare with WSJT-X in the same mode and T/R period.
- **Olivia / Contestia** (`dsp/ham/olivia.ts`; FORK edits in the worker (two decoders on PSK31's centre buttons, the
  preset) and main.ts (the DIGITAL tiles, an OLIVIA presets row: 8/250, 16/500, 32/1000, 4/125, 8/500, 16/1000, 4/250);
  `test/olivia.test.ts`): after Jalocha's code in fldigi: N tones over B Hz, Gray-coded; b characters a block, each a
  ±1 Walsh-Hadamard row (Jalocha's own butterflies), scrambled by 0xE257E6D0291574EC (Contestia 0xEDB88320) shifted 13
  (5) a character, spread over 64 (32) symbols with the bit rotating each symbol; Contestia's 6-bit character set.
  Receiver (written here): 8 kHz; one-symbol spectra with half-tone bins every quarter symbol; 4 symbol phases × ±60 Hz
  of offsets as hypotheses with pj_mfsk's energy-weighted soft bits; each hypothesis's latest block decoded (de-scramble,
  forward transform, the peak) and scored by its peaks over the rest; a block prints when its hypothesis and alignment
  are within 90 % of the best and it is clean, once a block period (found while testing: printing only the single best
  lost a block when a neighbouring phase briefly led). Tests: Olivia 32/1000, 8/250 and 16/500 clean (all of the text)
  and at −10 dB in 2500 Hz 7 Hz off; Contestia 8/250 (upper case, its set); noise prints nothing. Hardware: Olivia nets
  on 14.072-14.074 / 7.072 MHz USB (8/250 and 16/500 are common); compare with fldigi.
- **MFSK16 / MFSK32** (`dsp/ham/mfsk.ts`, `dsp/ham/mfsk-varicode.ts`; FORK edits in the worker (two decoders on PSK31's
  centre buttons, beside PSK63/125 and QPSK31) and main.ts (the DIGITAL tiles); `test/mfsk.test.ts`): after fldigi: 16
  Gray-coded tones at 8 kHz, 512 / 256 samples a symbol; IZ8BLY's varicode → the K=7 rate-1/2 code (0x6d, 0x4f) → 4 bits
  a symbol through fldigi's diagonal interleaver (4×4, 10 deep; REV at the receiver). Receiver: one-symbol spectra with
  half-tone bins every quarter symbol; 4 symbol phases × ±2 tones of offset decoded side by side (soft bits as fldigi,
  Viterbi, varicode); the text comes from the stream the code fits best (found while testing: picking by the strongest
  tone chose streams a whole tone off, whose symbols are all wrong), squelched until one tone stands out above noise.
  Tests: the text clean, MFSK16 at −10 dB and MFSK32 at −8 dB in 2500 Hz 4 Hz off; noise prints (almost) nothing.
  Hardware: MFSK16 around 14.080 / 7.080 MHz USB (also used for MFSK pictures, not decoded here); compare with fldigi.
- **DominoEX / Thor** (`dsp/ham/ifk.ts`, `dsp/ham/domino-varicode.ts`; FORK edits in the worker (two decoders on PSK31's
  centre buttons, the speed) and main.ts (the DIGITAL tiles, a DOMINO/THOR speed row: 4, 5, 8, 11, 16, 22);
  `test/ifk.test.ts`): after fldigi: 18 tones, IFK+ (each 4-bit symbol moves the tone up by symbol + 2, mod 18);
  DominoEX sends its varicode's 1-3 nibbles as symbols; Thor sends MFSK's varicode through the K=7 code and the 4×4×10
  interleaver (MFSK's, reused). Receiver (written here): a one-symbol DFT on 3 bins a tone step, every quarter symbol,
  over the band ±6 tones; four symbol phases decoded side by side; the phase whose tones stand out most prints,
  squelched against noise. IFK+ is differential, so tuning need not be exact. Not done: Thor's K=15 fast modes (25×4,
  50×1/2, 100), DominoEX's MultiPSK FEC option, Micro modes, the secondary (idle) text and Thor's pictures.
  Tests: DominoEX 11 / 22 / 8 and Thor 11 / 22 / 16 clean and through noise (−3 to −9 dB in 2500 Hz) 47 Hz off; noise
  prints (almost) nothing. Hardware: DominoEX 11 / Thor 11 and 22 on 3.583 / 7.073 / 14.073 MHz USB and NBEMS nets
  (Thor 22 / DominoEX 11 are common there); compare with fldigi.
- **HF packet** (`dsp/ham/hfpacket.ts`; FORK edits in the worker (the decoder, its text into DIGITAL, each frame posted as
  `ax25` for the export bus) and main.ts (the DIGITAL tile); `test/hfpacket.test.ts`): written from AX.25 and the HF
  convention (300 baud, mark 1600 Hz, space 1800 Hz on USB audio): 8 kHz, five tunings −60..+60 Hz each with one-bit
  sliding DFTs at mark and space, a bit clock and core.ts's HDLC deframer (shared with APRS); good frames de-duplicated
  by FCS, printed as TNC2 text (connected-mode frames as addresses, the control field and any I-frame text). KISS out:
  nothing new, the export bus already turns `ax25` messages into `aprs.frame` events and KISS / TNC2 lines. Not done:
  HF APRS positions on Ham Map; ARDOP (own row). Tests: the Transmit app's AX.25 encoder → 300 Bd AFSK: two frames to
  TNC2 text and the exact bytes, 45 Hz off tune at 6 dB in 2500 Hz, noise and a corrupted frame give nothing.
  Hardware: 10.1476 MHz USB (HF APRS, tones 1600/1800) or 14.105 MHz; with EXPORT on in Settings, a KISS sink should
  get the frames (compare with Dire Wolf on the same audio, `-B 300`).
- **2G ALE** (`dsp/ham/ale.ts`; FORK edits in the worker and main.ts (the DIGITAL tile); `test/ale.test.ts`): written
  from MIL-STD-188-141A as NTIA/ITS's HF ALE simulator implements it: 8-FSK 750-2500 Hz, 125 baud; 24-bit words
  (3-bit preamble, three 7-bit characters); (24,12) Golay per half with the second half's check bits inverted, the two
  interleaved bit by bit with a stuff bit (49 bits), sent three times. Found while porting: the scanned listing's Golay
  generator has one OCR slip (the tenth row); fixed against the cyclic code, minimum distance 8 checked. The tone map
  (natural or Gray) is a table the simulator does not show, so both are decoded side by side. Receiver: 8 kHz, Goertzel
  at the 8 tones every quarter symbol, a 147-bit vote at each symbol; a word counts when both halves decode with ≤ 1
  error, ≥ 40 of 48 votes are unanimous, and the characters are the basic set; words join into "TO SAM TIS JOE" or
  "SOUNDING TWAS KARL1" (DATA / REP continue long addresses). Not done: CMD words (LQA, AMD text, which use other
  sets), 3G ALE, link protection. Tests: Golay distance and 3-error correction; the simulator's own words (TO SAM =
  25160315, TO JOE = 24523705 octal); an individual call in either tone map, and at 3 dB in 2500 Hz; a sounding with a
  long address; 30 s of noise give no words. Hardware: ALE nets (HFN / amateur ALE on 3.596, 7.102, 10.145, 14.109,
  18.106 MHz USB): soundings every hour or so; compare with PC-ALE / MARS-ALE or a Wavecom decode.
- **HF DSC / selcall** (`dsp/ham/selcall.ts`; a FORK hook in dsc.ts (`onInfo`: every call's characters before parsing);
  the worker and main.ts (the DIGITAL tile); `test/selcall.test.ts`): ITU-R M.493 on HF is the VHF code at 100 baud
  on 1615 (Y) / 1785 Hz (B) audio, so dsc.ts's framer and parser are reused. ECC-checked calls print as DSC when they
  carry MMSIs; short individual calls (format 120 / 123 with a 2- or 3-character address) as "SELCALL to 1234 from
  5678 · category". CODAN's proprietary call types beyond those formats are not published (not decoded). Tests: a
  4- and a 6-digit selcall and an HF DSC call, clean and at 8 dB; a bad ECC and noise give nothing. Hardware: marine
  HF DSC on 2187.5 / 8414.5 kHz (tune 1.7 kHz below in USB); selcall on outback / NGO HF networks (e.g. Australian RFDS,
  VKS-737) heard on their channels in USB.
- **D-STAR / Fusion positions on Ham Map** (`src/dv-spots.ts`; FORK edits in ham-spots.ts (a DV spot mode with an
  exact position, on the APRS layer; no SNR in its log line), main.ts (HAM+'s snapshots → dvSpots; the log filter by
  layer; the DV colour; no grid square drawn for DV) and styles.css; `test/dvspots.test.ts`): the slow data (D-PRS with
  its CRC checked, GPS NMEA, the 20-character message) and Fusion's data units were already read by the identity layer
  upstream; what was missing was the map. Each D-STAR / Fusion talker with a position in HAM+ becomes a Ham Map station
  at that position ("D-STAR D-PRS", "Fusion GPS", plus the slow data message), counted again only when it moves or a
  minute passes. Tests: two talkers become DV spots at their exact positions and grids, others (DMR, no position) do
  not; the APRS layer chip hides them; a repeat does not count, a move does. Hardware: HAM+ on a D-STAR repeater
  output while a radio with GPS on (D-PRS) keys up: its callsign should appear on Ham Map in purple; same with a Fusion
  radio sending GPS (FT2D / FTM-400 with GPS on).
- **Q65** (`dsp/ham/q65.ts`, `dsp/ham/q65-tables.ts`; FORK edits in the worker (the decoder, its decodes into FT8's list,
  period / submode) and main.ts (the DIGITAL tile, label, T/R and submode chips, the empty text, JT65's dials, the clock,
  no grid spots); `test/q65.test.ts`): Nico Palermo's codec ported (CRC-12, the (65,15) QRA code over GF(64) with its
  tables, the Bessel metric at q65_init's Es/No, message passing with Walsh-Hadamard convolutions, MAP decision, the
  log-likelihood check); the frame after genq65.f90 (22 sync symbols on tone 0, data on tones 1-64, the 77-bit payload
  as 13 symbols) and the periods after q65_decode.f90. Receiver (written here): one-symbol spectra a quarter symbol
  apart, the sync tone over every start (−1 … +5.5 s, so EME echoes are found) and frequency, up to 20 candidates
  decoded, FT8's unpacker. Found while testing: WSJT-X's EME sample was 2.8 s late, past a first +3 s search. Tests: the
  encoder against q65_encode's generator matrix (q65_encoding_modules.f90) for 50 random messages; decoding clean /
  noisy energies, none from noise; Q65-60A two stations at −12 dB, 15C at −6, 30B at −8; noise decodes nothing;
  WSJT-X's real 6 m EME sample (60A, 210106_1621) gives all four callers (W7GJ VE1JF RRR, W1VD FN31, N0TB -15, N8JX
  EN73) at 1620 Hz / 2.8 s as WSJT-X shows. Not done: WSJT-X's a-priori and list decoding, averaging, the fast-fading
  metric (its 30A ionoscatter and 60B troposcatter samples do not decode here), T/R 300 s (too heavy in a browser).
  Hardware: 6 m Q65-30A around 50.275 MHz USB, or 2 m / 70 cm EME nets on 60A/B with a big antenna; compare with WSJT-X.
- **DECT RFPI** (`dsp/dect.ts`, a main.ts FORK block, registry lines). GFSK at 1.152 Mbit/s, 2.304 MS/s, a
  discriminator, both sample phases sliced; the fixed part's S-field (AAAA E98A, or inverted: the spectrum is), the
  64-bit A-field, its R-CRC (x^16+x^10+x^8+x^7+x^3+1, last bit inverted, as gr-dect2 does); tail type Nt (TA 3) gives the
  40-bit RFPI, Qt bursts are counted. Identity only, as the fork rules ask: no call is followed, the B-field is never
  read. The app: Europe / US carriers, SCAN (1.5 s a carrier, staying while a base is heard there), the base station
  list. Verified: `test/dect.test.ts` — three bases' identity bursts (one twice, with a Qt burst between) through noise
  and 50 kHz; an inverted one; a bad R-CRC and noise give nothing. Chromium: the app opens, region and channel chips
  work. Hardware: HackRF near a DECT cordless phone base (Europe 1880–1900 MHz, US 1920–1930 MHz): its RFPI shows within
  a second on the base's carrier.
- **5G NR SSB / MIB** (`dsp/nr/polar.ts`, `pbch.ts`, `ssb.ts`, `proc.ts`, a main.ts FORK block, registry lines). The radio at
  256 × the SCS (3.84 MS/s at 15 kHz, 7.68 MS/s at 30 kHz) on a sync raster frequency (GSCN, 38.104 5.4.3); 21 ms
  captured; PSS by FFT correlation at half rate over frequency-offset hypotheses (±60 kHz in SCS/2 steps, then ±one
  step around the radio's ppm once a cell is found); timing from the full-rate PSS correlation, fine offset from its
  two halves; SSS over 336 N_ID1 (coherent on the PSS channel) → PCI; PBCH DM-RS over ī_SSB 0–7 → SSB index and half
  frame; DM-RS channel estimate; LLRs; second descrambling; polar CA-SCL (list 8, N 512, K 56, E 864, input
  interleaving, CRC24C); first descrambling; the payload interleaver G → MIB (SFN, SCS common, k_SSB, DM-RS type A
  position, CORESET#0 / SS#0 indices, barred, intra-frequency reselection). L_max 4 / 8 by band (38.213 4.1), the other
  tried on failure. Identity and broadcast data only. The app: FR1 bands n71–n79 (15 / 30 kHz), GSCN entry, SCAN (moves
  after each capture, stays two more where a cell is), cell cards with beams and the MIB. Verified: `test/nr.test.ts` —
  the BCH encoder equals the MATLAB nrBCH known answer (all-zero MIB, PCI 0, L 8) bit for bit; polar repetition /
  puncturing / shortening round trips; MIB through 70 bit errors; three beams at 30 kHz L 8 through 10 dB / +23 kHz with
  traffic; four beams at 15 kHz through 5 dB / −17 kHz; one beam at 0 dB / +41 kHz; the processor on int8; noise and
  traffic alone give nothing. Not done: SIB1 (its own row). Hardware: a HackRF on n41 (2.5 GHz, T-Mobile US), n77/n78
  (3.3–4.2 GHz) or n71 / n25 / n66 with 15 kHz; compare PCI and SSB with a phone's engineering screen or srsRAN's
  cell search.
- **Meteor HRPT** (`dsp/meteor/hrpt.ts`, `proc.ts`, a main.ts FORK block, registry lines). 1700 MHz at 3 MS/s. Phase
  modulation on a residual carrier: the carrier line found by a 16k FFT, then a PLL on the slow means of I and Q
  (split-phase data has no DC); the quadrature as the baseband; a chip-long integrate-and-dump; Gardner at 1.3308
  Mchip/s; bits as Manchester pairs and as NRZ, each at both pair phases, into four CADU deframers (0x1ACFFC1D, ≤ 3
  errors, either polarity; no coding, as SatDump's meteor_hrpt_decoder does it), the stream whose markers come in
  cleanest used; the four MSU-MR slices of each CADU (22/238, 278/238, 534/238, 790/234, as SatDump's instruments
  module) into a bit-level deframer (0x0218A7A392DD9ABF, < 10 errors, 11850-byte frames, sync first); each frame six
  channels × 1572 10-bit pixels (5 bytes, 4 pixels at 50 + 30 l + 5 c, SatDump's msumr_reader). The app shows a
  channel or an RGB composite (2-2-1, 1-2-3), up to 4000 lines. Manchester is taken from NOAA HRPT's documented
  split-phase format and SatDump running the same PM demodulator at 665400 for both; the NRZ streams are a fallback.
  Verified: `test/meteor.test.ts` — pixel packing; frames out of the CADU slices with a 5-bit-damaged sync; CADUs in
  either polarity; PM Manchester at 3 MS/s through noise and ±35 kHz: lines with < 0.5% wrong pixels (no FEC on HRPT:
  0.08% at the heavier noise); the processor on int8; noise gives no line. Not done: MTVZA and BIS-M, calibration,
  projection. Hardware: a 60–90 cm dish or a helix tracking a Meteor-M N2-3 / N2-4 pass, an LNA (a SAWbird for 1.7 GHz),
  a HackRF at 3 MS/s; compare with SatDump on the same recording (Capture it as .cs8).
- **GOES HRIT** (`dsp/goes/bpsk.ts`, `hrit.ts`, `rice.ts`, `proc.ts`, a main.ts FORK block, registry lines). 1694.1 MHz at
  2.4 MS/s (an RTL-SDR reaches it; a HackRF too). BPSK at 927 kbaud: AGC, RRC 0.5, squaring acquisition (±60 kHz),
  Costas loop, Gardner timing on cubic interpolation (2.59 samples a symbol). Frame sync on the coded, NRZ-M marker
  (64 symbols, |correlation| > 0.6; a first sync is tentative until the next marker is there, and a false one sends
  the search back to just past it); upstream's LRPT Viterbi (the same K=7 code as goestools' 0x4F / 0x6D) on the CADU
  plus 48 symbols of lookahead; NRZ-M decoded; upstream's CCSDS derandomiser; RS (255,223) ×4 through CCSDS 101.0's
  dual basis (T_α, Annex A) around upstream's conventional decoder; VCDU (VCID 63 fill, counter gaps reset the channel),
  M_PDU first header pointer, CCSDS packets (CRC-16 0x1021 from all ones over the user data), the 10-byte transport
  header, the LRIT primary and secondary headers (image structure, navigation, annotation, time stamp, ancillary text,
  segment identification, NOAA 129, Rice 131); Rice lines (CCSDS 121.0: zero blocks, second extension, split samples,
  no compression; the unit-delay predictor with its reference sample; options 49 = K13 | MSB | NN) decompressed a
  packet at a time. Images are assembled from their segments and scaled to ≤ 1024 px; text (file type 2, admin,
  EMWIN product 9) shown; EMWIN ZIPs (NOAA compression 10) inflated with DecompressionStream; every file listed.
  Verified: `test/goes.test.ts` — Rice round trips (smooth, flat, noise), truncation → null; the dual-basis tables
  invert, 16 byte errors a codeword corrected, 17 not; a downlink (a Rice image in two segments, an admin text, an EMWIN
  ZIP deflated by the platform) through noise into the processor: every pixel checked, the texts, the ZIP's bulletin;
  BPSK at 2.4 MS/s through noise and 9 kHz on int8; noise gives no file. Not done: GOES-N LRIT (293.883 kbaud, kept
  as a constant), false colour / channel composites, saving files. Hardware: a 1 m dish or a 60 cm grid with a filtered
  LNA (e.g. a Nooelec SAWbird GOES), pointed at GOES-East or GOES-West, an RTL-SDR at 2.4 MS/s; compare with goesrecv.
- **5G NR SIB1** (`dsp/nr/sib1.ts`, `ldpc.ts`, `sib1asn.ts`, `dft.ts`; `proc.ts` SIB1 mode; main.ts FORK block lines). READ
  SIB1 on a cell card retunes to CORESET#0's middle subcarrier (from k_SSB, in 15 kHz units, and the Table 13-1 / 13-4
  offset) at 19.2 MS/s (640 / 1280-point DFTs by Bluestein); 25 ms captured; the cell's PSS found by FFT correlation at
  the SSB's offset (any, half a subcarrier too) → its PBCH again (SSB index, SFN, half frame) → the half frame's timing;
  the Type0 monitoring slots n0 / n0 + 1 of that SSB index (Table 13-11, frame parity) → the CORESET#0 symbols; REG
  bundles of 6, interleaved (R 2, n_shift = PCI); candidates AL 4 ×4, 8 ×2, 16 ×1; channel per RB from the PDCCH DM-RS;
  descrambling (c_init = PCI); polar (K = A + 24, E = AL × 108) with the ones-prepended CRC24C masked by SI-RNTI → DCI 1_0
  (FDRA RIV, TDRA, VRB-to-PRB, MCS, RV); PDSCH: Table 5.1.2.1.1-2 (type A / B), DM-RS type 1 (pos2 additional, 3 dB
  boost, reference CORESET#0's subcarrier 0, two CDM groups without data), VRB bundles of 2 interleaved, the SSB's RBs
  left out in its symbols; QPSK / 16QAM / 64QAM max-log LLRs; descrambling (SI-RNTI · 2^15 + PCI); TBS (≤ 3824);
  one base graph 2 block: rate recovery at the DCI's RV, layered normalised min-sum, CRC16 → SIB1 UPER: cellSelectionInfo,
  every PLMN-IdentityInfo (MCC-MNC with operator names, TAC, RANAC, the 36-bit NR cell identity). Four captures, then back
  on the SSB. Verified: `test/nrsib1.test.ts` — base graph 2 parity checks and round trips (RV 0–3, Qm 2–6); DCI 1_0 round
  trips at 24 / 48 / 96 RB and a C-RNTI CRC rejected; table rows; SIB1 UPER; at 30 kHz with k_SSB 3 (the SSB 45 kHz off
  CORESET#0's centre, half a subcarrier off its grid) and SIB1 around the SSB through 10 dB / 3 kHz; at 15 kHz with
  48 RB, 16QAM, interleaved VRBs, AL 8, beam 1 in slot 6 through 14 dB; the processor in SIB1 mode on int8; noise and a
  wrong PCI give nothing. Not done: base graph 1 and more than one code block (TBS > 3824: not a SIB1 seen in practice),
  CORESET#0 at another SCS than the SSB (Tables 13-2 / 13-3), multiplexing patterns 2 / 3 (FR2), other SIs. Hardware:
  a HackRF on an n41 / n77 / n78 cell found by the app, READ SIB1; the network, TAC and NCI should match a phone's
  engineering screen (or cellmapper.net for that gNB).
- **GSM BCCH** (`dsp/gsm/coding.ts`, `si.ts`, `rx.ts`, a main.ts FORK block, registry lines). The radio at 2.1667 MS/s,
  its centre 400 kHz below the carrier (off the DC spike); the worker mixes, filters (31 taps, 150 kHz) and halves to 4
  samples a symbol. FCCH: x·x*(n−1) and x·x*(n−4) summed over 480 samples (a tone keeps the one-symbol sum coherent, GMSK
  data does not), offsets to ±43 kHz. SCH one frame later: the 64-bit training finds the timing, a 5-tap channel
  estimate and a 16-state MLSE give the bits, K=5 Viterbi + CRC-10 give BSIC and FN (gr-gsm's field layout). Then
  every TS0 burst's place is known: SCH frames keep the timing and offset; BCCH frames 2–5 (the cell's TSC from the BCC),
  deinterleaved, Viterbi, Fire code → 23 bytes → SI1/2/3/4 (MCC-MNC, operator, LAC, cell ID, CCCH, reselection). Identity
  and broadcast data only: no CCCH paging, SDCCH or traffic is read. The app: GSM 850 / 900 (with E-GSM) / 1800 / 1900,
  ARFCN entry, SCAN (0.9 s a carrier, up to 8 s while it locks and the cell ID is not read yet), cell cards with every
  SI's fields. Verified: `test/gsm.test.ts` — SCH and xCCH codes round trip with errors corrected; a C0 carrier (FCCH,
  SCH, BCCH alternating SI3 / SI4, random bursts on TS1–7) GMSK BT 0.3 through 12 dB and 12 kHz, and through 5 dB and
  −30 kHz, gives BSIC, LAC, cell ID and the offset; the processor at 2.1667 MS/s int8 with the 400 kHz offset; GMSK
  data without an FCCH and noise give nothing. Hardware: an RTL-SDR or HackRF on GSM 900 (Europe, 925–960 MHz) or
  GSM 850 / PCS 1900 where 2G still runs; SCAN; compare cells with a phone's field-test screen or gr-gsm's
  grgsm_livemon + Wireshark.
- **Reticulum / RNode** (`dsp/lora/reticulum.ts`; FORK lines in upstream's `dsp/lora/hub.ts`: tried after Meshtastic,
  MeshCore and LoRaWAN find nothing). The RNode header byte, then the Reticulum header (flags, hops, one or two
  hashes, context). Only what checks is Reticulum: an announce whose destination hash is SHA-256(name hash +
  SHA-256(public key)[0..16])[0..16] (its aspect named when it is one of the usual — lxmf.delivery, lxmf.propagation,
  nomadnetwork.node, rnstransport.*, rnsh, meshchat, lxst — and its LXMF display name from the msgpack app data), and
  later packets to a destination already announced (type, destination type, hops, size; encrypted, not opened). Each
  destination gets a node card. Split packets are not joined; IFAC interfaces are skipped. Verified:
  `test/reticulum.test.ts` — an LXMF announce built as Reticulum builds it verifies and names itself; a data packet to
  it is read only once it is known; a tampered announce and 2000 random frames are not taken. Hardware: an RNode on the
  LoRa app's channel (RNodes have no fixed plan: set the frequency, SF and bandwidth the RNode uses as a custom
  channel), with Sideband / NomadNet announcing: the node appears with its name.
- **BT Classic LAP** (`dsp/btbr.ts`, a main.ts FORK block, registry lines). The sync word of a LAP is libbtbb's
  DEFAULT_CODEWORD XOR its sw_matrix rows (btbb_gen_syncword); the search is written here: at every bit, a Barker-tail
  filter, then the LAP the 64 bits carry (bits 34–57) is regenerated and compared (≤ 2 bits differ). GFSK at 1 Mbit/s,
  2 MS/s, a discriminator with a slow offset tracker, both sample phases sliced. One channel at a time (any: BR hops over
  all 79), no following, no UAP / clock. Verified: `test/btbr.test.ts` — the generator gives libbtbb's default access
  code for LAP 0 and puts each LAP in its own bits 34–57; packets from three LAPs (one the GIAC) through noise and
  40 kHz give the three in order; 200 000 random GFSK bits and noise give none. Chromium: the app opens, the channel
  field retunes. Hardware: HackRF on any channel near a phone streaming to a Bluetooth headset or speaker: its LAP
  (the phone's or the headset's address, low 24 bits) turns up within seconds.
- **Zigbee / Thread** (`dsp/zigbee.ts`, main.ts FORK block, worker / radio.ts registry lines). IEEE 802.15.4 O-QPSK at
  2 Mchip/s read as MSK: a discriminator, summed per chip (a running sum), correlated against each symbol's sign
  pattern — made by running the standard's modulator once, so it matches by construction (the first chip, which
  depends on the symbol before, is left out); a window with silent chips does not count (an energy-normalised
  correlation scored 1.0 on a burst's edge). Preamble symbol 0, SFD 7 / A, PHR, PSDU, FCS (CRC-16 ITU-T); the MAC
  header (type, sequence, PAN, short / long addresses, security flag), Zigbee beacon payloads (stack profile, protocol
  version, extended PAN, joining permitted) and Thread beacons (network name, extended PAN). The app: channel chips,
  SCAN (2 s a channel, staying 6 s after a frame), one card per PAN with its devices and frame types, the log. Payloads
  are not opened (AES-CCM). 0.53 s of CPU per second of 4 MS/s. Verified: `test/zigbee.test.ts` — the chip table's
  structure; MAC and beacon parsing; a Zigbee beacon, a Thread beacon and a data frame through the modulator at 6 dB
  and 60 kHz; a frame with one wrong symbol fails its FCS (a few dozen flipped chips do not: the spreading corrects
  them); noise gives nothing. Chromium: the app opens, chips retune. Hardware: HackRF near a Zigbee hub (Hue bridge,
  SmartThings) or a Thread border router (HomePod mini, Nest Hub): SCAN finds its channel, beacons name the network.
- **Wi-Fi / Remote ID over Wi-Fi** (`dsp/wifi/`: `ofdm.ts` the 802.11 legacy OFDM receiver written from IEEE 802.11-2020
  clause 17 — packet detection by the short training field's 16-sample autocorrelation (running sums, 0.23 s of CPU per
  second of 20 MS/s), coarse offset from it, timing on the long training symbol, fine offset from its repeat, channel
  from both LTF symbols, SIGNAL (rate, length, parity), DATA at any rate (Gray QAM max-log demapping, the two-step
  interleaver, 2/3 and 3/4 puncturing, soft Viterbi 133/171, pilot phase tracking with the polarity sequence), the
  scrambler seeded from SERVICE, FCS; `mac.ts` management frames: beacons / probe responses (SSID, DS channel,
  security), the Remote ID vendor element (FA:0B:BC type 0x0D) and NAN service discovery frames (Wi-Fi Alliance
  50:6F:9A type 0x13, Service Descriptor with the opendroneid service ID); `proc.ts` the app's table; main.ts the Wi-Fi
  app (FORK block): channel chips, drone cards from `ridFields`, the access point list). Verified: `test/wifi.test.ts` —
  punctured Viterbi round trips; a frame at each of the eight rates through noise (12–28 dB) and a 40 kHz offset with
  a good FCS; noise gives nothing; from 20 MS/s int8: an access point (SSID, channel 6, WPA2/3), a Remote ID beacon
  (UAS ID, position) and a Remote ID NAN frame (operator ID) at 15 dB; the processor's speed. Fixed on the way: running
  correlation sums started before they held anything (noise passed the threshold), the recompute's conjugate, a
  post-packet hold that hid the next packet. Chromium: the app opens, channel chips retune, no console errors. Not
  done (row above): CCK; HT / VHT; scanning. 802.11b (`dsss.ts`, added with the wireless bundle): a 1 µs symbol is exactly
  20 samples, so the Barker filter (sampled at 20 MS/s) runs once per symbol after a power trigger and a 20-phase search,
  early / late tracking, DBPSK / DQPSK, the self-synchronising descrambler, long and short preambles, header CRC-16,
  FCS; both receivers together 0.26 s of CPU per second. Tests: a beacon at 1 Mbit/s long, 2 long, 2 short at 6 dB and
  50 kHz; noise and an OFDM frame give nothing. Not checked against a real capture. Hardware: HackRF, Wi-Fi app, CH 6 or 149
  near a drone with Wi-Fi Remote ID (DJI and others, or an ESP32 running ArduRemoteID / opendroneid's transmitter):
  its card fills in; any 5 GHz access point on the channel shows in the list.
- **BLE long range / Remote ID over Bluetooth 5** (`dsp/blewide.ts`; FORK edits in btle's worker wiring and the BLE screen:
  LONG RANGE chip). The HackRF takes 2399–2419 MHz at 20 MS/s; channel 37 is cut out all the time (mix + a 10-sample CIC
  of order 2, its nulls on the neighbouring channel centres, every tenth sample: 2 MS/s) into the existing 1M + Coded
  decoders; an ADV_EXT_IND whose AuxPtr names a data channel in the span (0–6) and 1M or Coded becomes a job over the
  time it names (the block it ended in, the longest primary and auxiliary packets), cut out of the last 0.45 s of raw
  samples and decoded with that channel's whitening. The AUX_ADV_IND goes to the page as any BLE packet, so its 0xFFFA
  service data makes the drone card. 0.44 s of CPU per second of signal (Node). Fixed on the way: the LE Coded receiver
  armed its access address window once, a few symbols into the preamble, which out of noise or silence closed before the
  address ended (its test had sent alternating symbols before the preamble, which kept re-arming it): the window now
  follows the last symbol that passed. Verified: `test/blewide.test.ts` — a Coded S8 ADV_EXT_IND on 37 pointing 3 ms
  ahead to channel 3, whose AUX_ADV_IND carries a Remote ID pack (basic ID, operator ID), in one 20 MS/s capture with
  noise: followed, the pack read; a pointer to channel 20 is counted, not followed; `test/blecoded.test.ts` adds packets
  out of noise and silence. Chromium: the chip toggles, a channel chip leaves it. Not done (row above): 2M, channels
  outside the span (about four in five), AUX chains. Hardware: a Bluetooth 5 Remote ID module (Dronetag, BlueMark,
  DroneBeacon) or a phone app advertising extended on Coded, HackRF, LONG RANGE: its drone card fills in.
- **FreeDV 1600** (`dsp/freedv/`: `fdmdv.ts` is codec2's fdmdv.c — 16 DQPSK carriers 75 Hz apart at 50 baud plus the
  BPSK pilot, centred on 1500 Hz at 8 kHz, pilot-FFT coarse frequency, fine tracking, timing, freq_state sync;
  `freedv1600.ts` is freedv_1600.c — two modem frames per 40 ms codec frame, the (23,12) Golay over the first 12
  excitation bits, the varicode text bit and its rebuild; Codec 2 1300 added to upstream `hamid/codec2.ts` under FORK).
  DIGITAL → FREEDV switches to USB, resamples the 48 kHz audio to 8 kHz, AGCs it, and plays the speech in place of the
  receiver audio while the modem holds a checked sync (freq_state 2/3; its first-look state comes and goes on noise, so
  nothing is played or printed from it). Text arrives a line at a time; sync and SNR as status lines.
  Verified: `test/freedv.test.ts` — Golay corrects 3 errors; varicode round trip; 400 frames with text through 8 dB SNR
  (3 kHz) and a 40 Hz offset → BER < 2 %, text decoded; the 48 kHz DIGITAL decoder at 12 dB and −25 Hz gives sync, the
  text line and speech; 8 s of noise gives no sync, text or speech; Codec 2 1300 frames decode to finite PCM. The
  modem alone round-trips with 0 bit errors (offset 0 and 30 Hz). Not done: 700D/700E (own row), the 1600 test-frame
  BER mode, soft-mute on high BER. Hardware: 14.236 MHz USB (the FreeDV calling frequency; 7.177, 3.625 MHz too) on an
  HF-capable radio, or a FreeDV GUI transmitting 1600 into a dummy load / audio loop; check sync, SNR and the callsign
  text against the FreeDV GUI's own receive.
- **ARDOP monitor** (`dsp/ardop/`: `ardop.ts` the frame table, parity, CRC-16, RS and Packed6 call / grid codes after
  ardopcf's ARDOPC.c / Modulate.c / Packed6.c / StationId.c / Locator.c, with its own receiver rather than a port of
  SoundInput.c; `decoder.ts` the DIGITAL wrapper). The two-tone leader is a 1500 Hz carrier reversing every 20 ms:
  three detector banks (1484 / 1500 / 1516 Hz) find it and its timing, the rotation between symbols gives the
  offset, the first symbol that does not reverse is the sync; the 10 frame-type symbols must pass both parity checks
  and show clear tones (a sync called inside the leader reads two-tone symbols). The search pauses during a decoded
  frame's payload. Lines: `ConReq500M  K1ABC-1 → W2XYZ`, `IDFrame  K1ABC  FN42ab`, `ConAck500  their leader 240 ms`,
  `DataACK  Q 80`, `4FSK.500.100.E  session 5C · 43 bytes "..."`; PSK / QAM / 600 baud frames are named with their
  session only (own row). Verified: `test/ardop.test.ts` — RS / CRC / Packed6; a 9-frame session (all 4FSK kinds at
  50 and 100 baud) decodes exactly at 10 dB / +12 Hz and at 3 dB / −20 Hz (SNR in 3 kHz); a PSK frame is named and a
  corrupted 4FSK frame fails; 20 s of noise, a steady 1500 Hz tone and swept tones give nothing; the 48 kHz DIGITAL
  path gives the lines. Offsets beyond about ±22 Hz start to drop frames. Not done: PSK / QAM data, 600 baud,
  reassembling ARQ data across frames. Hardware: Winlink ARDOP RMS frequencies (e.g. 7.10x / 10.14x / 14.10x MHz USB
  dial) or two ardopcf instances through a sound loop; compare with ardopcf's own log.
- **Digital SSTV / HamDRM** (`dsp/hamdrm/`: `tables.ts` the modes, carriers, pilots, FAC positions and the super frame's
  cell map (QSSTV's TableCarrier.h / TableCarMap.h / CellMappingTable.cpp); `coding.ts` the multilevel coder: punctured
  K=7 code with tail patterns, bit interleavers, energy dispersal, QAM maps, the 48-bit FAC (callsign 3 characters a
  frame), MSC level sizes (MLC.cpp, ChannelCode.cpp, ConvEncoder.cpp...), with a soft Viterbi and multistage
  demapping written here; `rx.ts` the receiver, written here: complex band filter, the DC carrier (350 Hz) to 0, 12 kHz;
  guard correlation for mode / timing / fraction; frame sync from symbol 0's time references (best symbol over a frame,
  clear margin, confirmed a frame later: mode E has only eight); pilots interpolated along time then across carriers;
  a running oscillator for the offset; FAC; super frame MSC stream; symbol deinterleaver; `mot.ts` packets (one per
  MSC frame, CRC-16), data groups, MOT header / body segments by transport ID, ContentName; `decoder.ts` the DIGITAL
  wrapper; `src/hamdrm-ui.ts` the panel: status, segments, pictures and download links).
  Verified: `test/hamdrm.test.ts` — FAC / MLC / Viterbi round trips (4 / 16 / 64-QAM, both protections); mode A 16-QAM at
  20 dB, B SO1 64-QAM at 22 dB, E 4-QAM at 12 dB, A SO1 16-QAM long interleave at 18 dB: callsign and every MSC frame
  bit-exact (but the last, which has no pilots after it); a 1.8 kB JPEG through MOT, packets and the whole chain at
  20 dB, byte-exact; the 48 kHz DIGITAL path gives the status line and the file; noise gives no frame. Chromium: the
  tile and panel open with no console errors. Not done (own row): QSSTV's RS-coded files, BSR, JPEG 2000 display (the
  .jp2 is offered as a download). Not checked against a real EasyPal / QSSTV transmission. Hardware: 14.233 MHz USB
  (the digital SSTV frequency; 7.173, 3.735 too), or QSSTV transmitting HamDRM into a sound loop; compare the callsign
  and the picture with QSSTV's own receive.
- **FreeDV and HamDRM (not started, recorded here):** FreeDV 1600 needs the FDMDV modem (16 DQPSK carriers + pilot,
  codec2's fdmdv.c) and the Codec 2 1300 mode (codec2.ts has 3200 and 1600; 1300 reuses 1600's scalar LSP tables);
  700D / 700E need codec2's OFDM modem, its LDPC code and the 700C codec (newamp1 with its VQ tables). Each is a port of
  its own. HamDRM (EasyPal / QSSTV) is DRM mode B OFDM, MSC with multilevel coding and a file layer; QSSTV's receiver
  leans on Numerical Recipes code that cannot be copied. All three stay open items.
- **Jamming detection** (`dsp/jam.ts`; FORK edits in the worker (the processor; the band and tuning come with the app
  message), main.ts (the Jamming app: band chips 319.5 / 345 / 433.92 / 915 / GPS L1 and SCAN ALL, the status panel,
  alert cards, log), radio.ts (APP_NEEDS), export/event.ts (`jam.alert`); `test/jam.test.ts`): our own design. 1024-point
  spectra (16 a 100 ms tick, at any rate), the edges and the DC spike left out; each band learned first (10 s: its median
  floor, and carriers already there marked known), then BARRAGE = the floor ≥ 8 dB over the learned level for 2 s,
  CARRIER = one new carrier ≥ 20 dB over the floor at the same frequency for 4 s, SWEEP = a narrow signal (each ~1 ms
  frame's peak ≥ 15 dB over the frame's mean) that covers ≥ 30 % of the band within a second, for 2 s (found while
  testing: frames a fixed time apart alias with a sweep's period and land on the same few places, so the span covered
  counts once ten places differ; a sweep spread over a tick also lifts the floor, so it is not also called a barrage).
  An alert closes after 2 s without it. Bands tuned 500 kHz off (2 MHz off at 20 MS/s for 902-928 MHz) so the target
  is not on the DC spike; SCAN ALL dwells 20 s a band, keeps each band's learned baseline, and stays on a jammed band.
  Tests: noise, a sensor's bursts every 2 s and a 0.6 s key fob raise nothing; a 12 dB floor rise for 5 s (start and end
  within 0.4 s); a carrier 300 kHz up for 6 s found at its frequency, and none for a carrier there all along; chirps
  across ±400 kHz at 10 and 27 sweeps a second; the worker processor on int8 IQ with a remembered baseline per band, its
  log lines, and `jam.alert` on the export bus. Browser (Chromium): the tile, band chips, SCAN ALL, the empty state, no
  console errors. Not done: frequency-hopping systems that transmit continuously could look like a sweep (alarm radios
  send bursts, so they do not); no position or direction for the jammer (the fox hunt row). Hardware: a signal generator
  or a second SDR transmitting into a dummy load next to the receiver (never over the air): a steady carrier on 433.92
  MHz for 5 s → CARRIER; wideband noise → BARRAGE; a swept tone → SWEEP; then a real alarm sensor's test button and a
  key fob held down → nothing.
- **GPS L1 monitor** (`dsp/gps/acq.ts`; FORK edits in the worker (the processor), main.ts (the GPS Monitor app: status,
  spoofing flags, the jamming line, satellites with C/N0, Doppler and code phase), radio.ts (APP_NEEDS: 1575.42 MHz at
  2.048 MS/s); `test/gps.test.ts`): written from IS-GPS-200: the C/A codes (G1, G2 and Table 3-Ia's tap pairs), the
  parallel code-phase search at 2.048 MS/s (one FFT per millisecond and Doppler bin, one inverse per PRN, 20 ms summed),
  C/N0 from the peak over the mean. A wide search (±40 kHz in 500 Hz bins: a radio's clock is ±20 ppm at L1) finds the
  clock; then ±6 kHz around it, so Dopplers are the satellites' own; the search runs in slices of 12 ms CPU per IQ buffer.
  The jamming detector (dsp/jam.ts) runs on the same IQ. Spoofing flags (heuristics): UNIFORM (4+ satellites within
  1.5 dB), STRONG (above 51 dB-Hz as measured), DOUBLE (a PRN at two code phases). Found while testing: noise alone
  reached a peak/mean of 3.9 over the wide search at 10 ms, so 20 ms (noise under 3, threshold 4, about 35 dB-Hz);
  strong signals leak into other PRNs through the codes' cross-correlation and raise the noise everyone sees, so PRNs
  more than 15 dB under the strongest are dropped and the STRONG limit is on the measured scale. Tests: PRN 1-10's first
  10 chips against Table 3-Ia (octal) and every code's 512 ones; five satellites at 38-48 dB-Hz with the clock 18 kHz
  off: PRN, Doppler (±250 Hz), code phase (±0.6 chip), C/N0 (±3.5 dB); noise finds nothing; a spoofer (five at 62
  dB-Hz over a real PRN 5) raises UNIFORM, STRONG and DOUBLE; the worker processor on int8 IQ. Browser: the app opens,
  no console errors. Not done: tracking, navigation data and a position fix; Galileo / GLONASS; a real off-air
  recording. Hardware: an active GPS patch outdoors with bias-tee power (RTL-SDR Blog V3/V4 or HackRF): 6-10
  satellites at 35-50 dB-Hz within a minute, the clock offset steady; then a GPS simulator (e.g. gps-sdr-sim into a
  dummy load, never over the air) should raise UNIFORM / STRONG.
- **Rogue cell heuristics** (`src/cell-watch.ts`; FORK edits in main.ts: the Cell app's WATCH tab, its count of flagged
  cells, each snapshot through the watch, CLEAR; `test/cellwatch.test.ts`): rules of our own over what the Cell app
  already decodes (identity and broadcast metadata only), after the ideas in SeaGlass (Ney et al., PETS 2017) and EFF's
  Crocodile Hunter: TEST PLMN (MCC 001 / 999), UNKNOWN OPERATOR, IDENTITY CHANGED (the same frequency + PCI, another
  cell identity / TAC / PLMN), DUPLICATE IDENTITY, LONE TAC (none of the operator's other cells use it, while they
  agree), BAIT RESELECTION (priority 7 above the operator's others, q-RxLevMin −140 dBm, priority 7 with q-Hyst 0),
  NO NEIGHBOURS (no SIB4 / SIB5 while the operator's complete cells send them), IMSI PAGING, CLOCK OFF (SIB8 / SIB16
  time over a minute from the device), LOUD (20 dB over the operator's other cells on the band). Shown as reasons to look
  closer, not proof. Tests: four ordinary cells of one operator raise nothing; a fake with a test PLMN raises TEST PLMN,
  BAIT RESELECTION, CLOCK OFF and IMSI PAGING; one mimicking the operator raises LONE TAC, BAIT RESELECTION, LOUD and
  NO NEIGHBOURS; an identity swap and a cloned identity; an unknown operator is info only. Browser: the tab shows and
  hides, no console errors. Not done: checking cells against a database (OpenCellID; a network lookup would send where
  you are), 2G / GSM (where most catchers downgrade phones: no GSM decoder here yet), NR. Hardware: AUTO for a few
  minutes in a familiar place should flag nothing (or only UNKNOWN OPERATOR for a small carrier); a lab cell (srsRAN or
  an LTE test set with PLMN 001-01 into a dummy load / shielded box, never over the air) should raise TEST PLMN.
- **Site Survey** (`dsp/survey.ts`, `src/site-survey.ts`; FORK edits in the worker (the processor: each retune hands the
  last span's pass to the page), main.ts (the Site Survey app: presets, LEARN / WATCH, SAVE / LOAD / NEW SITE, REPORT,
  JSON, new-emitter cards, the log), radio.ts (APP_NEEDS); `test/survey.test.ts`): our own design. Each span is visited
  for 3 s (the first 0.25 s skipped: IQ still in flight from the last tuning): 100 ms spectra (16 × 1024 points), every
  bin's highest level above the tick's floor (the median) and its share of ticks 10 dB over it. LEARN merges passes
  into the site's baseline (the highest per bin); WATCH reports a NEW EMITTER where a pass stands 10 dB or more above
  anything the baseline held within ±2 bins and 15 dB over the floor (grouped by adjacent bins, keyed per 25 kHz,
  counted per pass), and lists baseline signals now gone. Relative to each pass's floor, so gain changes do not read
  as changes. Presets: alarm / ISM bands (315, 319.5, 345, 390, 418, 433.92, 868.3 MHz at 2 MS/s, 500 kHz off the
  DC spike; 902-928 MHz at 20 MS/s on a HackRF), UHF 400-470 MHz and a custom range (steps of 80 % of the rate).
  Sites saved in localStorage (nothing sent anywhere); the report is a self-contained printable HTML page (spans with
  their floor, baseline emitters and new ones; the new emitters with first and last seen). Tests: a span learned with
  two signals finds a third at its frequency, raises nothing for 12 dB more gain, counts a repeat without raising it
  again, lists a stopped signal as gone; the JSON round trip and the report (escaped site name); the worker hands over
  a pass on retune. Browser: presets, custom range, WATCH, SAVE and REPORT (a download), no console errors. Not done:
  new emitters on the export bus (they are found on the page, not in the worker); bursts shorter than a pass's ticks
  are only caught when they fall in one; no absolute power calibration. Hardware: LEARN for 3-4 passes in a room, then
  WATCH and key a handheld or press a key fob on one of the preset frequencies: a NEW EMITTER at its frequency; SAVE,
  reload the page, LOAD: the baseline is back; REPORT opens and prints.
- **Fox Hunt** (`dsp/foxhunt.ts`, `src/foxhunt.ts`; FORK edits in the worker (the processor, the channel from the app
  message), main.ts (the Fox Hunt app: frequency and presets, width, gain, COMPASS / MANUAL heading, PEAK / NULL, the
  level, the polar plot, CLEAR), radio.ts (APP_NEEDS); `test/foxhunt.test.ts`): our own design. The radio sits 250 kHz
  above the fox (off the DC spike); 1024-point spectra about 40 times a tick give the channel's level (dBFS: a full-scale
  tone reads 0) and its SNR over the span's median, and each 100 ms keeps its strongest moment (a fox keyed on and off
  reads at its on level). The page bins levels by heading in 36 sectors of 10° (the strongest per sector, 2 minutes);
  the bearing is the circular mean of sectors within 3 dB of the best (PEAK: a beam, or the radio held against the
  chest; NULL: the weakest, for a loop). Heading from deviceorientationabsolute (Android) or webkitCompassHeading
  (iOS, permission asked on the tap), or a slider. Found while testing: the level read 1.8 dB high (the Hann window's
  Σw² is 3N/8, not N/4). Tests: a carrier in the channel reads (SNR > 25 dB), one 100 kHz away does not, 20 dB less
  reads 20 dB less, the level is the tone's own power; an on/off fox reads as a steady one; a lobe toward 70° found
  within 8°, a null toward 250° in NULL mode, too few or aged-out sectors give nothing; compass headings. Browser: the
  app, MANUAL heading, presets, no console errors. Not done: time-difference or Doppler DF (needs two receivers or an
  antenna switcher), a map with bearing lines. Hardware: a handheld on 146.565 MHz low power in a park, a phone with a
  compass, the HackRF / dongle with a small Yagi: turn slowly, the bearing should point at the handheld within one or
  two sectors; walk toward it and step the gain down as it saturates.
- **Horus Binary** (`dsp/ham/horus.ts`; FORK edits in the worker (the decoder, its packets to the page) and main.ts
  (the DIGITAL tile, packets with a position to Ham Map as DV stations "HORUS<id>"); `test/horus.test.ts`): layer 2
  ported from horusdemodlib (LGPL-2.1): the "$$" unique word, Golay (23,12) parity per 12 payload bits, the algebraic
  interleaver (b 337 / 389), the 16-bit DVB additive scrambler, CRC-16; the v1 / v2 layouts from decoder.py. Its
  decoder never Golay-decodes the last, partial word: those bits are taken as sent (the code is systematic) and the CRC
  decides. Modem written here: 4FSK at 100 baud, the tones as the strongest evenly spaced peaks of the last 4 s, fitted
  to a line and smoothed (found on horusdemodlib's v2 sample: the raw peaks, smeared ±30 Hz at 270 Hz spacing,
  decoded 1 packet of 8; the fit over 4 s decodes all 8), ten symbol phases, a collector for every unique word (a false
  match in the preamble must not hide the real one: found while testing), the last 4 s replayed when the tones lock.
  Tests: CRC check value, Golay, interleaver; v1 and v2 through the codec with 20 bit errors; the modem at 270 and
  200 Hz spacing through noise; noise gives nothing; horusdemodlib's own samples (fixtures, LGPL-2.1): the v1 packet at
  Eb/No 4.5 dB ending 1C9A9545 and all eight v2 packets including ...0102030405060708091DBB, as its CMake tests expect.
  Not done: Horus v3 (ASN.1) and the payload-ID → callsign list (fetched from GitHub by horusdemodlib: a network
  request), RTTY telemetry. Hardware: a Horus balloon launch (they are announced on the UKHAS / Project Horus lists),
  usually 434.200-434.660 MHz USB; compare with horus-gui and the SondeHub-Amateur map.
- **NRF24** (`dsp/nrf24.ts`; FORK edits in the worker (the processor; rate, IF and legacy from the app message), main.ts
  (the NRF24 app: channel, SCAN, rate, LEGACY, devices by address, the log), radio.ts (APP_NEEDS 2.4 GHz);
  `test/nrf24.test.ts`): written from the nRF24L01+ specification: GFSK at 250 kbit/s, 1 or 2 Mbit/s, MSB first, the
  preamble 0xAA / 0x55 by the address's first bit, 3-5 byte address, ESB's 9-bit control field, 0-32 byte payload, CRC-8
  (0x07 from 0xFF) or CRC-16 (0x1021 from 0xFFFF) over address, control field and payload. Promiscuous, as Travis
  Goodspeed's sniffing: after a preamble every address width and frame shape is tried and the CRC decides. The channel
  1 MHz off the radio's centre (DC spike), mixed down, a one-bit low-pass, the FM discriminator; bursts gated on energy
  10× the floor and searched only at their start (one preamble byte alone would find frames in noise), the carrier
  offset as the mean of the first 8 bits, one bit stream per sample phase. Found while testing: the floor must start from
  the first samples' mean (from zero, the first noise was a burst that never ended). Tests: ESB at 2 Mbit/s (5-byte
  address, PID, 10-byte payload, CRC-16, 80 kHz off, 20 dB), 1 Mbit/s (3-byte address, CRC-8, no-ack), 250 kbit/s
  (4-byte), an empty ACK; legacy ShockBurst with LEGACY; a flipped bit and noise give nothing; the CRC-16 check value.
  Browser: the app, rate and channel, no console errors. Not done: following frequency-hopping devices (SCAN finds them
  on one channel at a time), decrypting anything (many keyboards encrypt; by design), Bluetooth-mode nRF52s (the
  Bluetooth app). Hardware: a HackRF near a cheap 2.4 GHz wireless mouse or an nRF24 sensor (an Arduino with an
  nRF24L01 module and the RF24 library's GettingStarted sketch: channel 76, 1 Mbit/s, address "1Node"): its address
  and payloads should appear; compare with an nRF24 sniffer (e.g. a second module in promiscuous mode).
- **Analog TV** (`dsp/atv.ts`; FORK edits in the worker (the processor; channel and IF from the app message), main.ts
  (the Analog TV app, id `atvx`: US / Europe plans, channel chips, SCAN, the picture), radio.ts (APP_NEEDS);
  `test/atv.test.ts`): the vision carrier (AM-VSB, negative modulation) mixed to 0 Hz, its envelope low-passed over 0.25
  µs (video under ~4 MHz, the first null near the sound carrier's beat) and handed to the FPV app's own video code
  (lookForVideo: the standard by line rate and the sync polarity; buildField: a field in grayscale). The vision carriers
  of US channels 2-36 (FCC 47 CFR 73.603) and European E2-E12, 21-69. 40 ms looked at every 250 ms; 20 MS/s on a
  HackRF (2 MHz off the carrier), 2.4 MS/s on a dongle (a blurred picture). Tests: NTSC and PAL with a sound carrier
  and noise: the standard, and a field whose eight bars rise from black to white; noise is not video; the channel
  plans. Browser: the app, region, a channel, no console errors. Not done: colour (NTSC / PAL chroma), the sound
  carrier (FM, 4.5 / 5.5 MHz up), SECAM, teletext / closed captions. Hardware: an RF modulator (an old games console
  or VCR's channel 3 / 4 output, or a CCTV modulator) into a dummy load or a short wire near the HackRF: its picture,
  in black and white; where low-power analog stations still broadcast, SCAN finds them.
- **Feld Hell** (`dsp/ham/hell.ts`; FORK edits in the worker (the strip to SSTV's picture panel, PSK31's
  centre buttons) and main.ts (the DIGITAL tile, the panel without SSTV's or WEFAX's buttons, the caption);
  `test/hell.test.ts`): written from the mode's definition: one keyed tone, 245 pixels a second, 14 to a column. The
  envelope against a slowly decaying peak and floor, 14 pixels a column, a 300-column strip with each column drawn twice
  (the Hell display: readable whatever the column phase). No font needed: Hell is a picture of the text. Tests: random
  glyph-like columns come back with ≤ 2 % of pixels wrong clean and ≤ 8 % at 0 dB in 2500 Hz (best alignment). In
  Chromium: "HI 73 HI 73" drawn by a 5×7 font, played through AUDIO IN, reads in the strip. Hardware: Feld Hell nets
  around 3.580, 7.077, 14.063 MHz USB (and the Feld Hell Club's sprints); compare with fldigi.
- **PSK63 / PSK125 / QPSK31** (`dsp/ham/psk.ts`, beside the upstream PSK31 decoder, untouched; FORK edits in the worker
  (three decoders on PSK31's centre buttons) and main.ts (the DIGITAL tiles, USB/LSB)), `test/psk.test.ts`): BPSK at 62.5
  and 125 baud as PSK31; QPSK31 after fldigi: the K=5 code (0x17, 0x19), fldigi's phase mapping (pair 0 → 180°, 1 → +90°,
  2 → 0°, 3 → 270°), soft bits from the phase change and a Viterbi decoder (30-bit traceback). Demodulator (written here,
  better than the upstream structure it started from, found while testing): the symbol centre from the smoothed
  per-phase envelope, chosen once a symbol; a pulse-shaped matched filter over the whole symbol around it; and a real
  frequency-tracking AFC (a tracked rate whose running total turns each symbol back; a fixed phase, as the upstream loop
  applies, cancels in differential detection and corrects nothing), fast for the first 64 symbols. Tests: clean text
  exactly in all three; PSK63 at −4 dB and PSK125 at −1 dB in 2500 Hz, 3 Hz off; QPSK31 at −6 dB, 2 Hz off (measured:
  clean to −4 dB at 0-4 Hz off, a character or so lost at −8); noise and a plain carrier give no text. Hardware: 14.070
  MHz USB (PSK63/125 around 14.070-14.073, QPSK31 rarer); compare with fldigi.
- **JT9** (`dsp/ham/jt9.ts`; `wsprStackDecode` takes the code's length (WSPR 81 bits, JT9 103); FORK edits in the worker
  and main.ts beside JT65's (the DIGITAL tile, JT65's dials); `test/jt9.test.ts`, fixture
  `test/fixtures/wsjtx-jt9-130418_1742-4000sps.wav`): after WSJT-X. 85 symbols of 0.576 s, 9-FSK at 1.736 Hz (tone 0
  sync on 16 symbols, tones 1-8 three Gray-coded bits each); packjt's 72 bits + 31-bit tail through the K=32 code
  (WSPR's polynomials); bit-reversal interleaving. Audio at 7111 Hz (a symbol is 4096 samples); half-symbol spectra
  with half-tone bins; the sync tone searched over 200-2700 Hz, DT −2.5..+5 s, required on in the sync symbols and off in
  the data ones; refined; symspec2's bit soft values; the WSPR stack decoder; JT65's unpacking; one line per message
  (a strong signal's weaker copies elsewhere are dropped). Also, JT9 and JT65: bins far below the band's typical level
  are left out instead of being normalised up (found with audio band-limited to 2 kHz: they took every candidate).
  Tests: the frame's sync and data tones; three stations at −10, −18, −24 dB decode with frequency, DT and SNR (±3 dB);
  noise gives nothing; WSJT-X's real JT9 sample (samples/JT9/130418_1742.wav, resampled to 4000 Hz for the fixture)
  gives seven stations: K1JT N5KDV EM41, JA1KAU PD0JAC −23, TF3G N7MQ CN84, G7CNF N4HFA EL89, K1JT KF4RWA 73,
  CQ M0WAY IO82, CQ GM7GAX IO75 (calls and grids that agree with each other, so real, not chance). The recording also
  checks JT65's message packing, which JT9 shares. Hardware: as JT65 (14.076 / 14.078 MHz USB); compare with WSJT-X.
- **MSK40** (in `dsp/ham/msk144.ts`; the frame search generalised over frame length, sync positions and frame decoder;
  `test/msk144.test.ts`): after WSJT-X. When no MSK144 frame decodes in a ping, its 20 ms frames are tried as MSK40: the
  reversed sync word, matched-filtered bits, BP over the (32,16) code (bpdecode40's checks, encode_msk40's generator and
  column order), then msk40decodeframe's tests (≤ 3 sync bits wrong, ≤ 4 code bits off the hard decisions, their summed
  reliability < 0.65, an R / RRR / 73 report). Shown only when the 12-bit hash (WSJT-X's lookup3 over the 37-character
  "CALL1 CALL2") matches a pair of calls seen together in an MSK144 decode lately: tried at every offset, a 32-bit code
  matches by chance (WSJT-X's own sample gave three such "<hash>" decodes when bare hashes were shown, so they are not).
  Tests: the generator and the parity checks agree for every report and a spread of hashes; after "K1ABC W9XYZ R-09",
  a "<W9XYZ K1ABC> RRR" ping decodes, and a ping from a pair never seen gives nothing; the two real recordings still give
  exactly their three messages. Hardware: as MSK144; short messages follow a QSO's full ones.
- **JT65** (`dsp/ham/jt65.ts`; FORK edits in the worker and main.ts beside FT8's: the DIGITAL tile, A/B/C chips, the HF
  JT65 dials plus 6 m and 2 m EME, the 60 s countdown, its own empty text; not Ham Map spots; `test/jt65.test.ts`):
  after WSJT-X and Karn's RS codec (ported). 60 s slots; 126 symbols of 0.3715 s, the sync tone on the pattern's 63
  symbols, the data 2-65 spacings above it (2.69 Hz ×1/×2/×4); RS(63,12) over GF(64), 7×9 interleave, Gray code;
  packjt's 72-bit messages (calls, grid / report / RO / RRR / 73, CQ nnn, QRZ, free text; the v2 CQ/QRZ/DE prefix and
  suffix forms on receive). Audio at 5512.5 Hz (a symbol = 2048 samples); half-symbol spectra, each bin against its
  median; the sync pattern searched over 200-2700 Hz and DT −2..+4 s; refined; 64 tone powers a data symbol; hard
  decisions ranked by reliability; Karn's Berlekamp-Massey with 0-48 of the least reliable erased, then 1500 random
  reliability-weighted erasure sets. Against false decodes (each found while building): the sync tone must be on in the
  sync symbols and off in the data ones (ratio ≥ 2: a carrier or another mode gives ~1); the decoded tones must average
  ≥ 3.5× their symbols' medians (5× for free text); no tone value more than 12 times in the codeword (a near-all-zero
  message is a steady tone); nothing inside an already decoded signal's band. Tests: messages pack and unpack back;
  RS corrects 25 errors and fills 51 erasures, 26 errors do not give the message; interleaving undoes itself; the
  frame's sync and data tones; three JT65A stations (−8, −16, −22 dB in 2500 Hz) decode with frequency (±1 Hz), DT (±0.1
  s) and SNR (±2 dB), no echo of the strong one; JT65B and C at −22 dB; noise, a carrier and a strong random 9-tone
  signal give nothing in A, B and C; the live path (48 kHz, clock stubbed) decodes 52 s into its minute. Measured while
  building: A and C decode every time at −23 dB, none at −24 (WSJT-X's KV decoder reaches about −25); 24 noise-only
  slots gave nothing; about 0.4 s a slot. In Chromium: the JT65 tile, its submode chips and dials.
  Not done: no real JT65 recording decodes here to check against: WSJT-X's JT65B samples are weak EME meant to be averaged
  over several transmissions, and DL7UAE's is 26 s long (a JT65 transmission is 47 s); WSJT-X's JT9 sample gave no JT65
  decode, as it should. Also not done: averaging, deep search, EME shorthand messages, type-1 prefix / suffix calls.
  Hardware: a HackRF with a wire antenna on 14.076 MHz USB (JT65A; less busy than in its day, so try evenings or 10 m /
  6 m openings); compare with WSJT-X in JT65 mode.
- **FreeDV 700D / 700E** (`dsp/freedv/{ofdm700,hra,codec2_700c,newamp1-tables,freedv700}.ts`; FORK edits in
  `hamid/codec2.ts` (`synthH`: synthesis from a given phase spectrum and gain, which `synthFrame` now calls), the worker
  (two DIGITAL decoders, analog muted while they run) and main.ts (two DIGITAL tiles, USB); `test/freedv700.test.ts`):
  a port of codec2 (David Rowe, LGPL-2.1): ofdm.c's modem in both modes (700D: 17 carriers, 18 ms + 2 ms CP, 8-symbol
  frames, edge pilots; 700E: 21 carriers, 14 ms + 6 ms CP, 4-symbol frames), the acquisition (pilot correlation over
  ±40 Hz), fine timing, frequency tracking, pilot phase estimation, the unique word and the voice1 / voice2 sync
  machines; the HRA_112_112 / HRA_56_56 repeat-accumulate LDPC codes (sum-product) and the Golden prime interleaver;
  Codec 2 700C (newamp1: two 9-bit VQ stages of a 20-point mel spectrum, energy, log pitch, post filter, 25 → 100 Hz
  interpolation, minimum phase from the magnitudes) on upstream's sinusoidal synthesis; the txt bits through varicode.
  Verification: synthetic round trips (encoder → modem → decoder) in both modes clean and at ±27–45 Hz with noise
  (raw BER a few %, ≥ 10 of 16 frames through the LDPC; probes: +7.5 dB SNR in 3 kHz 16/19 frames, +1.4 dB 14/19,
  −3 dB 5/18), the 700C decoder's pitch and level from its indexes, text and speech through the DIGITAL decoder at
  48 kHz; noise decodes nothing. Not checked against a real FreeDV transmission or codec2's own C output (building
  codec2 here was not possible), so the speech quality is unverified; 2020 / 2020B (LPCNet) are out of scope.
  Hardware: 14.236 MHz USB (the FreeDV calling frequency; 7.177, 3.625 too), or FreeDV GUI transmitting 700D / 700E into
  a sound loop through AUDIO IN; compare text, sync and speech with FreeDV GUI's own receive.
- **UI: the grouped Home and a shorter bar** (`src/ui/launcher.ts`, `src/ui/launcher-view.ts`, `src/ui/glyphs-fork.ts`; FORK
  edits in main.ts (renderLauncher, noteOpened, the bar's keys), glyphs.ts (the fallback) and a FORK block at the end of
  styles.css; `test/launcher.test.ts`). Sixty-odd apps under upstream's four headings made one endless row on Home and
  in the bar. Home is now one scrolling page: the waterfall, volume and bands, then a pinned search box (by name or by
  what an app hears: "planes", "wifi", "weather"), RECENT, and every app in one of nine plain-language groups that fold
  shut with a tap; EDIT hides apps (they wait under a folded HIDDEN group; search still finds them). The bar holds the
  apps used lately, then the ones ticked in Settings, BAR; a bar never changed from upstream's every-app default starts
  from eight everyday apps, once. The fork's 24 apps that fell back to a generic dot have glyphs of their own.
  Verification: Chromium at iPhone 13 and 1400×900, no console errors; search, fold, EDIT / hide / DONE, RECENT and the
  bar exercised; the test checks every app in main.ts's APPS sits in exactly one group and has a glyph. Next: the app
  screens one at a time (long about text, crowded control columns), as the user picks them.
- **Wi-Fi HaLow** (`dsp/halow/{phy,mac,proc}.ts`; FORK edits in the worker (the processor, `case 'halow'`), main.ts (the app:
  region, the 2 MHz windows, SCAN, the access point cards; AppId, APPS, EMPTY, FORK_WF_APPS, the message route), radio.ts
  (APP_NEEDS: 931 MHz at 2 MS/s), ui/launcher.ts and ui/glyphs-fork.ts; `test/halow.test.ts`, `test/lib/halow.ts` (a
  transmitter written from the same clauses)): written from IEEE Std 802.11-2024 clause 23. One 2 MHz window at 2 MS/s:
  the S1G_SHORT 2 MHz PPDU on the whole window (64-point FFT, QBPSK SIG) and the S1G_1M PPDU on each 1 MHz half (32-point
  FFT, 4-symbol STF and LTF1, the six-symbol SIG with MCS 10 repetition), single stream, BCC, fixed pilots, MCS 0–9 and
  1 MHz MCS 10, normal and short GI. Schmidl-Cox on the STF's 8 µs period (lag N/4; a plateau that outlasts an STF is a
  carrier and is skipped), LTF1 timing by cross-correlation (adjacent lags summed: a decimated or real stream lands
  between samples), fine CFO from LTF1's repetition relative to the coarse estimate, the channel from LTF1, pilot phase
  per symbol, soft demapping weighted by |H|², the S1G interleavers (1 MHz 8 columns, 2 MHz 13), depuncturing, upstream's
  Viterbi, the scrambler seed from SERVICE, the FCS. MAC: the S1G Beacon (Extension frame, its own Frame Control bits:
  Next TBTT, Short SSID, ANO, BSS BW, Security), the S1G Beacon Compatibility (beacon interval), S1G Operation (width,
  operating class, primary / center channel → MHz by Annex E) and RSN elements; probe responses name a short SSID.
  Identity and metadata only. LDPC, STBC, traveling pilots, more than one stream and 4 / 8 / 16 MHz PPDUs are noted from
  their SIG, not decoded. Verification: the SIG CRC gives the standard's own worked example (0101); synthetic round trips
  for 2 MHz MCS 0, 2, 4 (short GI, an echo), 7, 8 and 1 MHz MCS 0, 1 (short GI), 3, 10 on both halves with ±3 kHz offsets;
  2 MHz MCS 0 decodes every frame at 3.9 dB SNR, 1 MHz at 4.4 dB (MCS 10 some at 2 dB); noise and a carrier give
  nothing, a carrier at 0.5 s per second of samples. Not checked against a real access point. Hardware: an RTL-SDR or a
  HackRF with a 900 MHz antenna near a HaLow access point or gateway, SCAN on, or tap the window of its channel;
  compare the SSID, BSSID and channel with the gateway's own status page.
- **Home area, US defaults, UP NOW & NEXT** (`web/test/launcher.test.ts`, `web/test/sat-sky.test.ts`): Home's groups
  with the area hold every app exactly once, popular first and rare last; the sky list puts a satellite up now first
  (checked against SGP4 mid-pass with the 2008 ISS element set) and one rising later after it, leaves out retired
  and orbit-less ones, and words the rows. Checked in Chromium with no location: Home opens on POPULAR NEAR WICHITA,
  RARELY HEARD folded; DECT opens on US DECT 6.0, GSM on 850, and DECT / analog TV / Devices / Jamming / GSM open
  scanning; Satellites lists passes for Wichita. Hardware: open Devices, Bluetooth and Drones on a HackRF and watch
  the band change on its own; open Satellites outdoors and check a pass it lists against Heavens-Above.
- **Antenna strip** (`web/test/antenna.test.ts`): quarter waves as cut (146 MHz → 49 cm, 1090 → 6.5 cm); FM and TV
  horizontal, land mobile vertical; GOES a dish, Inmarsat a patch, 137 MHz a V-dipole, satellites on 2 m a Yagi;
  every frequency from 100 kHz to 6 GHz gets a tip; an RTL-SDR past its range is told it needs a HackRF. Also fixes
  Prowl's hunt-on-open: leaving the app now pauses the hunt instead of recording STOP. Checked in Chromium on desktop
  and phone widths. Hardware: none needed.
- **Antenna strip, made by app.js**: GitHub Pages serves index.html with max-age=600 while app.js is revalidated, so
  for up to 10 minutes after a deploy a returning visitor got the new code on the old page, which had no strip. The
  strip is now created by `refreshAntenna()` and index.html is untouched. Checked by serving a page without it.
- **Your antennas** (`web/test/antenna.test.ts`): with the two H4M Pro whips (silver 14.5–47 cm, black 20–88 cm,
  measured from photos tip to connector base), FM 98.1 → black at 73 cm, 2 m → black at 49 cm, 433.92 → silver at
  16 cm, 1090 → a whip collapsed to ~20 cm (¾ wave), HF → black fully out; a fixed antenna made for the band wins;
  GOES says none of yours will do. Hardware: pull the black whip to 49 cm on a 2 m repeater and compare S-meter
  against fully out.
- **Antenna picture** (`web/test/whip-chart.test.ts`): the Comet SMA-W100RX2's section ends are the dimensions on its
  instruction sheet (1st edition, March 2019); the marks are read off the sheet's drawing and agree within 1 cm with
  the small scale printed on the tube, measured on two product photos. Air band → 72 cm (was 52–60), 2 m → 53 (was 49),
  433.92 → 24 (was 49), 1090 → pushed all the way in; off its marks the length is worked out plus 2 cm of connector,
  which is what makes the sheet's 900 MHz and 1.2 GHz marks come out right: FM 98.1 → 75, 915 → 25. From about 355 to
  510 MHz (remotes at 390, weather balloons, GMRS) a quarter wave is shorter than the whip gets, and pushed all the way
  in is the suggestion: modelled on a handheld it is about 2 dB better than three quarter waves toward the horizon, and
  2–3 dB worse for signals from high up. Hardware: compare 22 and 48 cm on the SIGNAL meter with a steady 462 MHz signal. 315 MHz keys lie inside U-Air's range
  and do not get its mark. The picture and the words are built from one pick. A saved
  Comet with the first figures (20.5 / 99) is corrected, one measured by hand is kept.
- **CardputerZero 0.1.0** (`cardputer/sdr/tests/sdr_tests.cpp`, 22 checks): FFT bin and waterfall column of a known
  tone; WFM 1 kHz tone through the full receiver (> 90 % of the audio); AM 700 Hz; SAME: a TOR header sent three
  times as AFSK, FM-modulated into noisy int8 IQ, decodes exactly (event, FIPS codes, call sign, times, 3 copies
  voted) with the 1050 Hz tone; noise alone decodes nothing; impossible times and malformed headers rejected. The
  same tests pass cross-compiled for aarch64 under qemu. DSP cost on x86: WFM 7 % of a core. Checked in the SDL
  simulator with a synthetic recording (two NOAA stations, a tornado warning): Weather Radio picks WX1 and shows the
  alert. Hardware: install the `.deb`, plug in the H4M Pro in HackRF mode, open Weather Radio (black whip at 44 cm,
  upright) and wait for Wednesday's RWT; check `top` shows the app under one core in Audio WFM.
- **CardputerZero Flights, 0.2.0** (`cardputer/sdr/adsb.*`, `modes.*`, `src/ui/flights.cpp`; `sdr/tests/adsb_tests.cpp`): published
  frames and built ones, sent as pulse-position int8 IQ at 2 Msps through the receiver, give the right call sign, altitude,
  position, speed, squawk and selected altitude; 14 dB over the noise, off tune and between samples still decodes; every
  single-bit error is repaired; one frame alone and 6 s of noise make no aircraft. Same results as arm64 under qemu. 5 % of
  an x86 core. Not ported: Mode A/C, MLAT, one-frame positions, the map. The radio restarts at 2 Msps on opening Flights and
  at 1.92 on leaving. Hardware, not yet run: open Flights by a window (whip collapsed, about 20 cm) with the H4M Pro and with an
  RTL-SDR, compare with the web app's Flights; go Flights, Audio, Flights a few times: sound and aircraft both come back.
- **Several radios at once** (`web/multi.html`, `web/src/multi/`, `web/test/multi.test.ts`; design in
  `docs/superpowers/specs/2026-12-22-several-radios-design.md`): one panel (a copy of the app) per radio, up to four. A
  signal tapped in Search or Looking Glass plays on another radio while the search goes on; SEND does the same from any
  app; one combined list; an app a dongle can't run is offered to the HackRF. Checked in Chrome with simulated radios: a
  HackRF at 20 Msps beside an RTL-SDR loses no samples at 60 frames a second; each panel opens only its own radio;
  another panel's radio is refused before it is opened; unplugging one leaves the other running; an H4M in Mayhem mode
  switches in its own panel, and returns to it with its app when plugged in again or after a reload; real mouse
  clicks under Chrome's normal autoplay rules move the sound; two dongles with one serial number get a panel each. Hardware, not yet run: H4M Pro and an
  RTL-SDR Blog V3 on separate USB ports; Search 144-148 MHz on one, tap a hit, hear it on the other; watch for lost
  samples on a hub.
- **ESP32 watcher** (`web/src/multi/espsdr.ts`, `watcher.ts`; tests in `web/test/multi.test.ts`): an ESP32 running
  ESPARGOS's ESP-SDR firmware gets a panel beside the radios (Web Serial): 2.4 GHz, and 5 GHz on a C5, as a line and a
  waterfall, the strongest signal named by Wi-Fi channel, busy channels in the combined list. The board computes the
  spectrum (`SPEC`); no app decodes from it. Protocol from esp-sdr / esp-web-sdr (both GPL-3.0). Checked against a
  pretend board. Hardware, not yet run: each chip on native USB and on a UART bridge; download a file over Wi-Fi and see
  that channel light up; unplug and TRY AGAIN.
- **Weather balloons heard further away** (`web/src/dsp/sonde/iqrx.ts`, `iqbank.ts`; `web/test/sonde-iq.test.ts`): RS41, DFM,
  M10 / M20, RS92, LMS6, LMSX and iMet-54 are also read from the channel's I/Q: every header is found and measured there
  (time, tuning, tone spacing), then the frame is followed through a phase trellis. Upstream's decoders keep running
  beside it until it has the balloon, so whatever they read is still read; a frame both read counts once. In simulation
  half the frames come through at (Eb/N0, before → now) RS41 17.6 → 7 dB, DFM 19.7 → 3, M10 and M20 12 → 8, RS92 12 → 4, LMS6 9 → 2,
  iMet-54 11 → 5. Tested with the sonde 1.5 kHz off tune, its clock 30 ppm out, either polarity, narrow and wide tones
  (RS41 ±1450-2900 Hz, DFM ±2000-3300 Hz), the transmitter off or a bare carrier between bursts, the 2.4 Msps radio's odd channel
  rate; noise and carriers decode nothing, and a bare carrier loses its channel after 6 s. On a HackRF Pro, receive only
  (23 Dec 2026, from recordings and live in the app): an RS41 falling through 20 km, 12 to 14 dB over the noise in 5 kHz on a base station
  antenna with AMP on, gave 44 to 51 frames a minute; the first 46 had the time, position and height SondeHub has for those frames. With AMP
  off (5 dB over the noise) 3 to 14 frames in 22 s against 17 with it. A short antenna beside the computer left the same balloon 9 dB under
  the noise: nothing decoded. Hardware, not yet run: any other type on the air, a balloon right after launch.
- **Where a balloon lands** (`web/src/dsp/sonde/land.ts`; `web/test/sonde-land.test.ts`): the forecast uses the height of the
  ground, how the fall slows in thick air, the winds the balloon met on the way up (or a wind forecast), and says how far off it may be.
  63 flights through real winter winds over the USA, heard from the launch on, median miss at 5 km / 3 km / 1.5 km up: 1.7 / 1.2 / 0.6 km; first heard at 10 km on
  the way up: 5.0 / 3.2 / 1.0 km (upstream's forecast: 13.7 / 5.5 / 2.4 km). At burst it can still be 14-18 km off. The stated circle holds the landing
  in roughly three flights of four. Scored on real flights: see the next entry.
- **Where a balloon lands: the winds forecast there** (`web/src/sonde-winds.ts`; `web/test/sonde-winds.test.ts`): the forecast could use forecast winds and
  the height of the ground, but nothing gave it either. Now Open-Meteo (CC BY 4.0, no key) is asked about the place where a balloon the radio
  hears is coming down, to about 1 km: once a balloon, again when that place moves far or after an hour, never about where you are and never for
  a recording. Without an answer the forecast works as before. Scored on SondeHub's tracks of the first four US balloons down on the evening of 23 Dec 2026, first
  heard falling at 20 km, how far off the landing was at 10 km up, without → with: 10 → 6, 31 → 2, 14 → 3, 15 → 1 km. Above the height where a
  balloon still falls oddly (one hung on at 15-20 km) it stays tens of kilometers off either way. The balloon this radio followed, compared with where SondeHub last had it
  (830 m up): from 10 km up 42 → 7 km off, from 5 km 14 → 2, from 3 km 5 → 1. Heard down to about 4 km up. The chase screen was checked with its recording: signal lost, no internet, phone and
  laptop size. Hardware, not yet run: a chase to the balloon itself.
- **Ham apps: what a listener ran into** (`web/test/ham-suite.test.ts`): Repeaters hears again after a visit to another app (its receiver kept
  the other app's centre frequency). Satellites: packets and FUNcube frames reach the screen, a tap or a hand tune moves the receiver
  and keeps its place while Doppler is followed, a weather bird's wide filter does not stay on, the 9600 Bd list sets FM
  and follows Doppler, Ham Radio gets its own frequency back, a refusal from CelesTrak no longer wipes the orbits in
  hand, a pass under way shows its real rise and height, and birds hardly anyone hears are not picked for you. The space
  station's packets are on 437.825 MHz (ARISS status page, 22 Dec 2026), AO-123 is new in the list. One position for all of them: the last fix, then the grid in Settings,
  then the built-in area. Logbook: words from an imported file cannot run as script, your own export comes back once, no invented
  report for FT8. Fox Hunt: a direction looked at again takes the level heard now. Ham Map: digital voice positions open their card, and stations heard
  through a satellite stay beside those on the ground. Callsigns of US islands and bases. Checked in Chrome with a simulated radio before and after.
  Hardware, not yet run: a space station pass on 437.825 with TRACK DOPPLER; Fox Hunt on a known carrier from two places.
- **Ham Radio: the squelch holds, and tuning lands on the channel** (`web/src/dsp/ham/noise.ts`, `web/src/ftx-line.ts`; `web/test/ham-radio.test.ts`):
  the squelch and the "over noise" figure measure from the span's noise, not from the channel's own past, which climbed into a
  station that kept talking and shut it off. 2 m tunes in 5 kHz steps (12.5 kHz missed most US repeaters), FM never narrows below 12.5 kHz by
  itself, REV can be switched back, plain audio returns after DMR / P25 / FreeDV, favorites keep their filter and decoder, the app
  no longer opens on Audio's broadcast station, and an FT8 line goes to the log with the right call, grid and reports.
  REV and the sound after DMR checked in Chrome with a simulated radio. On a HackRF Pro, receive only:
  a steady NOAA carrier kept the squelch (6 dB) open for 85 s, an empty channel stayed shut. Hardware, not yet run: a 2 m repeater
  with REV, plain FM after real DMR.
- **Audio: the squelch holds too** (`web/src/dsp/squelch.ts`; `web/test/audio-squelch.test.ts`, which runs the real worker): it opens on the
  channel's part of the spectrum against the span's noise, as the dial's meter shows it. The old floor climbed into a station that kept
  talking and cut it off (12 dB over the noise at SQL 6: after 5 s). Hunt and every app heard through the plain receiver get it too. SCAN
  keeps the old rule while it runs, so it stops and moves on when it always did (same hops to 10 ms, old worker against new), which also takes
  it off a carrier that never stops. A span under three channel widths (WFM below 600 kHz) keeps the old rule. On a HackRF Pro and an
  antenna, receive only (23 Dec 2026): a NOAA station 13 dB over the noise kept SQL 6 open 60 s of 60; at SQL 12 it was marginal, open 98 % of the time
  with 12 changes; SCAN passed two empty channels in 0.3 s, stopped on the station and moved on after 24 s. Two empty channels stayed open: a power
  supply's noise stood there in humps 50 to 500 kHz wide, one every 2.45 MHz. The squelch, the meter and Ham Radio's squelch now measure from the noise
  beside the channel (50 kHz each side, the quieter one), and both stay shut with the station still open. Hardware, not yet run: SQL 20 with a
  strong station, an empty channel right on the radio's spike.
- **Weather Balloons, small things** (`web/test/sonde-land.test.ts`): how far off the landing may be, DIRECTIONS to it (Google Maps, on a tap only),
  launch sites that fly on certain weekdays, DFM-09 / DFM-17 / iMet-4 named right, reported frequencies forgotten after 20 minutes.
  Page checked in Chrome with made-up balloons. Hardware, not yet run: DIRECTIONS on a phone during a real flight.
- **Weather Balloons, the chase** (`web/src/chase.ts`, `chase-ui.ts`, the measuring in `dsp/sonde/front.ts`; `web/test/sonde-chase.test.ts`):
  CHASE in a balloon's details opens a screen over the page: a map with you, the balloon and the landing circle, a countdown that runs on
  when the signal is lost, the way there (the arrow turns with the compass, or with the course while moving), and a signal meter that takes
  the radio's own gain steps out, so it keeps rising while the AGC turns down. Within 1 km (1.5 once there) of one that is down, the meter
  leads. A stepping radio stays on the chased balloon while it is silent. Blocked, approximate or missing location, no radio, a lost signal,
  overload and a tuner that sets its own gain each say so and what still works. A page the phone drops behind the map app offers to RESUME (6 h).
  SondeHub is not asked during a chase. Checked in Chrome at 360-1440 px with made-up balloons, and end to end with a made-up RS41 recording
  that goes silent. Hardware, not yet run: no real balloon has been chased. Try first: the meter on any RS41 on the bench from 100 m to 1 m
  (it must rise all the way, AMP and AGC on), the arrow against a real compass on Android and iPhone, then a whole flight.
- **Weather Balloons, flights kept and others' balloons listed** (`web/src/flights.ts`, `flight-store.ts`, `flights-ui.ts`, `sonde-near.ts`,
  `screen-on.ts`; `web/test/sonde-flights.test.ts`): FLIGHTS keeps every balloon heard (the last 100, IndexedDB) with its track, last position and
  landing forecast; a flight goes on where it was when the page is opened again within 12 h; SAVE GPX, one or all (GPX 1.1, own writer). Balloons
  SondeHub reported nearby are listed and mapped with their frequencies, from the one answer already asked for per place: it grows old, so the
  list says how old and what each should be doing by now, and drops them after 3 h. The screen stays on in Weather Balloons, the chase and Fox Hunt
  while a radio runs (one shared lock). Checked in Chrome at 360-1440 px with made-up flights, a made-up SondeHub answer and a made-up RS41
  recording. Hardware, not yet run: a real flight kept across a closed page; the GPX in OsmAnd and Google Earth; a phone left alone for 10 minutes in
  Fox Hunt and in Weather Balloons (it must stay lit, and sleep again after STOP).
- **Logbook: nothing lost quietly, and any contact found** (`web/src/logbook.ts`; `web/test/logbook.test.ts`): when the browser will not keep a
  contact (storage full or blocked) it stays in the list marked NOT SAVED, with EXPORT ADIF and TRY AGAIN, and leaving the page asks first. An import
  that does not fit changes nothing and says so. Search by call, name, place, band, mode or date; SHOW MORE reaches the oldest. A contact with a band and no
  frequency keeps the band, on screen and in ADIF; importing the same file again repairs those that came in before. Two bands in one second no longer
  share an id (deleting one deleted both). Checked in Chrome, phone and desktop, with made-up contacts and storage really filled. Not yet run: a
  real phone, and a real log from another program.
- **Your own repeater list, and LOG buttons** (`web/src/local/my-repeaters.ts`, `web/src/ham-log.ts`; `web/test/my-repeaters.test.ts`,
  `web/test/ham-log.test.ts`): Repeaters loads a CHIRP CSV file (columns from CHIRP's `chirp_common.py`; no code taken), names the
  channels heard from it, keeps it in the browser and removes it. Every cell is checked and escaped; a bad file says why and leaves the list as it
  was. LOG in Repeaters (live bar, channel card, each log row), Ham Radio (RX, DIGITAL) and Satellites opens the logbook with the
  frequency, mode and time heard, and the caller when the signal names one; nothing is saved until LOG IT. Digital voice goes to ADIF as DIGITALVOICE.
  Checked in Chrome with made-up transmissions. LOG in Ham Radio pressed with a real radio running, a made-up call saved. Hardware, not yet run: LOG in
  Repeaters on a real transmission, with a real CHIRP or RepeaterBook file loaded.
- **SD card apps after a firmware update** (`web/src/ppshell.ts`, `web/src/firmware-apps.ts`; `web/test/firmware-apps.test.ts`): once
  the Firmware tool has written Mayhem and the PortaPack has restarted, COPY TO THE SD CARD puts the matching APPS files on the card over
  Mayhem's serial shell (Web Serial on a computer, WebUSB on Android) and reads every byte back. It asks once, tries one small file under a
  name of its own first and goes on only if this Mayhem lists it, skips apps already right (so a second go resumes), gives each app its
  first bytes last so one cut short can't start, and leaves other files alone. Mayhem's `crc32` is not used: up to v2.4.0 each call loses memory.
  Commands and answers from Mayhem's sources (GPL-2.0-or-later); no code taken. Checked against a pretend PortaPack written from the same
  sources, and in Chrome at 390 and 1280 px with the real v2.4.0 package: unplugged halfway, then finished. On a real
  PortaPack (HackRF Pro, v2.4.0) the first try froze Mayhem until a restart: the first 64 byte write was taken, the 1024 byte one after it was not. Each write is
  now one USB packet, 64 bytes, and waits for its answer. With that, 23 Dec 2026 on the same radio and card over its serial port from a Mac: all 83 apps written from
  scratch and read back in 79 s, listed by Mayhem; a copy cut off in the middle of a write left Mayhem working, and the next go finished it with the apps already
  written skipped. Hardware, not yet run: the same from Chrome's own USB on a Mac and on Android.
- **Firmware tool: Mayhem v3.0.0 on a HackRF Pro, mended** (`web/src/firmware-fpga.ts`; `web/test/firmware-fpga.test.ts`): v3.0.0 (23 Dec 2026) and the nightly
  before it leave a real HackRF Pro r1.2 almost deaf: `hackrf_info` says "FPGA SPI: FAIL", a weather station 22 dB over the noise on v2.4.0 is gone, and Mayhem's own Audio
  app shows noise and spurs. It is their FPGA bitstream (HackRF c5e5b7b2, 28 Aug 2026). The two before it with the same registers (e32695e2, 3 June, and d39cc690) in an
  otherwise untouched v3.0.0 pass every self-test and hear as v2.4.0 does, within 0.4 dB on four stations, in HackRF mode and in Mayhem's Audio app. So a Mayhem download with
  the deaf bitstream (known by its hash) is now written with the June one (`web/assets/firmware/`, Great Scott Gadgets, BSD-3-Clause), and the tool says so before
  the yes. FLASH A FILE writes a file as it is, with a warning. NetRF (iPhone support) sets the newer registers, so on v2.4.0 or older it heard almost nothing: ADD IPHONE
  SUPPORT now refuses there and names the update that works. v3.0.0, the June bitstream and NetRF together, as the tool makes them: same levels over USB, and it works on a real iPhone. What in the
  August bitstream fails is not known (its SPI port was rewritten between the two). Compare mayhem-firmware issue 3209. Open: other Pro boards; the next nightly.
- **Fox Hunt, bearings and their map** (`web/src/foxhunt.ts`, `foxmap.ts`, `foxmap-ui.ts`, `magnetic.ts`; `web/test/foxhunt-map.test.ts`): it named a
  bearing whatever it heard ("178° (±173°)" for the same level all around). Now there is one only when no more than 60° of the circle is missing, the
  best side stands 6 dB and five times the sector-to-sector flicker over the worst, and it is one side (or a loop's two opposite nulls, both given);
  else it says why not. Directions where nothing was heard count as looked at, unless the signal stopped abruptly. By simulated turns: plain noise gives
  a bearing in under 1 % of them, a 12 dB body shadow with 3 dB of flicker in 94 %, slow fading of 2 dB still in about 1 of 6 (the text says to turn
  twice). The heading follows the screen when the phone is sideways, by one function shared with the balloon chase. ADD THIS BEARING puts it on a map
  from the phone's position or a tap, corrected from magnetic to true north (World Magnetic Model 2025, public domain, checked against NOAA's test
  values); two or more cross by least squares with a 2-sigma area, and it says when they are too close, too narrow, apart, or one does not fit. Kept in
  the browser for a day, per frequency; DIRECTIONS (Google Maps) on a tap. Hardware, not yet run: everything on a real phone and radio. Try first: the
  heading against a real compass, upright and both ways sideways, Android and iPhone (that their compasses give magnetic north is from documentation);
  then a known transmitter from two places a few hundred meters apart, once with a beam and once against the chest.
- **Repeaters: interference is not talk** (`web/src/dsp/hamplus/engine.ts`, `speech.ts`, `tracker.ts`; `web/test/repeaters-interference.test.ts`): on a
  real antenna, with nobody on the air, 2 m and 70 cm logged transmissions all the time. A channel must now stand over the band beside it as well as over the
  span; a tone counts as Morse only when it goes right off, twice in two seconds (a 975 Hz whistle did not); a voice must reach 10 dB in some block (an
  oscillator that wobbles sat at 4 to 8). With fewer demodulators than carriers they take turns, 4 s each: a channel nobody had listened to counted as a
  transmission. Opening the page again doubled every channel's count and minutes; it no longer does. Same recordings, before and after: 14 channels
  opened and 12 "talking" became 7 and none, also with only two demodulators. A real voice (NOAA, moved into the 2 m band) with noise added is heard down to the same
  strength as before. Live on a HackRF Pro: nothing false in two openings. Not yet run: a real repeater conversation, a weak one beside interference.
- **Weather Balloons: a faint balloon beside interference is tried** (`web/src/dsp/sonde/front.ts`; `web/test/sonde-interference.test.ts`): a power supply's
  noise, 5 to 6 dB high and far wider than a balloon, held all three places for faint carriers in a recording of the 400 MHz band from a real antenna. A
  faint peak must now stand over the noise beside it. A made-up DFM mixed into that recording: at Eb/N0 7 to 8 dB it was never tried and is now
  decoded (18 frames at 8 dB); a made-up RS41 comes through as before (39 frames of 40 at 11 dB). Hardware, not yet run: a real balloon.
- **Flights: weaker aircraft** (`web/src/dsp/adsb-weak.ts`, `ModeS.weak()` in `modes.ts`; `web/test/adsb-weak.test.ts`): upstream's detector reads a frame as if it
  began on a sample; at 2 MS/s a pulse is one sample long, and one that begins in between ran into its neighbor. Where it finds nothing, a second search now weighs the
  preamble at four places in the sample, reads the bits together, and tries the ten least sure both ways when the address is that of an aircraft already heard; a new aircraft
  needs two frames. One real aircraft in 12 s of recording: 9 messages before, 17 now (readsb, on the recording at 2.4 MS/s: 24). Made-up frames beginning
  anywhere: 82 % before and all of them now at 20 dB, 46 % and 65 % at 12 dB. Nine minutes of noise gave none. It costs three times the
  processor time (15 % of one core on a MacBook). Then from a better place, three 12 s recordings with
  five aircraft: 32, 101 and 154 messages before, 57, 157 and 229 now, no aircraft made up; live, 20 aircraft on the map in 90 s. Hardware, not yet run: a phone.
- **Airband: interference is not a station** (`besideHz` in `web/src/dsp/cb/engine.ts`, set by `airband/engine.ts`, so the Military app's air channels too;
  `web/test/airband-interference.test.ts`): on a real antenna SCAN BAND logged 10 transmissions in 15 s, all of them humps of a power supply's noise about 50 kHz wide. A channel is
  now measured against the noise beside it: none on the same recording, none in a minute live. A real voice mixed in as a made-up AM station is heard as before on quiet
  channels; on top of a hump one may need up to about 6 dB more. From a better place real
  transmissions were received and logged (not listened to, so the sound of a voice is still to be judged by ear).
- **Airband: a wandering whistle is not a talker** (`carrierShare` in `web/src/dsp/cb/probe.ts`, asked for by `airband/engine.ts`; `web/test/airband-smeared-carrier.test.ts`): a power
  supply's whistle that wanders by kilohertz was logged as talking for minutes. A transmitter's carrier holds most of its signal's power (0.8 to 0.97 measured on
  real ones), the whistle 0.07 to 0.27; under 0.3 it is no station. A 30 s recording replayed from ten starting points: the whistle passed once before, never now, and the real
  transmission in it was kept to the second. CB is unchanged.
- **Nothing there, nothing shown** (`web/src/dsp/nrf24.ts`, `dsp/meteor/hrpt.ts`, `dsp/goes/hrit.ts`, `dsp/adsl/phy.ts`, `dsp/cb/engine.ts`; `web/test/nrf24.test.ts`, `meteor.test.ts`, `goes.test.ts`, `adsl.test.ts`,
  `airband-interference.test.ts`): 51 receivers opened one after another on a HackRF Pro with a real antenna, and five reported things that were not there. **NRF24** listed 65 devices in 20 s, all Wi-Fi and
  Bluetooth passing its 8-bit check by chance: a device now counts from its second packet, SCAN waits a second for it, and single packets are only counted. **Meteor HRPT** made some 50 frames out of noise and
  took the radio's own DC for the satellite, for good: a frame now needs the next marker right behind it, the DC goes first, and the search repeats until there is a lock, so the app can be opened before the
  pass. **GOES** said "HRIT sync" every few seconds: two markers must follow. **Gliders** counted an OGN packet on a sync alone: what follows must be Manchester. **Airband** (and CB, Military air) showed up to
  17 empty channels ON AIR while every demodulator was busy with interference: a channel nobody has listened to is not on the air yet. Afterwards all five were quiet on the same antenna. Hardware, not
  yet run: an nRF24 device in SCAN, an HRPT pass or GOES with a dish.
- **Trains tabs on a phone held sideways** (`web/styles.css`): EOT, PTC and HOT were cut to "PTC ·…" beside FULL, PAUSE and CLEAR; the buttons now go to a second line. Measured at five screen sizes, nothing cut.
  Trains then heard five PTC stations in five minutes on a real antenna. A Meteor-M N2-4 pass 62° high was recorded on the same upright base station antenna: seen for half a minute at 137.9 MHz, 4 dB under the
  noise at best, so no picture; LRPT needs a V-dipole or similar that looks up.
- **Counts and altitudes that say what they mean** (`web/src/dsp/lora/scanner.ts`, `dsp/modeac.ts`, `main.ts`; `web/test/lora-count.test.ts`, `modeac.test.ts`): on a real antenna Mesh said "627 LoRa bursts" with no
  frame. A recording of the band held no LoRa preamble; the signals are electric meters in the same band, and the four always-on channels were counted too. It now says how many signals it checked. Flights offered
  Mode A codes as altitudes up to 126,500 ft; over 60,000 ft the code is shown as a squawk alone. Hardware, not yet run: Mesh beside a Meshtastic node, to see checked and decoded go up together.
- **A radio on a Raspberry Pi** (`pi/`, `web/src/piradio.ts`; `pi/test_mayhem_pi.py`, `web/test/piradio.test.ts`): the Pi serves the app over https and the samples of its
  RTL-SDR over a WebSocket, so a phone or laptop on its Wi-Fi opens the app with a radio already connected. An iPhone, which has no WebUSB, gets one this way. All
  decoding stays in the browser. Made for the HackerGadgets RTL-SDR / LoRa / GPS / RTC hat; any RTL-SDR should do. Its LoRa radio and GPS are left alone. The last
  device to connect has the radio; samples the network cannot carry are left out and counted. Checked in Chromium with WebUSB removed, against a simulated dongle: 2.4 Msps sustained on the
  same machine, FM audio, a second device taking over. Hardware, not yet run: everything on a Pi. Try first: `install.sh` on Raspberry Pi OS; FM and Flights on an
  iPhone and an Android phone, watching for "radio lost" in the log at 2.4 Msps over Wi-Fi; HF below 24 MHz; the hotspot away from home; the clock after a restart without a network.
- **The Pi's radio on a Tesla's screen** (`install.sh --car`, `pi/car.py`, `pi/car-check.html`, `pi/hotspot.sh`; `CarTest` and `HotspotTest` in `pi/test_mayhem_pi.py`): a phone on a cable
  gives the Pi internet, the Pi's hotspot passes it on, and the car's browser opens the app on that hotspot. By other projects' accounts a Tesla joins no Wi-Fi without internet, opens no private
  address and accepts no certificate of one's own, so the Pi has a DuckDNS name for 240.3.3.4, which it answers itself, and a Let's Encrypt certificate by DNS proof. `/pi/check` says what a browser can do.
  Pages in a short window from 720 wide (the car's is about 773 x 601 beside its map) get the compact layout of `ui/tidy.ts`. Checked: a browser in one network namespace against the server in another through 240.3.3.4,
  with a stand-in certificate; nine pages at 773 x 601. Not yet run: a real certificate from DuckDNS and Let's Encrypt, an iPhone's cable on the Pi, and anything in a car. Try first: `/pi/check` in the car, parked and then in Drive.
- **Meteor LRPT pictures work again** (`web/src/dsp/ham/lrpt-oqpsk.ts`, FORK edits in `lrpt.ts`, `lrpt-fec.ts`, `sat.ts`; `web/test/lrpt.test.ts`): Meteor-M N2-3 and N2-4 send
  OQPSK with NRZ-M; upstream's receiver read the older plain QPSK and never locked to either. New demodulator (parameters as SatDump and Mayhem v3.0.0 use them, loops written here). Also mended: the fill
  frames now sent between picture frames were put inside picture packets; Reed-Solomon left a spoilt byte wrong in one of its 255 places and called the frame good (GOES uses the same code); M2-4 was
  listed on 137.1 MHz only, now 137.9 with 137.1 as its backup. Verified: a real recording of M2-4 (2.4 s, MIT) gives SatDump's own frames, 18 of 20 (the first two pass while it locks; before: none), and
  84 picture strips without a gap; made-up signals to an Eb/N0 of 2.5 dB, off frequency, drifting, retuned every second; through the Ham receiver at 1.92 Msps; noise gives nothing. Nine times real time
  on one core of a cloud machine. Hardware, not yet run: a whole pass with a V-dipole, on Satellites → METEOR M2-3 or M2-4 → LRPT images with Doppler tracking on; watch for "locked" and three channels filling. At 3.84 Msps (one step out on the span) the
  receiver handed over 480 kHz instead of 240 and nothing decoded; fixed, every span is tested.
- **Horus Binary v3** (`web/src/dsp/ham/horus-v3.ts`, `horus.ts`; `web/test/horus.test.ts`): the format most amateur balloons use now (SondeHub's amateur trackers over 30 days: 43 v3, 14 v2, 1 v1; in
  North America 15 v3, no v2). Packets of 32 to 128 bytes with the callsign inside, and whichever of speed, climb, satellites, temperatures, humidity, pressure, voltages, counters, named sensors and
  raw data the tracker chose. Each length is tried as soon as it is in. Written from horusdemodlib's schema (LGPL-2.1). Verified: payloads made with that schema and asn1tools; horusdemodlib's own v3 sample
  gives the payload its test expects; every length through noise at 6 to 8 dB in 2500 Hz, v1 and v2 between them; damage is refused. Ham Map shows the callsign. Not done: a chase page for these
  balloons, sending to SondeHub. Hardware, not yet run: a real balloon (70 cm, Ham Radio → DIGITAL → HORUS; frequencies on amateur.sondehub.org).
- **FM radio, better** (`web/src/dsp/rds-more.ts`, `fm-stereo.ts`, `rds.ts`, `dsp.worker.ts`; `web/test/fm-more.test.ts`): in the US, Canada and Mexico (the station's own country code, else the browser's
  region) RDS now names program types the RBDS way and shows the call sign inside the PI code; RadioText Plus gives SONG and ARTIST; the station's clock shows as it sends it (many are set wrong). Broadcast FM
  plays in stereo, fading to mono as the pilot weakens (Settings: Stereo, on). Call signs and tags after redsea (MIT); the stereo decoder from ITU-R BS.450. Voice recordings mix both sides. Verified:
  made-up stations through the whole page in Chrome at 2.4 and 2.0 Msps (names, song, clock, 33 dB between left and right); mono without a pilot, in noise and on a weak station. Not
  done: stereo while an SCA subcarrier plays, call signs of translators and national networks. A station that scrolls its name shows its call sign in
  the name's place, and tuning away clears the last station. On the air (HackRF Pro, 19.2 Msps): 11 local stations tuned, 6 with readable RDS; name or call sign, US program type and stereo on real stations, song and artist on the one
  that sends RadioText Plus, mono on the weak ones. Both clocks heard were hours wrong. Still open: stereo judged by ear.
- **Flights: what the crew has selected, and collision advisories** (`web/src/dsp/adsb-intent.ts`, `adsb.ts`, `adsb-notable.ts`; `web/test/adsb-intent.test.ts`): ADS-B type 29 gives the selected altitude and
  whether it is the crew's or the flight computer's, the altimeter setting, the selected heading and the autopilot's modes. TCAS advisories come from type 28 subtype 2, Comm-B 3,0 and the DF16 reply; one
  counts when the aircraft repeats it within 10 s, shows for a minute as COLLISION ALERT (list, map, banner, journal) and stays on the card. Written from DO-260B and Annex 10 volume IV. Verified: a real type
  29 frame gives its published values; made-up advisories by all three ways through the decoder and the page in Chrome; empty, damaged and single ones give nothing. Not done: the older type 29 layout
  (DO-260A). On the air: 10 of 12 aircraft gave a selected heading and 9 an altitude (shown in whole hundreds of feet, as dialed);
  the level ones flew at the altitude selected. None sent autopilot modes: the 7 in a recording read with readsb say so themselves. No advisory, real or false, in about 5,000 frames; a real one is still to be heard.
- **Bug hunt, December 2026** (`web/test/decoder-fixes.test.ts`, `session-fixes.test.ts`, `pi/test_mayhem_pi.py`): a list of findings by another agent, each checked against the code before it was mended.
  Decoders: a wrong saved position no longer moves aircraft, and GNSS height no longer replaces the pressure altitude; METAR visibility in fractions; a DMR name stays with its radio; Mic-E type bytes and
  `s` (snow) in APRS; ten newer SAME codes. Recording: STOP always stops, a retune starts a new file, a full disk says so, gaps are counted. Radios: antenna power goes off when the page or the session ends
  (RTL-SDR), a PlutoSDR's transmitter is muted from the start, a queued send is told when the radio goes. Exports: recordings are marked and kept out of live feeds, one line per packet, MQTT notices a dead
  link. Raspberry Pi: a phone coming back no longer takes the radio from the one in use, a refused setting no longer ends the stream, the hotspot waits longer before it takes over the Wi-Fi. Help: folded
  groups dim with the radio, every app has a HOW IT WORKS, first steps on seven more. Left as is: surface positions, pre-emphasis, chat deletion. Verified: tests as named, the pages in Chrome. Hardware, not
  yet run: bias tee off after closing the tab (RTL-SDR Blog, a meter on the port); a retune while recording; two phones on one Pi, one of them asleep; the hotspot away from home; AM HD on 1010 kHz with a HackRF.
- **Real recordings** (`web/test/recordings.test.ts`): other people's recordings, collected in a list by another agent, played through the decoders. Several faults had hidden because the test encoder shared them.
  Mended: **NXDN** never read a real radio (`dsp/fleet/nxdn.ts`: the scrambler ran the mirrored polynomial; 0 of 101 frames in two real recordings passed their check, now all 101, with IDs and voice at both rates); **GSM Towers**
  never read a real cell (`dsp/gsm/coding.ts`: the code left out one tap; now a German cell with its network, area and cell); **406 MHz beacons** whose carrier jumps in phase (`dsp/beacon406/phy.ts`); **weather
  alerts** naming ten counties or more, told once and voted from all three copies (`dsp/same.ts`); **FUNcube**, which could settle on a false line at 600 Hz and lost the first frame (`dsp/sat/funcube.ts`).
  Read as they were: DMR, D-STAR, Fusion, dPMR, M17, P25 phase 1 (C4FM and simulcast), EDACS, TETRA, marine DSC, SAME, FT8, G3RUH and AFSK satellites. Not read: LTE cell identity and JT9 above 2.7 kHz (one file
  each), a FUNcube file 0.17 % off in speed. Left for later: second-generation 406 MHz beacons, GSC pagers. Hardware, not yet run: GSM Towers near a 2G network (few are left in the US); a
  business radio on NXDN in Repeaters or Fleet; FUNcube on a pass of AO-73; the monthly NOAA weather radio test.
- **iPhone and iPad app** (`ios/`, `web/src/iosapp.ts`, `netrf.ts`, `piradio.ts`; `web/test/netrf.test.ts`, `ios/MayhemTests`): a shell around the published page, so changes to the web app are in it the next
  time it opens. It adds what Safari has no way to do: a HackRF on USB-C (RocketGod's NetRF firmware, GPL-2.0-or-later; receive only) and a Raspberry Pi's radio from the same page. Verified: in
  the iPhone simulator (iOS 27.0 and 18.6), a stand-in HackRF and the Pi's own server with its simulated dongle, both heard in Audio; the published page opens and its offline copy is kept. Hardware, not yet run: a HackRF with NetRF on a USB-C iPhone; the Pi over Wi-Fi from the app; listening with
  the screen locked; opening it with no internet.
- **HackRF on an iPhone past 10 Msps** (`web/src/netrf.ts`, `radio.ts`, `main.ts`; `web/test/netrf.test.ts`): the 10 Msps ceiling was the app's own, set from NetRF's bench figure (9.7 Msps on a HackRF
  One); its firmware takes any rate up to the radio's 20 and counts what it could not send. The first connection now measures (about four seconds): 10, 12.5, 15.36, 16, 18 and 20 Msps in turn, in packets of
  1294 bytes (three fit one of the firmware's 4096-byte USB blocks) and of 1400 (two do), until one loses more than 0.2 % or falls behind. The best is kept on the phone and is the radio's top rate; Radio, USB-C
  link, MEASURE does it again. Wi-Fi and DroneID, whose frames are short, run at their full rate even on a slower link, and say that they listen in stretches; apps that need every sample do not. Wi-Fi's
  channels, tabs and buttons no longer run over each other on a phone. Verified: a simulated link of 13 Msps in unit tests and in the whole page. Hardware, not yet run: the rate a real HackRF
  One and Pro reach on an iPhone and an iPad (the log has a line for each rate tried), and Wi-Fi heard at 20 Msps with holes, near a router.
- **HackRF on an iPhone: it no longer drops off a full link, and it says what limits the rate** (2026-12-26, from the maintainer's iPhone: 10 Msps measured, and drops that a
  reconnect cured). NetRF leaves out its answer to a command when both of its USB buffers are full of samples, though it does what was asked; the page took four missing answers for a radio that
  had gone. Now the stream pauses for an answer from the second try on, a radio that answers but sends nothing is started again, and one that really went is looked for and connected again. The
  USB-C link line now says why the next rate failed (left out by the HackRF, lost after it, or late) and what the cable and phone carry without the radio (NetRF's test pattern).
  Verified: `test/netrf.test.ts` with a radio that never answers while it streams, and a link of limited speed. **Hardware test:** on an iPhone at 10 Msps, retune and change gain for five
  minutes with no drop; then Radio, USB-C link, and note the whole line.
- **A faster NetRF for the HackRF Pro, as a trial** (2026-12-26; `tools/netrf-fast/`, TRY FASTER IPHONE SUPPORT in the Firmware tool): the DMA writes samples straight into four 8 KB USB blocks, where NetRF
  copies them twice into two of 4 KB, and replies have blocks of their own. The page measures the link afresh when the radio's firmware changes. Verified: the built image's own code in an emulated Cortex-M4,
  every block, header and sample checked: 20 Msps whole on a link of 42 MB/s, and the bytes left out counted exactly on one of 30. Not yet on a real HackRF. **Hardware test:** back up, TRY FASTER
  IPHONE SUPPORT, connect the iPhone, note the USB-C link line; then a computer still sees a HackRF, and ADD IPHONE SUPPORT puts the usual one back.
- **Live tests, 26 December 2026** (HackRF Pro, upright base station antenna, late at night): FM gave call signs on 7 of 9 stations, stereo on 6 and a song with its artist by RadioText Plus on one; no
  station clock came in the time given. Flights gave selected altitudes and headings, and autopilot modes from one aircraft, the first heard live; no advisory, real or false. Sixteen more receivers ran without
  a crash or a lost sample: meters, Bluetooth, Wi-Fi, LTE cells, PTC, DECT and HD Radio station information decoded; 5G NR, HFDL and JS8 heard nothing. **Mended: Bluetooth levels** (`web/src/dsp/btle.ts`;
  `web/test/btle.roundtrip.test.ts`): a device's level was the loudest sample of the whole buffer its packet came in, so nearly every device read 0 dB; it is now the packet's own average power. Still open:
  Dispatch listed six DMR calls of one to two seconds with no talkgroup around 468 MHz; a recording has to show whether they were calls.
- **Ham Radio: what was heard comes first** (`web/src/ui/digi-groups.ts`, `ui/tidy.ts`, `ftx-row.ts`; `web/test/digi-groups.test.ts`, `ftx-row.test.ts`): on a wide screen DIGITAL showed forty mode buttons and every mode's options, with the
  decodes 800 px further down. The modes are now behind one button that names the one picked, only its own options show, and the decodes take the rest of the column. A decode says the sender's country, distance and direction (its
  grid, now or from an earlier line) and whether the logbook has it: worked on this band, or a new country. Phones keep their layout. Verified: real FT8 recordings (ft8_lib, MIT) played through the whole page.
- **Logbook: files from other programs** (`web/src/adif.ts`, `callsign.ts`, `logbook.ts`; `web/test/adif.test.ts`, `logbook.test.ts`): plain SSB was imported as USB, so every such 40 and 80 m contact went out again on the wrong sideband; FT4, JS8,
  Q65 and the PSK modes went out under names ADIF does not list as modes (now ADIF 3.1.6: MFSK / FT4, PSK / PSK63). Lengths counted in bytes, lowercase tags and tags inside comments are read right, and an imported contact keeps the
  callsign and grid it was made with. A contact's time, frequency and mode can be typed or corrected (CHANGE, or tap a contact). The map is beside the list on a wide screen. Verified: made-up files in the shapes of WSJT-X, LoTW and QRZ.
  Not done: fields the logbook has no place for (QSL dates, contest numbers) are still left out of an export, so keep the original file. Still to try: a real log.
- **JS8 hears weaker signals** (`web/src/dsp/js8/decoder.ts`, `web/test/js8-weak.test.ts`): a candidate that does not decode is lined up again between the grid's steps, by its sync tones, and tried once more. Made-up signals at -20 dB: 18 of 60 read, before 5;
  noise alone still decodes to nothing. JS8Call's own test recordings (its repository, not copied here): 27 of the 33 messages it lists, before 25. A decoder that also guesses the least certain bits (OSD) read one more, and made up messages from noise, so it was left out.
- **Ham Radio on the air, 26 December 2026, afternoon** (HackRF Pro, an 88 cm whip by a window). FT8 decoded on 20, 15, 40, 17 and 30 m and FT4 on 20 m; JS8 its first messages off the air, on 40 m. WWV's carrier came in on 10 MHz, too weak for the time
  code. WSPR, packet on 144.390 and HFDL heard nothing. Automatic gain with the amp on read as much as any setting tried. **Mended** (`web/src/ftx-row.ts`, `callsign.ts`, `main.ts`; `web/test/ftx-row.test.ts`):
  - W1AW on tour (W1AW/2NJ, W1AW/4SC) had no country, or a wrong one (4S is Sri Lanka): a US call with its call area and state after the slash is the United States, and each state is its own contact.
  - A line whose first callsign is still a hash (`<...> KW8CW EM75`) names its sender.
  - The list outlives a change of mode or band, and a decode tapped later went to the logbook with the mode and band on by then. Each decode now keeps its own mode, dial and time, and a line in the list says where they change.
    With WSPR on, older FT8 lines had shown the station called instead of the one sending.
- **Antenna Check** (`web/src/dsp/antcheck.ts`, `antcheck.ts`, `antcheck-ui.ts`; `web/test/antcheck.test.ts`; our own design, no outside code): one button visits 26 bands, receive only, and says which this
  antenna hears well or poorly, saves the run and shows the change in dB against an earlier one. Silence counts against the antenna only where something is always on the air. A run with no antenna takes out the
  radio's own spikes. Moments when a strong transmitter overloads the radio are counted, left out of the levels, and its frequency named when it is in a band visited. The gain steps down where a band clips and up
  where the radio's noise is under about one count. Verified: made-up signals, and whole runs in Chrome on a simulated HackRF (about 90 s), one of them 28 dB deaf. Not yet run on a real radio, and an RTL-SDR not
  even simulated in the browser. To try, receive only: a run on the usual antenna, one with none, one with a different antenna, and the same antenna twice (most bands should read "same").
- **Names on the waterfall, and your own frequency lists** (`web/src/channels.ts` the stored lists, `channels-read.ts` the importers, `signal-names.ts` what is known where, `channels-ui.ts` Settings → CHANNELS AND NAMES; drawn by `scope.ts`;
  `web/test/channels.test.ts`): every tunable waterfall names what is known to be in view, bright when a signal is on it; a tap on a name tunes to it. Your own lists, favorites and MY REPEATERS come first, then the Wichita-area data in `local/`
  (only within 100 miles, or when the device has not said where it is), then common US channels. Imports CHIRP, PortaPack FREQMAN, SDR++, SDR#, Gqrx, RadioReference and any CSV with a frequency column. `scanLists()` is the one list other features read.
  Verified: made-up files in each format, and made-up recordings of FM, airband and 2 m through the whole page on a phone and a wide screen. Not done: the sweep screens (Spectrum, Looking Glass) have no names.
  **Hardware test:** in Audio, FM: the names sit on the stations; AIR: a tower lights up when it talks; import a real file from each program you use (RadioReference's own columns were not checked against a real download).
- **JS8 map: the first heartbeat counts** (`web/src/js8-ui.ts`; `web/test/js8-station.test.ts`): a heartbeat is a whole message in one frame, and it was read before its station was on the list, so the grid of a station heard for the first time was lost and
  the map stayed empty until it was heard again. Found live on 40 m, 26 December 2026.
- **SCAN in Audio is a scanner** (`web/src/scanner/scan.ts` the rules, `ui.ts` the card; the levels come from `dsp.worker.ts` by the squelch's own rule; `web/test/scanner.test.ts`, `audio-squelch.test.ts`): it went through the favorites one channel at a time, a quarter second each,
  could be held up by one busy channel, and had no controls. Now the list is cut into views as wide as the radio hears (3.84 MHz, less on a dongle), and every channel of a view is measured at once. WAIT for a reply, STAY at most so long on a carrier that never
  stops, HOLD, SKIP (until it goes quiet), LOCK OUT (remembered), and any of the stored lists (`scanLists()`). Silent while it looks. Starting it ends the start-up station hunt; a frequency tuned by hand ends it. Digital channels in an imported list are left out.
  Verified: the rules against a made-up band, the levels through the real worker, and the whole page with a made-up HackRF (stops, hold, skip, lock out, pick) at phone and Mac size. Not done: priority channels, tone squelch.
  **Hardware test:** save the weather channel, a repeater and two busy local channels, press SCAN: it should stop within about a second of a call, leave the weather after 30 s, and not stop on empty channels at SQL 12.
- **Pagers silent after the AGC was switched in another app** (`web/src/agc.ts` `openGains`, `main.ts` `saveGains` / `configure`; `web/src/dsp/pagerhunt.ts`; `web/test/agc.test.ts`, `pagerhunt.test.ts`): turning the AGC off and on in an app that runs without the amp saved "amp off"
  for every app, and with the AGC driving nothing turned it back on. Now only an amp switched by hand carries over while the AGC is on; a fully manual gain still wins everywhere, and Pagers says so when that leaves the amp off. Also: in the first 3 minutes after the page loads,
  short bursts of interference no longer hold all four pager receivers for 20 seconds.
  **Hardware test:** in APRS tap AGC off and on, then open Pagers: the amp is on and pages come.
- **Repeaters logged a repeater that isn't there as it opened** (`web/src/agc.ts` `proVga`; `web/test/agc.test.ts`): on a HackRF Pro it opened at VGA 56, and before the automatic gain came down a strong station had made a false signal on 145.39 MHz. Repeaters, GMRS, Airband and Dispatch now open at VGA 36 there and climb.
  **Hardware test:** open Repeaters on a strong antenna: nothing appears on 145.390 in the first ten seconds, and real repeaters and Dispatch calls still decode.
- **JS8 was 250 kHz off when a radio or recording was started on its screen** (`web/src/main.ts` `spanCenter`, AUDIO IN's `mode`): the page took the dial for the radio's center, so a recording, or a radio connected with JS8 already open, played beside its channel, and audio in was made FM instead of USB.
  Verified: a real JS8 recording decodes through OPEN REC and AUDIO IN. **Hardware test:** open JS8 with no radio, connect one, and hear 7.078 MHz in the evening.
- **Drones held up the app opened next** (`web/src/dsp.worker.ts` the sample queue, `web/src/dsp/linkprint.ts`; `web/test/drones-backlog.test.ts`, `linkprint.test.ts`): it takes 15.36 MS/s, more than a Mac's browser could work off, and the rest piled up: after 10 to 20 s
  in Drones the next app got nothing for about 18 s, and Antenna Check gave up with "The radio stopped sending". Now Drones keeps at most 0.2 s waiting and drops the oldest, leaving it or retuning drops what waits, and the control-link search takes half the time for the same results.
  Verified: a recording of the 2.4 GHz band fed to the page at the radio's speed. Not done: on a slower device some of the band still goes unheard. **Hardware test:** leave Drones open for 20 s, then open FM in Audio: it plays at once.
- **JT9: one click hid the stations** (`web/src/dsp/ham/jt9.ts`; `web/test/jt9.test.ts`): a short loud burst (a static crash, or the receiver's AGC coming out of a silence) was one loud time slice in every bin, and the search for stations drowned in it. Such a slice is now brought back to the usual level first.
  Verified: WSJT-X's sample played through AUDIO IN reads 5 of its 7 stations, where it read 2 (the two weakest are lost in the receiver, before the decoder). **Hardware test:** JT9 on 40 m or 20 m on an evening with static: stations still show, next to WSJT-X on the same antenna if possible.
- **From the DM32-nxdn-p25 radio firmware** (github.com/donttellmeimcute/DM32-nxdn-p25, read December 2026 for what this app lacked). Most of its modes were already here. The first pass left out transmitting, its codeplug editor and
  flasher, and everything about encryption keys; the entry after this one adds them. What came over:
  - **P25 patches** (`web/src/dsp/fleet/patches.ts`, `tsbk.ts`, `calls.ts`, `fleet.ts`; `web/test/p25-patches.test.ts`): a call to a Motorola patch was logged as an unknown manufacturer block and never followed. It is now a call like any other, says which
    talkgroups are patched into it, lights their tiles, and is heard when one of them is followed or has priority. A patch not announced for 30 s is forgotten. Phase 1 trunking blocks and Phase 2 MAC messages. Verified: made-up messages from the layouts.
    **Hardware test:** on a Motorola P25 system, FOLLOW a talkgroup while dispatchers have it patched: the patch's calls play and its card reads "patch of ...".
  - **P25 names and positions** (`p25lsd.ts`, `p25data.ts`, `ham/p25.ts`; `web/test/p25-names.test.ts`): eight characters some radios repeat under their voice, and Motorola's position word. In HAM+ and Dispatch. The check octets match RadioFoundry's two
    published examples; the rest is made-up signals. **Hardware test:** a hotspot or repeater with radios that send a name.
  - **Two P25 faults found on the way** (same tests): Dispatch dropped a voice frame (0.18 s of speech) whenever 24 symbols of voice looked roughly like a frame sync, which on made-up voice lost 3 to 5 frames of every 100 (now under 1); and a manufacturer's link control was read as if
    it were the call's own, which could show ENCRYPTED, an emergency, or a call between two radios that never was. **Hardware test:** P25 Phase 1 voice in Dispatch has fewer short dropouts.
  - **NXDN sites that name frequencies** (`nxdndfa.ts`; `web/test/nxdn-dfa.test.ts`): a grant carries the frequency itself, so its call is followed from the first one, with nothing to learn. Verified: the firmware's test values and made-up messages. The sources disagree on
    one of the base codes (450 or 750 MHz); the control channel's own band decides. **Hardware test:** an NXDN Type-C site whose line in SYSTEMS says it names frequencies.
  - **Fusion** (`hamid/ysf.ts`, `fec.ts`, `wiresxlist.ts`; `web/test/ysf-weak.test.ts`): the decoder weighs how sure each symbol is. On made-up signals at one noise level 395 of 400 data units read, before 130, a gain of about 2.5 dB; noise alone still reads as nothing.
    A WIRES-X node's room list is put together from its up to four blocks and shown in HAM+. **Hardware test:** a distant Fusion repeater names its talkers more often; ask a WIRES-X node for its room list near the receiver.
- **The rest of the DM32-nxdn-p25 radio firmware** (the maintainer's ask of 2026-12-29). All checked on made-up signals, published test vectors and a simulated radio; nothing here has been on a real radio.
  - **Voice keys** (`web/src/dsp/voicekey/`, `ui/voice-keys.ts`; `voice-cipher.test.ts`, `voice-keys.test.ts`): Dispatch → KEYS takes keys by kind and key ID. A call opens only when a key matches; otherwise its row says why it is silent (no key, another algorithm). Keys are kept
    in this browser only and never go into logs, exports, links or recordings. There are no built-in keys and no key search. **Hardware test:** two radios you own with the same AES-256 key: the call plays; change one digit and it is silent or noise.
  - **Digital voice transmit** (`web/src/dsp/dvtx/`, `ui/dv-ptt.ts`; `dv-vocoder.test.ts`, `dv-tx.test.ts`, `dv-ptt.test.ts`): Ham Radio → TX. Behind the antenna prompt and hold-to-talk. DMR is simplex: a HackRF can't keep a repeater's time slots. Nothing sends on a trunked
    system. **Hardware test:** into a dummy load at the lowest gain, a radio of each kind next to it hears the voice and shows the ID or callsign.
  - **DMR texts, alerts, checks; FM tones** (`dvtx/dmrsend.ts`, `dvtx/fmover.ts`; `dv-extras.test.ts`): on the same page. Texts go once, unconfirmed. **Hardware test:** a DMR radio on the same frequency and color code gets the text and rings on CALL ALERT.
  - **DMR data and signaling** (`hamid/dmrpdu.ts`, `dmrsignal.ts`, `dmrzone.ts`; `dmr-data-more.test.ts`) and **Fusion positions** (`hamid/ysfpos.ts`; `ysf-position.test.ts`): in Dispatch, HAM+ and the DMR page. **Hardware test:** a MOTOTRBO system's texts and registrations are named in Dispatch's log.
  - **MDC-1200** (`hamid/analog.ts`, `tx.ts`; `dv-extras.test.ts`): radios send a change of tone for a bit that differs from the one before. The app read and sent the bits directly, so it neither decoded real radios nor was decoded by them; it now does both. **Hardware test:** an MDC radio's ID shows in HAM+.
  - **DM-32 app** (`web/src/dm32/`, `ui/dm32-ui.ts`; `dm32-*.test.ts`): it saves the radio's memory before every write, installs firmware only after a backup was saved and read back, never writes the boot loader's area, and refuses a file made for another radio. Needs Web Serial (Chrome or Edge on a
    computer). **Hardware test:** read a DM-32, save the backup, change one channel name, write it, read it back; then install the same firmware again.
  - **The license lock on transmit is gone**, at the maintainer's ask: sending no longer asks for a callsign and class, and no band refuses encrypted voice. The antenna prompt and the transmit switch in Settings stay.
- **Ham Radio finds the stations itself** (`web/src/hamfind/`; `web/test/hamfind-look.test.ts`, `hamfind-rules.test.ts`): it had no scanner, so you had to know where to listen. FIND STATIONS on the RX tab looks at a whole band at once for 2.5 s,
  the likeliest band first (the band report, and what this radio heard at that hour before), stops where someone is talking (or sending Morse, if asked), in the right sideband and on the dial, waits 9 s for the reply, then goes on. NEXT, HOLD, LOCK OUT, and a
  list of what it heard; a tap goes there. Carriers, broadcasters, data, noise humps and static crashes are not stations. In DIGITAL, AUTO BAND tries the FT8 or FT4 bands and stays on the one with the most messages. A frequency of another band typed in now
  sets that band's mode; filter, passband, pitch and AGC are folded under FILTER AND FINE TUNING.
  Verified: made-up voices found within 500 Hz down to 0 dB in 2.4 kHz, Morse to about 1 dB, no false station in 25 s of noise, about 9% of real time on the build machine; and the page in Chrome with a made-up HackRF. FIND leaves FM alone: Repeaters does that.
  On a HackRF Pro (2026-12-29, 4:30 in the morning, an antenna deaf on HF): no false stop on its interference in three rounds, and no station to stop on. AUTO BAND ended on the last band tried, went to 6 and 2 m before 20 m, and its gain swung every second on
  160 m; now it waits on the likeliest band, tries 6 and 2 m last, and holds the gain after a rise proves too much (that last one is tested with made-up levels only).
  **Hardware test:** an antenna for HF (a few meters of wire), evening, FIND STATIONS: it should stop on real voices, not on the radio's own spikes, and AUTO BAND should end on 40 or 20 m.
- **Flags on who you hear** (`web/src/flags.ts`; `web/test/flags.test.ts`): the country's flag before every ham callsign (FT8 family, JS8, Ham Map, APRS, Logbook), ship (AIS, DSC) and aircraft (ADS-B, its log, UAT, and ACARS / VDL2 / HFDL when the address is known),
  in lists, cards and on the map. It comes from the callsign prefix, the MMSI or the aircraft's 24-bit address, offline; one that does not say gets none. They are the system's own emoji, so Windows shows the two letters instead.
  License: address blocks as in tar1090's `flags.js` (GPL-2.0-or-later, checked in its LICENSE). Verified: every place in the callsign and MMSI tables has a flag, and the pages in Chrome with made-up contacts. **Hardware test:** FT8 on 20 m, or ADS-B: flags match the countries shown.
- **JS8 in plain words, and the band picked for you in more places** (the maintainer's ask of 2026-12-29: JS8 and other modules treated like Ham Radio, and a cleaner UI):
  - **JS8** (`web/src/js8-ui.ts`, `js8-words.ts`; `js8-words.test.ts`): AUTO BAND tries the bands and stays on the one with the most messages. Messages read as plain words with the country, age, strength and band; the text as sent is a tap away. Automatic check-ins
    fold into one line. Three tabs (CHAT, STATIONS, LOG; MAP and WATERFALL too on a phone) in place of seven parts under one another; messages for you come first; groups and sending are folded. A message is kept to the band it was heard on: halves from two bands no longer join.
  - **AUTO BAND for WSPR, JT65 and JT9** (`hamfind/hop.ts`; `hamfind-rules.test.ts`): it moves between their slots, one whole slot a band.
  - **HFDL** (`dsp/hfdl/silence.ts`; `turns.test.ts`): 100 s of silence and it tries the next likeliest frequencies, and says so.
  - **Military** (`dsp/military/turns.ts`; `turns.test.ts`): a radio too narrow for every picked HF frequency takes turns, the open bands more often.
  - **Phones** (`ui/tidy.ts`; `tidy.test.ts`): the setup rows of 19 pages fold behind one button that says what is chosen.
  Verified: the tests, and the page in Chrome with a made-up HackRF that hears only noise (AUTO BAND in JS8 and WSPR moves on, HFDL moves on after 101 s, Military takes its turns with the span set to 2.4 MHz). Nothing here has been on a real radio.
  **Hardware test:** an antenna for HF, evening: AUTO BAND in JS8 should end on 40 or 20 m with messages arriving, and Flight Msgs, HFDL should stop moving once it hears a squitter.
- **JS8 reads more, lines between stations in contact, and more countries** (the maintainer pointed at [QSO Studio](https://github.com/jbohack/qso-studio) on 2026-12-30: GPL-3.0-or-later, checked in its LICENSE and file headers, so it can be ported here):
  - **JS8 decoder** (`web/src/dsp/js8/deep.ts`; `js8-weak.test.ts`, `js8-recordings.test.ts`): a port of QSO Studio's, itself after JS8Call's. Each candidate gets a baseband of its own, time and pitch are settled together, and a decoded signal is taken
    out of the sound so the ones under it can be read. Added here: a second look for another station on the same pitch. On JS8Call's five recordings that QSO Studio carries, 20 of the 21 listed messages (18 before), and in one of them two stations 0.1 s apart on one pitch.
    Made-up signals, 80 of each: slow at -22 dB 75 (67 before), normal at -19 dB 76 (69), fast at -17 dB 77 (64), turbo at -14 dB 68 (62); noise alone gives nothing; two to four times less work. Not read: SJWkJnSNwzqH in A_1_4, which QSO Studio gets. Upstream's `ModeDecoder` stays in `decoder.ts`, unused.
  - **Lines on Ham Map and the JS8 map** (`ham-contacts.ts`; `ham-contacts.test.ts`): solid when both ends were heard, dashed when one was, the short way round the globe, for an hour. Both ends must have sent a grid. CONTACTS on Ham Map turns them off.
  - **Countries** (`call-regions.ts`; `call-regions.test.ts`): whole ITU series and far-off islands the prefix table lacked (EB8 Canary Islands, RA9 Asiatic Russia, CS Portugal, VK9N Norfolk Island and so on). Compared with AD1C's country file; its license is not stated, so none of it is copied.
  - **The JS8 map on a phone opened on empty sea** (`geomap.ts`): it framed its stations while its tab was hidden and had no size.
  Verified: the tests, and the maps in Chrome with made-up stations. **Hardware test:** an HF antenna, evening, JS8 on 40 m: messages arrive, and lines appear once two stations in contact have both sent a grid; then FT8 on 20 m and look at Ham Map.
- **Copy one pager message** (asked for on 2027-01-01; `web/src/ui/copy-text.ts`, `copy-text.test.ts`): a COPY button on each page, on MULTI's cards and on the lines of SINGLE's log. It copies the words alone; a page without words gives its capcode (MULTI) or its line (SINGLE).
  Fixed with it: tapping a card marked the radio disconnected, and the feed was rebuilt twice a second, so taps could miss and selected text was lost.
  Verified: the tests, and both modes in Chrome with made-up pages (also one arriving mid-press, and a browser without `navigator.clipboard`). **Hardware test:** Pagers on a busy FLEX channel, COPY a page on the iPhone and paste it in Notes.
