// SPDX-License-Identifier: GPL-3.0-or-later
#include "waterfall.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace ui {
namespace {

uint16_t rgb565(int r, int g, int b) { return static_cast<uint16_t>(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)); }

/** 0..1 to the waterfall's colors: black, deep blue, cyan, yellow, red. */
uint16_t heat(float v) {
    static uint16_t lut[256];
    static bool built = false;
    if (!built) {
        const float stops[][4] = {{0, 0, 0, 0}, {0.25f, 0, 20, 110}, {0.5f, 0, 170, 220}, {0.75f, 250, 220, 40}, {1, 255, 50, 30}};
        for (int i = 0; i < 256; ++i) {
            const float t = i / 255.0f;
            int k = 0;
            while (k < 3 && t > stops[k + 1][0]) ++k;
            const float f = (t - stops[k][0]) / (stops[k + 1][0] - stops[k][0]);
            auto mix = [&](int c) { return static_cast<int>(stops[k][c] + f * (stops[k + 1][c] - stops[k][c])); };
            lut[i] = rgb565(mix(1), mix(2), mix(3));
        }
        built = true;
    }
    return lut[std::clamp(static_cast<int>(v * 255), 0, 255)];
}

} // namespace

Waterfall::Waterfall(lv_obj_t* parent, int width, int height)
    : w_(width), h_(height), px_(static_cast<size_t>(width * height), 0) {
    canvas_ = lv_canvas_create(parent);
    lv_canvas_set_buffer(canvas_, px_.data(), w_, h_, LV_COLOR_FORMAT_RGB565);
    mark_ = lv_obj_create(parent);
    lv_obj_remove_style_all(mark_);
    lv_obj_set_size(mark_, 1, h_);
    lv_obj_set_style_bg_color(mark_, lv_color_hex(0xf2b33d), 0);
    lv_obj_set_style_bg_opa(mark_, LV_OPA_70, 0);
    lv_obj_add_flag(mark_, LV_OBJ_FLAG_HIDDEN);
}

void Waterfall::marker(int x) {
    if (x < 0 || x >= w_) { lv_obj_add_flag(mark_, LV_OBJ_FLAG_HIDDEN); return; }
    lv_obj_clear_flag(mark_, LV_OBJ_FLAG_HIDDEN);
    lv_obj_align_to(mark_, canvas_, LV_ALIGN_TOP_LEFT, x, 0);
}

void Waterfall::push(const std::vector<float>& row) {
    if (row.empty()) return;
    // the noise floor: a low percentile of the row, smoothed, so a strong carrier does not darken everything else
    std::vector<float> s(row);
    std::nth_element(s.begin(), s.begin() + s.size() / 5, s.end());
    const float f = s[s.size() / 5];
    floor_ = primed_ ? floor_ + 0.1f * (f - floor_) : f;
    primed_ = true;
    std::memmove(px_.data() + w_, px_.data(), sizeof(uint16_t) * static_cast<size_t>(w_ * (h_ - 1)));
    const float lo = floor_ - 3, span = 45;
    for (int x = 0; x < w_; ++x) {
        const size_t i = static_cast<size_t>(x) * row.size() / static_cast<size_t>(w_);
        px_[static_cast<size_t>(x)] = heat((row[i] - lo) / span);
    }
    lv_obj_invalidate(canvas_);
}

} // namespace ui
