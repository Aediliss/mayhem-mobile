// SPDX-License-Identifier: GPL-3.0-or-later
// HackRF through libhackrf (GPL-2.0-or-later), loaded at run time. The structs and calls below are copied from
// hackrf.h as published since 2013; the device and its library keep that ABI.
#include "radio.h"

#include <dlfcn.h>

#include <atomic>
#include <mutex>

namespace sdr {
namespace {

struct hackrf_device;
struct hackrf_transfer {
    hackrf_device* device;
    uint8_t* buffer;
    int buffer_length;
    int valid_length;
    void* rx_ctx;
    void* tx_ctx;
};
using hackrf_cb = int (*)(hackrf_transfer*);

struct HackrfLib {
    void* so = nullptr;
    int (*init)() = nullptr;
    int (*exit)() = nullptr;
    int (*open)(hackrf_device**) = nullptr;
    int (*close)(hackrf_device*) = nullptr;
    int (*start_rx)(hackrf_device*, hackrf_cb, void*) = nullptr;
    int (*stop_rx)(hackrf_device*) = nullptr;
    int (*set_freq)(hackrf_device*, uint64_t) = nullptr;
    int (*set_sample_rate)(hackrf_device*, double) = nullptr;
    uint32_t (*compute_bw)(uint32_t) = nullptr;
    int (*set_bw)(hackrf_device*, uint32_t) = nullptr;
    int (*set_lna)(hackrf_device*, uint32_t) = nullptr;
    int (*set_vga)(hackrf_device*, uint32_t) = nullptr;
    int (*set_amp)(hackrf_device*, uint8_t) = nullptr;

    bool load(std::string& why) {
        if (so) return true;
        for (const char* name : {"libhackrf.so.0", "libhackrf.so"}) {
            so = dlopen(name, RTLD_NOW | RTLD_LOCAL);
            if (so) break;
        }
        if (!so) { why = "libhackrf not installed (apt install libhackrf0)"; return false; }
        bool ok = true;
        auto sym = [&](auto& fn, const char* n) { fn = reinterpret_cast<std::remove_reference_t<decltype(fn)>>(dlsym(so, n)); ok = ok && fn; };
        sym(init, "hackrf_init"); sym(exit, "hackrf_exit"); sym(open, "hackrf_open"); sym(close, "hackrf_close");
        sym(start_rx, "hackrf_start_rx"); sym(stop_rx, "hackrf_stop_rx"); sym(set_freq, "hackrf_set_freq");
        sym(set_sample_rate, "hackrf_set_sample_rate"); sym(compute_bw, "hackrf_compute_baseband_filter_bw");
        sym(set_bw, "hackrf_set_baseband_filter_bandwidth"); sym(set_lna, "hackrf_set_lna_gain");
        sym(set_vga, "hackrf_set_vga_gain"); sym(set_amp, "hackrf_set_amp_enable");
        if (!ok) { why = "libhackrf is missing functions this app needs"; dlclose(so); so = nullptr; return false; }
        return true;
    }
};

HackrfLib& lib() { static HackrfLib l; return l; }

class HackRF final : public Radio {
public:
    explicit HackRF(hackrf_device* dev) : dev_(dev) {}
    ~HackRF() override { stop(); lib().close(dev_); lib().exit(); }

    RadioKind kind() const override { return RadioKind::HackRF; }
    const char* label() const override { return "HackRF"; }
    RadioLimits limits() const override { return {1'000'000, 6'000'000'000ULL, 20'000'000}; }

    bool start(uint64_t freq_hz, uint32_t rate, IqCallback cb, std::string& err) override {
        stop();
        cb_ = std::move(cb);
        auto& L = lib();
        if (L.set_sample_rate(dev_, rate) != 0) { err = "HackRF refused the sample rate"; return false; }
        L.set_bw(dev_, L.compute_bw(static_cast<uint32_t>(rate * 0.75)));
        if (L.set_freq(dev_, freq_hz) != 0) { err = "HackRF refused the frequency"; return false; }
        apply_gain();
        if (L.start_rx(dev_, &HackRF::rx, this) != 0) { err = "HackRF would not start receiving"; return false; }
        running_ = true;
        return true;
    }
    void stop() override {
        if (!running_) return;
        lib().stop_rx(dev_);
        running_ = false;
    }
    bool set_freq(uint64_t hz) override { return lib().set_freq(dev_, hz) == 0; }
    void set_gain(int lna_db, int vga_db, bool amp) override {
        lna_ = lna_db; vga_ = vga_db; amp_ = amp;
        if (running_) apply_gain();
    }

private:
    void apply_gain() {
        auto& L = lib();
        L.set_lna(dev_, static_cast<uint32_t>(std::max(0, std::min(40, lna_)) / 8 * 8));
        L.set_vga(dev_, static_cast<uint32_t>(std::max(0, std::min(62, vga_)) / 2 * 2));
        L.set_amp(dev_, amp_ ? 1 : 0);
    }
    static int rx(hackrf_transfer* t) {
        auto* self = static_cast<HackRF*>(t->rx_ctx);
        if (self && self->cb_ && t->valid_length > 0)
            self->cb_(reinterpret_cast<const int8_t*>(t->buffer), static_cast<size_t>(t->valid_length) & ~size_t(1));
        return 0;
    }

    hackrf_device* dev_;
    IqCallback cb_;
    std::atomic<bool> running_{false};
    int lna_ = 32, vga_ = 24;
    bool amp_ = false;
};

} // namespace

std::unique_ptr<Radio> open_hackrf(std::string& why) {
    auto& L = lib();
    if (!L.load(why)) return nullptr;
    if (L.init() != 0) { why = "libhackrf would not initialise (USB permissions?)"; return nullptr; }
    hackrf_device* dev = nullptr;
    if (L.open(&dev) != 0 || !dev) {
        L.exit();
        why = "no HackRF found (a PortaPack must be in HackRF mode)";
        return nullptr;
    }
    return std::make_unique<HackRF>(dev);
}

} // namespace sdr
