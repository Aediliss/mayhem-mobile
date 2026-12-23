// SPDX-License-Identifier: GPL-3.0-or-later
// Mayhem for CardputerZero: the screens. A home list of apps, each app a full screen under an 18 px top bar, all
// driven from the keyboard (the global key listener hands every key to the open screen). The receiver (sdr/) does
// the radio work on its own threads; screens read it from a 30 Hz LVGL timer.
#pragma once

#include "audio_out.h"
#include "receiver.h"

#include "lvgl.h"

#include <cstdint>
#include <functional>
#include <memory>
#include <string>

namespace ui {

namespace color {
constexpr uint32_t kBg = 0x0a0d13, kSurface = 0x141a24, kLine = 0x263042, kInk = 0xe6e9ef, kMuted = 0x8a93a6,
                   kAccent = 0x4d8dff, kGold = 0xf2b33d, kRed = 0xff5a5a, kGreen = 0x3ecf8e;
}

/** What the screens share: the receiver, the sound output, and a way back home. */
class Ui;

class Screen {
public:
    explicit Screen(Ui& ui) : ui_(ui) {}
    virtual ~Screen() = default;
    /** The top bar's title. */
    virtual const char* title() const = 0;
    /** Build into `body` (320 x 152). */
    virtual void build(lv_obj_t* body) = 0;
    /** A key press; true when used. ESC is handled by Ui (back home) unless this returns true for it. */
    virtual bool key(uint32_t k) = 0;
    /** About 30 times a second. */
    virtual void tick() {}
protected:
    Ui& ui_;
};

enum class AppId { Audio, Weather, Dispatch, Flights, Devices, Pagers, Spectrum };

class Ui {
public:
    Ui();
    ~Ui();
    void start();
    /** From the global key listener; false lets the template's handler have it (hold ESC to quit on Home). */
    bool key(uint32_t k, bool long_press);
    void open(AppId id);
    void home();
    bool at_home() const { return home_; }
    sdr::Receiver& rx() { return rx_; }
    /** A one-line message in the top bar for a few seconds. */
    void flash(const std::string& text, uint32_t color = color::kGold);
    void reconnect();

private:
    void show(std::unique_ptr<Screen> s, bool home);
    void open_now(AppId id);
    void tick();
    void update_bar();

    sdr::Receiver rx_;
    sdr::AudioOut audio_;
    std::string audio_err_;
    lv_obj_t* scr_ = nullptr;
    lv_obj_t* bar_ = nullptr;
    lv_obj_t* title_ = nullptr;
    lv_obj_t* radio_ = nullptr;
    lv_obj_t* body_ = nullptr;
    lv_timer_t* timer_ = nullptr;
    std::unique_ptr<Screen> cur_;
    std::function<void()> pending_;
    bool home_ = true;
    std::string flash_;
    uint32_t flash_color_ = 0, flash_until_ = 0, bar_at_ = 0;
};

// helpers shared by the screens
lv_obj_t* label(lv_obj_t* parent, const lv_font_t* font, uint32_t color, const char* text = "");
std::string mhz(uint64_t hz, int decimals = 3);
/** "98.1", "162.55", "1090": typed MHz to Hz; 0 when it is not a number. */
uint64_t parse_mhz(const std::string& s);

std::unique_ptr<Screen> make_launcher(Ui& ui);
std::unique_ptr<Screen> make_spectrum(Ui& ui);
std::unique_ptr<Screen> make_audio(Ui& ui, bool weather);
std::unique_ptr<Screen> make_flights(Ui& ui);
std::unique_ptr<Screen> make_coming(Ui& ui, AppId id);

} // namespace ui
