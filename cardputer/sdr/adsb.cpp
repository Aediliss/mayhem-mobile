// SPDX-License-Identifier: GPL-3.0-or-later
#include "adsb.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

namespace dsp {
namespace {

constexpr size_t kPreamble = 16, kLongBits = 112, kShortBits = 56;   // the preamble in samples: 8 us
constexpr size_t kFull = kPreamble + kLongBits * 2;

const double kNl[] = {14.82817437, 18.18626357, 21.02939493, 23.54504487, 25.82924707, 27.93898710, 29.91135686, 31.77209708,
    33.53993436, 35.22899598, 36.85025108, 38.41241892, 39.92256684, 41.38651832, 42.80914012, 44.19454951, 45.54626723,
    46.86733252, 48.16039128, 49.42776439, 50.67150166, 51.89342469, 53.09516153, 54.27817472, 55.44378444, 56.59318756,
    57.72747354, 58.84763776, 59.95459277, 61.04917774, 62.13216659, 63.20427479, 64.26616523, 65.31845310, 66.36171008,
    67.39646774, 68.42322022, 69.44242631, 70.45451075, 71.45986473, 72.45884545, 73.45177442, 74.43893416, 75.42056257,
    76.39684391, 77.36789461, 78.33374083, 79.29428225, 80.24923213, 81.19801349, 82.13956981, 83.07199445, 83.99173563,
    84.89166191, 85.75541621, 86.53536998, 87.0};

/** Longitude zones at a latitude (59 at the equator, 1 at the poles). */
int nl(double lat) {
    lat = std::fabs(lat);
    if (lat < 10.47047130) return 59;
    int n = 58;
    for (double edge : kNl) { if (lat < edge) return n; --n; }
    return 1;
}
double mod(double a, double b) { const double r = std::fmod(a, b); return r < 0 ? r + b : r; }

} // namespace

AdsbDecoder::AdsbDecoder() : mag_lut_(129 * 129) {
    for (int i = 0; i <= 128; ++i) for (int q = 0; q <= 128; ++q)
        mag_lut_[static_cast<size_t>(i * 129 + q)] = static_cast<int32_t>(std::lround(std::sqrt(i * i + q * q) * 360));
}

void AdsbDecoder::reset() { m_.clear(); cpr_.clear(); }

void AdsbDecoder::clear() {
    reset();
    planes_.clear();
    heard_.clear();
    modes_.clear();
    frames_ = 0;
}

void AdsbDecoder::push(const int8_t* iq, size_t pairs, int64_t now_ms) {
    // m_ still holds the last kFull magnitudes, so a frame across two blocks is read whole
    const size_t held = m_.size();
    m_.resize(held + pairs);
    for (size_t i = 0; i < pairs; ++i)
        m_[held + i] = mag_lut_[static_cast<size_t>(std::abs(static_cast<int>(iq[2 * i])) * 129 + std::abs(static_cast<int>(iq[2 * i + 1])))];
    if (m_.size() <= kFull) return;

    const size_t limit = m_.size() - kFull;
    size_t j = 0;
    while (j < limit) {
        // the preamble: pulses at 0, 1, 3.5 and 4.5 us, quiet between and after
        const int32_t* m = m_.data() + j;
        if (!(m[0] > m[1] && m[1] < m[2] && m[2] > m[3] && m[3] < m[0] && m[4] < m[0] && m[5] < m[0] && m[6] < m[0] &&
              m[7] > m[8] && m[8] < m[9] && m[9] > m[6])) { ++j; continue; }
        const int32_t high = (m[0] + m[2] + m[7] + m[9]) / 6;
        if (m[4] >= high || m[5] >= high || m[11] >= high || m[12] >= high || m[13] >= high || m[14] >= high) { ++j; continue; }

        // each bit is a pulse in the first or the second half of its microsecond
        uint8_t msg[14] = {};
        size_t undecided = kLongBits;   // the first bit whose halves are equal
        int bit = 0;
        for (size_t i = 0; i < kLongBits; ++i) {
            const int32_t a = m[kPreamble + 2 * i], b = m[kPreamble + 2 * i + 1];
            if (i == 0 || std::abs(a - b) >= 256) {   // less than one count apart: the bit before is repeated
                if (a == b) undecided = std::min(undecided, i);
                bit = a > b;
            }
            msg[i >> 3] = static_cast<uint8_t>(msg[i >> 3] | bit << (7 - (i & 7)));
        }
        const size_t nbits = (msg[0] >> 3) >= 16 ? kLongBits : kShortBits;
        if (undecided < nbits) { ++j; continue; }
        const auto f = modes_.frame(msg, now_ms);
        if (!f) { ++j; continue; }
        ++frames_;
        if (f->df == 17 || f->df == 18) squitter(*f, now_ms);
        else reply(*f, now_ms);
        j += kPreamble + nbits * 2;
    }
    m_.erase(m_.begin(), m_.end() - static_cast<std::ptrdiff_t>(kFull));
}

Aircraft& AdsbDecoder::plane(uint32_t icao, int64_t now_ms) {
    auto& a = planes_[icao];
    if (!a.first_ms) { a.icao = icao; a.first_ms = now_ms; }
    a.seen_ms = now_ms;
    return a;
}

void AdsbDecoder::squitter(const ModeSFrame& f, int64_t now_ms) {
    if (heard_.size() > 4096) heard_.clear();
    if (++heard_[f.icao] < 2) return;   // one noise frame that happens to pass its CRC must not make an aircraft
    Aircraft& a = plane(f.icao, now_ms);
    a.adsb = true;
    const uint8_t* b = f.bytes.data();
    const int tc = b[4] >> 3, sub = b[4] & 7;
    if (tc >= 1 && tc <= 4) {
        static const char* kChars = "?ABCDEFGHIJKLMNOPQRSTUVWXYZ????? ???????????????0123456789??????";
        uint64_t v = 0;
        for (int i = 5; i < 11; ++i) v = v << 8 | b[i];
        std::string cs;
        for (int i = 7; i >= 0; --i) { const char c = kChars[v >> (6 * i) & 63]; if (c != '?') cs += c; }
        cs.erase(0, cs.find_first_not_of(' '));
        cs.erase(cs.find_last_not_of(' ') + 1);
        if (!cs.empty()) a.flight = cs;
    } else if ((tc >= 9 && tc <= 18) || (tc >= 20 && tc <= 22)) {
        if (b[5] & 1) a.alt = ((b[5] >> 1) << 4 | b[6] >> 4) * 25 - 1000;
        const int odd = b[6] >> 2 & 1;
        Cpr& c = cpr_[f.icao];
        c.lat[odd] = ((b[6] & 3) << 15 | b[7] << 7 | b[8] >> 1) / 131072.0;
        c.lon[odd] = ((b[8] & 1) << 16 | b[9] << 8 | b[10]) / 131072.0;
        c.t[odd] = now_ms;
        c.have[odd] = true;
        if (!c.have[0] || !c.have[1] || std::llabs(c.t[0] - c.t[1]) > 10'000) return;
        // an even and an odd frame within 10 s give the position without knowing where the receiver is
        const double z = std::floor(59 * c.lat[0] - 60 * c.lat[1] + 0.5);
        double lat[2] = {360.0 / 60 * (mod(z, 60) + c.lat[0]), 360.0 / 59 * (mod(z, 59) + c.lat[1])};
        for (double& l : lat) { if (l >= 270) l -= 360; if (l < -90 || l > 90) return; }
        const int zones = nl(lat[0]);
        if (zones != nl(lat[1])) return;   // the pair straddles a zone boundary
        const int n = std::max(1, zones - odd);
        const double mm = std::floor(c.lon[0] * (zones - 1) - c.lon[1] * zones + 0.5);
        double lon = 360.0 / n * (mod(mm, n) + c.lon[odd]);
        if (lon > 180) lon -= 360;
        a.lat = lat[odd];
        a.lon = lon;
    } else if (tc == 19 && (sub == 1 || sub == 2)) {
        const int step = sub == 2 ? 4 : 1;   // subtype 2 is supersonic, in 4 kt steps
        const int ew = (b[5] & 3) << 8 | b[6], ns = (b[7] & 0x7f) << 3 | b[8] >> 5;
        const int vr = (b[8] & 7) << 6 | b[9] >> 2;
        if (ew && ns) {
            const double x = (ew - 1) * step * (b[5] & 4 ? -1 : 1), y = (ns - 1) * step * (b[7] & 0x80 ? -1 : 1);
            a.gs = static_cast<int>(std::lround(std::sqrt(x * x + y * y)));
            double t = std::atan2(x, y) * 180 / 3.14159265358979323846;
            if (t < 0) t += 360;
            a.track = static_cast<int>(t);
        }
        if (vr) a.vr = (vr - 1) * 64 * (b[8] & 8 ? -1 : 1);
    } else if (tc == 28 && sub == 1) {
        const uint32_t id = (b[5] << 8 | b[6]) & 0x1fff;   // emergency / priority status carries the squawk too
        if (id) a.squawk = modes_squawk(id);
    }
}

void AdsbDecoder::reply(const ModeSFrame& f, int64_t now_ms) {
    if (f.df == 11 && ++heard_[f.icao] < 2 && !planes_.count(f.icao)) return;
    Aircraft& a = plane(f.icao, now_ms);
    if (f.alt) a.alt = f.alt;
    if (!f.squawk.empty()) a.squawk = f.squawk;
    if (f.ground) a.ground = f.ground;
    if (!f.comm_b) return;
    const CommB& c = *f.comm_b;
    if (!c.callsign.empty()) a.flight = c.callsign;
    if (c.sel_alt) a.sel_alt = c.sel_alt;
    if (c.qnh) a.qnh = c.qnh;
    if (c.roll) a.roll = c.roll;
    if (c.tas) a.tas = c.tas;
    if (c.hdg) a.hdg = c.hdg;
    if (c.ias) a.ias = c.ias;
    if (c.mach) a.mach = c.mach;
    if (c.baro_rate) a.baro_rate = c.baro_rate;
    if (a.adsb) return;   // with no ADS-B from it, Comm-B's track and ground speed stand in
    if (c.true_track) a.track = static_cast<int>(std::lround(*c.true_track)) % 360;
    if (c.gs) a.gs = c.gs;
}

std::vector<Aircraft> AdsbDecoder::aircraft(int64_t now_ms) {
    for (auto it = planes_.begin(); it != planes_.end();) {
        if (now_ms - it->second.seen_ms > kKeepMs) { cpr_.erase(it->first); it = planes_.erase(it); }
        else ++it;
    }
    std::vector<Aircraft> l;
    for (const auto& p : planes_) l.push_back(p.second);
    std::sort(l.begin(), l.end(), [](const Aircraft& x, const Aircraft& y) { return x.first_ms != y.first_ms ? x.first_ms < y.first_ms : x.icao < y.icao; });
    return l;
}

} // namespace dsp
