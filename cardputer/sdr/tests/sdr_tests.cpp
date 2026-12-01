// SPDX-License-Identifier: GPL-3.0-or-later
// Round trips through the real receiver: build a signal, modulate it into int8 IQ as a radio would deliver it, run
// the receiver's DSP, and check what comes out. Every decoder also gets a negative case (noise decodes nothing).
#include "../receiver.h"
#include "../same.h"
#include "../spectrum.h"

#include <cmath>
#include <cstdio>
#include <random>
#include <string>
#include <vector>

namespace {

int failures = 0, checks = 0;
#define CHECK(cond, ...) do { ++checks; if (!(cond)) { ++failures; std::printf("FAIL %s:%d: %s  ", __FILE__, __LINE__, #cond); std::printf(__VA_ARGS__); std::printf("\n"); } } while (0)

constexpr double kRate = sdr::Receiver::kRate;
constexpr double kTwoPi = 6.283185307179586;

/** Complex baseband (around the radio's centre) to int8 IQ, with seeded Gaussian noise of `noise` rms per rail. */
std::vector<int8_t> quantize(const std::vector<std::complex<double>>& x, double noise, unsigned seed = 1) {
    std::mt19937 g(seed);
    std::normal_distribution<double> n(0, noise);
    std::vector<int8_t> out(x.size() * 2);
    for (size_t i = 0; i < x.size(); ++i) {
        out[2 * i] = static_cast<int8_t>(std::max(-127.0, std::min(127.0, std::round(x[i].real() * 100 + n(g)))));
        out[2 * i + 1] = static_cast<int8_t>(std::max(-127.0, std::min(127.0, std::round(x[i].imag() * 100 + n(g)))));
    }
    return out;
}

/** FM: a carrier at `offset` Hz from the radio's centre, its phase driven by `audio` (one value per IQ sample) with
 *  `dev` Hz of deviation for an audio level of 1. */
std::vector<std::complex<double>> fm(const std::vector<double>& audio, double offset, double dev) {
    std::vector<std::complex<double>> x(audio.size());
    double ph = 0;
    for (size_t i = 0; i < audio.size(); ++i) {
        ph += kTwoPi * (offset + dev * audio[i]) / kRate;
        x[i] = std::polar(1.0, ph);
    }
    return x;
}

/** Power of `f` in `x` relative to the total: 1 for a pure tone. */
double tone_share(const std::vector<float>& x, double f, double rate) {
    double re = 0, im = 0, e = 0;
    for (size_t i = 0; i < x.size(); ++i) {
        re += x[i] * std::cos(kTwoPi * f * i / rate);
        im += x[i] * std::sin(kTwoPi * f * i / rate);
        e += x[i] * x[i];
    }
    return e > 0 ? 2 * (re * re + im * im) / (x.size() * e) : 0;
}

std::vector<float> run_audio(sdr::Receiver& rx, const std::vector<int8_t>& iq) {
    std::vector<float> all;
    for (size_t off = 0; off < iq.size(); off += 2 * 96000) {   // 50 ms at a time, as a radio delivers it
        rx.feed(iq.data() + off, std::min<size_t>(2 * 96000, iq.size() - off));
        rx.process_pending();
        std::vector<float> a(48000);
        rx.read_audio(a.data(), a.size());
        // read_audio pads with silence; keep only what was really produced (2400 samples per 50 ms)
        all.insert(all.end(), a.begin(), a.begin() + 2400);
    }
    return all;
}

void test_fft_and_spectrum() {
    std::vector<dsp::cf> x(512);
    for (size_t i = 0; i < x.size(); ++i) x[i] = std::polar(1.0f, static_cast<float>(kTwoPi * 64 * i / 512));
    dsp::fft(x.data(), x.size());
    size_t best = 0;
    for (size_t i = 0; i < x.size(); ++i) if (std::abs(x[i]) > std::abs(x[best])) best = i;
    CHECK(best == 64, "peak at bin %zu", best);

    // a carrier 200 kHz above centre lands 200/1920 of the way right of the middle column
    dsp::Spectrum s(512, 320);
    s.set_rate(kRate);
    std::vector<dsp::cf> tone(200000);
    for (size_t i = 0; i < tone.size(); ++i) tone[i] = std::polar(0.5f, static_cast<float>(kTwoPi * 200000.0 * i / kRate));
    size_t used = 0, off = 0;
    bool got = false;
    while (off < tone.size() && !got) { got = s.push(tone.data() + off, tone.size() - off, &used); off += used; }
    CHECK(got, "a row");
    size_t col = 0;
    for (size_t c = 0; c < 320; ++c) if (s.row()[c] > s.row()[col]) col = c;
    const int want = 160 + static_cast<int>(200000.0 / kRate * 320);
    CHECK(std::abs(static_cast<int>(col) - want) <= 1, "peak column %zu, want %d", col, want);
}

void test_wfm() {
    sdr::Receiver rx;
    rx.set_demod(sdr::Demod::WFM);
    rx.tune(98'100'000);
    const size_t n = static_cast<size_t>(kRate);   // 1 s
    std::vector<double> a(n);
    for (size_t i = 0; i < n; ++i) a[i] = 0.5 * std::sin(kTwoPi * 1000 * i / kRate);
    auto audio = run_audio(rx, quantize(fm(a, sdr::Receiver::kOffset, 75000), 8));
    std::vector<float> tail(audio.begin() + 9600, audio.end());   // past the filters' start-up
    const double share = tone_share(tail, 1000, 48000);
    double rms = 0; for (float v : tail) rms += v * v; rms = std::sqrt(rms / tail.size());
    CHECK(share > 0.9, "1 kHz holds %.2f of the audio", share);
    CHECK(rms > 0.05 && rms < 1.0, "audio rms %.3f", rms);
}

/** AM audio rms for a 700 Hz tone at 60 % depth on a carrier of `level`. */
double am_rms(double level, double* share) {
    sdr::Receiver rx;
    rx.set_demod(sdr::Demod::AM);
    rx.tune(121'500'000);
    rx.set_volume(1.0f);   // read_audio applies the volume; measure the demodulator itself
    const size_t n = static_cast<size_t>(1.5 * kRate);
    std::vector<std::complex<double>> x(n);
    for (size_t i = 0; i < n; ++i)
        x[i] = std::polar(level * (1 + 0.6 * std::sin(kTwoPi * 700 * i / kRate)), kTwoPi * sdr::Receiver::kOffset * i / kRate);
    auto audio = run_audio(rx, quantize(x, 2));
    std::vector<float> tail(audio.begin() + 48000, audio.end());   // past the carrier tracker's settling
    if (share) *share = tone_share(tail, 700, 48000);
    double rms = 0; for (float v : tail) rms += v * v;
    return std::sqrt(rms / tail.size());
}

void test_am() {
    double share = 0;
    const double strong = am_rms(0.4, &share), weak = am_rms(0.1, nullptr);
    CHECK(share > 0.8, "700 Hz holds %.2f of the AM audio", share);
    // the envelope over its carrier (upstream 27e25df): loudness follows the 60 % depth (rms 0.42), not the signal
    CHECK(std::fabs(strong - 0.42) < 0.08, "AM rms %.3f at 60 %% depth", strong);
    CHECK(std::fabs(weak - strong) / strong < 0.15, "a carrier 12 dB weaker plays as loud: %.3f vs %.3f", weak, strong);
}

/** A SAME burst as NWR sends it: AFSK (mark 2083.3 Hz = 1, space 1562.5 Hz = 0), continuous phase, `per_sample` audio
 *  values per IQ sample at the radio rate. */
void afsk(std::vector<double>& out, const std::vector<int>& bits) {
    const double spb = kRate / dsp::kSameBaud;
    double ph = 0, t = static_cast<double>(out.size());
    for (int b : bits) {
        const double f = b ? 4 * dsp::kSameBaud : 3 * dsp::kSameBaud;
        t += spb;
        while (out.size() < static_cast<size_t>(t)) {
            ph += kTwoPi * f / kRate;
            out.push_back(std::sin(ph));
        }
    }
}

std::vector<double> same_audio(const std::string& text, bool with_tone) {
    std::vector<double> a;
    auto silence = [&](double s) { a.insert(a.end(), static_cast<size_t>(s * kRate), 0.0); };
    silence(0.3);
    for (int copy = 0; copy < 3; ++copy) {
        std::vector<double> burst;
        afsk(burst, dsp::same_burst_bits(text));
        a.insert(a.end(), burst.begin(), burst.end());
        silence(1.0);
    }
    if (with_tone) {
        for (size_t i = 0; i < static_cast<size_t>(1.2 * kRate); ++i) a.push_back(std::sin(kTwoPi * 1050 * i / kRate));
        silence(0.5);
    }
    return a;
}

const char* kHeader = "ZCZC-WXR-TOR-020173-020079+0030-1561745-KEC59/NW-";

void test_same_roundtrip() {
    sdr::Receiver rx;
    rx.set_demod(sdr::Demod::NFM);
    rx.tune(162'550'000);
    // NWR deviates about 3 kHz with the data bursts
    auto iq = quantize(fm(same_audio(kHeader, true), sdr::Receiver::kOffset, 3000), 10, 7);
    run_audio(rx, iq);
    auto ev = rx.take_same();
    bool header = false, tone = false;
    for (const auto& e : ev) {
        if (e.kind == dsp::SameEvent::Header) {
            header = true;
            CHECK(e.raw == kHeader, "raw %s", e.raw.c_str());
            CHECK(e.header.event == "TOR" && e.header.event_name == "Tornado Warning", "event %s", e.header.event.c_str());
            CHECK(e.header.locations.size() == 2 && e.header.locations[0].code == "020173", "locations");
            CHECK(e.header.callsign == "KEC59/NW", "callsign %s", e.header.callsign.c_str());
            CHECK(e.header.dur_minutes == 30 && e.header.day == 156 && e.header.hour == 17 && e.header.minute == 45, "times");
            CHECK(e.repeats == 3, "repeats %d", e.repeats);
        }
        if (e.kind == dsp::SameEvent::Tone) { tone = true; CHECK(e.raw == "1050 Hz", "tone %s", e.raw.c_str()); }
    }
    CHECK(header, "the header decoded (%zu events)", ev.size());
    CHECK(tone, "the 1050 Hz attention tone was reported");
}

void test_same_negative() {
    sdr::Receiver rx;
    rx.set_demod(sdr::Demod::NFM);
    rx.tune(162'550'000);
    std::vector<std::complex<double>> x(static_cast<size_t>(3 * kRate), {0, 0});
    run_audio(rx, quantize(x, 25, 3));
    CHECK(rx.take_same().empty(), "noise decodes nothing");
}

void test_same_parser() {
    dsp::SameHeader h;
    CHECK(dsp::same_header_length(kHeader) == std::string(kHeader).size(), "length");
    CHECK(dsp::parse_same_header(kHeader, h), "parses");
    CHECK(!dsp::parse_same_header("ZCZC-WXR-TOR-020173+0060-1561745-KEC59/NW-", h), "60 minutes is impossible");
    CHECK(!dsp::parse_same_header("ZCZC-WXR-TOR-020173+0030-3671745-KEC59/NW-", h), "day 367 is impossible");
    CHECK(dsp::same_header_length("ZCZC-WXR-TOR+0030-1561745-KEC59/NW-") == 0, "no locations");
    CHECK(dsp::same_header_length(std::string(kHeader) + "junk") == std::string(kHeader).size(), "trailing junk excluded");
}

} // namespace

int main() {
    test_fft_and_spectrum();
    test_wfm();
    test_am();
    test_same_parser();
    test_same_roundtrip();
    test_same_negative();
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}
