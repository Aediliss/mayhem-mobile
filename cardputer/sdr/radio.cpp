// SPDX-License-Identifier: GPL-3.0-or-later
// Picking a radio, and a recording played as if it were one.
#include "radio.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <thread>
#include <vector>

namespace sdr {

const char* kind_name(RadioKind k) {
    switch (k) {
        case RadioKind::HackRF: return "HackRF";
        case RadioKind::RtlSdr: return "RTL-SDR";
        case RadioKind::File: return "recording";
    }
    return "?";
}

std::unique_ptr<Radio> open_first_radio(std::string& why) {
    std::string a, b;
    if (auto r = open_hackrf(a)) return r;
    if (auto r = open_rtlsdr(b)) return r;
    why = a + "; " + b;
    return nullptr;
}

namespace {

class FileRadio final : public Radio {
public:
    FileRadio(std::vector<int8_t> data, uint32_t rate, uint64_t center) : data_(std::move(data)), rate_(rate), center_(center) {}
    ~FileRadio() override { stop(); }

    RadioKind kind() const override { return RadioKind::File; }
    const char* label() const override { return "Recording"; }
    RadioLimits limits() const override { return {center_ - rate_ / 2, center_ + rate_ / 2, rate_}; }

    bool start(uint64_t, uint32_t, IqCallback cb, std::string&) override {
        stop();
        cb_ = std::move(cb);
        running_ = true;
        thread_ = std::thread([this] { play(); });
        return true;
    }
    void stop() override {
        running_ = false;
        if (thread_.joinable()) thread_.join();
    }
    bool set_freq(uint64_t) override { return true; }
    void set_gain(int, int, bool) override {}

private:
    // 10 ms blocks at the recorded rate, paced against the clock so the app sees real time
    void play() {
        const size_t block = std::max<size_t>(2, rate_ / 100 * 2);
        size_t pos = 0;
        auto next = std::chrono::steady_clock::now();
        while (running_) {
            size_t n = std::min(block, data_.size() - pos);
            cb_(data_.data() + pos, n & ~size_t(1));
            pos += n;
            if (pos >= data_.size()) pos = 0;
            next += std::chrono::milliseconds(10);
            std::this_thread::sleep_until(next);
        }
    }

    std::vector<int8_t> data_;
    uint32_t rate_;
    uint64_t center_;
    IqCallback cb_;
    std::atomic<bool> running_{false};
    std::thread thread_;
};

} // namespace

std::unique_ptr<Radio> open_file_radio(const std::string& path, uint32_t rate, uint64_t center_hz, std::string& why) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) { why = "cannot open " + path; return nullptr; }
    std::vector<int8_t> data;
    int8_t buf[65536];
    size_t n;
    while ((n = std::fread(buf, 1, sizeof buf, f)) > 0) data.insert(data.end(), buf, buf + n);
    std::fclose(f);
    if (data.size() < 4) { why = path + " is empty"; return nullptr; }
    const bool unsigned_iq = path.size() > 4 && path.compare(path.size() - 4, 4, ".cu8") == 0;
    if (unsigned_iq) for (auto& v : data) v = static_cast<int8_t>(static_cast<uint8_t>(v) - 128);
    return std::make_unique<FileRadio>(std::move(data), rate, center_hz);
}

} // namespace sdr
