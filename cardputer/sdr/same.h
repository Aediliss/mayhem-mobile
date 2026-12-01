// SPDX-License-Identifier: GPL-3.0-or-later
// NOAA Weather Radio / EAS "SAME" decoder: the 520.83 baud AFSK burst that opens and closes every alert. A port of
// the web app's dsp/same.ts (Mayhem Mobile, GPL-3.0): three copies voted character by character, only a header that
// fits the published structure exactly is reported, and the 1050 Hz / 853+960 Hz attention tone is reported too.
#pragma once

#include "dsp.h"

#include <functional>
#include <string>
#include <vector>

namespace dsp {

struct SameLocation { std::string code; int portion; std::string state, county; };
struct SameHeader {
    std::string originator, originator_name, event, event_name, callsign;
    std::vector<SameLocation> locations;
    int dur_hours = 0, dur_minutes = 0;
    int day = 0, hour = 0, minute = 0;   // day of year and UTC time of issue
};
struct SameEvent {
    enum Kind { Header, Eom, Tone } kind;
    std::string raw;     // the header text, "NNNN", or which tone
    int repeats = 1;     // how many copies were voted
    SameHeader header;   // Header only
};

/** The length of a well-formed header at the start of `s`, or 0 (the structure is fixed once the locations end). */
size_t same_header_length(const std::string& s);
/** Parse a raw header; false when it does not fit or carries an impossible time. */
bool parse_same_header(const std::string& raw, SameHeader& out);
const char* same_event_name(const std::string& code);

class SameDecoder {
public:
    using Sink = std::function<void(const SameEvent&)>;
    explicit SameDecoder(Sink sink) : sink_(std::move(sink)) {}
    /** NFM discriminator output (radians/sample, any scale), at any rate from 24 to 96 kHz. */
    void push(const float* x, size_t n, float rate);
private:
    void configure(float rate);
    void recompute();
    void push_bit(int bit);
    void close();
    void finalize();
    void tone(float x);

    Sink sink_;
    float rate_ = 0;
    uint64_t t_ = 0;
    int spb_ = 92;
    std::vector<float> ring_;
    int ri_ = 0;
    double ph1_ = 0, ph2_ = 0, w1_ = 0, w2_ = 0, c1_ = 0, s1_ = 0, c2_ = 0, s2_ = 0;
    int since_recompute_ = 0;
    BitSync sync_;
    DiscFilter filt_;
    uint32_t sr_ = 0;
    bool synced_ = false, in_msg_ = false;
    int cur_ = 0, bit_idx_ = 0;
    std::string msg_;
    struct Group { bool eom; std::vector<std::string> copies; uint64_t last_t; };
    bool has_group_ = false;
    Group group_;
    int block_n_ = 2400, block_i_ = 0;
    double coef_[3] = {0, 0, 0}, g1_[3] = {0, 0, 0}, g2_[3] = {0, 0, 0}, energy_ = 0;
    int tone_run_ = 0, tone_quiet_ = 0;
    std::string tone_kind_;
    bool tone_armed_ = true;
};

/** For tests and transmit-free self checks: the bits of a SAME burst (16 preamble bytes, then `text`), LSB first. */
std::vector<int> same_burst_bits(const std::string& text);
constexpr double kSameBaud = 520.0 + 5.0 / 6.0;

} // namespace dsp
