// SPDX-License-Identifier: GPL-3.0-or-later
#include "dsp.h"

#include <algorithm>

namespace dsp {

std::vector<float> lowpass(size_t taps, float cutoff) {
    if (taps % 2 == 0) ++taps;   // odd length: a centre tap, linear phase
    std::vector<float> h(taps);
    const float m = static_cast<float>(taps - 1);
    double sum = 0;
    for (size_t i = 0; i < taps; ++i) {
        const float n = static_cast<float>(i) - m / 2;
        const float sinc = n == 0 ? 2 * cutoff : std::sin(2 * kPi * cutoff * n) / (kPi * n);
        const float w = 0.42f - 0.5f * std::cos(2 * kPi * i / m) + 0.08f * std::cos(4 * kPi * i / m);
        h[i] = sinc * w;
        sum += h[i];
    }
    for (auto& v : h) v = static_cast<float>(v / sum);
    return h;
}

void Nco::set(double offset_hz, double rate) {
    const double w = -2.0 * 3.14159265358979323846 * offset_hz / rate;
    step_ = cf(static_cast<float>(std::cos(w)), static_cast<float>(std::sin(w)));
    rot_ = cf(1, 0);
    renorm_ = 0;
}

void Nco::mix(cf* x, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        x[i] *= rot_;
        rot_ *= step_;
    }
    // keep |rot| at 1: float rounding would otherwise grow or shrink it over millions of steps
    renorm_ += n;
    if (renorm_ > 4096) { rot_ /= std::abs(rot_); renorm_ = 0; }
}

Decimator::Decimator(int factor, size_t taps, float cutoff)
    : factor_(factor), h_(lowpass(taps, cutoff)), hist_(h_.size() - 1, cf(0, 0)) {}

void Decimator::run(const cf* in, size_t n, std::vector<cf>& out) {
    const size_t L = h_.size();
    hist_.insert(hist_.end(), in, in + n);
    size_t k = static_cast<size_t>(phase_);
    for (; k + L <= hist_.size(); k += static_cast<size_t>(factor_)) {
        float re = 0, im = 0;
        const cf* x = hist_.data() + k;
        for (size_t j = 0; j < L; ++j) { re += h_[j] * x[j].real(); im += h_[j] * x[j].imag(); }
        out.emplace_back(re, im);
    }
    const size_t keep_from = hist_.size() - (L - 1);
    phase_ = static_cast<int>(k - keep_from);
    hist_.erase(hist_.begin(), hist_.begin() + static_cast<std::ptrdiff_t>(keep_from));
}

RealDecimator::RealDecimator(int factor, size_t taps, float cutoff)
    : factor_(factor), h_(lowpass(taps, cutoff)), hist_(h_.size() - 1, 0.0f) {}

void RealDecimator::run(const float* in, size_t n, std::vector<float>& out) {
    const size_t L = h_.size();
    hist_.insert(hist_.end(), in, in + n);
    size_t k = static_cast<size_t>(phase_);
    for (; k + L <= hist_.size(); k += static_cast<size_t>(factor_)) {
        float acc = 0;
        const float* x = hist_.data() + k;
        for (size_t j = 0; j < L; ++j) acc += h_[j] * x[j];
        out.push_back(acc);
    }
    const size_t keep_from = hist_.size() - (L - 1);
    phase_ = static_cast<int>(k - keep_from);
    hist_.erase(hist_.begin(), hist_.begin() + static_cast<std::ptrdiff_t>(keep_from));
}

void FmDemod::run(const cf* in, size_t n, std::vector<float>& out) {
    for (size_t i = 0; i < n; ++i) {
        const cf d = in[i] * std::conj(last_);
        out.push_back(std::atan2(d.imag(), d.real()));
        last_ = in[i];
    }
}

DiscFilter::DiscFilter(float cutoff_hz, float rate, float dc_hz) : dca_(std::exp(-2 * kPi * dc_hz / rate)) {
    const float qs[2] = {0.5412f, 1.3066f};
    for (int i = 0; i < 2; ++i) {
        const float w0 = 2 * kPi * std::min(0.45f * rate, cutoff_hz) / rate;
        const float alpha = std::sin(w0) / (2 * qs[i]), c = std::cos(w0), a0 = 1 + alpha;
        bq_[i] = {(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - alpha) / a0, 0, 0};
    }
}

float DiscFilter::push(float x) {
    const float y = x - dcx_ + dca_ * dcy_;
    dcx_ = x; dcy_ = y;
    float v = y;
    for (auto& s : bq_) {
        const float o = s.b0 * v + s.z1;
        s.z1 = s.b1 * v - s.a1 * o + s.z2;
        s.z2 = s.b2 * v - s.a2 * o;
        v = o;
    }
    return v;
}

int BitSync::push(double x) {
    const bool pos = x > 0;
    if (!first_ && pos != last_pos_) {
        const double err = phase_ < 0.5 ? phase_ : phase_ - 1;
        phase_ -= err * gain_;
    }
    first_ = false;
    last_pos_ = pos;
    acc_ += x;
    phase_ += inc_;
    if (phase_ >= 1) {
        phase_ -= 1;
        const int bit = acc_ > 0 ? 1 : 0;
        acc_ = 0;
        return bit;
    }
    return -1;
}

void iq8_to_cf(const int8_t* iq, size_t pairs, cf* out) {
    constexpr float s = 1.0f / 128.0f;
    for (size_t i = 0; i < pairs; ++i) out[i] = cf(iq[2 * i] * s, iq[2 * i + 1] * s);
}

} // namespace dsp
