// SPDX-License-Identifier: GPL-3.0-or-later
// A scrolling waterfall on an LVGL canvas (RGB565): the newest row on top, the noise floor tracked so the colors
// follow the signal rather than the gain setting.
#pragma once

#include "lvgl.h"

#include <cstdint>
#include <vector>

namespace ui {

class Waterfall {
public:
    Waterfall(lv_obj_t* parent, int width, int height);
    lv_obj_t* obj() const { return canvas_; }
    void push(const std::vector<float>& row_db);
    /** A thin line over the canvas at column `x` (-1 hides it): where the receiver is tuned. */
    void marker(int x);
private:
    lv_obj_t* canvas_;
    lv_obj_t* mark_;
    int w_, h_;
    std::vector<uint16_t> px_;
    float floor_ = -90;
    bool primed_ = false;
};

} // namespace ui
