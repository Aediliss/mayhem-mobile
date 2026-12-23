// SPDX-License-Identifier: GPL-3.0-or-later
#include "receiver.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>

namespace sdr {

const char* demod_name(Demod d) {
    switch (d) {
        case Demod::None: return "OFF";
        case Demod::WFM: return "WFM";
        case Demod::NFM: return "NFM";
        case Demod::AM: return "AM";
        case Demod::ADSB: return "ADS-B";
    }
    return "?";
}

namespace {
constexpr size_t kChunk = 64 * 1024;   // bytes of IQ per DSP pass: 17 ms at 1.92 Msps
constexpr int kAdsbLna = 32, kAdsbVga = 32;   // and the amp on, as the web app's Flights sets a HackRF
}

int64_t Receiver::now_ms() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

Receiver::Receiver() {
    spectrum_.set_rate(kRate);
    same_ = std::make_unique<dsp::SameDecoder>([this](const dsp::SameEvent& e) {
        std::lock_guard<std::mutex> lk(out_m_);
        same_events_.push_back(e);
    });
}

Receiver::~Receiver() { disconnect(); }

bool Receiver::connect() {
    disconnect();
    std::string why;
    if (const char* path = std::getenv("MAYHEM_CZ_IQ")) {
        const char* r = std::getenv("MAYHEM_CZ_IQ_RATE");
        const char* hz = std::getenv("MAYHEM_CZ_IQ_HZ");
        const uint64_t c = hz ? std::strtoull(hz, nullptr, 10) : tuned_.load();
        radio_ = open_file_radio(path, r ? static_cast<uint32_t>(std::strtoul(r, nullptr, 10)) : kRate, c, why);
        if (radio_) center_ = c;
    } else {
        radio_ = open_first_radio(why);
    }
    {
        std::lock_guard<std::mutex> lk(out_m_);
        message_ = radio_ ? std::string() : why;
    }
    run_ = true;
    dsp_ = std::thread([this] { dsp_loop(); });
    if (radio_) start_radio();
    return radio_ != nullptr;
}

void Receiver::disconnect() {
    if (radio_) radio_->stop();
    run_ = false;
    wake_.notify_all();
    if (dsp_.joinable()) dsp_.join();
    radio_.reset();
}

void Receiver::start_radio() {
    if (!radio_) return;
    radio_->stop();
    if (radio_->kind() != RadioKind::File) center_ = center_for(tuned_.load());
    chain_dirty_ = true;
    {
        std::lock_guard<std::mutex> lk(block_m_);
        discard_ = false;
        drain_ = true;
    }
    apply_gain();
    std::string err = rate_mismatch();
    if (!radio_->start(center_.load(), rate_.load(), [this](const int8_t* iq, size_t n) {
            iq_.write(iq, n);
            if (iq_.size() >= kChunk) wake_.notify_one();
        }, err)) {
        if (err.empty()) err = "the radio would not start";
    }
    {
        std::lock_guard<std::mutex> lk(out_m_);
        message_ = err;
    }
}

std::string Receiver::rate_mismatch() const {
    if (!radio_ || radio_->kind() != RadioKind::File || radio_->limits().max_rate == rate_.load()) return {};
    char b[96];
    std::snprintf(b, sizeof b, "This recording is at %.2f Msps and this app needs %.2f", radio_->limits().max_rate / 1e6, rate_.load() / 1e6);
    return b;
}

uint64_t Receiver::center_for(uint64_t hz) const {
    const Demod d = demod_.load();
    return d == Demod::None || d == Demod::ADSB ? hz : hz - kOffset;
}

void Receiver::apply_gain() {
    if (!radio_) return;
    if (demod_.load() == Demod::ADSB) radio_->set_gain(kAdsbLna, kAdsbVga, true);
    else radio_->set_gain(lna_, vga_, amp_);
}

void Receiver::feed(const int8_t* iq, size_t bytes) { iq_.write(iq, bytes); }

void Receiver::set_demod(Demod d) {
    if (d == demod_.load()) return;
    const uint32_t rate = d == Demod::ADSB ? kAdsbRate : kRate;
    if (rate == rate_.load()) { demod_ = d; tune(tuned_.load()); return; }
    if (radio_ && radio_->kind() != RadioKind::File) {
        std::lock_guard<std::mutex> lk(block_m_);   // before the new mode shows: no old block may run through its filters
        discard_ = true;
    }
    demod_ = d;
    rate_ = rate;
    if (radio_ && radio_->kind() != RadioKind::File) { start_radio(); return; }   // a new rate needs the stream restarted
    tune(tuned_.load());
    std::lock_guard<std::mutex> lk(out_m_);
    if (radio_) message_ = rate_mismatch();   // a recording keeps the rate it was made at
}

void Receiver::tune(uint64_t hz) {
    tuned_ = hz;
    if (radio_ && radio_->kind() != RadioKind::File) {
        const uint64_t c = center_for(hz);
        if (c != center_.load()) {
            center_ = c;
            radio_->set_freq(c);
        }
    } else if (!radio_) {
        center_ = center_for(hz);
    }
    chain_dirty_ = true;
}

void Receiver::set_gain(int lna_db, int vga_db, bool amp) {
    lna_ = lna_db; vga_ = vga_db; amp_ = amp;
    apply_gain();
}

ReceiverStatus Receiver::status() {
    ReceiverStatus s;
    s.has_radio = radio_ != nullptr;
    s.radio = radio_ ? radio_->label() : "";
    {
        std::lock_guard<std::mutex> lk(out_m_);
        s.message = message_;
    }
    s.center_hz = center_.load();
    s.tuned_hz = tuned_.load();
    s.rate = rate_.load();
    s.level_db = level_db_.load();
    return s;
}

void Receiver::take_rows(std::vector<std::vector<float>>& rows) {
    std::lock_guard<std::mutex> lk(out_m_);
    rows.assign(std::make_move_iterator(rows_.begin()), std::make_move_iterator(rows_.end()));
    rows_.clear();
}

std::vector<dsp::SameEvent> Receiver::take_same() {
    std::lock_guard<std::mutex> lk(out_m_);
    std::vector<dsp::SameEvent> out;
    out.swap(same_events_);
    return out;
}

std::vector<dsp::Aircraft> Receiver::aircraft(uint64_t* frames) {
    std::lock_guard<std::mutex> lk(adsb_m_);
    if (frames) *frames = adsb_.frames();
    return adsb_.aircraft(now_ms());
}

void Receiver::clear_aircraft() {
    std::lock_guard<std::mutex> lk(adsb_m_);
    adsb_.clear();
}

void Receiver::read_audio(float* out, size_t n) {
    const size_t got = audio_.read(out, n);
    const float v = volume_.load();
    for (size_t i = 0; i < got; ++i) out[i] *= v;
    for (size_t i = got; i < n; ++i) out[i] = 0;
}

void Receiver::dsp_loop() {
    std::vector<int8_t> chunk(kChunk);
    while (run_) {
        {
            std::unique_lock<std::mutex> lk(wake_m_);
            wake_.wait_for(lk, std::chrono::milliseconds(30), [this] { return !run_ || iq_.size() >= kChunk; });
        }
        size_t n;
        while (run_ && (n = iq_.read(chunk.data(), kChunk)) > 0) {
            std::lock_guard<std::mutex> lk(block_m_);
            if (discard_ || drain_) {   // this block and the rest
                iq_.clear();
                drain_ = false;
                continue;
            }
            process(chunk.data(), n);
        }
    }
}

void Receiver::process_pending() {
    std::vector<int8_t> chunk(kChunk);
    size_t n;
    while ((n = iq_.read(chunk.data(), kChunk)) > 0) process(chunk.data(), n);
}

void Receiver::reset_chain() {
    chain_dirty_ = false;
    const Demod d = chain_ = demod_.load();
    if (d == Demod::ADSB) {
        std::lock_guard<std::mutex> lk(adsb_m_);
        adsb_.reset();
    }
    nco_.set(static_cast<double>(static_cast<int64_t>(tuned_.load()) - static_cast<int64_t>(center_.load())), kRate);
    dec1_ = dsp::Decimator(4, 31, 0.10f);                       // 1.92 M -> 480 k, keeps +-190 kHz
    dec2_ = dsp::Decimator(2, 47, 0.21f);                       // 480 k -> 240 k, keeps +-100 kHz (a WFM channel)
    if (d == Demod::NFM) dec3_ = dsp::Decimator(5, 81, 0.027f); // 240 k -> 48 k, +-6.5 kHz: 12.5 / 25 kHz FM
    if (d == Demod::AM) dec3_ = dsp::Decimator(5, 81, 0.021f);  // +-5 kHz: airband AM
    adec_ = dsp::RealDecimator(5, 63, 0.0625f);                 // 15 kHz broadcast audio
    fm_ = dsp::FmDemod();
    deemph_.set(75e-6f, 240000.0f);                             // the Americas' FM pre-emphasis
    dc_ = dsp::DcBlock();
    am_dc_ = 0;
    lp_ = 0;
    audio_.clear();
}

void Receiver::process(const int8_t* iq, size_t bytes) {
    if (chain_dirty_) reset_chain();
    const size_t pairs = bytes / 2;
    if (chain_ == Demod::ADSB) {
        std::lock_guard<std::mutex> lk(adsb_m_);
        adsb_.push(iq, pairs, now_ms());
        return;
    }
    buf_.resize(pairs);
    dsp::iq8_to_cf(iq, pairs, buf_.data());

    // the waterfall sees the whole span before anything is mixed
    size_t off = 0;
    while (off < pairs) {
        size_t used = 0;
        const bool row = spectrum_.push(buf_.data() + off, pairs - off, &used);
        off += used;
        if (row) {
            std::lock_guard<std::mutex> lk(out_m_);
            rows_.push_back(spectrum_.row());
            while (rows_.size() > 64) rows_.pop_front();
        }
        if (!used) break;
    }

    const Demod d = chain_;
    if (d == Demod::None) return;

    nco_.mix(buf_.data(), pairs);
    s1_.clear(); dec1_.run(buf_.data(), pairs, s1_);
    s2_.clear(); dec2_.run(s1_.data(), s1_.size(), s2_);
    aud_.clear();
    double pw = 0;
    size_t pn = 0;

    if (d == Demod::WFM) {
        for (const auto& v : s2_) pw += std::norm(v);
        pn = s2_.size();
        disc_.clear(); fm_.run(s2_.data(), s2_.size(), disc_);
        for (auto& v : disc_) v = deemph_.push(v);
        adec_.run(disc_.data(), disc_.size(), aud_);
        for (auto& v : aud_) v *= 0.5f;   // 75 kHz deviation is about 2 rad/sample at 240 kHz
    } else {
        s3_.clear(); dec3_.run(s2_.data(), s2_.size(), s3_);
        for (const auto& v : s3_) pw += std::norm(v);
        pn = s3_.size();
        if (d == Demod::NFM) {
            disc_.clear(); fm_.run(s3_.data(), s3_.size(), disc_);
            same_->push(disc_.data(), disc_.size(), static_cast<float>(kAudioRate));
            const float a = 1 - std::exp(-2 * dsp::kPi * 4000.0f / kAudioRate);
            for (float v : disc_) { lp_ += a * (dc_.push(v) - lp_); aud_.push_back(lp_ * 1.2f); }
        } else {
            // the envelope over its own carrier level, so the audio follows the modulation depth, not the signal
            // strength (as the web app's worker does it since upstream 27e25df)
            for (const auto& v : s3_) {
                const float env = std::abs(v);
                am_dc_ += 0.001f * (env - am_dc_);
                aud_.push_back(am_dc_ > 1e-3f ? (env - am_dc_) / am_dc_ : 0.0f);
            }
        }
    }
    if (pn) level_db_ = static_cast<float>(10 * std::log10(pw / pn + 1e-12));
    for (auto& v : aud_) v = std::max(-1.0f, std::min(1.0f, v));
    audio_.write(aud_.data(), aud_.size());
}

} // namespace sdr
