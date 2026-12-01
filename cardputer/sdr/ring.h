// SPDX-License-Identifier: GPL-3.0-or-later
// Single-producer single-consumer ring: the radio thread writes IQ, the DSP thread reads it; the DSP thread writes
// audio, the sound card's thread reads it. Lock-free; a full ring drops what does not fit (the newest).
#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <vector>

namespace sdr {

template <typename T>
class Ring {
public:
    explicit Ring(size_t capacity) : buf_(capacity + 1) {}
    /** Returns how many were written. */
    size_t write(const T* x, size_t n) {
        const size_t h = head_.load(std::memory_order_relaxed), t = tail_.load(std::memory_order_acquire);
        const size_t cap = buf_.size(), free_ = (t + cap - h - 1) % cap;
        n = std::min(n, free_);
        for (size_t i = 0; i < n; ++i) buf_[(h + i) % cap] = x[i];
        head_.store((h + n) % cap, std::memory_order_release);
        return n;
    }
    size_t read(T* out, size_t n) {
        const size_t t = tail_.load(std::memory_order_relaxed), h = head_.load(std::memory_order_acquire);
        const size_t cap = buf_.size(), avail = (h + cap - t) % cap;
        n = std::min(n, avail);
        for (size_t i = 0; i < n; ++i) out[i] = buf_[(t + i) % cap];
        tail_.store((t + n) % cap, std::memory_order_release);
        return n;
    }
    size_t size() const {
        const size_t cap = buf_.size();
        return (head_.load(std::memory_order_acquire) + cap - tail_.load(std::memory_order_acquire)) % cap;
    }
    /** Consumer side only. */
    void clear() { tail_.store(head_.load(std::memory_order_acquire), std::memory_order_release); }
private:
    std::vector<T> buf_;
    std::atomic<size_t> head_{0}, tail_{0};
};

} // namespace sdr
