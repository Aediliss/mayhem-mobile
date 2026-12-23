// SPDX-License-Identifier: GPL-3.0-or-later
// ADS-B / Mode S on 1090 MHz from raw IQ at 2 Msps: a port of web/src/dsp/adsb.ts (dump1090 lineage). Not ported: Mode
// A/C replies, the MLAT clock, and positions from a single frame (they need the receiver's own location).
#pragma once

#include "modes.h"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace dsp {

struct Aircraft {
    uint32_t icao = 0;
    std::string flight, squawk;
    std::optional<double> lat, lon;
    std::optional<int> alt, gs, track, vr;              // ft, kt, degrees, ft/min
    std::optional<bool> ground;
    // from Comm-B replies
    std::optional<int> sel_alt, ias, tas, baro_rate;
    std::optional<double> qnh, roll, hdg, mach;
    bool adsb = false;                                  // false: heard only through its Mode S replies
    int64_t first_ms = 0, seen_ms = 0;
};

class AdsbDecoder {
public:
    static constexpr uint32_t kRate = 2'000'000;
    static constexpr int64_t kKeepMs = 60'000;          // an aircraft not heard for this long is dropped

    AdsbDecoder();
    /** `iq` holds `pairs` signed 8-bit I,Q pairs at kRate; `now_ms` is any steady clock. */
    void push(const int8_t* iq, size_t pairs, int64_t now_ms);
    /** The samples that follow do not continue the ones before (a retune). */
    void reset();
    /** Forget every aircraft and the frame count. */
    void clear();
    /** Those heard in the last minute, the first heard first. */
    std::vector<Aircraft> aircraft(int64_t now_ms);
    uint64_t frames() const { return frames_; }

private:
    struct Cpr { double lat[2] = {}, lon[2] = {}; int64_t t[2] = {}; bool have[2] = {}; };
    void squitter(const ModeSFrame& f, int64_t now_ms);
    void reply(const ModeSFrame& f, int64_t now_ms);
    Aircraft& plane(uint32_t icao, int64_t now_ms);

    std::vector<int32_t> mag_lut_, m_;
    ModeS modes_;
    std::unordered_map<uint32_t, int> heard_;
    std::unordered_map<uint32_t, Cpr> cpr_;
    std::unordered_map<uint32_t, Aircraft> planes_;
    uint64_t frames_ = 0;
};

} // namespace dsp
