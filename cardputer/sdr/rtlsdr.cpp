// SPDX-License-Identifier: GPL-3.0-or-later
// RTL-SDR through librtlsdr (GPL-2.0-or-later), loaded at run time. Its unsigned samples are turned into the signed
// IQ every decoder here expects.
#include "radio.h"

#include <dlfcn.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <thread>
#include <type_traits>
#include <vector>

namespace sdr {
namespace {

struct rtlsdr_dev;
using rtl_cb = void (*)(unsigned char*, uint32_t, void*);

struct RtlLib {
    void* so = nullptr;
    uint32_t (*count)() = nullptr;
    int (*open)(rtlsdr_dev**, uint32_t) = nullptr;
    int (*close)(rtlsdr_dev*) = nullptr;
    int (*set_freq)(rtlsdr_dev*, uint32_t) = nullptr;
    int (*set_rate)(rtlsdr_dev*, uint32_t) = nullptr;
    int (*gain_mode)(rtlsdr_dev*, int) = nullptr;
    int (*set_gain)(rtlsdr_dev*, int) = nullptr;
    int (*get_gains)(rtlsdr_dev*, int*) = nullptr;
    int (*agc)(rtlsdr_dev*, int) = nullptr;
    int (*reset)(rtlsdr_dev*) = nullptr;
    int (*read_async)(rtlsdr_dev*, rtl_cb, void*, uint32_t, uint32_t) = nullptr;
    int (*cancel)(rtlsdr_dev*) = nullptr;

    bool load(std::string& why) {
        if (so) return true;
        for (const char* name : {"librtlsdr.so.2", "librtlsdr.so.0", "librtlsdr.so"}) {
            so = dlopen(name, RTLD_NOW | RTLD_LOCAL);
            if (so) break;
        }
        if (!so) { why = "librtlsdr not installed (apt install librtlsdr2)"; return false; }
        bool ok = true;
        auto sym = [&](auto& fn, const char* n) { fn = reinterpret_cast<std::remove_reference_t<decltype(fn)>>(dlsym(so, n)); ok = ok && fn; };
        sym(count, "rtlsdr_get_device_count"); sym(open, "rtlsdr_open"); sym(close, "rtlsdr_close");
        sym(set_freq, "rtlsdr_set_center_freq"); sym(set_rate, "rtlsdr_set_sample_rate");
        sym(gain_mode, "rtlsdr_set_tuner_gain_mode"); sym(set_gain, "rtlsdr_set_tuner_gain");
        sym(get_gains, "rtlsdr_get_tuner_gains"); sym(agc, "rtlsdr_set_agc_mode"); sym(reset, "rtlsdr_reset_buffer");
        sym(read_async, "rtlsdr_read_async"); sym(cancel, "rtlsdr_cancel_async");
        if (!ok) { why = "librtlsdr is missing functions this app needs"; dlclose(so); so = nullptr; return false; }
        return true;
    }
};

RtlLib& lib() { static RtlLib l; return l; }

class RtlSdr final : public Radio {
public:
    explicit RtlSdr(rtlsdr_dev* dev) : dev_(dev) {
        int n = lib().get_gains(dev_, nullptr);
        if (n > 0) { gains_.resize(static_cast<size_t>(n)); lib().get_gains(dev_, gains_.data()); }
    }
    ~RtlSdr() override { stop(); lib().close(dev_); }

    RadioKind kind() const override { return RadioKind::RtlSdr; }
    const char* label() const override { return "RTL-SDR"; }
    RadioLimits limits() const override { return {24'000'000, 1'766'000'000, 2'400'000}; }

    bool start(uint64_t freq_hz, uint32_t rate, IqCallback cb, std::string& err) override {
        stop();
        cb_ = std::move(cb);
        auto& L = lib();
        if (L.set_rate(dev_, rate) != 0) { err = "RTL-SDR refused the sample rate"; return false; }
        if (freq_hz > 0xFFFFFFFFULL || L.set_freq(dev_, static_cast<uint32_t>(freq_hz)) != 0) { err = "RTL-SDR cannot tune there"; return false; }
        apply_gain();
        L.reset(dev_);
        running_ = true;
        done_ = false;
        thread_ = std::thread([this] { lib().read_async(dev_, &RtlSdr::rx, this, 12, 64 * 1024); done_ = true; });
        return true;
    }
    void stop() override {
        if (!running_) return;
        running_ = false;
        // a cancel that comes before read_async has begun is ignored by the library, so ask until the thread is done
        while (!done_) { lib().cancel(dev_); std::this_thread::sleep_for(std::chrono::milliseconds(5)); }
        if (thread_.joinable()) thread_.join();
    }
    bool set_freq(uint64_t hz) override { return hz <= 0xFFFFFFFFULL && lib().set_freq(dev_, static_cast<uint32_t>(hz)) == 0; }
    void set_gain(int lna_db, int vga_db, bool) override {
        want_db_ = lna_db + vga_db / 2;   // the HackRF's two stages, folded into the one tuner gain
        if (running_) apply_gain();
    }

private:
    void apply_gain() {
        auto& L = lib();
        L.agc(dev_, 0);
        L.gain_mode(dev_, 1);
        if (gains_.empty()) return;
        // the closest step the tuner offers, in tenths of a dB
        int want = want_db_ * 10, best = gains_.front();
        for (int g : gains_) if (std::abs(g - want) < std::abs(best - want)) best = g;
        L.set_gain(dev_, best);
    }
    static void rx(unsigned char* buf, uint32_t len, void* ctx) {
        auto* self = static_cast<RtlSdr*>(ctx);
        if (!self->running_ || !self->cb_) return;
        self->conv_.resize(len);
        for (uint32_t i = 0; i < len; ++i) self->conv_[i] = static_cast<int8_t>(static_cast<int>(buf[i]) - 128);
        self->cb_(self->conv_.data(), len & ~uint32_t(1));
    }

    rtlsdr_dev* dev_;
    IqCallback cb_;
    std::atomic<bool> running_{false}, done_{true};
    std::thread thread_;
    std::vector<int> gains_;
    std::vector<int8_t> conv_;
    int want_db_ = 40;
};

} // namespace

std::unique_ptr<Radio> open_rtlsdr(std::string& why) {
    auto& L = lib();
    if (!L.load(why)) return nullptr;
    if (L.count() == 0) { why = "no RTL-SDR found"; return nullptr; }
    rtlsdr_dev* dev = nullptr;
    if (L.open(&dev, 0) != 0 || !dev) { why = "RTL-SDR found but would not open (in use, or USB permissions?)"; return nullptr; }
    return std::make_unique<RtlSdr>(dev);
}

} // namespace sdr
