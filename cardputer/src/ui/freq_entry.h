// SPDX-License-Identifier: GPL-3.0-or-later
// Typing a frequency: digits and '.' start it, Backspace edits, Enter applies (MHz), ESC cancels.
#pragma once

#include "lvgl.h"

#include <cstdint>
#include <string>

namespace ui {

struct FreqEntry {
    std::string text;
    bool active = false;
    /** 1: still typing, 2: Enter with a valid MHz in `hz`, 0: not an entry key. ESC while typing cancels (1). */
    int key(uint32_t k, uint64_t& hz);
};

} // namespace ui
