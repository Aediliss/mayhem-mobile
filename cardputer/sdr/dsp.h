// SPDX-License-Identifier: GPL-3.0-or-later
// Small DSP building blocks shared by the receivers. Float, no allocation in the sample loops.
#pragma once

#include <cmath>
#include <complex>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace dsp {

using cf = std::complex<float>;
constexpr float kPi = 3.14159265358979323846f;

/** Windowed-sinc (Blackman) low-pass taps, unity gain at DC. `cutoff` is a fraction of the sample rate (0..0.5). */
std::vector<float> lowpass(size_t taps, float cutoff);

/** Mixes a complex stream by -offset (moves `offset_hz` to 0 Hz). */
class Nco {
public:
    void set(double offset_hz, double rate);
    void mix(cf* x, size_t n);
private:
    cf rot_{1, 0}, step_{1, 0};
    size_t renorm_ = 0;
};

/** Complex FIR low-pass and decimate by an integer; computes only the outputs it keeps. */
class Decimator {
public:
    Decimator() = default;
    Decimator(int factor, size_t taps, float cutoff);
    /** Appends the outputs for `n` inputs to `out`. */
    void run(const cf* in, size_t n, std::vector<cf>& out);
    int factor() const { return factor_; }
private:
    int factor_ = 1;
    std::vector<float> h_;
    std::vector<cf> hist_;   // the last taps-1 inputs, then the new block
    int phase_ = 0;
};

/** Real FIR low-pass and decimate. */
class RealDecimator {
public:
    RealDecimator() = default;
    RealDecimator(int factor, size_t taps, float cutoff);
    void run(const float* in, size_t n, std::vector<float>& out);
private:
    int factor_ = 1;
    std::vector<float> h_;
    std::vector<float> hist_;
    int phase_ = 0;
};

/** Quadrature FM discriminator: the phase step between samples, in radians/sample. */
class FmDemod {
public:
    void run(const cf* in, size_t n, std::vector<float>& out);
private:
    cf last_{1, 0};
};

/** One-pole de-emphasis (75 us in the Americas, 50 us elsewhere). */
class Deemphasis {
public:
    void set(float tau_s, float rate) { a_ = std::exp(-1.0f / (tau_s * rate)); }
    float push(float x) { y_ = x + a_ * (y_ - x); return y_; }
private:
    float a_ = 0, y_ = 0;
};

/** DC blocker. */
class DcBlock {
public:
    explicit DcBlock(float pole = 0.995f) : r_(pole) {}
    float push(float x) { float y = x - x1_ + r_ * y1_; x1_ = x; y1_ = y; return y; }
private:
    float r_, x1_ = 0, y1_ = 0;
};

/** Slow automatic gain for AM audio: tracks the envelope and scales it to `target`. */
class Agc {
public:
    float push(float x) {
        float a = std::fabs(x);
        level_ += (a > level_ ? 0.01f : 0.0002f) * (a - level_);
        return level_ > 1e-6f ? x * (0.3f / level_) : 0.0f;
    }
private:
    float level_ = 0.01f;
};

/** 4th-order Butterworth low-pass after a DC blocker, as the web decoders' DiscFilter (dsp/core.ts). */
class DiscFilter {
public:
    DiscFilter(float cutoff_hz = 3000, float rate = 48000, float dc_hz = 40);
    float push(float x);
private:
    struct Bq { float b0, b1, b2, a1, a2, z1, z2; };
    Bq bq_[2];
    float dca_, dcx_ = 0, dcy_ = 0;
};

/** Zero-crossing bit clock, as the web decoders' BitSync (dsp/core.ts): returns 0/1 at each bit, else -1. */
class BitSync {
public:
    BitSync(double baud = 1200, double rate = 48000, double gain = 0.25) : inc_(baud / rate), gain_(gain) {}
    int push(double x);
private:
    double inc_, gain_, phase_ = 0, acc_ = 0;
    bool last_pos_ = false, first_ = true;
};

/** int8 IQ pairs to complex floats scaled to about +-1. */
void iq8_to_cf(const int8_t* iq, size_t pairs, cf* out);

} // namespace dsp
