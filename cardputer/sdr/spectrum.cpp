// SPDX-License-Identifier: GPL-3.0-or-later
#include "spectrum.h"

#include <algorithm>

namespace dsp {

void fft(cf* x, size_t n) {
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(x[i], x[j]);
    }
    for (size_t len = 2; len <= n; len <<= 1) {
        const float a = -2 * kPi / static_cast<float>(len);
        const cf wl(std::cos(a), std::sin(a));
        for (size_t i = 0; i < n; i += len) {
            cf w(1, 0);
            for (size_t k = 0; k < len / 2; ++k) {
                const cf u = x[i + k], v = x[i + k + len / 2] * w;
                x[i + k] = u + v;
                x[i + k + len / 2] = u - v;
                w *= wl;
            }
        }
    }
}

Spectrum::Spectrum(size_t fft_size, size_t columns)
    : n_(fft_size), columns_(columns), win_(fft_size), buf_(fft_size), acc_(fft_size, 0.0), row_(columns, -120.0f) {
    for (size_t i = 0; i < n_; ++i) win_[i] = 0.5f - 0.5f * std::cos(2 * kPi * i / (n_ - 1));
}

void Spectrum::set_rate(double rate, double rows_per_s) {
    // at 2 Msps a row every 40 ms is 80 000 samples: average 8 FFTs and skip the rest, so the cost stays fixed
    const double per_row = rate / rows_per_s;
    frames_per_row_ = 8;
    const double used = static_cast<double>(n_ * frames_per_row_);
    skip_ = per_row > used ? static_cast<size_t>((per_row - used) / frames_per_row_) : 0;
    fill_ = frames_ = 0; skip_left_ = 0;
    std::fill(acc_.begin(), acc_.end(), 0.0);
}

bool Spectrum::push(const cf* x, size_t n, size_t* consumed) {
    size_t i = 0;
    while (i < n) {
        if (skip_left_) { const size_t s = std::min(skip_left_, n - i); skip_left_ -= s; i += s; continue; }
        const size_t take = std::min(n_ - fill_, n - i);
        for (size_t k = 0; k < take; ++k) buf_[fill_ + k] = x[i + k] * win_[fill_ + k];
        fill_ += take; i += take;
        if (fill_ < n_) break;
        fill_ = 0;
        fft(buf_.data(), n_);
        for (size_t k = 0; k < n_; ++k) acc_[k] += std::norm(buf_[k]);
        skip_left_ = skip_;
        if (++frames_ >= frames_per_row_) {
            finish();
            if (consumed) *consumed = i;
            return true;
        }
    }
    if (consumed) *consumed = i;
    return false;
}

void Spectrum::finish() {
    // fftshift, then each column takes the strongest bin it covers, so a narrow carrier is never averaged away
    const double norm = 1.0 / (static_cast<double>(frames_) * n_ * n_ * 0.25);
    for (size_t c = 0; c < columns_; ++c) {
        const size_t b0 = c * n_ / columns_, b1 = std::max(b0 + 1, (c + 1) * n_ / columns_);
        double best = 0;
        for (size_t b = b0; b < b1; ++b) best = std::max(best, acc_[(b + n_ / 2) % n_]);
        row_[c] = static_cast<float>(10.0 * std::log10(best * norm + 1e-14));
    }
    std::fill(acc_.begin(), acc_.end(), 0.0);
    frames_ = 0;
}

} // namespace dsp
