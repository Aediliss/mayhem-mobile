// SPDX-License-Identifier: GPL-3.0-or-later
// ADS-B / Mode S: published frames (mode-s.org's worked examples) and frames built here, sent as pulse-position IQ at
// 2 Msps, through the receiver to the aircraft list; and noise, which must make no aircraft.
#include "../receiver.h"
#include "check.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <initializer_list>
#include <random>
#include <string>
#include <vector>

namespace {

using Bytes = std::vector<uint8_t>;

const char* kIdent = "8D4840D6202CC371C32CE0576098";   // KLM1023
const char* kEven = "8D40621D58C382D690C8AC2863A7";    // 38000 ft, position, even
const char* kOdd = "8D40621D58C386435CC412692AD6";     // the same flight, odd
const char* kSpeed = "8D485020994409940838175B284F";   // 159 kt, 182.88 degrees, -832 ft/min

Bytes hex(const std::string& s) {
    Bytes b;
    for (size_t i = 0; i < s.size(); i += 2) b.push_back(static_cast<uint8_t>(std::stoi(s.substr(i, 2), nullptr, 16)));
    return b;
}

/** `body` with its parity: the CRC XOR `ap` (0, an interrogator code, or the address). */
Bytes with_parity(Bytes body, int nbits, uint32_t ap = 0) {
    body.resize(static_cast<size_t>(nbits / 8), 0);
    const uint32_t s = dsp::modes_syndrome(body.data(), nbits) ^ ap;
    const size_t n = body.size();
    body[n - 3] = static_cast<uint8_t>(s >> 16); body[n - 2] = static_cast<uint8_t>(s >> 8); body[n - 1] = static_cast<uint8_t>(s);
    return body;
}

struct Field { int at, n; uint32_t v; };   // 1-based bit, width, value
Bytes reg(std::initializer_list<Field> fields) {
    Bytes r(7, 0);
    for (const auto& f : fields) for (int i = 0; i < f.n; ++i) if ((f.v >> (f.n - 1 - i)) & 1) {
        const int p = f.at - 1 + i;
        r[static_cast<size_t>(p >> 3)] |= static_cast<uint8_t>(0x80 >> (p & 7));
    }
    return r;
}

uint32_t ac13_code(int ft) {
    const uint32_t n = static_cast<uint32_t>((ft + 1000) / 25);
    return ((n >> 5) << 7) | (((n >> 4) & 1) << 5) | (1 << 4) | (n & 15);
}
uint32_t id13_code(const char* sq) {
    const int a = sq[0] - '0', b = sq[1] - '0', c = sq[2] - '0', d = sq[3] - '0';
    uint32_t v = 0;
    for (int x : {c & 1, a & 1, c >> 1 & 1, a >> 1 & 1, c >> 2 & 1, a >> 2 & 1, 0, b & 1, d & 1, b >> 1 & 1, d >> 1 & 1, b >> 2 & 1, d >> 2 & 1})
        v = v * 2 + static_cast<uint32_t>(x);
    return v;
}
Bytes surveillance(int df, uint32_t code13, uint32_t icao, const Bytes& mb = {}) {
    Bytes b{static_cast<uint8_t>(df << 3), 0, static_cast<uint8_t>(code13 >> 8 & 0x1f), static_cast<uint8_t>(code13)};
    b.insert(b.end(), mb.begin(), mb.end());
    return with_parity(b, df >= 16 ? 112 : 56, icao);
}

/** The frames on the air: pulses of `level` (int8 counts), the transmitter `offset_hz` off, sampled `phase` of a sample
 *  late (0..1), in Gaussian noise of `noise` counts rms per rail. */
std::vector<int8_t> ppm(const std::vector<Bytes>& frames, double level = 90, double noise = 0, double offset_hz = 0,
                        double phase = 0, unsigned seed = 1) {
    std::vector<double> half;   // the envelope in 0.5 us steps, one sample each at 2 Msps
    half.insert(half.end(), 400, 0.0);
    for (const auto& f : frames) {
        for (int i = 0; i < 16; ++i) half.push_back(i == 0 || i == 2 || i == 7 || i == 9 ? 1 : 0);
        for (uint8_t byte : f) for (int k = 7; k >= 0; --k) {
            const int b = byte >> k & 1;
            half.push_back(b); half.push_back(!b);
        }
        half.insert(half.end(), 300, 0.0);
    }
    std::mt19937 g(seed);
    std::normal_distribution<double> n(0, 1);
    std::vector<int8_t> iq;
    auto q = [](double v) { return static_cast<int8_t>(std::max(-127.0, std::min(127.0, std::round(v)))); };
    for (size_t i = 0; i < half.size(); ++i) {
        const double e = level * (half[i] * (1 - phase) + (i + 1 < half.size() ? half[i + 1] : 0) * phase);
        const double a = 6.283185307179586 * offset_hz * static_cast<double>(i) / 2e6;
        iq.push_back(q(e * std::cos(a) + noise * n(g)));
        iq.push_back(q(e * std::sin(a) + noise * n(g)));
    }
    return iq;
}

const dsp::Aircraft* find(const std::vector<dsp::Aircraft>& l, uint32_t icao) {
    for (const auto& a : l) if (a.icao == icao) return &a;
    return nullptr;
}

void test_checks() {
    const Bytes clean = hex(kIdent);
    CHECK(dsp::modes_syndrome(clean.data(), 112) == 0, "a published frame is clean");
    dsp::ModeS ms;
    CHECK(ms.frame(clean.data(), 0).has_value(), "and is taken");
    int repaired = 0;
    for (int i = 5; i < 112; ++i) {
        Bytes b = clean;
        b[static_cast<size_t>(i >> 3)] ^= static_cast<uint8_t>(0x80 >> (i & 7));
        const auto f = ms.frame(b.data(), 0);
        repaired += f && f->bytes == clean;
    }
    CHECK(repaired == 107, "%d of 107 single-bit errors repaired", repaired);
    Bytes two = clean;
    two[3] ^= 0x10; two[9] ^= 0x02;
    CHECK(!dsp::ModeS().frame(two.data(), 0), "two wrong bits from an unknown aircraft are refused");
    const auto f2 = ms.frame(two.data(), 1000);
    CHECK(f2 && f2->bytes == clean, "and repaired from a known one");

    Bytes df4 = surveillance(4, ac13_code(38000), 0x4840d6);
    df4.resize(14);
    CHECK(!dsp::ModeS().frame(df4.data(), 0), "an address / parity frame needs a known address");
    const auto f4 = ms.frame(df4.data(), 1000);
    CHECK(f4 && f4->icao == 0x4840d6 && f4->alt == 38000 && f4->ground == false, "DF4 altitude");
    CHECK(!ms.frame(df4.data(), 200'000), "known for a minute only");
}

void test_codes() {
    CHECK(dsp::modes_ac13(ac13_code(38000)) == 38000, "25 ft code");
    std::vector<int> seen(700, 0);   // Gillham: each 100 ft step from -1000 to 62700 ft comes out of exactly one code
    for (uint32_t c = 0; c < 8192; ++c) {
        if (c & 0x50) continue;
        if (const auto a = dsp::modes_ac13(c)) if (*a >= -1000 && *a <= 62700) ++seen[static_cast<size_t>((*a + 1000) / 100)];
    }
    int once = 0;
    for (int i = 0; i <= 637; ++i) once += seen[static_cast<size_t>(i)] == 1;
    CHECK(once == 638, "%d of 638 Gillham altitudes", once);
    for (const char* s : {"7700", "7600", "7500", "1200", "0000", "7777", "4321"})
        CHECK(dsp::modes_squawk(id13_code(s)) == s, "squawk %s came out as %s", s, dsp::modes_squawk(id13_code(s)).c_str());
    CHECK(std::string(dsp::squawk_meaning("7700")) == "EMERGENCY" && !*dsp::squawk_meaning("1200"), "squawk meanings");
}

void test_comm_b() {
    const auto r40 = dsp::infer_comm_b(reg({{1, 1, 1}, {2, 12, 36000 / 16}, {27, 1, 1}, {28, 12, 2132}}).data());
    CHECK(r40 && r40->bds == "4,0" && r40->sel_alt == 36000 && r40->qnh == 1013.2, "BDS 4,0");
    const auto r50 = dsp::infer_comm_b(reg({{1, 1, 1}, {3, 9, 58}, {12, 1, 1}, {14, 10, 256}, {24, 1, 1}, {25, 10, 210}, {46, 1, 1}, {47, 10, 205}}).data());
    CHECK(r50 && r50->bds == "5,0" && r50->roll == 10.2 && r50->true_track == 45 && r50->gs == 420 && r50->tas == 410, "BDS 5,0");
    const auto r60 = dsp::infer_comm_b(reg({{1, 1, 1}, {3, 10, 512}, {13, 1, 1}, {14, 10, 250}, {24, 1, 1}, {25, 10, 150}, {35, 1, 1}, {36, 1, 1}, {37, 9, 512 - 32}}).data());
    CHECK(r60 && r60->bds == "6,0" && r60->hdg == 90 && r60->ias == 250 && r60->mach == 0.6 && r60->baro_rate == -1024, "BDS 6,0");
    const auto r20 = dsp::infer_comm_b(reg({{1, 8, 0x20}, {9, 6, 11}, {15, 6, 12}, {21, 6, 13}, {27, 6, 49}, {33, 6, 48}, {39, 6, 50}, {45, 6, 51}, {51, 6, 32}}).data());
    CHECK(r20 && r20->bds == "2,0" && r20->callsign == "KLM1023", "BDS 2,0");
    CHECK(!dsp::infer_comm_b(Bytes(7, 0).data()), "an empty register is not named");
}

/** The whole path: IQ in 16 KiB pieces (frames straddle them) through the receiver. */
std::vector<dsp::Aircraft> receive(const std::vector<int8_t>& iq, uint64_t* frames = nullptr) {
    sdr::Receiver rx;
    rx.set_demod(sdr::Demod::ADSB);
    rx.tune(1'090'000'000);
    CHECK(rx.status().rate == 2'000'000 && rx.status().center_hz == 1'090'000'000, "2 Msps centred on 1090 MHz");
    for (size_t off = 0; off < iq.size(); off += 16384) {
        rx.feed(iq.data() + off, std::min<size_t>(16384, iq.size() - off));
        rx.process_pending();
    }
    return rx.aircraft(frames);
}

void test_roundtrip() {
    const uint32_t klm = 0x4840d6, other = 0xabc123;
    const Bytes all_call = with_parity({0x5d, 0xab, 0xc1, 0x23}, 56);
    // DF17 type 28: emergency status with squawk 7700; type 19 subtype 2: supersonic, 4 kt steps
    const uint32_t em = id13_code("7700");
    const Bytes emergency = with_parity({0x8d, 0x40, 0x62, 0x1d, 0xe1, static_cast<uint8_t>(em >> 8), static_cast<uint8_t>(em)}, 112);
    std::vector<Bytes> air;
    for (int i = 0; i < 6; ++i)
        for (const Bytes& f : {hex(kIdent), hex(kOdd), hex(kEven), hex(kSpeed), emergency, all_call,
                               surveillance(4, ac13_code(37000), klm), surveillance(5, id13_code("4321"), klm),
                               surveillance(20, ac13_code(37000), klm, reg({{1, 1, 1}, {2, 12, 36000 / 16}, {27, 1, 1}, {28, 12, 2132}})),
                               surveillance(5, id13_code("1200"), other)})
            air.push_back(f);
    uint64_t frames = 0;
    const auto l = receive(ppm(air), &frames);
    CHECK(frames == air.size(), "%llu of %zu frames", static_cast<unsigned long long>(frames), air.size());
    CHECK(l.size() == 4, "%zu aircraft", l.size());
    const auto *a = find(l, klm), *b = find(l, 0x40621d), *c = find(l, 0x485020), *d = find(l, other);
    CHECK(a && b && c && d, "all four aircraft");
    if (!(a && b && c && d)) return;
    CHECK(a->flight == "KLM1023" && a->alt == 37000 && a->squawk == "4321" && a->sel_alt == 36000 && a->adsb, "the KLM flight");
    CHECK(b->alt == 38000 && b->squawk == "7700", "altitude and the emergency code");
    // either of the pair's two published solutions, by which frame was last
    CHECK(b->lat && b->lon && std::fabs(*b->lat - 52.2572) < 0.01 && std::fabs(*b->lon - 3.9194) < 0.03, "position %.4f %.4f", b->lat.value_or(0), b->lon.value_or(0));
    CHECK(c->gs == 159 && c->track == 182 && c->vr == -832, "velocity");
    CHECK(d->squawk == "1200" && !d->adsb, "heard through Mode S replies only");
}

void test_weak() {
    // 40 copies about 14 dB over the noise, 40 kHz off tune, sampled a quarter of a sample late
    std::vector<Bytes> air(40, hex(kIdent));
    uint64_t frames = 0;
    const auto l = receive(ppm(air, 40, 5, 40'000, 0.25, 5), &frames);
    CHECK(frames >= 20, "%llu of 40 weak frames", static_cast<unsigned long long>(frames));
    CHECK(l.size() == 1 && l[0].flight == "KLM1023", "%zu aircraft", l.size());
}

void test_single_frame() {
    CHECK(receive(ppm({hex(kIdent)})).empty(), "one frame alone does not make an aircraft");
}

void test_ages_out() {
    dsp::AdsbDecoder d;
    const auto iq = ppm({hex(kIdent), hex(kIdent), hex(kIdent)});
    d.push(iq.data(), iq.size() / 2, 1000);
    CHECK(d.aircraft(60'000).size() == 1, "kept for a minute");
    CHECK(d.aircraft(62'000).empty(), "then dropped");
    d.push(iq.data(), iq.size() / 2, 63'000);
    d.clear();
    CHECK(d.aircraft(63'000).empty() && d.frames() == 0, "clear forgets everything");
    const auto reply = ppm({surveillance(5, id13_code("1200"), 0x4840d6)});
    d.push(reply.data(), reply.size() / 2, 63'100);
    CHECK(d.frames() == 0, "the addresses heard before the clear too");
}

/** A recording is not resampled: one made at the wrong rate for the mode says so. */
void test_recording_rate() {
    const char* path = "adsb_test.cs8";
    const auto iq = ppm({hex(kIdent)});
    FILE* f = std::fopen(path, "wb");
    CHECK(f && std::fwrite(iq.data(), 1, iq.size(), f) == iq.size(), "wrote the recording");
    if (f) std::fclose(f);
    setenv("MAYHEM_CZ_IQ", path, 1);
    setenv("MAYHEM_CZ_IQ_RATE", "2000000", 1);
    {
        sdr::Receiver rx;
        rx.set_demod(sdr::Demod::ADSB);
        CHECK(rx.connect() && rx.status().message.empty(), "2 Msps suits Flights");
        rx.set_demod(sdr::Demod::NFM);
        CHECK(!rx.status().message.empty(), "but not audio");
        rx.set_demod(sdr::Demod::ADSB);
        CHECK(rx.status().message.empty(), "and Flights again");
    }
    unsetenv("MAYHEM_CZ_IQ");
    unsetenv("MAYHEM_CZ_IQ_RATE");
    std::remove(path);
}

void test_noise() {
    for (double level : {6.0, 25.0, 60.0}) {
        std::mt19937 g(9);
        std::normal_distribution<double> n(0, level);
        std::vector<int8_t> iq(8'000'000);   // 2 s
        for (auto& v : iq) v = static_cast<int8_t>(std::max(-127.0, std::min(127.0, std::round(n(g)))));
        const auto l = receive(iq);
        CHECK(l.empty(), "noise of %.0f counts made %zu aircraft", level, l.size());
    }
}

} // namespace

void adsb_tests() {
    test_checks();
    test_codes();
    test_comm_b();
    test_roundtrip();
    test_weak();
    test_single_frame();
    test_ages_out();
    test_recording_rate();
    test_noise();
}
