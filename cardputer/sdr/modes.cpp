// SPDX-License-Identifier: GPL-3.0-or-later
#include "modes.h"

#include <algorithm>
#include <cmath>
#include <unordered_set>

namespace dsp {
namespace {

constexpr uint32_t kPoly = 0xfff409;   // the generator 0x1FFF409 without its top bit

uint32_t bits_of(const uint8_t* b, int from, int n) {
    uint32_t v = 0;
    for (int p = from; p < from + n; ++p) v = v << 1 | (b[p >> 3] >> (7 - (p & 7)) & 1u);
    return v;
}
void flip(std::vector<uint8_t>& b, int i) { if (i >= 0) b[static_cast<size_t>(i >> 3)] ^= static_cast<uint8_t>(0x80 >> (i & 7)); }

/** What flipping each bit of an `nbits` frame does to its syndrome. */
std::vector<uint32_t> bit_syndromes(int nbits) {
    std::vector<uint32_t> out;
    for (int i = 0; i < nbits; ++i) {
        std::vector<uint8_t> b(static_cast<size_t>(nbits / 8), 0);
        flip(b, i);
        out.push_back(modes_syndrome(b.data(), nbits));
    }
    return out;
}

/** Syndrome to the bits to flip. The DF field (bits 0-4) is never changed; a syndrome two patterns share is left out. */
template <typename Map>
Map fix_table(int nbits, bool two) {
    const auto syn = bit_syndromes(nbits);
    Map m;
    std::unordered_set<uint32_t> dup;
    auto add = [&](uint32_t s, int a, int b) { if (!m.insert({s, {a, b}}).second) dup.insert(s); };
    for (int i = 5; i < nbits; ++i) add(syn[static_cast<size_t>(i)], i, -1);
    if (two) for (int i = 5; i < nbits; ++i) for (int j = i + 1; j < nbits; ++j) add(syn[static_cast<size_t>(i)] ^ syn[static_cast<size_t>(j)], i, j);
    for (uint32_t s : dup) m.erase(s);
    return m;
}

uint32_t gray(uint32_t n) { n ^= n >> 8; n ^= n >> 4; n ^= n >> 2; n ^= n >> 1; return n; }
double round_to(double v, double steps) { return std::round(v * steps) / steps; }

/** Reads a register by its 1-based bit numbers. */
struct Reg {
    const uint8_t* r;
    bool b(int k) const { return bits_of(r, k - 1, 1) != 0; }
    int v(int k, int n) const { return static_cast<int>(bits_of(r, k - 1, n)); }
    int sv(int sign, int k, int n) const { return b(sign) ? v(k, n) - (1 << n) : v(k, n); }
    /** A field whose status bit is 0 must be all zeros. */
    bool ok(int status, int k, int n) const { return b(status) || v(k, n) == 0; }
};

std::optional<CommB> bds10(Reg r) {
    if (r.v(1, 8) != 0x10 || r.v(10, 5) != 0) return {};
    CommB c; c.bds = "1,0";
    return c;
}
std::optional<CommB> bds20(Reg r) {
    if (r.v(1, 8) != 0x20) return {};
    static const char* kChars = "#ABCDEFGHIJKLMNOPQRSTUVWXYZ##### ###############0123456789######";
    CommB c; c.bds = "2,0";
    for (int i = 0; i < 8; ++i) {
        const char ch = kChars[r.v(9 + 6 * i, 6)];
        if (ch == '#') return {};
        c.callsign += ch;
    }
    c.callsign.erase(0, c.callsign.find_first_not_of(' '));
    c.callsign.erase(c.callsign.find_last_not_of(' ') + 1);
    if (c.callsign.empty()) return {};
    return c;
}
std::optional<CommB> bds40(Reg r) {
    if (!r.ok(1, 2, 12) || !r.ok(14, 15, 12) || !r.ok(27, 28, 12) || !r.ok(48, 49, 3) || !r.ok(54, 55, 2)) return {};
    if (r.v(40, 8) != 0 || r.v(52, 2) != 0) return {};
    if (!r.b(1) && !r.b(14) && !r.b(27)) return {};
    CommB c; c.bds = "4,0";
    if (r.b(1)) { c.sel_alt = r.v(2, 12) * 16; if (*c.sel_alt > 50'000) return {}; }
    if (r.b(14) && r.v(15, 12) * 16 > 50'000) return {};
    if (r.b(27)) { c.qnh = round_to(r.v(28, 12) * 0.1 + 800, 10); if (*c.qnh < 900 || *c.qnh > 1100) return {}; }
    return c;
}
std::optional<CommB> bds50(Reg r) {
    if (!r.ok(1, 2, 10) || !r.ok(12, 13, 11) || !r.ok(24, 25, 10) || !r.ok(35, 36, 10) || !r.ok(46, 47, 10)) return {};
    if (!r.b(1) && !r.b(12) && !r.b(24) && !r.b(46)) return {};
    CommB c; c.bds = "5,0";
    if (r.b(1)) { c.roll = round_to(r.sv(2, 3, 9) * 45.0 / 256, 10); if (std::fabs(*c.roll) > 50) return {}; }
    if (r.b(12)) { double t = r.sv(13, 14, 10) * 90.0 / 512; if (t < 0) t += 360; c.true_track = round_to(t, 10); }
    if (r.b(24)) { c.gs = r.v(25, 10) * 2; if (*c.gs > 600) return {}; }
    if (r.b(46)) { c.tas = r.v(47, 10) * 2; if (*c.tas > 500) return {}; }
    if (c.gs && c.tas && std::abs(*c.gs - *c.tas) > 200) return {};
    return c;
}
std::optional<CommB> bds60(Reg r) {
    if (!r.ok(1, 2, 11) || !r.ok(13, 14, 10) || !r.ok(24, 25, 10) || !r.ok(35, 36, 10) || !r.ok(46, 47, 10)) return {};
    if (!r.b(1) && !r.b(13) && !r.b(24)) return {};
    CommB c; c.bds = "6,0";
    if (r.b(1)) { double h = r.sv(2, 3, 10) * 90.0 / 512; if (h < 0) h += 360; c.hdg = round_to(h, 10); }
    if (r.b(13)) { c.ias = r.v(14, 10); if (*c.ias > 500) return {}; }
    if (r.b(24)) { c.mach = round_to(r.v(25, 10) * 2.048 / 512, 1000); if (*c.mach > 1) return {}; }
    if (r.b(35)) { c.baro_rate = r.sv(36, 37, 9) * 32; if (std::abs(*c.baro_rate) > 6000) return {}; }
    if (r.b(46) && std::abs(r.sv(47, 48, 9) * 32) > 6000) return {};
    if (c.ias && c.mach && (*c.ias > 250 ? *c.mach < 0.4 : *c.mach > 0.6 && *c.ias < 150)) return {};
    return c;
}

} // namespace

uint32_t modes_syndrome(const uint8_t* b, int nbits) {
    uint32_t r = 0;
    for (int i = 0; i < nbits - 24; ++i) {
        const uint32_t fb = (r >> 23 & 1u) ^ (b[i >> 3] >> (7 - (i & 7)) & 1u);
        r = r << 1 & 0xffffff;
        if (fb) r ^= kPoly;
    }
    return r ^ bits_of(b, nbits - 24, 24);
}

std::optional<int> modes_ac13(uint32_t v) {
    // C1 A1 C2 A2 C4 A4 M B1 Q B2 D2 B4 D4
    if (!v) return {};
    auto c = [v](int k) { return v >> (12 - k) & 1u; };
    if (c(6)) return {};   // M: metric, not used in practice
    if (c(8)) return static_cast<int>((v >> 7 & 63) << 5 | c(7) << 4 | (v & 15)) * 25 - 1000;
    const auto n500 = static_cast<int>(gray(c(10) << 7 | c(12) << 6 | c(1) << 5 | c(3) << 4 | c(5) << 3 | c(7) << 2 | c(9) << 1 | c(11)));
    auto n100 = static_cast<int>(gray(c(0) << 2 | c(2) << 1 | c(4)));
    if (n100 == 0 || n100 == 5 || n100 == 6) return {};
    if (n100 == 7) n100 = 5;
    if (n500 % 2) n100 = 6 - n100;
    return n500 * 500 + n100 * 100 - 1300;
}

std::string modes_squawk(uint32_t v) {
    // C1 A1 C2 A2 C4 A4 X B1 D1 B2 D2 B4 D4
    auto c = [v](int k) { return v >> (12 - k) & 1u; };
    std::string s;
    for (uint32_t d : {c(5) * 4 + c(3) * 2 + c(1), c(11) * 4 + c(9) * 2 + c(7), c(4) * 4 + c(2) * 2 + c(0), c(12) * 4 + c(10) * 2 + c(8)})
        s += static_cast<char>('0' + d);
    return s;
}

const char* squawk_meaning(const std::string& s) {
    return s == "7500" ? "HIJACK" : s == "7600" ? "RADIO FAILURE" : s == "7700" ? "EMERGENCY" : "";
}

std::optional<CommB> infer_comm_b(const uint8_t* reg7) {
    if (std::all_of(reg7, reg7 + 7, [](uint8_t x) { return x == 0; })) return {};
    std::optional<CommB> found;
    for (auto read : {bds10, bds20, bds40, bds50, bds60})
        if (auto c = read(Reg{reg7})) {
            if (found) return {};   // two registers fit: not named
            found = c;
        }
    return found;
}

ModeS::ModeS()
    : fix112_1_(fix_table<decltype(fix112_1_)>(112, false)),
      fix112_2_(fix_table<decltype(fix112_2_)>(112, true)),
      fix56_1_(fix_table<decltype(fix56_1_)>(56, false)) {}

bool ModeS::known(uint32_t icao, int64_t now_ms) {
    const auto it = known_.find(icao);
    if (it != known_.end() && now_ms - it->second <= 60'000) return true;
    if (known_.size() > 4096)
        for (auto k = known_.begin(); k != known_.end();) k = now_ms - k->second > 60'000 ? known_.erase(k) : std::next(k);
    return false;
}

std::optional<ModeSFrame> ModeS::frame(const uint8_t* raw, int64_t now_ms) {
    ModeSFrame f;
    f.df = raw[0] >> 3;
    const int nbits = f.df >= 16 ? 112 : 56;
    f.bytes.assign(raw, raw + nbits / 8);
    const uint32_t s = modes_syndrome(raw, nbits);
    auto repair = [&](const Fix& x) { flip(f.bytes, x.a); flip(f.bytes, x.b); };

    switch (f.df) {
        case 17: case 18: {
            bool two = false;
            if (s) {
                auto it = fix112_1_.find(s);
                if (it == fix112_1_.end()) {
                    two = true;
                    it = fix112_2_.find(s);
                    if (it == fix112_2_.end()) return {};
                }
                repair(it->second);
            }
            f.icao = bits_of(f.bytes.data(), 8, 24);
            if (two && !known(f.icao, now_ms)) return {};
            break;
        }
        case 11: {
            const bool fixed = (s & 0xffff80) != 0;   // the low 7 bits are the interrogator's code
            if (fixed) {
                const auto it = fix56_1_.find(s);
                if (it == fix56_1_.end()) return {};
                repair(it->second);
            }
            f.icao = bits_of(f.bytes.data(), 8, 24);
            if (fixed && !known(f.icao, now_ms)) return {};
            break;
        }
        case 0: case 4: case 5: case 16: case 20: case 21:
            f.icao = s;
            if (!known(f.icao, now_ms)) return {};
            break;
        default: return {};
    }
    known_[f.icao] = now_ms;

    const uint8_t* b = f.bytes.data();
    const uint32_t code = bits_of(b, 19, 13);
    if (f.df == 0 || f.df == 16) { f.ground = bits_of(b, 5, 1) == 1; f.alt = modes_ac13(code); }
    if (f.df == 4 || f.df == 5 || f.df == 20 || f.df == 21) {
        const uint32_t fs = bits_of(b, 5, 3);
        f.ground = fs == 1 || fs == 3;
        if (f.df == 4 || f.df == 20) f.alt = modes_ac13(code);
        else f.squawk = modes_squawk(code);
        if (f.df >= 20) f.comm_b = infer_comm_b(b + 4);
    }
    return f;
}

} // namespace dsp
