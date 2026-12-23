// SPDX-License-Identifier: GPL-3.0-or-later
// Mode S frames: a port of web/src/dsp/modes.ts. Every downlink format is checked and read:
//
//  - DF17/18 (ADS-B): CRC; one wrong bit is repaired, two only for an aircraft already heard.
//  - DF11 (all-call reply): the parity carries the interrogator's code in its low 7 bits.
//  - DF0, 4, 5, 16, 20, 21 (surveillance and Comm-B replies): the parity is the CRC XOR the aircraft's address, so a
//    frame is taken only when that address has already been heard.
//
// Layouts from ICAO Annex 10 Vol IV and Doc 9871; the Comm-B register inference follows pyModeS (Junzi Sun, GPL-3.0).
#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace dsp {

/** 0 for a clean frame of `nbits` (56 or 112); the address for an address / parity frame. */
uint32_t modes_syndrome(const uint8_t* b, int nbits);
/** AC13 altitude code to feet (25 ft steps, or Gillham 100 ft). */
std::optional<int> modes_ac13(uint32_t v);
/** ID13 identity code to the squawk's four octal digits. */
std::string modes_squawk(uint32_t v);
/** "HIJACK", "RADIO FAILURE", "EMERGENCY", or "" for every other code. */
const char* squawk_meaning(const std::string& squawk);

/** A 56-bit Comm-B register, where its bits fit exactly one of BDS 1,0 / 2,0 / 4,0 / 5,0 / 6,0. */
struct CommB {
    std::string bds;
    std::string callsign;                               // 2,0
    std::optional<int> sel_alt;                         // 4,0: ft set on the autopilot panel
    std::optional<double> qnh;                          // 4,0: hPa
    std::optional<double> roll, true_track;             // 5,0: degrees
    std::optional<int> gs, tas;                         // 5,0: kt
    std::optional<double> hdg, mach;                    // 6,0
    std::optional<int> ias, baro_rate;                  // 6,0: kt, ft/min
};
std::optional<CommB> infer_comm_b(const uint8_t* reg7);

struct ModeSFrame {
    int df = 0;
    uint32_t icao = 0;
    std::vector<uint8_t> bytes;                         // 7 or 14, with any repaired bits
    std::optional<int> alt;
    std::string squawk;
    std::optional<bool> ground;
    std::optional<CommB> comm_b;
};

/** Checks and reads frames, remembering the addresses heard so far. */
class ModeS {
public:
    ModeS();
    /** `raw` holds 14 bytes (the last 7 are ignored for a short frame). */
    std::optional<ModeSFrame> frame(const uint8_t* raw, int64_t now_ms);
    void clear() { known_.clear(); }
private:
    bool known(uint32_t icao, int64_t now_ms);
    struct Fix { int a, b; };                           // the bits to flip; b is -1 for a single one
    std::unordered_map<uint32_t, Fix> fix112_1_, fix112_2_, fix56_1_;
    std::unordered_map<uint32_t, int64_t> known_;
};

} // namespace dsp
