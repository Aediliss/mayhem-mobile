// SPDX-License-Identifier: GPL-3.0-or-later
// The receiver the screens drive: one radio, a DSP thread that turns its IQ into waterfall rows, demodulated audio
// (48 kHz mono) and decoded events. The UI thread only calls the methods below; nothing here touches LVGL.
#pragma once

#include "adsb.h"
#include "radio.h"
#include "ring.h"
#include "same.h"
#include "spectrum.h"

#include <atomic>
#include <condition_variable>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace sdr {

enum class Demod { None, WFM, NFM, AM, ADSB };
const char* demod_name(Demod d);

struct ReceiverStatus {
    bool has_radio = false;
    std::string radio;        // "HackRF", "RTL-SDR", "Recording", or "" with none
    std::string message;      // why there is no radio, or the last error
    uint64_t center_hz = 0;   // where the radio is tuned (the middle of the waterfall)
    uint64_t tuned_hz = 0;    // the channel being listened to
    uint32_t rate = 0;
    float level_db = -120;    // the channel's power
};

class Receiver {
public:
    static constexpr uint32_t kRate = 1'920'000;    // 1.92 Msps: /8 is 240 kHz, /40 is 48 kHz exactly
    static constexpr uint32_t kAudioRate = 48'000;
    static constexpr uint32_t kAdsbRate = dsp::AdsbDecoder::kRate;
    static constexpr int64_t kOffset = 400'000;     // the channel sits this far above the radio's DC spike

    Receiver();
    ~Receiver();

    /** Open the first radio (or $MAYHEM_CZ_IQ, a .cs8/.cu8 recording at $MAYHEM_CZ_IQ_RATE around $MAYHEM_CZ_IQ_HZ).
     *  Returns false with the reason in status().message when there is none. */
    bool connect();
    void disconnect();
    /** Hand IQ in directly (tests): as if the radio delivered it. */
    void feed(const int8_t* iq, size_t bytes);

    /** Demod::None is the spectrum alone: the radio is centred on the frequency instead of offset from it.
     *  Demod::ADSB is centred too, at its own rate (2 Msps) and gain, with no waterfall and no audio. */
    void set_demod(Demod d);
    Demod demod() const { return demod_.load(); }
    void tune(uint64_t hz);
    uint64_t tuned() const { return tuned_.load(); }
    void set_gain(int lna_db, int vga_db, bool amp);
    void set_volume(float v) { volume_ = v; }
    float volume() const { return volume_; }

    ReceiverStatus status();
    /** Waterfall rows finished since the last call, oldest first. */
    void take_rows(std::vector<std::vector<float>>& rows);
    std::vector<dsp::SameEvent> take_same();
    /** The clock the aircraft's first_ms and seen_ms are on. */
    static int64_t now_ms();
    /** Demod::ADSB: the aircraft heard in the last minute, and the frames decoded since clear_aircraft(). */
    std::vector<dsp::Aircraft> aircraft(uint64_t* frames = nullptr);
    void clear_aircraft();
    /** For the sound card: fills `out` with audio, silence where there is none. */
    void read_audio(float* out, size_t n);

    /** Run the DSP on whatever is waiting now, on the calling thread (tests, which have no DSP thread). */
    void process_pending();

private:
    void start_radio();
    void apply_gain();
    uint64_t center_for(uint64_t hz) const;
    std::string rate_mismatch() const;
    void dsp_loop();
    void process(const int8_t* iq, size_t bytes);
    void reset_chain();

    std::unique_ptr<Radio> radio_;
    Ring<int8_t> iq_{8 * 1024 * 1024};
    Ring<float> audio_{kAudioRate};
    std::thread dsp_;
    std::atomic<bool> run_{false};
    std::mutex wake_m_;
    std::condition_variable wake_;

    std::atomic<Demod> demod_{Demod::None};
    std::atomic<uint64_t> tuned_{162'550'000};
    std::atomic<uint64_t> center_{162'550'000};
    std::atomic<uint32_t> rate_{kRate};
    std::atomic<bool> chain_dirty_{true};
    std::mutex block_m_;                  // held by the DSP thread over each block it takes
    bool discard_ = false;                // with block_m_: the radio is restarting, whatever is queued is the old stream's
    bool drain_ = false;                  // with block_m_: so is what is still queued when the new one starts
    std::atomic<float> volume_{0.7f};
    std::atomic<float> level_db_{-120};
    int lna_ = 32, vga_ = 24;
    bool amp_ = false;

    // DSP state: the DSP thread's alone
    Demod chain_ = Demod::None;           // what the filters below were built for: demod_ can change mid-block
    dsp::Spectrum spectrum_{512, 320};
    dsp::Nco nco_;
    dsp::Decimator dec1_, dec2_, dec3_;   // 1.92 M -> 480 k -> 240 k -> 48 k (NFM/AM)
    dsp::RealDecimator adec_;             // 240 k -> 48 k audio (WFM)
    dsp::FmDemod fm_;
    dsp::Deemphasis deemph_;
    dsp::DcBlock dc_;
    float am_dc_ = 0;                     // AM: the carrier level the envelope is divided by
    float lp_ = 0;                        // a 1-pole voice low-pass for NFM
    std::unique_ptr<dsp::SameDecoder> same_;
    dsp::AdsbDecoder adsb_;               // with adsb_m_: the screen reads it too
    std::mutex adsb_m_;
    std::vector<dsp::cf> buf_, s1_, s2_, s3_;
    std::vector<float> disc_, aud_;

    std::mutex out_m_;
    std::deque<std::vector<float>> rows_;
    std::vector<dsp::SameEvent> same_events_;
    std::string message_;
};

} // namespace sdr
