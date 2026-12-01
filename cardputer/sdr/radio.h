// SPDX-License-Identifier: GPL-3.0-or-later
// Mayhem for CardputerZero: the radios. HackRF (One, Pro, a PortaPack in HackRF mode) and RTL-SDR are loaded at run
// time (dlopen), so the app starts and shows what it can without either library installed, and the build needs no
// headers for them. Every radio delivers signed 8-bit interleaved IQ, as the web app's drivers do.
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>

namespace sdr {

enum class RadioKind { HackRF, RtlSdr, File };

struct RadioLimits {
    uint64_t min_hz;
    uint64_t max_hz;
    uint32_t max_rate;
};

/** Signed 8-bit IQ, interleaved I,Q; `bytes` is even. Called on the radio's own thread. */
using IqCallback = std::function<void(const int8_t* iq, size_t bytes)>;

class Radio {
public:
    virtual ~Radio() = default;
    virtual RadioKind kind() const = 0;
    virtual const char* label() const = 0;
    virtual RadioLimits limits() const = 0;
    /** Start streaming at `freq_hz`, `rate` samples a second. False with `err` set when the radio refuses. */
    virtual bool start(uint64_t freq_hz, uint32_t rate, IqCallback cb, std::string& err) = 0;
    virtual void stop() = 0;
    virtual bool set_freq(uint64_t hz) = 0;
    /** HackRF: LNA 0-40 dB (8 dB steps), VGA 0-62 dB (2 dB steps), amp +14 dB. RTL-SDR: lna + vga as tuner gain. */
    virtual void set_gain(int lna_db, int vga_db, bool amp) = 0;
};

/** The first radio plugged in: a HackRF, else an RTL-SDR. Null when there is none; `why` says what was tried. */
std::unique_ptr<Radio> open_first_radio(std::string& why);
/** Opened only when that library and a device are there. */
std::unique_ptr<Radio> open_hackrf(std::string& why);
std::unique_ptr<Radio> open_rtlsdr(std::string& why);
/** A recording (.cs8 signed, .cu8 unsigned 8-bit IQ) played at its sample rate, looped: for the simulator and tests.
 *  `rate` is the rate it was recorded at; tuning only moves the label. */
std::unique_ptr<Radio> open_file_radio(const std::string& path, uint32_t rate, uint64_t center_hz, std::string& why);

const char* kind_name(RadioKind k);

} // namespace sdr
