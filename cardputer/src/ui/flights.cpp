// SPDX-License-Identifier: GPL-3.0-or-later
// Flights: the aircraft heard on 1090 MHz as a list, and one of them in full.
#include "ui.h"

#include <algorithm>
#include <cstdio>
#include <set>
#include <string>
#include <vector>

namespace ui {
namespace {

constexpr uint64_t kAdsbHz = 1'090'000'000;

std::string hex6(uint32_t icao) {
    char b[8];
    std::snprintf(b, sizeof b, "%06X", static_cast<unsigned>(icao & 0xffffff));
    return b;
}
std::string num(const std::optional<int>& v, const char* unit = "") { return v ? std::to_string(*v) + unit : "-"; }
std::string num(const std::optional<double>& v, int decimals, const char* unit = "") {
    if (!v) return "-";
    char b[32];
    std::snprintf(b, sizeof b, "%.*f%s", decimals, *v, unit);
    return b;
}
std::string signed_num(const std::optional<int>& v, const char* unit = "") { return v && *v > 0 ? "+" + num(v, unit) : num(v, unit); }
std::string altitude(const dsp::Aircraft& a, const char* unit = "") { return a.ground.value_or(false) ? "GROUND" : num(a.alt, unit); }
std::string name_of(const dsp::Aircraft& a) { return a.flight.empty() ? hex6(a.icao) : a.flight; }

class FlightsScreen final : public Screen {
public:
    using Screen::Screen;
    const char* title() const override { return "FLIGHTS"; }

    void build(lv_obj_t* body) override {
        auto& rx = ui_.rx();
        rx.tune(kAdsbHz);
        rx.set_demod(sdr::Demod::ADSB);

        count_ = label(body, &lv_font_montserrat_12, color::kGold);
        lv_obj_set_pos(count_, 6, 1);
        lv_obj_t* f = label(body, &lv_font_montserrat_10, color::kMuted, "1090 MHz  ADS-B");
        lv_obj_align(f, LV_ALIGN_TOP_RIGHT, -6, 3);

        list_ = pane(body);
        for (int c = 0; c < kCols; ++c) place(label(list_, &lv_font_montserrat_10, color::kMuted, kCol[c].name), c, 0);
        for (int r = 0; r < kRows; ++r) {
            rows_[r] = lv_obj_create(list_);
            lv_obj_remove_style_all(rows_[r]);
            lv_obj_set_size(rows_[r], 316, 13);
            lv_obj_set_pos(rows_[r], 2, 12 + r * 13);
            lv_obj_set_style_radius(rows_[r], 3, 0);
            lv_obj_set_style_bg_color(rows_[r], lv_color_hex(color::kAccent), 0);
            for (int c = 0; c < kCols; ++c) {
                cells_[r][c] = label(rows_[r], c ? &lv_font_montserrat_10 : &lv_font_montserrat_12, color::kInk);
                place(cells_[r][c], c, c ? 0 : -1);
            }
        }
        empty_ = label(body, &lv_font_montserrat_12, color::kInk);
        lv_obj_set_width(empty_, 304);
        lv_label_set_long_mode(empty_, LV_LABEL_LONG_WRAP);
        lv_obj_set_pos(empty_, 8, 34);

        detail_ = pane(body);
        d_name_ = label(detail_, &lv_font_montserrat_20, color::kInk);
        lv_obj_set_pos(d_name_, 6, 0);
        d_note_ = label(detail_, &lv_font_montserrat_12, color::kMuted);
        for (int i = 0; i < 2; ++i) {
            d_text_[i] = label(detail_, &lv_font_montserrat_12, color::kInk);
            lv_obj_set_pos(d_text_[i], i ? 166 : 6, 28);
        }

        hint_ = label(body, &lv_font_montserrat_10, color::kMuted);
        lv_obj_align(hint_, LV_ALIGN_BOTTOM_LEFT, 6, -2);
        refresh();
    }

    bool key(uint32_t k) override {
        if (k == LV_KEY_DOWN || k == '.' || k == 'j') { move(1); return true; }
        if (k == LV_KEY_UP || k == ';' || k == 'k') { move(-1); return true; }
        if (k == LV_KEY_ENTER && !planes_.empty()) { open_ = !open_; refresh(); return true; }
        if (k == LV_KEY_ESC && open_) { open_ = false; refresh(); return true; }
        if (k == 'c') { ui_.rx().clear_aircraft(); warned_.clear(); open_ = false; refresh(); return true; }
        return false;
    }

    void tick() override { if (lv_tick_elaps(at_) > 500) refresh(); }

private:
    static constexpr int kRows = 8, kCols = 7;
    struct Col { const char* name; int x; bool right; };   // x: the left edge, or the right one
    static constexpr Col kCol[kCols] = {{"FLIGHT", 6, false}, {"ALT ft", 122, true}, {"KT", 154, true}, {"TRACK", 194, true},
                                        {"FT/MIN", 240, true}, {"SQWK", 286, true}, {"s", 310, true}};

    static lv_obj_t* pane(lv_obj_t* body) {
        lv_obj_t* p = lv_obj_create(body);
        lv_obj_remove_style_all(p);
        lv_obj_set_size(p, 320, 126);
        lv_obj_set_pos(p, 0, 16);
        lv_obj_clear_flag(p, LV_OBJ_FLAG_SCROLLABLE);
        return p;
    }
    static void place(lv_obj_t* l, int c, int y) {
        if (!kCol[c].right) { lv_obj_set_pos(l, kCol[c].x, y); return; }
        lv_obj_set_width(l, 60);
        lv_obj_set_pos(l, kCol[c].x - 60, y);
        lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_RIGHT, 0);
    }
    static void show(lv_obj_t* o, bool on) { if (on) lv_obj_clear_flag(o, LV_OBJ_FLAG_HIDDEN); else lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN); }

    int selected() const {
        for (size_t i = 0; i < planes_.size(); ++i) if (planes_[i].icao == sel_) return static_cast<int>(i);
        return 0;
    }
    void move(int by) {
        if (planes_.empty()) return;
        sel_ = planes_[static_cast<size_t>(std::clamp(selected() + by, 0, static_cast<int>(planes_.size()) - 1))].icao;
        refresh();
    }

    void refresh() {
        at_ = lv_tick_get();
        const uint32_t was = sel_;
        uint64_t frames = 0;
        planes_ = ui_.rx().aircraft(&frames);
        const int sel = selected();
        sel_ = planes_.empty() ? 0 : planes_[static_cast<size_t>(sel)].icao;
        if (sel_ != was) open_ = false;   // the open one went out of range: back to the list

        lv_label_set_text(count_, (std::to_string(planes_.size()) + " aircraft   " + std::to_string(frames) + " frames").c_str());
        for (const auto& a : planes_) {
            const std::string what = dsp::squawk_meaning(a.squawk);
            if (!what.empty() && warned_.insert(hex6(a.icao) + a.squawk).second) ui_.flash(name_of(a) + ": " + what, color::kRed);
        }
        show(empty_, planes_.empty());
        show(list_, !planes_.empty() && !open_);
        show(detail_, !planes_.empty() && open_);
        lv_label_set_text(hint_, planes_.empty() ? "ESC home" : open_ ? "^ v next   ENTER list   c clear   ESC list" : "^ v choose   ENTER details   c clear   ESC home");
        if (planes_.empty()) lv_label_set_text(empty_, why_empty().c_str());
        else if (open_) fill_detail(planes_[static_cast<size_t>(sel)]);
        else fill_list(sel);
    }

    std::string why_empty() {
        const auto s = ui_.rx().status();
        if (!s.has_radio) return "No radio. Plug in a HackRF (a PortaPack in HackRF mode) or an RTL-SDR, then press r on Home.";
        if (!s.message.empty()) return "The radio would not start: " + s.message + ".";
        return "Listening. Aircraft send several times a second.\n\nCollapse the black whip fully (about 20 cm), hold it "
               "upright, and stand by a window or outside: 1090 MHz needs a view of the sky.";
    }

    void fill_list(int sel) {
        top_ = std::clamp(top_, std::max(0, sel - kRows + 1), sel);
        top_ = std::min(top_, std::max(0, static_cast<int>(planes_.size()) - kRows));
        const int64_t now = sdr::Receiver::now_ms();
        for (int r = 0; r < kRows; ++r) {
            const size_t i = static_cast<size_t>(top_ + r);
            show(rows_[r], i < planes_.size());
            if (i >= planes_.size()) continue;
            const auto& a = planes_[i];
            const bool alarm = *dsp::squawk_meaning(a.squawk) != 0;
            const std::string text[kCols] = {name_of(a), altitude(a), num(a.gs), num(a.track, "\xC2\xB0"), signed_num(a.vr),
                                             a.squawk.empty() ? "-" : a.squawk, std::to_string((now - a.seen_ms) / 1000)};
            for (int c = 0; c < kCols; ++c) {
                lv_label_set_text(cells_[r][c], text[c].c_str());
                lv_obj_set_style_text_color(cells_[r][c], lv_color_hex(alarm ? color::kRed : c == 0 && a.flight.empty() ? color::kMuted : color::kInk), 0);
            }
            lv_obj_set_style_bg_opa(rows_[r], static_cast<int>(i) == sel ? LV_OPA_30 : LV_OPA_TRANSP, 0);
        }
    }

    void fill_detail(const dsp::Aircraft& a) {
        const std::string what = dsp::squawk_meaning(a.squawk);
        lv_label_set_text(d_name_, name_of(a).c_str());
        lv_label_set_text(d_note_, what.empty() ? (a.adsb ? "ADS-B" : "Mode S only: sends no position") : what.c_str());
        lv_obj_set_style_text_color(d_note_, lv_color_hex(what.empty() ? color::kMuted : color::kRed), 0);
        lv_obj_align_to(d_note_, d_name_, LV_ALIGN_OUT_RIGHT_BOTTOM, 10, -2);
        const std::string pos = a.lat && a.lon ? num(a.lat, 3) + ", " + num(a.lon, 3) : "-";
        const std::string l = "Address  " + hex6(a.icao) + "\nAltitude  " + altitude(a, " ft") + "\nSpeed  " + num(a.gs, " kt") + "\nTrack  " + num(a.track, "\xC2\xB0") +
                              "\nClimb  " + signed_num(a.vr ? a.vr : a.baro_rate, " ft/min") + "\nPosition  " + pos;
        const std::string r = "Squawk  " + (a.squawk.empty() ? "-" : a.squawk) + "\nSet altitude  " + num(a.sel_alt, " ft") + "\nHeading  " + num(a.hdg, 0, "\xC2\xB0") +
                              "\nAirspeed  " + (a.ias ? num(a.ias, " kt IAS") : num(a.tas, " kt TAS")) + "\nMach  " + num(a.mach, 2) + "\nHeard  " + std::to_string((sdr::Receiver::now_ms() - a.seen_ms) / 1000) + " s ago";
        lv_label_set_text(d_text_[0], l.c_str());
        lv_label_set_text(d_text_[1], r.c_str());
    }

    lv_obj_t *count_ = nullptr, *list_ = nullptr, *detail_ = nullptr, *empty_ = nullptr, *hint_ = nullptr;
    lv_obj_t *rows_[kRows] = {}, *cells_[kRows][kCols] = {};
    lv_obj_t *d_name_ = nullptr, *d_note_ = nullptr, *d_text_[2] = {};
    std::vector<dsp::Aircraft> planes_;
    std::set<std::string> warned_;   // address and squawk of the emergencies already announced
    uint32_t sel_ = 0, at_ = 0;
    int top_ = 0;
    bool open_ = false;
};

} // namespace

std::unique_ptr<Screen> make_flights(Ui& ui) { return std::make_unique<FlightsScreen>(ui); }

} // namespace ui
