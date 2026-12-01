// SPDX-License-Identifier: GPL-3.0-or-later
// Port of web/src/dsp/same.ts. Comments there explain each choice; the logic here follows it line for line.
#include "same.h"

#include <algorithm>
#include <cctype>
#include <map>

namespace dsp {
namespace {

constexpr double kMarkHz = 4 * kSameBaud;    // 2083.33 Hz = logic 1
constexpr double kSpaceHz = 3 * kSameBaud;   // 1562.5 Hz = logic 0
constexpr int kPreamble = 0xab;
constexpr size_t kMaxMsg = 256;

struct Name { const char* code; const char* name; };
const Name kOriginators[] = {
    {"PEP", "Primary Entry Point"}, {"CIV", "Civil authorities"}, {"WXR", "National Weather Service"}, {"EAS", "Broadcast station"},
};
const Name kEvents[] = {
    {"RWT", "Required Weekly Test"}, {"RMT", "Required Monthly Test"}, {"NPT", "National Periodic Test"}, {"DMO", "Practice/Demo"},
    {"ADR", "Administrative Message"}, {"EAN", "Emergency Action Notification"}, {"EAT", "Emergency Action Termination"},
    {"TOR", "Tornado Warning"}, {"TOA", "Tornado Watch"}, {"SVR", "Severe Thunderstorm Warning"}, {"SVA", "Severe Thunderstorm Watch"},
    {"SVS", "Severe Weather Statement"}, {"SPS", "Special Weather Statement"},
    {"FFW", "Flash Flood Warning"}, {"FFA", "Flash Flood Watch"}, {"FFS", "Flash Flood Statement"},
    {"FLW", "Flood Warning"}, {"FLA", "Flood Watch"}, {"FLS", "Flood Statement"},
    {"WSW", "Winter Storm Warning"}, {"WSA", "Winter Storm Watch"}, {"BZW", "Blizzard Warning"},
    {"HWW", "High Wind Warning"}, {"HWA", "High Wind Watch"}, {"EWW", "Extreme Wind Warning"},
    {"HUW", "Hurricane Warning"}, {"HUA", "Hurricane Watch"}, {"HLS", "Hurricane Statement"},
    {"TRW", "Tropical Storm Warning"}, {"TRA", "Tropical Storm Watch"},
    {"SMW", "Special Marine Warning"}, {"CFW", "Coastal Flood Warning"}, {"CFA", "Coastal Flood Watch"},
    {"TSW", "Tsunami Warning"}, {"TSA", "Tsunami Watch"}, {"DSW", "Dust Storm Warning"},
    {"FRW", "Fire Warning"}, {"AVW", "Avalanche Warning"}, {"AVA", "Avalanche Watch"}, {"VOW", "Volcano Warning"}, {"EQW", "Earthquake Warning"},
    {"EVI", "Evacuation Immediate"}, {"CEM", "Civil Emergency Message"}, {"CDW", "Civil Danger Warning"}, {"CAE", "Child Abduction Emergency"},
    {"LEW", "Law Enforcement Warning"}, {"LAE", "Local Area Emergency"}, {"HMW", "Hazardous Materials Warning"},
    {"NUW", "Nuclear Power Plant Warning"}, {"RHW", "Radiological Hazard Warning"}, {"SPW", "Shelter in Place Warning"},
    {"TOE", "911 Telephone Outage Emergency"}, {"NMN", "Network Message Notification"},
};

template <size_t N>
const char* lookup(const Name (&t)[N], const std::string& code) {
    for (const auto& e : t) if (code == e.code) return e.name;
    return nullptr;
}

bool upper3(const std::string& s, size_t i) {
    return i + 3 <= s.size() && std::isupper(static_cast<unsigned char>(s[i])) && std::isupper(static_cast<unsigned char>(s[i + 1])) && std::isupper(static_cast<unsigned char>(s[i + 2]));
}
bool digits(const std::string& s, size_t i, size_t n) {
    if (i + n > s.size()) return false;
    for (size_t k = 0; k < n; ++k) if (!std::isdigit(static_cast<unsigned char>(s[i + k]))) return false;
    return true;
}
int num(const std::string& s, size_t i, size_t n) { return std::stoi(s.substr(i, n)); }

int opener(const std::string& s, const char* want) {
    int n = 0;
    for (size_t i = 0; i < 4; ++i) if (i < s.size() && s[i] == want[i]) ++n;
    return n;
}

} // namespace

const char* same_event_name(const std::string& code) { const char* n = lookup(kEvents, code); return n ? n : nullptr; }

// ^ZCZC-([A-Z]{3})-([A-Z]{3})((?:-\d{6}){1,31})\+(\d{4})-(\d{7})-([\x20-\x7e]{8})-
size_t same_header_length(const std::string& s) {
    if (s.compare(0, 5, "ZCZC-") != 0) return 0;
    size_t i = 5;
    if (!upper3(s, i) || i + 3 >= s.size() || s[i + 3] != '-') return 0;
    i += 4;
    if (!upper3(s, i)) return 0;
    i += 3;
    int groups = 0;
    while (i < s.size() && s[i] == '-' && digits(s, i + 1, 6)) { i += 7; if (++groups > 31) return 0; }
    if (groups < 1 || i >= s.size() || s[i] != '+') return 0;
    ++i;
    if (!digits(s, i, 4) || i + 4 >= s.size() || s[i + 4] != '-') return 0;
    i += 5;
    if (!digits(s, i, 7) || i + 7 >= s.size() || s[i + 7] != '-') return 0;
    i += 8;
    if (i + 9 > s.size()) return 0;
    for (size_t k = 0; k < 8; ++k) if (s[i + k] < 0x20 || s[i + k] > 0x7e) return 0;
    if (s[i + 8] != '-') return 0;
    return i + 9;
}

bool parse_same_header(const std::string& raw, SameHeader& out) {
    const size_t len = same_header_length(raw);
    if (!len) return false;
    SameHeader h;
    h.originator = raw.substr(5, 3);
    h.event = raw.substr(9, 3);
    size_t i = 12;
    while (raw[i] == '-') {
        const std::string code = raw.substr(i + 1, 6);
        h.locations.push_back({code, code[0] - '0', code.substr(1, 2), code.substr(3)});
        i += 7;
    }
    ++i;   // '+'
    h.dur_hours = num(raw, i, 2); h.dur_minutes = num(raw, i + 2, 2);
    i += 5;
    h.day = num(raw, i, 3); h.hour = num(raw, i + 3, 2); h.minute = num(raw, i + 5, 2);
    i += 8;
    h.callsign = raw.substr(i, 8);
    while (!h.callsign.empty() && h.callsign.back() == ' ') h.callsign.pop_back();
    while (!h.callsign.empty() && h.callsign.front() == ' ') h.callsign.erase(0, 1);
    // a time that cannot exist means a corrupted digit survived the vote; better silent than wrong by a day
    if (h.dur_minutes > 59 || h.day < 1 || h.day > 366 || h.hour > 23 || h.minute > 59) return false;
    const char* on = lookup(kOriginators, h.originator);
    h.originator_name = on ? on : h.originator;
    const char* en = lookup(kEvents, h.event);
    h.event_name = en ? en : h.event;
    out = std::move(h);
    return true;
}

void SameDecoder::configure(float rate) {
    rate_ = rate; t_ = 0;
    spb_ = std::max(8, static_cast<int>(std::lround(rate / kSameBaud)));
    ring_.assign(static_cast<size_t>(spb_), 0.0f); ri_ = 0;
    w1_ = 2 * M_PI * kMarkHz / rate; w2_ = 2 * M_PI * kSpaceHz / rate;
    ph1_ = ph2_ = c1_ = s1_ = c2_ = s2_ = 0; since_recompute_ = 0;
    sync_ = BitSync(kSameBaud, rate);
    // both tones sit under 2.1 kHz; 3 kHz keeps them and takes out the discriminator's rising noise above
    filt_ = DiscFilter(3000, rate);
    sr_ = 0; synced_ = false; cur_ = 0; bit_idx_ = 0; msg_.clear(); in_msg_ = false;
    has_group_ = false;
    block_n_ = static_cast<int>(std::lround(rate / 20));
    const double tones[3] = {1050, 853, 960};
    for (int k = 0; k < 3; ++k) { coef_[k] = 2 * std::cos(2 * M_PI * tones[k] / rate); g1_[k] = g2_[k] = 0; }
    energy_ = 0; block_i_ = 0;
    tone_run_ = 0; tone_kind_.clear(); tone_quiet_ = 0; tone_armed_ = true;
}

void SameDecoder::push(const float* samples, size_t n, float rate) {
    if (rate != rate_) configure(rate);
    const double two_pi = 2 * M_PI;
    for (size_t i = 0; i < n; ++i) {
        const double x = filt_.push(samples[i]);
        const double old = ring_[static_cast<size_t>(ri_)];
        ring_[static_cast<size_t>(ri_)] = static_cast<float>(x);
        ri_ = ri_ + 1 >= spb_ ? 0 : ri_ + 1;
        double o1 = ph1_ - w1_ * spb_; while (o1 < 0) o1 += two_pi;
        double o2 = ph2_ - w2_ * spb_; while (o2 < 0) o2 += two_pi;
        c1_ += x * std::cos(ph1_) - old * std::cos(o1); s1_ += x * std::sin(ph1_) - old * std::sin(o1);
        c2_ += x * std::cos(ph2_) - old * std::cos(o2); s2_ += x * std::sin(ph2_) - old * std::sin(o2);
        ph1_ += w1_; if (ph1_ >= two_pi) ph1_ -= two_pi;
        ph2_ += w2_; if (ph2_ >= two_pi) ph2_ -= two_pi;
        if (++since_recompute_ >= 4096) { since_recompute_ = 0; recompute(); }
        const double d = (c1_ * c1_ + s1_ * s1_) - (c2_ * c2_ + s2_ * s2_);
        const int b = sync_.push(d);
        if (b >= 0) push_bit(b);
        tone(static_cast<float>(x));
    }
    t_ += n;
    // a copy that never came: report what the earlier copies agreed on once the third is overdue
    if (has_group_ && t_ - group_.last_t > static_cast<uint64_t>(2.5 * rate_)) finalize();
}

void SameDecoder::recompute() {
    const double two_pi = 2 * M_PI;
    c1_ = s1_ = c2_ = s2_ = 0;
    for (int j = 0; j < spb_; ++j) {
        const double v = ring_[static_cast<size_t>((ri_ + j) % spb_)];
        double a1 = ph1_ - w1_ * (spb_ - j); while (a1 < 0) a1 += two_pi;
        double a2 = ph2_ - w2_ * (spb_ - j); while (a2 < 0) a2 += two_pi;
        c1_ += v * std::cos(a1); s1_ += v * std::sin(a1); c2_ += v * std::cos(a2); s2_ += v * std::sin(a2);
    }
}

void SameDecoder::push_bit(int bit) {
    sr_ = (sr_ >> 1) | (static_cast<uint32_t>(bit) << 31);
    if (!synced_) {
        // 0xAB's eight rotations are all distinct, so one byte fixes the alignment; four in a row make a preamble
        if (sr_ == 0xababababU) { synced_ = true; bit_idx_ = 0; cur_ = 0; msg_.clear(); in_msg_ = false; }
        return;
    }
    cur_ = (cur_ >> 1) | (bit << 7);
    if (++bit_idx_ < 8) return;
    const int byte = cur_; bit_idx_ = 0; cur_ = 0;
    if (!in_msg_) {
        if (byte == kPreamble) return;
        in_msg_ = true;
    }
    if (byte < 0x20 || byte > 0x7e || msg_.size() >= kMaxMsg) { close(); return; }
    msg_ += static_cast<char>(byte);
    if (msg_ == "NNNN" || same_header_length(msg_)) close();
}

void SameDecoder::close() {
    const std::string s = msg_;
    synced_ = false; in_msg_ = false; msg_.clear(); cur_ = 0; bit_idx_ = 0; sr_ = 0;
    int kind = opener(s, "ZCZC") >= 3 ? 0 : opener(s, "NNNN") >= 3 ? 1 : -1;
    if (kind < 0) return;
    const bool eom = kind == 1;
    if (has_group_ && (group_.eom != eom || t_ - group_.last_t > static_cast<uint64_t>(4 * rate_))) finalize();
    if (!has_group_) { has_group_ = true; group_ = {eom, {}, t_}; }
    group_.copies.push_back(s); group_.last_t = t_;
    if (group_.copies.size() >= 3) finalize();
}

void SameDecoder::finalize() {
    if (!has_group_) return;
    Group g = std::move(group_);
    has_group_ = false;
    // clean copies break ties: a copy that matched the structure on its own is the better witness
    auto clean = [](const std::string& c) { return same_header_length(c) > 0 || c == "NNNN"; };
    std::stable_sort(g.copies.begin(), g.copies.end(), [&](const std::string& a, const std::string& b) { return clean(a) && !clean(b); });
    size_t len = 0;
    for (const auto& c : g.copies) len = std::max(len, c.size());
    std::string voted;
    for (size_t i = 0; i < len; ++i) {
        std::map<char, int> tally;
        char best = 0; int best_n = 0;
        for (const auto& c : g.copies) {
            if (i >= c.size()) continue;
            const int n = ++tally[c[i]];
            if (n > best_n) { best_n = n; best = c[i]; }
        }
        voted += best;
    }
    const int repeats = static_cast<int>(g.copies.size());
    if (g.eom) {
        if (voted.compare(0, 4, "NNNN") == 0) sink_({SameEvent::Eom, "NNNN", repeats, {}});
        return;
    }
    const std::string raw = voted.substr(0, same_header_length(voted));
    SameEvent e{SameEvent::Header, raw, repeats, {}};
    if (!raw.empty() && parse_same_header(raw, e.header)) sink_(e);
}

void SameDecoder::tone(float x) {
    for (int k = 0; k < 3; ++k) { const double s0 = x + coef_[k] * g1_[k] - g2_[k]; g2_[k] = g1_[k]; g1_[k] = s0; }
    energy_ += static_cast<double>(x) * x;
    if (++block_i_ < block_n_) return;
    const double N = block_n_, e = energy_;
    auto frac = [&](int k) { const double p = g1_[k] * g1_[k] + g2_[k] * g2_[k] - coef_[k] * g1_[k] * g2_[k]; return e > 0 ? 2 * p / (N * e) : 0.0; };
    const double f1050 = frac(0), f853 = frac(1), f960 = frac(2);
    for (int k = 0; k < 3; ++k) g1_[k] = g2_[k] = 0;
    energy_ = 0; block_i_ = 0;
    const std::string kind = f1050 > 0.6 ? "1050 Hz" : (f853 > 0.25 && f960 > 0.25 && f853 + f960 > 0.6) ? "853+960 Hz" : "";
    if (!kind.empty() && kind == tone_kind_) { ++tone_run_; tone_quiet_ = 0; }
    else if (!kind.empty()) { tone_kind_ = kind; tone_run_ = 1; tone_quiet_ = 0; }
    else if (++tone_quiet_ >= 4) { tone_run_ = 0; tone_kind_.clear(); tone_armed_ = true; }
    if (tone_armed_ && tone_run_ >= 10) { tone_armed_ = false; sink_({SameEvent::Tone, tone_kind_, 1, {}}); }
}

std::vector<int> same_burst_bits(const std::string& text) {
    std::vector<int> bits;
    auto byte = [&](int b) { for (int i = 0; i < 8; ++i) bits.push_back((b >> i) & 1); };
    for (int i = 0; i < 16; ++i) byte(kPreamble);
    for (char c : text) byte(static_cast<unsigned char>(c));
    return bits;
}

} // namespace dsp
