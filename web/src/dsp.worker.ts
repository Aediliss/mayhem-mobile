/**
 * DSP worker — the browser twin of core/SdrEngine.kt. Receives signed-int8 IQ, produces the spectrum row, the
 * once/sec RX-health line, WFM / NFM / AM / USB / LSB audio to the AudioWorklet, and feeds the active app's
 * IqProcessor (raw IQ + the NFM discriminator tap for the FM-borne packet modes).
 */
import { DroneIdProcessor } from './dsp/droneid.js';   // FORK: DJI DroneID
import { FpvProcessor } from './dsp/fpv.js';   // FORK: analog FPV video
import { IridiumDecoder } from './dsp/iridium/iridium.js';   // FORK: Iridium
import { NavaidProcessor } from './dsp/navaid.js';   // FORK: Navaids
import { AdslDecoder } from './dsp/adsl/adsl.js';   // FORK: ADS-L
import { DscDecoder } from './dsp/dsc.js';   // FORK: marine DSC
import { Beacon406Decoder, HomingProcessor } from './dsp/beacon406/beacon406.js';   // FORK: distress beacons
import { JamProcessor } from './dsp/jam.js';   // FORK: jamming detection
import { GpsProcessor } from './dsp/gps/acq.js';   // FORK: GPS L1 monitor
import { SurveyProcessor } from './dsp/survey.js';   // FORK: Site Survey
import { AntCheckProcessor } from './dsp/antcheck.js';   // FORK: Antenna Check
import { FoxProcessor } from './dsp/foxhunt.js';   // FORK: Fox Hunt
import { NrfProcessor } from './dsp/nrf24.js';   // FORK: nRF24
import { AtvProcessor } from './dsp/atv.js';   // FORK: analog TV
import { DabProcessor } from './dsp/dab/dab.js';   // FORK: DAB
import { DrmProcessor } from './dsp/drm/proc.js';   // FORK: DRM
import { AmHdProcessor } from './dsp/hd/amproc.js';   // FORK: AM HD
import { Atsc3Processor } from './dsp/atsc3/proc.js';   // FORK: ATSC 3.0
import { BrProcessor } from './dsp/btbr.js';   // FORK: Bluetooth Classic
import { DectProcessor } from './dsp/dect.js';   // FORK: DECT
import { GsmProcessor, type GsmBand } from './dsp/gsm/rx.js';   // FORK: GSM BCCH
import { HalowProcessor } from './dsp/halow/proc.js';   // FORK: Wi-Fi HaLow
import { NrProcessor } from './dsp/nr/proc.js';   // FORK: 5G NR SSB / MIB
import { GoesProcessor } from './dsp/goes/proc.js';   // FORK: GOES HRIT
import { MeteorProcessor } from './dsp/meteor/proc.js';   // FORK: Meteor HRPT
import { NavtexDecoder } from './dsp/navtex.js';   // FORK: NAVTEX
import { CarrierMeter } from './dsp/ppm.js';
import { fft, hann, loadIqAt, accumulatePower, powerDbFrom } from './fft.js';
import type { Emit, IqProcessor } from './dsp/core.js';
import { AdsbDecoder } from './dsp/adsb.js';
import { AisDecoder } from './dsp/ais.js';
import { AprsDecoder } from './dsp/aprs.js';
import { BtleDecoder } from './dsp/btle.js';
import { BleWide } from './dsp/blewide.js';   // FORK: BLE long range
import { ErtDecoder } from './dsp/ert.js';
import { MeshDecoder, MetersProcessor } from './dsp/mesh.js';
import { LoraHub } from './dsp/lora/hub.js';
import { setLocalChannels, type LocalChannel } from './dsp/lora/plan.js';
import { POOL_WORKER_NAME, WorkerPool, startPoolWorker } from './dsp/lora/pool.js';
import { PocsagDecoder } from './dsp/pocsag.js';
import { PagerSingle } from './dsp/pagersingle.js';
import { PagerHunter } from './dsp/pagerhunt.js';
import { SweepProcessor } from './dsp/sweep.js';
import { TpmsDecoder } from './dsp/tpms.js';
import { AcarsDecoder } from './dsp/acars.js';
import { Vdl2Decoder } from './dsp/vdl2.js';
import { HfdlDecoder } from './dsp/hfdl/decoder.js';
import { TrainsProcessor } from './dsp/trains.js';
import { FleetProcessor, type TgPrefs, type KnownState } from './dsp/fleet/fleet.js';
import type { OswCustom } from './dsp/fleet/smartnet.js';
import { AudioFader, MAKEUP } from './dsp/fleet/codec.js';
import { CellProcessor } from './dsp/cell/cell.js';
import { setCellRegion, type CellRegion } from './dsp/cell/bands.js';
import { AtscProcessor } from './dsp/atsc/atsc.js';
import { AtscPool, ATSC_POOL_NAME, startAtscPoolWorker } from './dsp/atsc/pool.js';
import { WlanCensus } from './dsp/wlan/census.js';
import { ZbRemote, ZB_WORKER_NAME, startZbWorker } from './dsp/wlan/zbworker.js';
import { TEA1_SIEVE_NAME, startTea1SieveWorker } from './tea1crack.js';
import { SondeProcessor } from './dsp/sonde/front.js';
import type { SondeHelp } from './dsp/sonde/track.js';   // FORK
import { UatProcessor } from './dsp/uat/demod.js';
import { IsmDecoder } from './dsp/ism/ism.js';
import { R433Processor, protocolList } from './dsp/r433/index.js';
import { AnalyzerProcessor, burstOf, captureFile, captureSource, REGION_LEAD_S, type Burst } from './dsp/analyzer/capture.js';
import { blobReader, openFile, openPcm, type OpenOpts, type Source } from './dsp/analyzer/source.js';
import { renderView, type ViewReq } from './dsp/analyzer/fileview.js';
import { convert, type Target } from './dsp/analyzer/convert.js';
import { SpectrumProcessor, type SpecConfig } from './dsp/spectrum/processor.js';
import { LiveEyeProcessor } from './dsp/liveeye/processor.js';
import type { EyeDemod } from './dsp/liveeye/engine.js';
import { fromIqFile, parseSub, rateFromName, synthesize, SYNTH_IF_HZ } from './dsp/analyzer/files.js';
import { IqRecorder } from './dsp/capture.js';
import { HamDemod } from './dsp/ham/demod.js';
import { noisePerHz } from './dsp/ham/noise.js';   // FORK
import { ChannelSquelch, channelOver, noiseBeside } from './dsp/squelch.js';   // FORK
import { COMB_TOP_HZ, CombNotch } from './dsp/hfcomb.js';
import { BandMonitor } from './dsp/ham/monitor.js';
import { HamPlusEngine } from './dsp/hamplus/engine.js';
import { CbEngine } from './dsp/cb/engine.js';
import { AirbandEngine, type AirChanInfo } from './dsp/airband/engine.js';
import { MilitaryEngine, type MilBand } from './dsp/military/engine.js';
import { GmrsEngine } from './dsp/gmrs/engine.js';
import { Classifier } from './dsp/ham/classify.js';
import { VoiceDetector } from './dsp/voice.js';
import { OrbcommDecoder } from './dsp/orbcomm.js';
import { SatcomProcessor, type SatcomMode } from './dsp/lband/satcom.js';
import { G3ruhDecoder } from './dsp/g3ruh.js';
import { RdsDecoder, type RdsState } from './dsp/rds.js';
import { ScaDemod } from './dsp/sca.js';   // FORK: FM SCA
import { FmStereo } from './dsp/fm-stereo.js';   // FORK: FM stereo
import { HdDetector } from './dsp/hdradio.js';
import { HdProcessor } from './dsp/hd/hd.js';
import { SameDecoder } from './dsp/same.js';
import { AnalogIds, analogIdText } from './dsp/hamid/analog.js';
import { GeoscanDecoder } from './dsp/geoscan.js';
import { CwDecoder, RttyDecoder, Psk31Decoder, type DigitalDecoder } from './dsp/ham/digital.js';
import { Ft8Decoder } from './dsp/ham/ft8.js';
import { BandLook } from './hamfind/look.js';   // FORK: Ham Radio's FIND
import { Ft4Decoder } from './dsp/ham/ft4.js';   // FORK: FT4
import { WsprDecoder } from './dsp/ham/wspr.js';   // FORK: WSPR
import { Fst4Decoder, Fst4wDecoder } from './dsp/ham/fst4w.js';   // FORK: FST4W, FST4
import { WefaxDecoder } from './dsp/ham/wefax.js';   // FORK: WEFAX
import { Msk144Decoder } from './dsp/ham/msk144.js';   // FORK: MSK144
import { Jt65Decoder } from './dsp/ham/jt65.js';   // FORK: JT65
import { Jt9Decoder } from './dsp/ham/jt9.js';   // FORK: JT9
import { Q65Decoder } from './dsp/ham/q65.js';   // FORK: Q65
import { PskDecoder } from './dsp/ham/psk.js';   // FORK: PSK63 / PSK125 / QPSK31
import { HellDecoder } from './dsp/ham/hell.js';   // FORK: Feld Hell
import { OliviaDecoder } from './dsp/ham/olivia.js';   // FORK: Olivia / Contestia
import { MfskDecoder } from './dsp/ham/mfsk.js';   // FORK: MFSK16 / MFSK32
import { IfkDecoder } from './dsp/ham/ifk.js';   // FORK: DominoEX / Thor
import { HfPacketDecoder } from './dsp/ham/hfpacket.js';   // FORK: HF packet
import { AleDecoder } from './dsp/ham/ale.js';   // FORK: 2G ALE
import { SelcallDecoder } from './dsp/ham/selcall.js';   // FORK: HF DSC / selcall
import { HorusDecoder } from './dsp/ham/horus.js';   // FORK: Horus Binary
import { AfskDecoder, AFSK_PRESETS } from './dsp/ham/afsk.js';   // FORK: AFSK RX
import { FuncubeDecoder } from './dsp/sat/funcube.js';   // FORK: FUNcube telemetry
import { WwvDecoder } from './dsp/ham/wwv.js';   // FORK: WWV / WWVH time code
import { FreeDvDecoder } from './dsp/freedv/freedv1600.js';   // FORK: FreeDV 1600
import { FreeDv700Decoder } from './dsp/freedv/freedv700.js';   // FORK: FreeDV 700D / 700E
import { ArdopDecoder } from './dsp/ardop/decoder.js';   // FORK: ARDOP monitor
import { HamDrmDecoder } from './dsp/hamdrm/decoder.js';   // FORK: digital SSTV (HamDRM)
import { Js8Decoder, type Js8Decode } from './dsp/js8/decoder.js';
import { loadJsc } from './dsp/js8/varicode.js';
import { DmrDecoder } from './dsp/ham/dmr.js';
import { SstvDecoder } from './dsp/ham/sstv.js';
import { AptDecoder } from './dsp/ham/apt.js';
import { LrptDecoder } from './dsp/ham/lrpt.js';
import type { FmTap } from './dsp/ham/demod.js';
import { ChannelDecimator } from './dsp/ham/filters.js';
import { AudioRateConverter, audioPlan } from './dsp/audiorate.js';

type Mode = 'WFM' | 'NFM' | 'AM' | 'USB' | 'LSB' | 'NONE';

const post = (self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void }).postMessage.bind(self);
const emit: Emit = (m, t) => post(m, t);

// Spectrum: Hann FFTs sized to the screen (2 × the requested column count, 2048..16384 points), power-averaged over
// every sample that arrives between frames (a 30 Hz frame at 2 Msps averages ~65 k samples), peak-downsampled to
// `bins`. Averaging pulls the noise spread down to a dB or two so an FM station that is only ~8 dB/bin above the
// floor stands out; the floor is the spectrum's median (robust to strong carriers), the display range is
// SPEC_RANGE_DB above it. The UI sets `specBins` from its column count.
const SPEC_INTERVAL_MS = 33, SPEC_RANGE_DB = 40, SPEC_FLOOR_PAD_DB = 4, AUDIO_RATE = 48_000;
let fftN = 2048, bins = 1024;
let rate = 2_000_000;
let mode: Mode = 'WFM';
let audioPort: MessagePort | null = null;
let processor: IqProcessor | null = null;
let lastProc: IqProcessor | null = null;
let lastProcRate = 0;

// decoders are singletons so their state (aircraft, vessels, GPS reference) survives leaving and re-entering
const adsb = new AdsbDecoder(emit);
const ais = new AisDecoder(emit);
const aprs = new AprsDecoder(emit);
const pocsag = new PocsagDecoder(emit);
/** Pager SINGLE: the tuned channel into FLEX and POCSAG. */
const pager = new PagerSingle(emit);
/** The pager app's MULTI: up to four channels across the span at once, the heard one through the speaker. */
const hunter = new PagerHunter(emit);
let huntRs: AudioRateConverter | null = null, huntOut = new Float32Array(0);
hunter.onAudio = (xs, n, r) => {
  // the channel's discriminator (50 kHz at 2 Msps) converted to exactly 48 kHz: the data's buzz, as on Android
  if (!huntRs || huntRs.inRate !== r) huntRs = new AudioRateConverter(r);
  if (huntOut.length < huntRs.maxOut(n)) huntOut = new Float32Array(huntRs.maxOut(n));
  const k = huntRs.process(xs, n, huntOut);
  for (let i = 0; i < k; i++) {
    audioBuf[audioLen++] = Math.max(-1, Math.min(1, huntOut[i] * 0.28));
    if (audioLen >= audioBuf.length) flushAudio();
  }
};
const ert = new ErtDecoder(emit);
/** Meters: ERT and the mesh networks (Gridstream among them) on the same samples. */
const mesh = new MeshDecoder(emit);
const meters = new MetersProcessor(ert, mesh);
/** LoRa: Meshtastic, MeshCore, LoRaWAN and any other LoRa across one wide span. */
const lora = new LoraHub(emit);
/**
 * At 20 Msps the standing LoRa channels (nine in a US span, about 40 % of a core each) cannot all run on this worker:
 * they go to a pool of workers of their own, made the first time a wide span needs them.
 */
let loraPool: WorkerPool | null = null;
function loraPoolFor(r: number): WorkerPool | null {
  if (r < 10_000_000 || typeof Worker === 'undefined') return null;
  if (!loraPool) {
    const cores = (navigator as { hardwareConcurrency?: number }).hardwareConcurrency ?? 4;
    // the pool workers are this same script, started under the pool's name (one bundle to ship)
    try { loraPool = new WorkerPool(new URL(import.meta.url), Math.max(2, Math.min(6, cores - 1))); emit({ type: 'log', line: `LoRa: ${loraPool.size} channel workers for the standing channels` }); }
    catch (e) { emit({ type: 'log', line: `LoRa: no channel workers (${(e as Error).message}), the standing channels run inline` }); return null; }
  }
  return loraPool.failed ? null : loraPool;
}
const btle = new BtleDecoder(emit);
const bleWide = new BleWide(emit);   // FORK: BLE long range (channel 37 + the AUX packets it points to)
const droneid = new DroneIdProcessor(emit);   // FORK: DJI DroneID (dsp/droneid.ts)
const fpv = new FpvProcessor(emit);   // FORK: analog FPV video (dsp/fpv.ts)
const iridium = new IridiumDecoder(emit);   // FORK: Iridium (dsp/iridium/)
const navaid = new NavaidProcessor(emit);   // FORK: Navaids (dsp/navaid.ts)
const adsl = new AdslDecoder(emit);   // FORK: ADS-L (dsp/adsl/)
const dsc = new DscDecoder(emit);   // FORK: marine DSC (dsp/dsc.ts)
const beacon406 = new Beacon406Decoder(emit);   // FORK: 406 MHz beacons (dsp/beacon406/)
const homing = new HomingProcessor(emit);   // FORK: 121.5 MHz homing
const navtex = new NavtexDecoder(emit);   // FORK: NAVTEX (dsp/navtex.ts)
const jam = new JamProcessor(emit);   // FORK: jamming detection (dsp/jam.ts)
const gps = new GpsProcessor(emit);   // FORK: GPS L1 monitor (dsp/gps/acq.ts)
const antCheck = new AntCheckProcessor(emit);   // FORK: Antenna Check (dsp/antcheck.ts)
const survey = new SurveyProcessor(emit);   // FORK: Site Survey (dsp/survey.ts)
const fox = new FoxProcessor(emit);   // FORK: Fox Hunt (dsp/foxhunt.ts)
const nrf = new NrfProcessor(emit);   // FORK: nRF24 (dsp/nrf24.ts)
const atv = new AtvProcessor(emit);   // FORK: analog TV (dsp/atv.ts)
const dab = new DabProcessor(emit);   // FORK: DAB (dsp/dab/)
const drm = new DrmProcessor(emit);   // FORK: DRM (dsp/drm/)
const amhd = new AmHdProcessor(emit);   // FORK: AM HD (dsp/hd/am.ts)
const atsc3 = new Atsc3Processor(emit);   // FORK: ATSC 3.0 (dsp/atsc3/)
const btbr = new BrProcessor(emit);   // FORK: Bluetooth Classic (dsp/btbr.ts)
const dect = new DectProcessor(emit);   // FORK: DECT (dsp/dect.ts)
const gsm = new GsmProcessor(emit);   // FORK: GSM BCCH (dsp/gsm)
const halow = new HalowProcessor(emit);   // FORK: Wi-Fi HaLow (dsp/halow)
const nr = new NrProcessor(emit);   // FORK: 5G NR SSB / MIB (dsp/nr)
const goes = new GoesProcessor(emit);   // FORK: GOES HRIT (dsp/goes)
const meteor = new MeteorProcessor(emit);   // FORK: Meteor HRPT (dsp/meteor)
dab.onPcm = (l, r) => { if (audioPort && processor === dab) audioPort.postMessage({ l, r }, [l.buffer, r.buffer]); };   // FORK: DAB+ audio
const tpms = new TpmsDecoder(emit);
const acars = new AcarsDecoder(emit);
const vdl2 = new Vdl2Decoder(emit);
// every frame, ACARS or not, for the per-address aircraft and ground stations (posted before the frame's ACARS line)
vdl2.onFrame = f => emit({ type: 'vdl2frame', f });
/** HFDL: every HFDL channel in the span (the HF band of Flight Msgs). */
const hfdl = new HfdlDecoder(emit);
const trains = new TrainsProcessor(emit);
/** Dispatch: P25 and DMR trunking control channels and the calls they grant, across the span. */
const fleet = new FleetProcessor(emit);
const fleetAudio = { on: false, gain: 0.8, vuAt: 0 };
const fleetFader = new AudioFader();
/** The fader of a recorded call replaying in parts (REC), between its parts. */
let recReplay: AudioFader | null = null;
/** Cell: LTE system information and emergency alerts (SI-RNTI only). What it heard is saved by the page. */
const cell = new CellProcessor(emit);
let cellSaved = -1;
setInterval(() => { if (cell.version !== cellSaved) { cellSaved = cell.version; emit({ type: 'cellState', state: cell.exportState() }); } }, 5000);
/** ATSC TV: stations by their pilot; with the whole channel in the span, bursts decoded on a pool of workers. */
const atsc = new AtscProcessor(emit);
atsc.onStill = (key, st) => emit({ type: 'atscStill', key, w: st.width, h: st.height, dar: st.dar, complete: st.filled, mbs: st.mbs, total: st.mbsTotal, rgba: st.rgba, have: st.have, mbw: st.mbw, mbPx: st.mbPx }, [st.rgba.buffer]);
let atscSaved = -1, atscPool: AtscPool | null = null;
setInterval(() => { if (atsc.version !== atscSaved) { atscSaved = atsc.version; emit({ type: 'atscState', state: atsc.exportState() }); } }, 5000);
function atscPoolFor(r: number): AtscPool | null {
  if (r < 6_400_000 || typeof Worker === 'undefined') return null;
  if (!atscPool) {
    const cores = (navigator as { hardwareConcurrency?: number }).hardwareConcurrency ?? 4;
    try { atscPool = new AtscPool(new URL(import.meta.url), cores >= 8 ? 2 : 1); emit({ type: 'log', line: `ATSC: ${atscPool.size} burst decoders` }); }
    catch (e) { emit({ type: 'log', line: `ATSC: no burst decoders (${(e as Error).message}), bursts decode inline` }); return null; }
  }
  return atscPool.failed ? null : atscPool;
}
/**
 * The 2.4 GHz census: Wi-Fi networks and clients, and 802.15.4 (Zigbee, Thread) on every channel inside the span.
 * 802.15.4 runs on a worker of its own when there is one (made the first time the app opens).
 */
const wlan = new WlanCensus(emit);
let wlanZbRemote = false;
function wlanOpen(): WlanCensus {
  if (!wlanZbRemote && typeof Worker !== 'undefined') {
    wlanZbRemote = true;
    try { wlan.zb = new ZbRemote(new URL(import.meta.url), f => wlan.onZb(f)); emit({ type: 'log', line: 'Wi-Fi: 802.15.4 on its own worker' }); }
    catch (e) { emit({ type: 'log', line: `Wi-Fi: 802.15.4 inline (${(e as Error).message})` }); }
  }
  wlan.setCenter(centreHz); wlan.zb.setCenter(centreHz);
  return wlan;
}
/** Sondes: every carrier in the 400–406 MHz band (or 1680 MHz), every sonde type on each. */
const sonde = new SondeProcessor(emit);
/** UAT on 978 MHz: FIS-B weather uplinks and aircraft downlinks. */
const uat = new UatProcessor(emit);
const ism = new IsmDecoder(emit);
/** The rtl_433 port: every registered protocol, run over every burst found anywhere in the sampled span. */
const r433 = new R433Processor(emit);
/** The Analyzer: the same burst front end, every burst kept whole for the interface to read. */
const analyzer = new AnalyzerProcessor(emit);
/** Live Eye: the tuned channel (the span center plus the offset) folded into a live eye diagram. */
const liveEye = new LiveEyeProcessor(emit, () => offsetHz, () => centreHz);
// RDS rides the WFM composite: it is not a `processor`, it taps the discriminator output in the audio path when a
// broadcast station is tuned, so the audio app can show a station-name / RadioText ticker without a mode of its own.
const postRds = (st: RdsState): void => post({ type: 'rds', ps: st.ps, rt: st.rt, pty: st.pty, ptyName: st.ptyName, pi: st.pi, tp: st.tp, ta: st.ta, af: st.af, synced: st.synced, call: st.call, title: st.title, artist: st.artist, clock: st.clock /* FORK */ });
const rds = new RdsDecoder(postRds);
// FORK: another station: nothing of the last one stays (a nudge of the dial keeps it)
let fmHz = 0; function fmMoved(hz: number): void {
  if (Math.abs(hz - fmHz) < 50_000) return;
  fmHz = hz; if (mode !== 'WFM') return;
  rds.reset(); rdsN = 0; if (rdsOn) postRds(rds.state);
  fmSt.reset(); stereoHeard = false; if (stereoOn) post({ type: 'stereo', blend: 0, db: 0 });
}
let rdsOn = false; const rdsBuf = new Float32Array(8192); let rdsN = 0;
// FORK: FM SCA: the subcarrier (Hz, 0 = off) replaces the main audio while it is on
let scaHz = 0, scaRate = 0, scaLast = 0; const sca = new ScaDemod();
// FORK: FM stereo: `audioBuf` then holds the left and `sideBuf` the right, or both the same sound while there is no stereo
let stereoOn = false, stLast = 0, deemphD = 0, stereoHeard = false; const fmSt = new FmStereo(); let stRs: AudioRateConverter | null = null, stOut = new Float32Array(0);
// HD Radio: the digital sidebands beside a broadcast-FM station, detected from the raw IQ (they are outside the
// audio path's channel filter). Off unless the audio app asks; it costs a sideband's worth of filtering.
const hd = new HdDetector(r => post({ type: 'hd', ...r }));
let hdOn = false;
/** The HD Radio app: Layer 1 to the station's data and digital audio, on the raw IQ beside the WFM audio. */
const hdApp = new HdProcessor(emit);
/** HD AUTO's wide look is on: the demodulator rests (the span is many times the channel; only the spectrum is wanted). */
let demodHold = false;
// SAME / EAS weather-radio alerts ride the NFM discriminator the same way, tapped only while the audio app asks
// for it (NOAA weather radio is NFM at 162 MHz), so it costs nothing elsewhere.
const same = new SameDecoder(emit);
let sameOn = false, sameRate = 0; const sameBuf = new Float32Array(4096); let sameN = 0;
// MDC-1200 and FleetSync IDs on the NFM discriminator, the same way, while Prowl or the Audio app asks for them
let idsOn = false, ids: AnalogIds | null = null, idsHz = 0; const idsBuf = new Float32Array(4096); let idsN = 0;
function idsAt(rate: number): AnalogIds {
  if (ids && ids.fs === rate) return ids;
  ids = new AnalogIds(rate);
  ids.onId = id => post({ type: 'nfmId', ...id, text: analogIdText(id), hz: centreHz + offsetHz, ms: Date.now() });
  return ids;
}
const recorder = new IqRecorder(emit);
/** The HAM receiver writes its own 48 kHz audio straight to the AudioWorklet port (the worker's demod is off). */
let audioChunks = 0;
const vBuf = new Float32Array(1);
const toAudio = (chunk: Float32Array) => { audioChunks++; if (audioPort) audioPort.postMessage(chunk, [chunk.buffer]); };
const ham = new HamDemod(emit, toAudio);
// the top call on the air is the one heard: vocoder audio, where there is a vocoder for it
// the call being heard (the first to bring audio, unless priority or an emergency takes over) plays, faded in when it
// starts and out when it ends or another takes over, so switching calls never clicks; its level goes to the meters
fleet.calls.onAudio = (pcm, call) => {
  if (!fleetAudio.on || processor !== fleet) return;
  for (const b of fleetFader.push(pcm, call.key, fleetAudio.gain)) toAudio(b);
  const t = Date.now();
  if (t - fleetAudio.vuAt > 80) { fleetAudio.vuAt = t; let e = 0; for (let i = 0; i < pcm.length; i++) e += pcm[i] * pcm[i]; emit({ type: 'fleetVu', key: call.key, db: Math.round(10 * Math.log10(MAKEUP * MAKEUP * e / Math.max(1, pcm.length) + 1e-9)) }); }
};
// REC: a call that ended goes to the page with its audio (moved, not copied), where it is written to storage
fleet.calls.onDone = (call, pcm) => emit({ type: 'fleetRec', call, pcm }, pcm ? [pcm.buffer] : undefined);
fleet.calls.onEnd = call => { if (fleetFader.current === call.key) { const t = fleetFader.tail(); if (t) toAudio(t); emit({ type: 'fleetVu', key: '', db: -90 }); } };
const orbcomm = new OrbcommDecoder(emit);
const satcom = new SatcomProcessor(emit);
const g3ruh = new G3ruhDecoder(emit);
const geoscan = new GeoscanDecoder(emit);
const monitor = new BandMonitor(emit, toAudio);
const hamplus = new HamPlusEngine(emit, toAudio);
const cb = new CbEngine(emit, toAudio);
const airband = new AirbandEngine(emit, toAudio);
const military = new MilitaryEngine(emit, toAudio);
const gmrs = new GmrsEngine('gmrs', emit, toAudio), murs = new GmrsEngine('murs', emit, toAudio);
const classifier = new Classifier();
// digital decoders on the HAM audio; 'auto' runs the three audio modems together and shows whichever is making sense
const cw = new CwDecoder(600), rtty = new RttyDecoder(), psk = new Psk31Decoder(1000), ft8 = new Ft8Decoder(), sstv = new SstvDecoder();
const ft4 = new Ft4Decoder();   // FORK: FT4
const digiAll: DigitalDecoder[] = [cw, rtty, psk, ft8, ft4 /* FORK */, sstv];
sstv.onImage = img => post({ type: 'sstv', ...img }, [img.rows.buffer]);
let digiMode = 'off', digiWinner = '';
for (const d of digiAll) d.onText = (t, meta) => { if (digiMode === d.name.toLowerCase() || (digiMode === 'auto' && (digiWinner === d.name || d.name === 'FT8' || d.name === 'FT4' /* FORK */ || d.name === 'SSTV'))) post({ type: 'digi', from: d.name, text: t, meta }); };
ft8.onDecodes = (list, slot) => post({ type: 'ft8', list, slot });
ft4.onDecodes = (list, slot) => post({ type: 'ft8', list, slot, mode: 'FT4' });   // FORK: FT4 shares FT8's list
// FORK: WSPR (2-minute slots; not in AUTO), its spots in FT8's list with the drift after the message
const wspr = new WsprDecoder();
wspr.onText = (t, meta) => { if (digiMode === 'wspr') post({ type: 'digi', from: 'WSPR', text: t, meta }); };
wspr.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'WSPR', slot, list: list.map(d => ({ utc: d.utc, snr: d.snr, dt: d.dt, hz: d.hz, text: d.drift ? `${d.text} · drift ${d.drift > 0 ? '+' : ''}${d.drift} Hz` : d.text })) });
const fst4w = new Fst4wDecoder();   // FST4W: WSPR's band and list, any period
const fst4 = new Fst4Decoder(false, 60);   // FST4: FT8's messages, any period, around an Rx frequency
fst4.onText = (t, meta) => { if (digiMode === 'fst4') post({ type: 'digi', from: 'FST4', text: t, meta }); };
fst4.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'FST4', slot, list: list.map(d => ({ utc: d.utc, snr: d.snr, dt: d.dt, hz: d.hz, text: d.text })) });
fst4w.onText = (t, meta) => { if (digiMode === 'fst4w') post({ type: 'digi', from: 'FST4W', text: t, meta }); };
fst4w.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'FST4W', slot, list: list.map(d => ({ utc: d.utc, snr: d.snr, dt: d.dt, hz: d.hz, text: d.text })) });
// FORK: end WSPR
// FORK: WEFAX: its chart rows go to the SSTV picture panel
const wefax = new WefaxDecoder();
wefax.onImage = img => post({ type: 'sstv', ...img }, [img.rows.buffer]);
wefax.onText = (t, meta) => { if (digiMode === 'wefax') post({ type: 'digi', from: 'WEFAX', text: t, meta }); };
// FORK: JT65: 60 s slots into FT8's list
const jt65 = new Jt65Decoder();
jt65.onText = (t, meta) => { if (digiMode === 'jt65') post({ type: 'digi', from: 'JT65', text: t, meta }); };
jt65.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'JT65', slot, list });
const jt9 = new Jt9Decoder();   // FORK: JT9
// FORK: PSK63, PSK125, QPSK31: their text into the DIGITAL text panel, on PSK31's centre frequency
const pskMore = [new PskDecoder(62.5, false), new PskDecoder(125, false), new PskDecoder(31.25, true)];
// FORK: the fldigi text modes on PSK31's centre (PSK63 / 125, QPSK31, MFSK16 / 32, DominoEX, Thor), one DIGITAL mode each, by name
const ifk = [new IfkDecoder('dominoex'), new IfkDecoder('thor')];
const textMore = [...pskMore, new MfskDecoder(15.625), new MfskDecoder(31.25), ...ifk];
// FORK: HF packet (300 Bd AX.25, mark 1600 / space 1800 Hz): TNC2 text into DIGITAL, each frame to the export bus (KISS / TNC2)
const hfpacket = new HfPacketDecoder();
hfpacket.onText = (t, meta) => { if (digiMode === 'packet') post({ type: 'digi', from: 'PACKET', text: t, meta }); };
hfpacket.onFrame = bytes => post({ type: 'ax25', bytes });
// FORK: 2G ALE and HF DSC / CCIR 493 selcall: their calls into DIGITAL's text
const ale = new AleDecoder(), selcall = new SelcallDecoder();
// FORK: Horus Binary (balloon telemetry): text into DIGITAL, each packet to the page (Ham Map)
const horus = new HorusDecoder();
horus.onText = (t, meta) => { if (digiMode === 'horus') post({ type: 'digi', from: 'HORUS', text: t, meta }); };
horus.onPacket = h => post({ type: 'horus', h });
// FORK: AFSK RX (any tone pair, async serial text)
const afsk = new AfskDecoder();
afsk.onText = (t, meta) => { if (digiMode === 'afsk') post({ type: 'digi', from: 'AFSK', text: t, meta }); };
// FORK: FUNcube / AO-40 FEC satellite telemetry
const funcube = new FuncubeDecoder();
funcube.onText = (t, meta) => { if (digiMode === 'funcube') post({ type: 'digi', from: 'FUNCUBE', text: t, meta }); };
// FORK: WWV / WWVH time code (AM audio)
const wwv = new WwvDecoder();
wwv.onText = (t, meta) => { if (digiMode === 'wwv') post({ type: 'digi', from: 'WWV', text: t, meta }); };
// FORK: FreeDV 1600 (FDMDV + Codec 2 1300): its speech replaces the receiver's audio while the modem holds sync, text into DIGITAL
const freedv = new FreeDvDecoder();
freedv.onText = (t, meta) => { if (digiMode === 'freedv') post({ type: 'digi', from: 'FREEDV', text: t, meta }); };
freedv.onAudio = pcm => { if (digiMode !== 'freedv') return; const v = ham.params.volume; for (let i = 0; i < pcm.length; i++) pcm[i] *= v; toAudio(pcm); };
const freedv700 = { freedv700d: new FreeDv700Decoder('700D'), freedv700e: new FreeDv700Decoder('700E') };   // FORK: FreeDV 700D / 700E
for (const [k, d] of Object.entries(freedv700)) { d.onText = (t, meta) => { if (digiMode === k) post({ type: 'digi', from: d.name, text: t, meta }); }; d.onAudio = pcm => { if (digiMode !== k) return; const v = ham.params.volume; for (let i = 0; i < pcm.length; i++) pcm[i] *= v; toAudio(pcm); }; }   // FORK
// FORK: ARDOP monitor: a line per frame into DIGITAL
const ardop = new ArdopDecoder();
ardop.onText = (t, meta) => { if (digiMode === 'ardop') post({ type: 'digi', from: 'ARDOP', text: t, meta }); };
// FORK: digital SSTV (HamDRM): status lines into DIGITAL, its panel's status, each received file to the page
const hamdrm = new HamDrmDecoder();
hamdrm.onText = (t, meta) => { if (digiMode === 'hamdrm') post({ type: 'digi', from: 'HAMDRM', text: t, meta }); };
hamdrm.onInfo = i => { if (digiMode === 'hamdrm') post({ type: 'drmInfo', info: i }); };
hamdrm.onFile = o => { const b = o.body.slice(); post({ type: 'drmFile', name: o.name, mime: o.mime, bytes: b }, [b.buffer]); };
for (const d of [ale, selcall]) d.onText = (t, meta) => { if (digiMode === d.name.toLowerCase()) post({ type: 'digi', from: d.name, text: t, meta }); };
const hell = new HellDecoder();   // FORK: Feld Hell: its strip goes to the SSTV picture panel
hell.onImage = img => post({ type: 'sstv', ...img }, [img.rows.buffer]);
// FORK: Olivia and Contestia: text into the DIGITAL panel, centred on PSK31's frequency
const olivia = new OliviaDecoder({ tones: 8, bandwidth: 250, contestia: false }), contestia = new OliviaDecoder({ tones: 8, bandwidth: 250, contestia: true });
for (const d of [olivia, contestia]) d.onText = (t, meta) => { if (digiMode === d.name.toLowerCase()) post({ type: 'digi', from: d.name, text: t, meta }); };
for (const d of textMore) d.onText = (t, meta) => { if (digiMode === d.name.toLowerCase()) post({ type: 'digi', from: d.name, text: t, meta }); };
jt9.onText = (t, meta) => { if (digiMode === 'jt9') post({ type: 'digi', from: 'JT9', text: t, meta }); };
jt9.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'JT9', slot, list });
const q65 = new Q65Decoder();   // FORK: Q65: each slot's decodes into FT8's list
q65.onText = (t, meta) => { if (digiMode === 'q65') post({ type: 'digi', from: 'Q65', text: t, meta }); };
q65.onDecodes = (list, slot) => post({ type: 'ft8', mode: 'Q65', slot, list });
// FORK: MSK144: each ping's decode into FT8's list
const msk144 = new Msk144Decoder();
msk144.onDecodes = (list, at) => post({ type: 'ft8', mode: 'MSK144', slot: Math.floor(at / 15_000), list: list.map(d => ({ utc: d.utc, snr: d.snr, dt: d.dt, hz: d.hz, text: d.text })) });
msk144.onText = (t, meta) => { if (digiMode === 'msk144') post({ type: 'digi', from: 'MSK144', text: t, meta }); };
// JS8: the whole passband at every speed, on the HAM receiver's USB audio while the JS8 app is open
const js8 = new Js8Decoder();
let js8On = false, js8WfAt = 0;
js8.onDecodes = (list: Js8Decode[], speed, slot) => { if (js8On) post({ type: 'js8', list, speed, slot }); };
js8.onWaterfall = (row, ms) => {
  if (!js8On || ms - js8WfAt < 240) return;
  js8WfAt = ms;
  // each row against its own median, so the picture holds steady whatever the gain
  const sorted = Float32Array.from(row).sort(), med = sorted[sorted.length >> 1], b = new Uint8Array(row.length);
  for (let i = 0; i < row.length; i++) b[i] = Math.max(0, Math.min(255, Math.round((row[i] - med + 6) * 9)));
  post({ type: 'js8wf', row: b, ms }, [b.buffer]);
};
// DMR runs on the NFM discriminator rather than the audio; its voice replaces the analog audio while it decodes
const dmr = new DmrDecoder();
dmr.onLog = line => { if (dvMode()) post({ type: 'digi', from: 'DMR', text: `${line}\n` }); };
dmr.p25.onLog = line => { if (dvMode()) post({ type: 'digi', from: 'P25', text: `${line}\n` }); };
/** The DIGITAL modes that want the 4FSK receiver running. */
const dvMode = () => digiMode === 'dmr' || digiMode === 'p25' || digiMode === 'auto';
dmr.onAudio = pcm => { const v = ham.params.volume; for (let i = 0; i < pcm.length; i++) pcm[i] *= v; toAudio(pcm); };
// satellite services on the HAM receiver: packet (AX.25 from the ISS and cubesats) and APT images ride the discriminator
const apt = new AptDecoder();
apt.onRow = (row, line) => post({ type: 'apt', line, row }, [row.buffer]);
const satAprs = new AprsDecoder(m => emit(m.type === 'stations' ? { ...m, sat: true } : m));   // FORK: marked, so the two station tables do not replace each other
const lrpt = new LrptDecoder();
lrpt.onStrip = s => post({ type: 'lrpt', apid: s.apid, line: s.line, x: s.x, pixels: s.pixels }, [s.pixels.buffer]);
lrpt.onStats = s => post({ type: 'lrptStats', stats: s });
lrpt.onLog = line => emit({ type: 'log', line });
let satKind = 'none';
let satTaps: FmTap[] = [];
// AUTO stops looking for DMR once an analog voice channel is evident (a CTCSS tone, or 2.5 s of carrier with no
// checked DMR data) and goes back to plain audio with the normal channel width until the carrier drops
let autoSettled = false, autoCarrierSince = 0;
/** Support hook: records exactly the discriminator stream the HAM decoders see, so an on-air problem can be
 *  replayed offline through the same code. Armed by a `tapFm` message, harvested as an `fmTap` message. */
const hamRec = {
  onFm(samples: Float32Array, n: number, rate: number): void {
    if (!fmTap) return;
    fmTapRate = rate;
    for (let i = 0; i < n && fmTapN < fmTap.length; i++) fmTap[fmTapN++] = samples[i];
    if (fmTapN >= fmTap.length || performance.now() > fmBurstEnd) { const a = fmTap.slice(0, fmTapN); fmTap = null; post({ type: 'fmTap', rate: fmTapRate, samples: a }, [a.buffer]); }
  },
};
function applyTaps(): void { ham.setFmTaps([...(digiMode === 'dmr' || digiMode === 'p25' || (digiMode === 'auto' && !autoSettled) ? [dmr] : []), ...satTaps, hamRec]); }
function setSatService(kind: string): void {
  satKind = kind;
  satTaps = kind === 'packet' ? [satAprs] : kind === 'apt' ? [apt] : kind === 'g3ruh' ? [g3ruh] : kind === 'geoscan' ? [geoscan] : [];
  if (kind === 'apt') apt.reset();
  if (kind === 'packet') satAprs.reset();
  if (kind === 'g3ruh') g3ruh.reset();
  if (kind === 'geoscan') geoscan.reset();
  if (kind === 'lrpt') { lrpt.reset(); ham.iqTaps = [lrpt]; } else ham.iqTaps = [];
  ham.analogMute = digiMode === 'dmr' || digiMode === 'p25' /* FORK: as in setDigital */ || digiMode === 'freedv' || digiMode === 'freedv700d' || digiMode === 'freedv700e' /* FORK */ || kind === 'lrpt';
  applyTaps();
}
function setDigital(mode: string, opts: Record<string, unknown>): void {
  const dvWanted = mode === 'dmr' || mode === 'p25' || mode === 'auto';
  if (dvWanted && !dvMode()) dmr.reset();
  dmr.p25On = mode === 'p25' || mode === 'auto';
  digiMode = mode; autoSettled = false; autoCarrierSince = 0; applyTaps();
  if (typeof opts.dmrSlot === 'number') dmr.slotSel = opts.dmrSlot;
  digiMode = mode;
  ham.analogMute = mode === 'dmr' || mode === 'p25' || mode === 'freedv' || mode === 'freedv700d' || mode === 'freedv700e' /* FORK: FreeDV plays its own speech */ || satKind === 'lrpt';
  if (typeof opts.pitch === 'number') cw.setPitch(opts.pitch);
  if (typeof opts.pskHz === 'number') { psk.setCenter(opts.pskHz); for (const d of textMore) d.setCenter(opts.pskHz); hell.setCenter(opts.pskHz); olivia.setCenter(opts.pskHz); contestia.setCenter(opts.pskHz); }
  if (typeof opts.olivia === 'string') { const [t, b] = opts.olivia.split('/').map(Number); if (t && b) { if (t !== olivia.config.tones || b !== olivia.config.bandwidth) olivia.setConfig({ tones: t, bandwidth: b, contestia: false }); if (t !== contestia.config.tones || b !== contestia.config.bandwidth) contestia.setConfig({ tones: t, bandwidth: b, contestia: true }); } }   // FORK: Olivia   // FORK: + PSK63 / 125, QPSK31
  if (typeof opts.wefaxLpm === 'number') wefax.lpm = opts.wefaxLpm;   // FORK: WEFAX
  if (typeof opts.fst4wPeriod === 'number') fst4w.setPeriod(opts.fst4wPeriod);   // FORK: FST4W / FST4
  if (typeof opts.fst4Period === 'number') fst4.setPeriod(opts.fst4Period);
  if (typeof opts.fst4Rx === 'number') fst4.setCentre(opts.fst4Rx);
  if (typeof opts.jt65Sub === 'number') jt65.sub = opts.jt65Sub;   // FORK: JT65
  if (typeof opts.q65Period === 'number') q65.setPeriod(opts.q65Period);   // FORK: Q65
  if (typeof opts.q65Sub === 'number') q65.sub = opts.q65Sub;
  if (typeof opts.ifkSpeed === 'number') for (const d of ifk) d.setSpeed(opts.ifkSpeed);   // FORK: DominoEX / Thor
  if (typeof opts.afsk === 'string' && opts.afsk !== afsk.preset.id) { const p = AFSK_PRESETS.find(x => x.id === opts.afsk); if (p) afsk.setPreset(p); }   // FORK: AFSK RX
  if (typeof opts.rttyBaud === 'number') rtty.configure(opts.rttyMark as number ?? 2125, opts.rttyShift as number ?? 170, opts.rttyBaud, !!opts.rttyRev);
  const wanted = mode === 'off' ? [] : mode === 'auto' ? digiAll : mode === 'ft8' ? [ft8] : mode === 'wspr' ? [wspr] : mode === 'fst4w' ? [fst4w] : mode === 'fst4' ? [fst4] : mode === 'jt65' ? [jt65] : mode === 'jt9' ? [jt9] : mode === 'q65' ? [q65] /* FORK: Q65 */ : mode === 'hell' ? [hell] : mode === 'olivia' ? [olivia] : mode === 'contestia' ? [contestia] : textMore.some(d => d.name.toLowerCase() === mode) ? textMore.filter(d => d.name.toLowerCase() === mode) : mode === 'wefax' ? [wefax] : mode === 'msk144' ? [msk144] : mode === 'packet' ? [hfpacket] : mode === 'ale' ? [ale] : mode === 'selcall' ? [selcall] : mode === 'horus' ? [horus] : mode === 'afsk' ? [afsk] : mode === 'funcube' ? [funcube] : mode === 'wwv' ? [wwv] : mode === 'freedv' ? [freedv] : mode === 'freedv700d' || mode === 'freedv700e' ? [freedv700[mode]] /* FORK */ : mode === 'ardop' ? [ardop] : mode === 'hamdrm' ? [hamdrm] /* FORK: WSPR, FST4W, WEFAX, MSK144, HF packet, ALE, selcall, Horus, AFSK, FUNcube, WWV */ : mode === 'sstv' ? [sstv] : digiAll.filter(d => d.name.toLowerCase() === mode);
  for (const d of wanted) if (!ham.digital.includes(d)) d.reset();
  ham.digital = wanted;
}
setInterval(() => {
  // only while HAM (or another app that runs the ham receiver) is the open one: nothing ticks for an app left behind
  if (digiMode === 'off' || processor !== ham) return;
  const dv = dvMode() ? dmr.status() : null;
  if (dv) post({ type: 'dmr', status: dv });
  if (dvMode()) post({ type: 'p25', status: dmr.p25.status(dmr.samples) });
  if (digiMode === 'auto') {
    const strong = !!dv?.locked && !!dv?.strong;
    ham.analogMute = strong;
    const was = autoSettled;
    if (!ham.carrier) { autoCarrierSince = 0; autoSettled = false; }
    else if (!strong) { if (!autoCarrierSince) autoCarrierSince = Date.now(); if (ham.tone > 0 || Date.now() - autoCarrierSince > 2500) autoSettled = true; }
    else { autoSettled = false; autoCarrierSince = 0; }
    if (autoSettled !== was) { applyTaps(); if (!autoSettled) dmr.reset(); }
  } else { autoSettled = false; autoCarrierSince = 0; }
  if (ham.digital.length === 0 && !dv) return;
  let best = ham.digital[0]; for (const d of ham.digital) if (d.name !== 'FT8' && d.name !== 'FT4' && d.name !== 'WSPR' && d.name !== 'FST4W' && d.name !== 'FST4' && d.name !== 'JT65' && d.name !== 'JT9' && d.name !== 'Q65' && d.name !== 'WEFAX' && d.name !== 'HELL' && d.name !== 'OLIVIA' && d.name !== 'CONTESTIA' && d.name !== 'MSK144' /* FORK */ && d.confidence > best.confidence) best = d;
  if (digiMode === 'auto') digiWinner = dv?.locked ? 'DMR' : best && best.confidence > 0.35 ? best.name : '';
  const conf: [string, number][] = ham.digital.map(d => [d.name, Math.round(d.confidence * 100)]);
  if (dv) conf.push(['DMR', dv.locked ? 100 : 0]);
  post({ type: 'digiStatus', conf, winner: digiMode === 'auto' ? (autoSettled ? 'ANALOG VOICE' : digiWinner) : digiMode.toUpperCase(), wpm: cw.wpm });
}, 700);
let centreHz = 0, specFrame = 0;
/** The plain receiver's HF comb notch (hfcomb.ts), made for its channel rate. */
let audioComb: CombNotch | null = null;

let fre = new Float32Array(fftN), fim = new Float32Array(fftN), pdb = new Float32Array(bins);
let win = hann(fftN), acc = new Float32Array(fftN), sortBuf = new Float32Array(bins);
let frames = 0;
let floorEma = NaN;
let prevOut: Float32Array | null = null;
function setSpecBins(n: number): void {
  const b = Math.max(256, Math.min(8192, 1 << Math.ceil(Math.log2(Math.max(1, n)))));
  if (b === bins) return;
  bins = b; fftN = Math.max(2048, Math.min(16384, b * 2));
  fre = new Float32Array(fftN); fim = new Float32Array(fftN); pdb = new Float32Array(bins);
  win = hann(fftN); acc = new Float32Array(fftN); sortBuf = new Float32Array(bins);
  frames = 0; floorEma = NaN; prevOut = null; chanSq.restart(); /* FORK */
}
let lastSpec = 0, lastDiag = 0;
let prevI = 0, prevQ = 0, deemph = 0, amDc = 0, wph = 0;
let dcFmI = 0, dcFmQ = 0;   // slow estimate of the front-end I/Q DC offset, stripped before the NFM discriminator
let lpI1 = 0, lpI2 = 0, lpQ1 = 0, lpQ2 = 0;
/**
 * Channel filter for the plain receiver's NFM / AM paths: a 4th-order Butterworth low-pass (two biquads, run on I
 * and Q) at the decimated rate, just before the discriminator. Without it the discriminator sees the whole
 * ~48 kHz and a packet with 10 dB of SNR in its 12.5 kHz channel sits below the FM threshold.
 */
const chan = { key: '', s: [] as { b0: number; b1: number; b2: number; a1: number; a2: number; zi1: number; zi2: number; zq1: number; zq2: number }[] };
function chanDesign(cutoffHz: number, fs: number): void {
  const key = `${cutoffHz}|${fs}`; if (chan.key === key) return;
  chan.key = key; chan.s = [];
  for (const q of [0.5412, 1.3066]) {
    const w0 = 2 * Math.PI * Math.min(0.45 * fs, cutoffHz) / fs, alpha = Math.sin(w0) / (2 * q), c = Math.cos(w0), a0 = 1 + alpha;
    chan.s.push({ b0: (1 - c) / 2 / a0, b1: (1 - c) / a0, b2: (1 - c) / 2 / a0, a1: -2 * c / a0, a2: (1 - alpha) / a0, zi1: 0, zi2: 0, zq1: 0, zq2: 0 });
  }
}
let decAcc = 0, decCnt = 0, decPhase = 0, s1I = 0, s1Q = 0, s1n = 0;
/** Stage 1 for the narrow modes (CIC + FIR, rebuilt with the rate), and the mixed / decimated sample buffers. */
let chanDec: ChannelDecimator | null = null, chanKey = 0;
let mixBuf = new Float32Array(0), boxBuf = new Float32Array(0);
/** Channel offset from the span center for the plain receiver (the view can be slid while the dial stays put). */
let offsetHz = 0, offCr = 1, offCi = 0;
const audioBuf = new Float32Array(2048), sideBuf = new Float32Array(2048) /* FORK: FM stereo */; let audioLen = 0, audioPeak = 0;
/**
 * The demodulator's audio at a rate that is not 48 kHz (see audioPlan: 1.8 Msps gives 50 kHz for NFM) is converted
 * to exactly 48 kHz before it is clipped, gated and played; an exact rate goes out as it always did.
 */
let audioRs: AudioRateConverter | null = null;
const rsIn = new Float32Array(2048), rsInD = new Float32Array(2048) /* FORK: L-R */; let rsN = 0, rsOut = new Float32Array(0);
function audioRsFlush(c: AudioRateConverter): void {
  if (rsOut.length < c.maxOut(rsN)) rsOut = new Float32Array(c.maxOut(rsN));
  // FORK: FM stereo: the difference through a twin of the converter, so the two stay in step
  const two = stereoOn && mode === 'WFM';
  if (two && stRs?.inRate !== c.inRate) stRs = new AudioRateConverter(c.inRate);
  if (two && stOut.length < rsOut.length) stOut = new Float32Array(rsOut.length);
  if (two) stRs!.process(rsInD, rsN, stOut);
  const k = c.process(rsIn, rsN, rsOut); rsN = 0;
  for (let i = 0; i < k; i++) {
    if (stereoHeard) { stereoOut(rsOut[i], stOut[i]); continue; }   // FORK
    const clipped = Math.max(-32000, Math.min(32000, rsOut[i]));
    const a = Math.abs(clipped); if (a > audioPeak) audioPeak = a;
    if (voiceOn) { vBuf[0] = clipped / 32768; voice.push(vBuf, 1); }   // judged before the squelch gates it
    audioBuf[audioLen++] = sqOpen ? clipped / 32768 : 0;
    if (audioLen >= audioBuf.length) flushAudio();
  }
}
/** FORK: FM stereo: one sample of L+R and L-R as left and right, squelched and clipped as the mono path does it. */
function stereoOut(m: number, d: number): void {
  const l = Math.max(-32000, Math.min(32000, m + d)), r = Math.max(-32000, Math.min(32000, m - d)), a = Math.max(Math.abs(l), Math.abs(r));
  if (a > audioPeak) audioPeak = a;
  if (voiceOn) { vBuf[0] = m / 32768; voice.push(vBuf, 1); }
  sideBuf[audioLen] = sqOpen ? r / 32768 : 0; audioBuf[audioLen++] = sqOpen ? l / 32768 : 0;
  if (audioLen >= audioBuf.length) flushAudio();
}
const fmBuf = new Float32Array(4096); let fmN = 0;
/** Diagnostic: collect the discriminator audio for a while, then post it (`tapFm` message). */
let fmTap: Float32Array | null = null, fmTapN = 0, fmTapRate = 0;
// burst mode: keep only the stretches where the discriminator quiets (a carrier is up), with a little pre/post roll
let fmBurst = false, fmBurstEnd = 0, fmPre = new Float32Array(0), fmPreN = 0, fmHold = 0, fmAcc = 0, fmAccN = 0, fmFloor = 0, fmBurstCount = 0;
let prevMode: Mode | null = null;
// squelch: channel power vs a slow noise-floor tracker
let squelchDb = 0, sqFloor = NaN, sqOpen = true, sqLastReport = 0, chPow = 0, chN = 0;
/** FORK: what gates the audio. While SCAN looks for a channel (`scanning`) nothing is let through. */
const chanSq = new ChannelSquelch(); let scanning = false;
/** FORK: SCAN's channels: each one's dB over the noise goes to the page with every spectrum row (scanner/). */
const hamLook = new BandLook((id, look) => post({ type: 'hamLook', id, look }));   // FORK: FIND (hamfind/)
let scanWatch: { id: number; chans: { hz: number; mode: string }[] } = { id: 0, chans: [] };
// Is what we are hearing actually a person? The hunting app needs this to tell a dispatcher from a data link.
const voice = new VoiceDetector();
let voiceOn = false, voiceLast = 0;

/**
 * The sample queue. Radio buffers land here as they arrive and are worked off in their own tasks, so a retune or a
 * rate change (which arrive as messages between them) can throw away everything still queued from the old tuning:
 * a sweep's next slice, or the signal finder, must never read it as the new one. 128 x 64 KB holds about 210 ms at
 * 20 Msps; it sits empty while the processing keeps up, so it adds no delay then. A full queue drops the newest.
 */
const QUEUE_MAX = 128;
const queue: Int8Array[] = [];
let drainArmed = false;
const drainPort = new MessageChannel();
drainPort.port1.onmessage = () => {
  drainArmed = false;
  // a few buffers per task, so retunes and commands get in between
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < 8) { const b = queue.shift()!; process(b); if (ackAfter.delete(b)) post({ type: 'iqAck' }); }   // FORK: ack after processing
  armDrain();
};
/** Samples processed since the last health line. */
let dspSamples = 0;
/** A frequency correction measurement under way (RADIO panel, MEASURE). */
let meter: CarrierMeter | null = null;
function armDrain(): void { if (!drainArmed && queue.length) { drainArmed = true; drainPort.port2.postMessage(0); } }
function dropQueued(): void { for (const b of queue) if (ackAfter.delete(b)) post({ type: 'iqAck' }); queue.length = 0; }   // FORK: release acks
/** FORK: queued recording buffers (fileradio.ts) to acknowledge once processed. */
const ackAfter = new WeakSet<Int8Array>();
/** Samples waiting in the queue. */
const queuedSamples = (): number => queue.reduce((s, b) => s + (b.length >> 1), 0);

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  switch (m.type) {
    case 'iq': {
      // at most about 0.2 s of samples waits (whatever the buffer size and rate): the oldest go first, so a slow
      // start never leaves the waterfall and decoders seconds behind
      const b = new Int8Array(m.buf as ArrayBuffer);
      if (meter && meter.push(b)) { post({ type: 'measured', ...(meter.result() ?? { offsetHz: NaN, snrDb: 0 }) }); meter = null; }
      // only LoRa queues (its channels catch up in bursts); every other app processes each buffer as it arrives,
      // exactly as before the queue existed
      // FORK: Drones queues too: a slower device cannot keep up with its 15.36 MS/s, and the backlog held up the app opened next
      if (processor !== lora && processor !== droneid /* FORK */ && queue.length === 0) { process(b); if (m.ack) post({ type: 'iqAck' }); break; }   // FORK: ack paces fileradio.ts
      const cap = Math.max(8, Math.min(QUEUE_MAX, Math.ceil(0.2 * rate * 2 / Math.max(b.length, 1))));
      // the oldest buffer dropped is the next the scanner would have taken: a gap right there
      while (queue.length >= cap) { const d = queue.shift()!; if (ackAfter.delete(d)) post({ type: 'iqAck' }); if (processor === lora) lora.gap(0); }   // FORK: never strand an ack
      if (m.ack) ackAfter.add(b);   // FORK: acked after process(), in the drain below
      queue.push(b); armDrain(); break;
    }
    // samples the radio sent never arrived, `back` samples before the newest one sent here
    case 'gap': if (processor === lora) lora.gap((m.back as number) - queuedSamples(), m.slack as number); if (processor === adsb) adsb.gap(m.lost as number);   /* FORK: MLAT clock */ recorder.gap(m.lost as number);   /* FORK */ break;
    case 'config':
      if ((processor === lora || processor === droneid /* FORK */) && typeof m.rate === 'number' && m.rate !== rate) dropQueued();
      if (processor === lora && typeof m.centreHz === 'number' && m.centreHz !== centreHz) { dropQueued(); lora.gap(0); }
      if (processor === droneid && typeof m.centreHz === 'number' && m.centreHz !== centreHz) dropQueued();   // FORK
      if (typeof m.rate === 'number') rate = m.rate;
      if (typeof m.specBins === 'number') setSpecBins(m.specBins);
      if (typeof m.rate === 'number' || typeof m.centreHz === 'number') recorder.moved(typeof m.centreHz === 'number' ? m.centreHz : centreHz, rate);   // FORK: a recording is of one frequency and rate
      if (typeof m.centreHz === 'number') { centreHz = m.centreHz; if (processor === sonde) sonde.setCenter(centreHz); if (processor === wlan) wlan.setCenter(centreHz); }
      // The channel being demodulated is the span center plus the offset, not the span center.
      orbcomm.channelHz = centreHz + offsetHz;
      if (typeof m.offsetHz === 'number') offsetHz = m.offsetHz;
      // a retune starts the ID reader fresh, so an ID is never put on the channel after it
      if (ids && centreHz + offsetHz !== idsHz) { ids.reset(); idsN = 0; }
      idsHz = centreHz + offsetHz; fmMoved(idsHz);   // FORK: fmMoved
      if (m.mode) mode = m.mode as Mode;
      if (typeof m.squelch === 'number') { squelchDb = m.squelch; if (squelchDb === 0) sqOpen = !scanning; /* FORK */ }
      if (typeof m.scanning === 'boolean') { scanning = m.scanning; if (scanning) sqOpen = false; }   // FORK
      if (typeof m.voice === 'boolean') { voiceOn = m.voice; if (!voiceOn) voice.reset(); }
      break;
    case 'hamLook': hamLook.start(m.id as number, m.plan, m.every as number); break;   // FORK: FIND
    case 'scanWatch': scanWatch = { id: m.id as number, chans: m.chans as { hz: number; mode: string }[] }; break;   // FORK: SCAN
    case 'audioPort': audioPort = m.port as MessagePort; break;
    case 'app': if (processor === droneid) dropQueued(); /* FORK: the next app must not hear the drone band */ demodHold = false; if (m.app !== 'js8') js8On = false; processor = makeProcessor(m.app as string, m); break;
    case 'geo': adsb.ref = { lat: m.lat as number, lon: m.lon as number }; fleet.setRef(m.lat as number, m.lon as number); break;
    case 'fleetRef': fleet.setRef(m.lat as number, m.lon as number); break;
    case 'fleet':
      if (m.cmd === 'unit') { const d = fleet.unitDetail(m.key as string); if (d) emit({ type: 'fleetUnit', ...d }); }
      else if (m.cmd === 'export') emit({ type: 'fleetExport', ...fleet.exportAll() });
      else if (m.cmd === 'clear') fleet.clear();
      else if (m.cmd === 'known') emit({ type: 'fleetKnown', known: fleet.known() });
      else if (m.cmd === 'restore') fleet.restore(m.known as KnownState);
      else if (m.cmd === 'prefs') fleet.setPrefs(m.prefs as TgPrefs);
      // a Type II channel plan entered (or forgotten) for a control channel: kept on the device at once
      else if (m.cmd === 'plan') { fleet.setOswPlan(Number(m.ccHz), (m.plan as OswCustom | null) ?? null); emit({ type: 'fleetKnown', known: fleet.known() }); }
      else if (m.cmd === 'audio') { if (!m.on && fleetAudio.on) { const t = fleetFader.tail(); if (t) toAudio(t); } fleetAudio.on = !!m.on; fleetAudio.gain = Math.max(0, Math.min(1.5, Number(m.gain ?? fleetAudio.gain))); }
      else if (m.cmd === 'rec') fleet.calls.rec = !!m.on;
      else if (m.cmd === 'replay') {
        // a recorded call's audio comes from the page's storage in parts of a few seconds ([part] counts from 0, [more]
        // while parts follow), through one fader so the joins never click; a recent call's audio is in memory
        const pcm = m.pcm instanceof Float32Array ? m.pcm : fleet.callAudio(m.key as string);
        if (pcm) {
          const f = m.pcm instanceof Float32Array && Number(m.part) > 0 && recReplay ? recReplay : new AudioFader();
          recReplay = m.more ? f : null;
          for (let i = 0; i < pcm.length; i += 1600) for (const b of f.push(pcm.subarray(i, i + 1600), 'replay', fleetAudio.gain)) toAudio(b);
          if (!m.more) { const t = f.tail(); if (t) toAudio(t); }
        }
      }
      break;
    case 'btleChannel': btle.channel = m.ch as number; break;
    case 'fpvTune': fpv.tune(m.ch as string, !!m.watch); break;   // FORK: analog FPV video
    case 'trainsBand': trains.band = m.band === 'PTC' ? 'PTC' : 'EOT'; break;
    case 'trainsClear': trains.clear(); break;
    case 'satcom': if (m.cmd === 'mode') satcom.mode = m.mode as SatcomMode; else if (m.cmd === 'clear') satcom.clear(); break;
    case 'cell':
      if (m.cmd === 'detail') { const d = cell.detail(m.key as string); if (d) emit({ type: 'cellDetail', ...d }); }
      else if (m.cmd === 'export') emit({ type: 'cellExport', ...cell.exportAll() });
      else if (m.cmd === 'clearAlerts') cell.clearAlerts();
      else if (m.cmd === 'restore') { cell.restore(m.state as Parameters<CellProcessor['restore']>[0]); cellSaved = cell.version; }
      else if (m.cmd === 'region') setCellRegion(m.region as CellRegion);
      break;
    case 'atsc':
      if (m.cmd === 'detail') { const d = atsc.detail(m.key as string); if (d) emit({ type: 'atscDetail', ...d }); }
      else if (m.cmd === 'export') emit({ type: 'atscExport', ...atsc.exportAll() });
      else if (m.cmd === 'restore') { atsc.restore(m.state as Parameters<AtscProcessor['restore']>[0]); atscSaved = atsc.version; }
      else if (m.cmd === 'clear') atsc.clear();
      break;
    case 'wlan':
      if (m.cmd === 'clear') wlan.clear();
      else if (m.cmd === 'post') wlan.post();
      else if (m.cmd === 'parts') { wlan.wifiOn = m.wifi !== false; wlan.zbOn = m.zb !== false; }
      break;
    case 'sondeBand': sonde.setBand(m.id as string); break;
    case 'sondeChase': sonde.setChase(String(m.serial ?? ''), Number(m.hz ?? 0)); break;   // FORK: chase.ts
    case 'sondeHints': sonde.setHints(m.hz as number[]); break;
    case 'sondeHelp': sonde.setHelp(String(m.serial ?? ''), m.help as SondeHelp); break;   // FORK: sonde-winds.ts
    // the channels local to the LoRa area in use (local.ts, on the main thread): the scanner places its channels again
    case 'loraPlan': setLocalChannels(m.channels as LocalChannel[]); lora.scanner.replan(); break;
    case 'rds': rdsOn = !!m.on; rds.us = !!m.us; /* FORK */ if (!rdsOn) { rds.reset(); rdsN = 0; } break;
    case 'stereo': stereoOn = !!m.on; fmSt.reset(); deemphD = 0; stereoHeard = false; break;   // FORK: FM stereo
    case 'sca': scaHz = typeof m.hz === 'number' ? m.hz : 0; scaRate = 0; break;   // FORK: FM SCA
    case 'hd': hdOn = !!m.on; if (!hdOn) hd.reset(); break;
    case 'dabPlay': dab.play(typeof m.sid === 'number' ? m.sid : -1); break;   // FORK: DAB+ audio
    // HD Radio AUTO is looking across the band at a wide rate: its decoder rests until the look is over
    case 'hdLook': hdApp.paused = demodHold = !!m.on; break;
    case 'hdProgram': hdApp.audio.select(Number(m.n) & 7); break;
    case 'hdSurround': hdApp.audio.setSurround(!!m.on && Number(m.channels) >= 6); break;
    case 'same': sameOn = !!m.on; if (!sameOn) { sameN = 0; sameRate = 0; } break;
    case 'nfmIds': idsOn = !!m.on; idsN = 0; ids = null; break;
    case 'pager': pager.select(m.which); break;
    case 'hunt': hunter.command(m.cmd as string, m.hz as number | undefined); break;
    case 'ismFamilies': ism.weather = !!m.weather; ism.remotes = !!m.remotes; ism.cars = !!m.cars; break;
    // Every list screen's CLEAR: whichever decoder is running forgets its table, if it keeps one.
    case 'clear': (processor as { clear?: () => void } | null)?.clear?.(); break;
    // The radio has confirmed the frequency the sweep asked for (see ackTune in main).
    case 'antStop': { const a = m.ask as { id: number; hz: number; blocks: number; settleS: number } | null; if (a) antCheck.begin(a.id, a.hz, a.blocks, a.settleS); else antCheck.stop(); break; }   // FORK: Antenna Check
    case 'tuned': (processor as { tuned?: () => void } | null)?.tuned?.(); break;
    case 'r433':
      if (m.cmd === 'clear') r433.clear();
      else if (m.cmd === 'protocols') r433.setProtocols(m.nums as number[] | null);
      else if (m.cmd === 'list') post({ type: 'r433list', protocols: protocolList() });
      else if (m.cmd === 'span') r433.setSpan(m.hz as number);
      break;
    case 'spectrum':
      if (processor instanceof SpectrumProcessor) { if (m.cmd === 'set') processor.set(m.cfg as SpecConfig); else if (m.cmd === 'rearm') processor.rearm(); }
      break;
    case 'liveeye':
      if (m.cmd === 'set') liveEye.set({ demod: m.demod as EyeDemod, symRate: Number(m.symRate) || 0 });
      else if (m.cmd === 'clear') liveEye.clear();
      break;
    case 'analyzer':
      if (m.cmd === 'pause') analyzer.capture.paused = !!m.on;
      else if (m.cmd === 'import') analyzerImport(m.name as string, new Uint8Array(m.bytes as ArrayBuffer));
      else void analyzerFiles(m);
      break;
    case 'capture': void captureCmd(m); break;
    case 'hamParams': ham.set(m.params); break;
    case 'monitorParams': monitor.set(m.params); break;
    case 'hamplus':
    case 'cb':
    case 'airband':
    case 'gmrs': {
      // Repeaters, CB, Airband and GMRS share the watcher and its commands; CB adds its modes and clarifiers, Airband its
      // channel list, GMRS has a watcher a band
      const w = m.type === 'cb' ? cb : m.type === 'airband' ? airband : m.type === 'gmrs' ? (m.band === 'murs' ? murs : gmrs) : hamplus, name = w.plan.name;
      if (m.cmd === 'chans') airband.setChannels(m.chans as AirChanInfo[], !!m.scan, m.band === 'uhf' ? 'uhf' : 'vhf');
      else if (m.cmd === 'labels') airband.setLabels(m.chans as AirChanInfo[]);
      else if (m.cmd === 'center') w.centerHz = m.hz as number;
      else if (m.cmd === 'spurs') w.ownSpurStep = m.step as number;
      else if (m.cmd === 'params') w.setParams(m.params as Record<string, unknown>);
      else if (m.cmd === 'prefs') { w.setPrefs(m.prefs as never, m.labels as Record<string, string>); if (w === cb && m.cb) cb.setCbPrefs(m.cb as never); }
      else if (m.cmd === 'restore') w.restore(m.saved as never);
      else if (m.cmd === 'save') post({ type: `${m.type}Saved`, band: m.band, saved: w.tracker.save() });
      else if (m.cmd === 'replay') { if (!w.replayTx(m.ids as number[], m.label as string, m.kind as string)) { emit({ type: 'log', line: `${name}: that audio is no longer in the time machine` }); post({ type: `${m.type}Note`, text: 'That audio is no longer kept' }); } }
      else if (m.cmd === 'replayFrom') { if (!w.replayFrom(m.ms as number)) { emit({ type: 'log', line: `${name}: nothing recorded yet` }); post({ type: `${m.type}Note`, text: 'Nothing recorded yet' }); } }
      else if (m.cmd === 'stop') w.stopReplay();
      else if (m.cmd === 'next') w.skipCurrent();
      else if (m.cmd === 'clear') w.clear();
      break;
    }
    case 'military': {
      // the Military app: HFGCS voice and military air UHF share the watcher's commands (m.eng picks which), ALE has its own
      const w = m.eng === 'uhf' ? military.uhf : military.hf, name = w.plan.name;
      if (m.cmd === 'center') military.centerHz = m.hz as number;
      else if (m.cmd === 'bands') { for (const b of ['hfgcs', 'ale', 'uhf'] as MilBand[]) military.on[b] = !!(m.on as Record<string, boolean>)[b]; }
      else if (m.cmd === 'hfChans') military.hf.setChannels(m.hzs as number[]);
      else if (m.cmd === 'uhfChans') military.uhf.setChannels(m.chans as AirChanInfo[], !!m.scan, 'uhf');
      else if (m.cmd === 'uhfLabels') military.uhf.setLabels(m.chans as AirChanInfo[]);
      else if (m.cmd === 'params') { military.hf.setParams(m.params as Record<string, unknown>); military.uhf.setParams(m.params as Record<string, unknown>); }
      else if (m.cmd === 'prefs') w.setPrefs(m.prefs as never, m.labels as Record<string, string>);
      else if (m.cmd === 'replay') { if (!w.replayTx(m.ids as number[], m.label as string, m.kind as string)) { emit({ type: 'log', line: `${name}: that audio is no longer in the time machine` }); post({ type: 'militaryNote', text: 'That audio is no longer kept' }); } }
      else if (m.cmd === 'stop') { military.hf.stopReplay(); military.uhf.stopReplay(); }
      else if (m.cmd === 'clearAle') military.ale.clear();
      break;
    }
    case 'digital': setDigital(m.mode as string, m); break;
    case 'js8Speeds': js8.enabled = { ...js8.enabled, ...(m.speeds as Record<string, boolean>) }; break;
    case 'satService': if (typeof m.baud === 'number') g3ruh.setBaud(m.baud); setSatService(m.kind as string); break;
    case 'measure': meter = m.cancel ? null : new CarrierMeter(rate, m.offset as number, m.half as number, m.seconds as number); break;
    case 'tapFm': fmTap = new Float32Array(Math.round((m.seconds as number) * 50_000)); fmTapN = 0; applyTaps(); fmBurst = !!m.bursts; fmBurstEnd = performance.now() + ((m.wall as number) ?? m.seconds as number) * 1000; fmPre = new Float32Array(20_000); fmPreN = 0; fmHold = 0; fmAcc = 0; fmAccN = 0; fmFloor = 0; fmBurstCount = 0; break;
  }
};

function makeProcessor(app: string, m: Record<string, unknown>): IqProcessor | null {
  switch (app) {
    case 'adsb': return adsb;
    case 'orbcomm': orbcomm.channelHz = centreHz + offsetHz; return orbcomm;
    case 'ais': return ais;
    case 'aprs': return aprs;
    case 'pocsag': return pocsag;
    case 'pager': return pager;
    case 'pagerhunt': hunter.reset(); return hunter;
    case 'ert': mesh.centerHz = centreHz; mesh.flush(); return meters;
    case 'lora': lora.setCenter(centreHz); lora.flush(); return lora;
    case 'btle': return btle;
    case 'blewide': return bleWide;   // FORK
    case 'droneid': return droneid;   // FORK: DJI DroneID
    case 'fpv': return fpv;   // FORK: analog FPV video
    case 'tpms': return tpms;
    case 'acars': return acars;
    case 'vdl2': vdl2.centerHz = centreHz; return vdl2;
    case 'hfdl': hfdl.centerHz = centreHz; if (Array.isArray(m.khz)) hfdl.setChannels(m.khz as number[]); return hfdl;
    case 'iridium': iridium.centerHz = centreHz; return iridium;   // FORK: Iridium
    case 'adsl': adsl.centerHz = centreHz; return adsl;   // FORK: ADS-L
    case 'dsc': return dsc;   // FORK: marine DSC
    case 'beacon406': beacon406.centerHz = centreHz; return beacon406;   // FORK: 406 MHz beacons
    case 'homing': homing.centerHz = centreHz; return homing;   // FORK: 121.5 MHz homing
    case 'navtex': navtex.centerHz = centreHz; return navtex;   // FORK: NAVTEX
    case 'atv': atv.tune(String(m.atvCh ?? ''), Number(m.atvOffset ?? -2e6)); return atv;   // FORK: analog TV
    case 'dab': if (m.dabClear) dab.clear(); return dab;   // FORK: DAB
    case 'drm': drm.tune(Number(m.drmOffset ?? 100_000)); return drm;   // FORK: DRM
    case 'amhd': amhd.tune(Number(m.amhdOffset ?? 100_000)); return amhd;   // FORK: AM HD
    case 'atsc3': atsc3.tune(Number(m.atsc3Ch ?? 0)); return atsc3;   // FORK: ATSC 3.0
    case 'btbr': btbr.channel = Number(m.brCh ?? 39); return btbr;   // FORK: Bluetooth Classic
    case 'dect': dect.channel = Number(m.dectCh ?? 0); return dect;   // FORK: DECT
    case 'meteor': return meteor;   // FORK: Meteor HRPT
    case 'goes': goes.baud = Number(m.goesBaud ?? 927_000); return goes;   // FORK: GOES HRIT
    case 'nr': nr.gscn = Number(m.nrGscn ?? 0); nr.freqHz = Number(m.nrHz ?? 0); nr.scs = Number(m.nrScs ?? 30) === 15 ? 15 : 30; nr.lmax = Number(m.nrLmax ?? 4); nr.sib1 = (m.nrSib1 ?? null) as typeof nr.sib1; return nr;   // FORK: 5G NR (+ SIB1 mode)
    case 'gsm': gsm.arfcn = Number(m.gsmArfcn ?? 1); gsm.band = (m.gsmBand ?? 'GSM900') as GsmBand; return gsm;   // FORK: GSM BCCH
    case 'halow': halow.centerHz = centreHz; return halow;   // FORK: Wi-Fi HaLow
    case 'nrf': nrf.rx.rateBps = Number(m.nrfRate ?? 2e6); nrf.rx.offsetHz = Number(m.nrfOffset ?? -1e6); nrf.rx.legacy = !!m.nrfLegacy; return nrf;   // FORK: nRF24
    case 'fox': fox.meter.offsetHz = Number(m.foxOffsetHz ?? -250_000); fox.meter.bwHz = Number(m.foxBw ?? 25_000); return fox;   // FORK: Fox Hunt
    case 'antcheck': antCheck.stop(); return antCheck;   // FORK: Antenna Check (each tuning is asked for with 'antStop')
    case 'survey': survey.begin(Number(m.surveyHz) || centreHz); return survey;   // FORK: Site Survey (each span's pass goes out on the next)
    case 'gps': if (typeof m.gpsClockHz === 'number') gps.setClock(m.gpsClockHz); return gps;   // FORK: GPS L1 monitor
    case 'jam': jam.retune(Number(m.jamHz) || centreHz, String(m.jamBand ?? '')); return jam;   // FORK: jamming detection (the band and its tuning come with the app)
    case 'navaid': navaid.centerHz = centreHz; navaid.tunedHz = centreHz + offsetHz; return navaid;   // FORK: Navaids
    case 'sonde': sonde.setCenter(centreHz); return sonde;
    case 'uat': return uat;
    case 'hd': hdApp.centerHz = centreHz; hdApp.offsetHz = offsetHz; return hdApp;
    case 'cell': cell.centerHz = centreHz; return cell;
    case 'satcom': satcom.centerHz = centreHz; satcom.channelHz = centreHz + offsetHz; if (m.mode) satcom.mode = m.mode as SatcomMode; return satcom;
    case 'trains': trains.centerHz = centreHz; if (m.band === 'EOT' || m.band === 'PTC') trains.band = m.band; return trains;
    case 'fleet': fleet.centerHz = centreHz; return fleet;
    case 'atsc': atsc.centerHz = centreHz; return atsc;
    case 'wlan': return wlanOpen();
    case 'subghz': return ism;
    case 'r433': r433.centerHz = centreHz; return r433;
    case 'analyzer': return analyzer;
    case 'liveeye': return liveEye;
    case 'spectrum': return new SpectrumProcessor(m.cfg as SpecConfig, emit);
    case 'sweep': return new SweepProcessor(m.start as number, m.end as number, m.slice as number, emit);
    case 'capture': return recorder;
    case 'ham': js8On = false; if (ham.digital.includes(js8 as unknown as DigitalDecoder)) ham.digital = []; return ham;
    case 'js8': {
      js8On = true; js8.reset();
      // compressed text needs the JS8 dictionary; it is fetched once, the first time JS8 runs
      void loadJsc(new URL('../assets/js8-jsc.json', self.location.href).href).catch(() => undefined);
      if (m.speeds) js8.enabled = { ...js8.enabled, ...(m.speeds as Record<string, boolean>) };
      ham.digital = [js8 as unknown as DigitalDecoder];
      return ham;
    }
    case 'monitor': return monitor;
    case 'hamplus': hamplus.centerHz = centreHz; return hamplus;
    case 'cb': cb.centerHz = centreHz; return cb;
    case 'airband': airband.centerHz = centreHz; return airband;
    case 'military': military.centerHz = centreHz; return military;
    case 'gmrs': { const w = m.band === 'murs' ? murs : gmrs; w.centerHz = centreHz; return w; }
    default: return null;
  }
}

async function captureCmd(m: Record<string, unknown>): Promise<void> {
  try {
    switch (m.cmd) {
      case 'start': await recorder.start(m.freq as number, m.rate as number); break;
      case 'stop': await recorder.stop(); break;
      case 'list': await recorder.list(); break;
      case 'get': await recorder.get(m.name as string); break;
      case 'remove': await recorder.remove(m.name as string); break;
    }
  } catch (e) { emit({ type: 'log', line: `capture: ${(e as Error).message}` }); }
}

/** FORK: SCAN: how far each watched channel stands over the noise in the row just made (NaN: not in this span). */
function postScan(nAvg: number, median: number): void {
  const over = new Float32Array(scanWatch.chans.length), edge = rate / 2 - 40_000;
  scanWatch.chans.forEach((c, i) => {
    const off = c.hz - centreHz;
    over[i] = Math.abs(off) > edge ? NaN : channelOver(acc, nAvg, noiseBeside(pdb, median, rate, c.mode, off), rate, c.mode, off);
  });
  post({ type: 'scan', id: scanWatch.id, over }, [over.buffer]);
}

function process(iq: Int8Array): void {
  const nSamp = iq.length >> 1;
  if (nSamp < 4) return;
  dspSamples += nSamp;
  const p = processor;
  if (hamLook.on && p === ham) hamLook.push(iq, rate, centreHz);   // FORK: FIND
  if (p && (p !== lastProc || rate !== lastProcRate)) { try { p.reset(rate); } catch (e) { emit({ type: 'log', line: `processor reset: ${(e as Error).message}` }); } lastProc = p; lastProcRate = rate; }
  else if (!p) lastProc = null;
  if (mode !== prevMode) { prevI = prevQ = deemph = amDc = wph = 0; dcFmI = dcFmQ = 0; lpI1 = lpI2 = lpQ1 = lpQ2 = 0; decAcc = 0; decCnt = 0; s1I = s1Q = 0; s1n = 0; chanDec = null; audioLen = 0; rsN = 0; audioRs = null; rdsN = 0; sameN = 0; fmSt.reset(); deemphD = 0; stereoHeard = false; stRs = null; /* FORK */ if (mode !== 'WFM') { rds.reset(); hd.reset(); } prevMode = mode; }

  const now = performance.now();
  // accumulate every whole FFT frame in this buffer (a short buffer contributes one zero-padded frame)
  // wide spans (up to 20 Msps) would need ten times the transforms: skip frames so ~2.4 M samples/s are transformed
  const skip = Math.max(1, Math.round(rate / 2_400_000));
  if (nSamp >= fftN) { for (let off = 0; off + fftN <= nSamp; off += fftN * skip) { loadIqAt(iq, off, fre, fim, win); fft(fre, fim); accumulatePower(fre, fim, acc); chanSq.frame(fre, fim); /* FORK */ frames++; } }
  else if (frames === 0) {
    fre.fill(0); fim.fill(0);
    for (let k = 0; k < nSamp; k++) { fre[k] = iq[2 * k] * win[k]; fim[k] = iq[2 * k + 1] * win[k]; }
    fft(fre, fim); accumulatePower(fre, fim, acc); chanSq.frame(fre, fim); /* FORK */ frames = 1;
  }
  if (now - lastSpec > SPEC_INTERVAL_MS && frames > 0) {
    lastSpec = now;
    const nAvg = frames;
    powerDbFrom(acc, nAvg, pdb);
    sortBuf.set(pdb); sortBuf.sort();
    const median = sortBuf[bins >> 1];
    chanSq.read(acc, nAvg, noiseBeside(pdb, median, rate, mode, offsetHz), rate, mode, offsetHz);   // FORK
    if (scanWatch.chans.length) postScan(nAvg, median);   // FORK
    acc.fill(0); frames = 0;
    if (processor === ham) ham.noise = noisePerHz(noiseBeside(pdb, median, rate, ham.params.mode, ham.params.offsetHz), win, rate);   // FORK: what its squelch measures from
    floorEma = Number.isNaN(floorEma) ? median : floorEma + 0.2 * (median - floorEma);
    const base = floorEma - SPEC_FLOOR_PAD_DB;
    const out = new Float32Array(bins);
    // With very large FFTs a frame averages only a few transforms; blend with the previous row so the noise
    // stays flat (weight by how much averaging this frame already had).
    const keep = prevOut && prevOut.length === bins ? Math.max(0, 0.6 - nAvg * 0.05) : 0;
    for (let k = 0; k < bins; k++) {
      const v = Math.min(1, Math.max(0, (pdb[k] - base) / SPEC_RANGE_DB));
      out[k] = keep > 0 ? v * (1 - keep) + prevOut![k] * keep : v;
    }
    prevOut = Float32Array.from(out);
    post({ type: 'spectrum', bins: out, floorDb: base, rangeDb: SPEC_RANGE_DB }, [out.buffer]);
    // signal finder + classifier on every third frame (~10 Hz)
    if ((++specFrame % 3) === 0 && centreHz > 0) {
      const sigs = classifier.update(pdb, rate, centreHz, median);
      post({ type: 'signals', list: sigs.map(s => ({ hz: s.hz, db: s.db, snr: s.snr, bw: s.bw6, cls: s.cls, conf: s.conf, val: Math.min(1, Math.max(0, (s.db - base) / SPEC_RANGE_DB)) })) });
    }
    if (now - lastDiag > 1000) {
      // how much of the radio's real time this second's work covered: under 100% the decoder is falling behind
      const dspPct = lastDiag ? Math.round(100 * dspSamples / (rate * (now - lastDiag) / 1000)) : 100;
      dspSamples = 0;
      lastDiag = now;
      let sI = 0, sQ = 0, sSq = 0;
      const nn = Math.min(nSamp, 4096);
      for (let k = 0; k < nn; k++) { const iv = iq[2 * k], qv = iq[2 * k + 1]; sI += iv; sQ += qv; sSq += iv * iv + qv * qv; }
      const rms = Math.sqrt(sSq / nn);
      let peak = -999, peakIdx = 0;
      for (let k = 0; k < bins; k++) if (pdb[k] > peak) { peak = pdb[k]; peakIdx = k; }
      const offKhz = (peakIdx - bins / 2) * (rate / bins) / 1000;
      let line = `RX: iqRMS=${rms.toFixed(1)} dcI=${(sI / nn).toFixed(1)} dcQ=${(sQ / nn).toFixed(1)} · peak ${offKhz >= 0 ? '+' : ''}${offKhz.toFixed(0)} kHz ${peak.toFixed(0)}dB vs floor ${median.toFixed(0)}dB (Δ${(peak - median).toFixed(0)})`;
      // LoRa's gain steers by its strongest burst and its clips (loraAgc in main), measured in the scanner's looks
      const loraLevel = processor === lora ? { ...lora.scanner.takeLevel(), agoMs: lora.scanner.loraAtMs > 0 ? Date.now() - lora.scanner.loraAtMs : -1 } : undefined;
      if (dspPct < 97) line += ` · DSP ${dspPct}% of real time`;
      post({ type: 'health', line: processor === ham || processor === monitor || processor === hamplus || processor === cb || processor === gmrs || processor === murs ? `${line} · audio chunks ${audioChunks}${audioPort ? '' : ' (NO PORT)'}` : line, levelDb: peak - median, audioPeak, rms, audio: mode !== 'NONE', lora: loraLevel });
      audioPeak = 0;
    }
  }

  // HD Radio sidebands reach 200 kHz either side of the station; the detector needs them inside the span.
  // (only for the plain receiver, Radio and Home: an app of its own never has it running underneath)
  if (hdOn && !processor && mode === 'WFM' && Math.abs(offsetHz) < rate / 2 - 240_000) hd.push(iq, nSamp, rate, offsetHz);
  // (and nothing is demodulated while HD AUTO looks across the band at a wide rate: only the spectrum runs then)
  if (mode !== 'NONE' && !demodHold && Math.abs(offsetHz) < rate / 2 - 40_000) {       // a channel slid off the span is silent
    const mixing = offsetHz !== 0, offW = -2 * Math.PI * offsetHz / rate, offDr = Math.cos(offW), offDi = Math.sin(offW);
    // Two-stage decimation. Stage 1 brings the IQ down to an intermediate rate near the channel: WFM -> ~240 kHz by
    // a plain average, everything else -> ~48 kHz through a CIC + FIR (ChannelDecimator) that keeps neighbors from
    // folding onto the channel. Stage 2 decimates the audio to 48 kHz.
    if (mode !== 'WFM' && (!chanDec || chanKey !== rate)) { chanDec = new ChannelDecimator(Math.max(1, Math.floor(rate / AUDIO_RATE))); chanKey = rate; }
    const stage1 = mode === 'WFM' ? Math.max(1, Math.floor(rate / 240_000)) : chanDec!.total;
    const interRate = rate / stage1;
    // stage 2 averages whole runs down to the audio, at rate / stage1 / stage2; a rate that is not 48 kHz times both is
    // then converted to exactly 48 kHz (before, the runs alternated in length to average out at 48 kHz, which jittered)
    const plan = audioPlan(rate, mode === 'WFM');
    const audioStep = plan.exact ? Math.max(1, interRate / AUDIO_RATE) : plan.stage2;
    if (plan.exact) audioRs = null;
    else if (!audioRs || audioRs.inRate !== plan.audioRate) { audioRs = new AudioRateConverter(plan.audioRate); rsN = 0; stRs = null; /* FORK */ }
    const ars = audioRs;
    const stereo = stereoOn && mode === 'WFM' && !p && !scaHz; if (stereo) stereoHeard = fmSt.blend > 0; else stereoHeard = false;   // FORK: FM stereo
    const wantFm = !!(p && p.wantsFm && p.onFm);
    const wInc = 2 * Math.PI * 1500 / interRate;
    // Channel width before the discriminator. AIS is 9.6 kbaud GMSK in a 25 kHz channel. ORBCOMM is 4.8 kbaud
    // and only about 10 kHz wide, but it is in low orbit and swings +-3.1 kHz with Doppler across a pass, so
    // it needs the room. Everything else is NFM voice or 1200 baud packet.
    const filtered = mode === 'NFM' || mode === 'AM';
    const wideDigital = satKind === 'g3ruh' || satKind === 'geoscan';   // 9600 baud wants the whole channel
    // AIS: 9600 baud GMSK is about ±6 kHz wide; Mayhem passes ±5.5 kHz
    if (filtered) chanDesign(p === ais ? 7_500 : wideDigital ? 10_000 : p === orbcomm ? 9_000 : mode === 'AM' ? 5_000 : 6_500, interRate);
    const cs = chan.s;
    let chanOut: Float32Array, nChan = 0;
    if (mode === 'WFM') {
      // mixed to DC and averaged in one pass, a run at a time with the oscillator in locals: at 19.2 Msps the
      // separate mix pass and its buffer took most of the worker's time
      const need = 2 * (Math.floor((s1n + nSamp) / stage1) + 2);
      if (boxBuf.length < need) boxBuf = new Float32Array(need);
      let c = offCr, s = offCi, sI = s1I, sQ = s1Q, n = s1n, i = 0, sinceNorm = 0;
      while (i < nSamp) {
        if (n >= stage1) { boxBuf[2 * nChan] = sI / n; boxBuf[2 * nChan + 1] = sQ / n; nChan++; sI = 0; sQ = 0; n = 0; continue; }
        const end = Math.min(nSamp, i + stage1 - n);
        n += end - i;
        if (mixing) {
          sinceNorm += end - i;
          for (; i < end; i++) {
            const a = iq[2 * i], b = iq[2 * i + 1];
            sI += a * c - b * s; sQ += a * s + b * c;
            const nr = c * offDr - s * offDi; s = c * offDi + s * offDr; c = nr;
          }
          if (sinceNorm >= 1024) { const g = 1 / Math.sqrt(c * c + s * s); c *= g; s *= g; sinceNorm = 0; }
        } else for (; i < end; i++) { sI += iq[2 * i]; sQ += iq[2 * i + 1]; }
        if (n >= stage1) { boxBuf[2 * nChan] = sI / n; boxBuf[2 * nChan + 1] = sQ / n; nChan++; sI = 0; sQ = 0; n = 0; }
      }
      if (mixing) { const g = 1 / Math.sqrt(c * c + s * s); offCr = c * g; offCi = s * g; }
      s1I = sI; s1Q = sQ; s1n = n;
      chanOut = boxBuf;
    } else {
      // the channel mixed to DC
      if (mixBuf.length < 2 * nSamp) mixBuf = new Float32Array(2 * nSamp);
      let c = offCr, s = offCi;
      for (let i = 0; i < nSamp; i++) {
        const a = iq[2 * i], b = iq[2 * i + 1];
        if (mixing) {                                                      // shift the channel to DC first
          mixBuf[2 * i] = a * c - b * s; mixBuf[2 * i + 1] = a * s + b * c;
          const nr = c * offDr - s * offDi; s = c * offDi + s * offDr; c = nr;
          if ((i & 1023) === 1023) { const g = 1 / Math.sqrt(c * c + s * s); c *= g; s *= g; }
        } else { mixBuf[2 * i] = a; mixBuf[2 * i + 1] = b; }
      }
      offCr = c; offCi = s;
      const r = chanDec!.process(mixBuf, nSamp); chanOut = r.out; nChan = r.n;
      // below 30 MHz the HF comb's lines that are really there come out of the channel before it is demodulated
      if (centreHz + offsetHz < COMB_TOP_HZ + 8_000) {
        if (!audioComb || audioComb.fs !== interRate) audioComb = new CombNotch(interRate, 8_000, line => emit({ type: 'log', line }));
        audioComb.tune(centreHz, offsetHz); audioComb.processInterleaved(chanOut, nChan);
      }
    }
    for (let j = 0; j < nChan; j++) {
      {
        let ci = chanOut[2 * j], cq = chanOut[2 * j + 1];
        if (filtered) for (const f of cs) {
          const oi = f.b0 * ci + f.zi1; f.zi1 = f.b1 * ci - f.a1 * oi + f.zi2; f.zi2 = f.b2 * ci - f.a2 * oi;
          const oq = f.b0 * cq + f.zq1; f.zq1 = f.b1 * cq - f.a1 * oq + f.zq2; f.zq2 = f.b2 * cq - f.a2 * oq;
          ci = oi; cq = oq;
        }
        chPow += ci * ci + cq * cq; chN++;
        let s: number;
        // AM: the envelope over its own carrier level, so the audio follows the modulation depth, not the signal strength
        if (mode === 'AM') { const env = Math.sqrt(ci * ci + cq * cq); amDc += 0.001 * (env - amDc); s = amDc > 1e-3 ? (env - amDc) / amDc : 0; }
        else if (mode === 'USB' || mode === 'LSB') {
          wph += mode === 'USB' ? -wInc : wInc;
          if (wph > 2 * Math.PI) wph -= 2 * Math.PI; else if (wph < 0) wph += 2 * Math.PI;
          const c = Math.cos(wph), sn = Math.sin(wph);
          const ri = ci * c - cq * sn, rq = ci * sn + cq * c;
          lpI1 += 0.18 * (ri - lpI1); lpI2 += 0.18 * (lpI1 - lpI2);
          lpQ1 += 0.18 * (rq - lpQ1); lpQ2 += 0.18 * (lpQ1 - lpQ2);
          s = lpI2 * c + lpQ2 * sn;
        } else {
          // Strip the front-end DC/LO offset before the discriminator. A HackRF One holds a steady dc on I/Q
          // (the dcI/dcQ in the health line); a narrowband decoder tuned to the carrier (NFM, offset 0 — APRS,
          // AIS, pager…) puts the wanted signal right on that dc, which anchors the phasor and suppresses its
          // effective deviation, so the tones demodulate weak. A slow one-pole (~15 Hz at the intermediate rate)
          // tracks only the static offset, far below the 1200/2200 Hz Bell-202 content. WFM is wideband and
          // strong, so it keeps the raw path untouched (RDS/HD unaffected).
          let fi = ci, fq = cq;
          if (mode === 'NFM') { dcFmI += 2e-3 * (ci - dcFmI); dcFmQ += 2e-3 * (cq - dcFmQ); fi = ci - dcFmI; fq = cq - dcFmQ; }
          s = Math.atan2(fq * prevI - fi * prevQ, fi * prevI + fq * prevQ); prevI = fi; prevQ = fq;
        }
        if (wantFm) { fmBuf[fmN++] = s; if (fmN >= fmBuf.length) { p!.onFm!(fmBuf, fmN, interRate); fmN = 0; } }
        if (rdsOn && mode === 'WFM') { rdsBuf[rdsN++] = s; if (rdsN >= rdsBuf.length) { rds.push(rdsBuf, rdsN, interRate); rdsN = 0; } }
        if (scaHz && mode === 'WFM') { if (scaRate !== interRate || sca.hz !== scaHz) { sca.setup(interRate, scaHz); scaRate = interRate; } sca.push(s); }   // FORK: FM SCA
        if (stereo) fmSt.push(s, interRate);   // FORK: FM stereo
        // weather alerts and radio IDs ride on the plain receiver only, never under an app of its own
        if (sameOn && !p && mode === 'NFM') { if (sameRate !== interRate) { same.reset(interRate); sameRate = interRate; } sameBuf[sameN++] = s; if (sameN >= sameBuf.length) { same.onFm(sameBuf, sameN, interRate); sameN = 0; } }
        if (idsOn && !p && mode === 'NFM') { idsBuf[idsN++] = s; if (idsN >= idsBuf.length) { idsAt(interRate).push(idsBuf, idsN); idsN = 0; } }
        if (fmTap) {
          fmTapRate = interRate;
          if (!fmBurst) { if (fmTapN < fmTap.length) fmTap[fmTapN++] = s; else { const t = fmTap; fmTap = null; post({ type: 'fmTap', rate: fmTapRate, samples: t }, [t.buffer]); } }
          else {
            // 20 ms RMS against a slow floor: a carrier drops the discriminator noise to well under half the floor
            fmAcc += s * s; if (++fmAccN >= 1000) { const r = Math.sqrt(fmAcc / fmAccN); fmAcc = 0; fmAccN = 0; fmFloor = fmFloor ? (r > fmFloor ? fmFloor + 0.02 * (r - fmFloor) : fmFloor + 0.002 * (r - fmFloor)) : r; if (r < fmFloor * 0.6) { if (!fmHold) { fmBurstCount++; for (let k = 0; k < fmPreN && fmTapN < fmTap.length; k++) fmTap[fmTapN++] = fmPre[(k) % fmPre.length]; } fmHold = 12; } else if (fmHold) fmHold--; }
            if (fmHold) { if (fmTapN < fmTap.length) fmTap[fmTapN++] = s; }
            else { fmPre[fmPreN % fmPre.length] = s; fmPreN++; }
            if (fmTapN >= fmTap.length || performance.now() > fmBurstEnd) { const t = fmTap.slice(0, fmTapN); fmTap = null; post({ type: 'fmTap', rate: fmTapRate, samples: t, bursts: fmBurstCount }, [t.buffer]); }
          }
        }
        // Stage 2: a fixed run averaged down to the demodulator's audio rate (converted to 48 kHz after, when it is not)
        decAcc += s; decCnt++; decPhase += 1;
        if (decPhase >= audioStep) {
          decPhase -= audioStep;
          let v = decAcc / decCnt; decAcc = 0; decCnt = 0;
          let d = 0; if (stereo) { fmSt.read(); v = fmSt.mono; deemphD += 0.28 * (fmSt.diff - deemphD); d = deemphD * 9000; }   // FORK: FM stereo
          if (mode === 'WFM') { deemph += 0.28 * (v - deemph); v = scaHz ? sca.audio * 12000 /* FORK: FM SCA */ : deemph * 9000; }
          else if (mode === 'NFM') v *= 16000;
          else if (mode === 'AM') v *= 10000;
          else v *= 150;
          if (ars) { rsInD[rsN] = d; /* FORK */ rsIn[rsN++] = v; if (rsN >= rsIn.length) audioRsFlush(ars); continue; }
          if (stereoHeard) { stereoOut(v, d); continue; }   // FORK
          const clipped = Math.max(-32000, Math.min(32000, v));
          const a = Math.abs(clipped); if (a > audioPeak) audioPeak = a;
          if (voiceOn) { vBuf[0] = clipped / 32768; voice.push(vBuf, 1); }   // judged before the squelch gates it
          audioBuf[audioLen++] = sqOpen ? clipped / 32768 : 0;
          if (audioLen >= audioBuf.length) flushAudio();
        }
      }
    }
    if (ars && rsN > 0) audioRsFlush(ars);
    if (wantFm && fmN > 0) { p!.onFm!(fmBuf, fmN, interRate); fmN = 0; }
    if (audioLen > 0) flushAudio();
    if (scaHz && mode === 'WFM' && now - scaLast > 500) { scaLast = now; post({ type: 'sca', hz: scaHz, snrDb: Math.round(sca.snrDb * 10) / 10 }); }   // FORK: FM SCA
    if (stereo && now - stLast > 500) { stLast = now; post({ type: 'stereo', blend: Math.round(fmSt.blend * 100) / 100, db: Math.round(fmSt.pilotDb) }); }   // FORK: FM stereo
    if (voiceOn && now - voiceLast > 250) { voiceLast = now; post({ type: 'voice', ...voice.read() }); }
    if (chN > 0) {
      const db = 10 * Math.log10(chPow / chN + 1e-9); chPow = 0; chN = 0;
      sqFloor = Number.isNaN(sqFloor) ? db : db < sqFloor ? sqFloor + 0.2 * (db - sqFloor) : sqFloor + 0.002 * (db - sqFloor);
      const open = !scanning && (squelchDb === 0 || (Number.isNaN(chanSq.over) ? db > sqFloor + squelchDb : chanSq.open(squelchDb)));   // FORK: chanSq, scanning
      if (open !== sqOpen || now - sqLastReport > 250) { sqOpen = open; sqLastReport = now; post({ type: 'sq', open, db, floor: sqFloor }); }
    }
  }
  if (p === hunter) hunter.centerHz = centreHz;
  if (p === meters) mesh.centerHz = centreHz;
  if (p === lora) { lora.setCenter(centreHz); lora.scanner.pool = loraPoolFor(rate); }
  if (p === acars) { acars.centerHz = centreHz; acars.tunedHz = centreHz + offsetHz; }
  if (p === navaid) { navaid.centerHz = centreHz; navaid.tunedHz = centreHz + offsetHz; }   // FORK: Navaids
  if (p === vdl2) vdl2.centerHz = centreHz;
  if (p === hfdl) hfdl.centerHz = centreHz;
  if (p === iridium) iridium.centerHz = centreHz;   // FORK: Iridium
  if (p === adsl) adsl.centerHz = centreHz;   // FORK: ADS-L
  if (p === beacon406) beacon406.centerHz = centreHz;   // FORK: 406 MHz beacons
  if (p === homing) homing.centerHz = centreHz;   // FORK: 121.5 MHz homing
  if (p === navtex) navtex.centerHz = centreHz;   // FORK: NAVTEX
  if (p === trains) trains.centerHz = centreHz;
  if (p === fleet) fleet.centerHz = centreHz;
  if (p === cell) cell.centerHz = centreHz;
  if (p === r433) r433.centerHz = centreHz;
  if (p === atsc) { atsc.centerHz = centreHz; atsc.pool = atscPoolFor(rate); }
  if (p === aprs) aprs.offsetHz = offsetHz;
  if (p === hdApp) { hdApp.centerHz = centreHz; hdApp.offsetHz = offsetHz; }
  if (p === satcom) { satcom.centerHz = centreHz; satcom.channelHz = centreHz + offsetHz; }
  if (p) { try { p.onIq(iq, rate); } catch (e) { emit({ type: 'log', line: `processor error: ${(e as Error).message}` }); } }
}

function flushAudio(): void {
  if (audioPort) {
    const chunk = audioBuf.slice(0, audioLen);
    if (processor === hdApp) {
      const o = hdApp.audio.output(chunk);
      if (o.length === 2) audioPort.postMessage({ l: o[0], r: o[1] }, [o[0].buffer, o[1].buffer]);
      else audioPort.postMessage({ ch: o }, o.map(x => x.buffer));
    }
    else if (stereoHeard) { const r = sideBuf.slice(0, audioLen); audioPort.postMessage({ l: chunk, r }, [chunk.buffer, r.buffer]); }   // FORK: FM stereo
    else audioPort.postMessage(chunk, [chunk.buffer]);
  }
  audioLen = 0;
}

// Started as one of the LoRa pool's workers: that is all this script does then.
if ((self as unknown as { name?: string }).name === POOL_WORKER_NAME) startPoolWorker();
if ((self as unknown as { name?: string }).name === ATSC_POOL_NAME) startAtscPoolWorker();
if ((self as unknown as { name?: string }).name === ZB_WORKER_NAME) startZbWorker();
if ((self as unknown as { name?: string }).name === TEA1_SIEVE_NAME) startTea1SieveWorker();

/**
 * A file opened in the Analyzer: a recording (.cu8 .u8 .iq unsigned, .cs8 signed; the rate from its name, else 2 Msps)
 * or a Flipper .sub RAW file, turned back into samples. Every burst in it comes back as if heard off the air.
 */
function analyzerImport(name: string, bytes: Uint8Array): void {
  const send = (b: Parameters<Parameters<typeof captureFile>[3]>[0]) => emit({ type: 'anburst', burst: b, file: true }, [b.env.buffer, b.fm.buffer, b.iq.buffer]);
  let count = 0, note = '';
  if (/\.sub$/i.test(name)) {
    const sub = parseSub(new TextDecoder().decode(bytes));
    if (!sub) note = 'not a RAW .sub file (a decoded .sub holds a key, not pulses)';
    // the samples are for the views; the decoders read the file's own pulse widths. They carry the signal SYNTH_IF_HZ
    // above center, so each burst moves back by it and reads at the file's own frequency.
    else count = captureFile(synthesize(sub.pulses, sub.fsk), 1_000_000, name, b => { b.hz -= SYNTH_IF_HZ; send(b); }, sub);
  } else {
    const rate = rateFromName(name) ?? 2_000_000;
    count = captureFile(fromIqFile(bytes, name), rate, name, send);
    note = `${(rate / 1e6).toFixed(rate % 1e6 ? 3 : 0)} Msps`;
  }
  emit({ type: 'animport', name, count, note });
}

// ---- the Analyzer's files: opened, scanned, viewed, converted, a window at a time --------------------------------

/** Every file opened in the Analyzer, by the id the screen gave it, and the job each one is running. */
const anFiles = new Map<number, { src: Source; files: File[]; job: number; view: number }>();

/** A burst from a file, with its center, as the screen takes it. A sound's bursts are moved back to its own frequencies. */
function sendFileBurst(src: Source, b: Burst): void {
  b.hz -= src.captureShift;
  emit({ type: 'anburst', burst: b, file: true, center: src.info.centerHz }, [b.env.buffer, b.fm.buffer, b.iq.buffer]);
}

async function analyzerFiles(m: Record<string, unknown>): Promise<void> {
  const fid = m.fid as number;
  const f = anFiles.get(fid);
  try {
    switch (m.cmd) {
      case 'open': {
        // files picked together (a SigMF pair), or a sound the screen decoded (MP3 and the like)
        const files = (m.files as File[] | undefined) ?? [];
        const o = (m.opts ?? {}) as OpenOpts;
        let src: Source | string;
        if (m.pcm) src = openPcm(m.name as string, m.pcm as Float32Array, m.rate as number, o);
        else {
          const all = files.map(x => ({ name: x.name, size: x.size, read: blobReader(x) }));
          src = await openFile(all[0], o, all.slice(1));
        }
        if (typeof src === 'string') { emit({ type: 'anfile', fid, name: (m.name as string) ?? files[0]?.name, error: src }); return; }
        anFiles.set(fid, { src, files, job: 0, view: 0 });
        emit({ type: 'anfile', fid, info: src.info, captureRate: src.captureRate });
        if (m.scan !== false) await analyzerScan(fid);
        return;
      }
      case 'scan': await analyzerScan(fid); return;
      case 'stop': if (f) { f.job++; f.view++; } return;
      case 'close': if (f) { f.job++; f.view++; } anFiles.delete(fid); return;
      case 'view': {
        if (!f) return;
        const job = m.job as number, q = m.q as ViewReq, src = f.src;
        f.view = job;
        await renderView((s, c) => src.readF(s, c), src.info.rate, q, t => emit({ type: 'anfv', fid, job, tile: t }, [t.db.buffer, t.amp.buffer, t.fq.buffer]), () => f.view !== job);
        return;
      }
      case 'region': {
        // a stretch of the file read as one burst: from a little before it, so the reader has noise to measure
        if (!f) return;
        const src = f.src, up = src.up, rate = src.captureRate;
        const lead = Math.round(REGION_LEAD_S * rate);
        const a = Math.max(0, Math.round((m.t0 as number) * up) - lead), b = Math.min(src.captureSamples, Math.round((m.t1 as number) * up));
        const iq = await src.readI8(a, b - a);
        const bu = burstOf(iq, rate, (m.hz as number) + src.captureShift, a / rate, src.info.name);
        sendFileBurst(src, bu);
        emit({ type: 'animport', name: src.info.name, count: 1, note: 'the selection, as one burst' });
        return;
      }
      case 'convert': {
        if (!f) return;
        const job = ++f.job, parts: Uint8Array[] = [], n = f.src.info.nSamples;
        let last = 0;
        const name = await convert(f.src, m.to as Target, b => { parts.push(b); }, {
          progress: d => { const now = Date.now(); if (now - last > 250) { last = now; emit({ type: 'anprog', fid, what: 'convert', done: d, total: n }); } },
          stop: () => f.job !== job,
        });
        if (f.job !== job) { emit({ type: 'anprog', fid, what: 'convert', done: 0, total: 0, stopped: true }); return; }
        emit({ type: 'anconv', fid, name, blob: new Blob(parts as BlobPart[], { type: 'application/octet-stream' }) });
        return;
      }
    }
  } catch (e) {
    emit({ type: 'anfile', fid, name: f?.src.info.name ?? (m.name as string) ?? '', error: (e as Error).message });
  }
}

/** Every burst in a file, as if heard off the air: the whole file through a fresh capture, a window at a time. */
async function analyzerScan(fid: number): Promise<void> {
  const f = anFiles.get(fid);
  if (!f) return;
  const job = ++f.job, src = f.src, total = src.captureSamples;
  let last = 0;
  const count = await captureSource((s, c) => src.readI8(s, c), total, src.captureRate, src.info.name, b => sendFileBurst(src, b), {
    progress: d => { const now = Date.now(); if (now - last > 250) { last = now; emit({ type: 'anprog', fid, what: 'scan', done: d, total }); } },
    stop: () => f.job !== job,
  });
  emit({ type: 'anprog', fid, what: 'scan', done: total, total, finished: true });
  const i = src.info;
  emit({ type: 'animport', name: i.name, count, note: `${i.container}, ${(i.rate / 1e6).toFixed(i.rate % 1e6 ? 3 : 0)} Msps${i.rateFrom === 'guess' ? ' (a guess)' : ''}` });
}
