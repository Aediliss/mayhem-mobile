// SPDX-License-Identifier: GPL-3.0-or-later
// FFT and the spectrum the waterfall is drawn from: power averaged over a few FFTs, folded into one value per screen
// column, in dB.
#pragma once

#include "dsp.h"

#include <vector>

namespace dsp {

/** In-place radix-2 complex FFT; `n` must be a power of two. */
void fft(cf* x, size_t n);

class Spectrum {
public:
    /** `columns` values per row; `rows_per_s` how often a row is finished at `rate`. */
    Spectrum(size_t fft_size = 512, size_t columns = 320);
    void set_rate(double rate, double rows_per_s = 25);
    /** Feed samples; returns true each time a new row is ready in `row()`. */
    bool push(const cf* x, size_t n, size_t* consumed);
    const std::vector<float>& row() const { return row_; }
    size_t columns() const { return columns_; }
private:
    void finish();
    size_t n_, columns_;
    std::vector<float> win_;
    std::vector<cf> buf_;
    std::vector<double> acc_;
    size_t fill_ = 0, frames_ = 0, frames_per_row_ = 4, skip_ = 0, skip_left_ = 0;
    std::vector<float> row_;
};

} // namespace dsp
