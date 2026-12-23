# SPDX-License-Identifier: GPL-3.0-or-later
# The radio and DSP core: plain C++17, no LVGL, builds on its own (`cmake -S cardputer/sdr -B build/sdr`) so the
# tests run on any Linux box, and is pulled into the app by the parent CMakeLists.txt.
cmake_minimum_required(VERSION 3.16)
project(mayhem_sdr LANGUAGES C CXX)

if(NOT CMAKE_CXX_STANDARD)
    set(CMAKE_CXX_STANDARD 17)
    set(CMAKE_CXX_STANDARD_REQUIRED ON)
endif()

include(FetchContent)
# miniaudio: one header, public domain or MIT-0, finds ALSA/PulseAudio at run time (nothing to link)
FetchContent_Declare(
    miniaudio
    URL https://raw.githubusercontent.com/mackron/miniaudio/0.11.22/miniaudio.h
    DOWNLOAD_NO_EXTRACT TRUE
)
FetchContent_GetProperties(miniaudio)
if(NOT miniaudio_POPULATED)
    if(POLICY CMP0169)
        cmake_policy(PUSH)
        cmake_policy(SET CMP0169 OLD)
    endif()
    FetchContent_Populate(miniaudio)
    if(POLICY CMP0169)
        cmake_policy(POP)
    endif()
endif()

add_library(mayhem_sdr STATIC
    radio.cpp hackrf.cpp rtlsdr.cpp
    dsp.cpp spectrum.cpp same.cpp modes.cpp adsb.cpp receiver.cpp
    audio_out.cpp
)
target_include_directories(mayhem_sdr PUBLIC ${CMAKE_CURRENT_SOURCE_DIR} PRIVATE ${miniaudio_SOURCE_DIR})
find_package(Threads REQUIRED)
target_link_libraries(mayhem_sdr PUBLIC Threads::Threads ${CMAKE_DL_LIBS} m)
target_compile_options(mayhem_sdr PRIVATE -Wall -Wextra -Wno-unused-parameter)

option(MAYHEM_SDR_TESTS "Build the DSP round-trip tests" ON)
if(MAYHEM_SDR_TESTS AND NOT CMAKE_CROSSCOMPILING)
    enable_testing()
    add_executable(sdr_tests tests/sdr_tests.cpp tests/adsb_tests.cpp)
    target_link_libraries(sdr_tests PRIVATE mayhem_sdr)
    add_test(NAME sdr_tests COMMAND sdr_tests)
endif()
