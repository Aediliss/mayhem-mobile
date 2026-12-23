// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <cstdio>

extern int failures, checks;
#define CHECK(cond, ...) do { ++checks; if (!(cond)) { ++failures; std::printf("FAIL %s:%d: %s  ", __FILE__, __LINE__, #cond); std::printf(__VA_ARGS__); std::printf("\n"); } } while (0)

void adsb_tests();
