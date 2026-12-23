// SPDX-License-Identifier: GPL-3.0-or-later
// Spectrum, Audio and Weather Radio.
#include "freq_entry.h"
#include "ui.h"
#include "waterfall.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

namespace ui {

int FreqEntry::key(uint32_t k, uint64_t& hz) {
    if ((k >= '0' && k <= '9') || k == '.') {
        if (!active) { active = true; text.clear(); }
        if (text.size() < 10 && !(k == '.' && text.find('.') != std::string::npos)) text += static_cast<char>(k);
        return 1;
    }
    if (!active) return 0;
    if (k == LV_KEY_BACKSPACE || k == LV_KEY_DEL) { if (!text.empty()) text.pop_back(); if (text.empty()) active = false; return 1; }
    if (k == LV_KEY_ESC) { active = false; text.clear(); return 1; }
    if (k == LV_KEY_ENTER) {
        active = false;
        hz = parse_mhz(text);
        text.clear();
        return hz ? 2 : 1;
    }
    return 1;   // anything else is swallowed while typing
}

namespace {

/** The column of `hz` on a waterfall of `width` columns spanning the receiver's rate around `center`. */
int column_of(uint64_t hz, uint64_t center, int width) {
    // column c covers [c, c+1) of the span in column units, so the frequency's column is the floor, not the nearest
    const double x = (static_cast<double>(hz) - static_cast<double>(center)) / sdr::Receiver::kRate * width + width / 2.0;
    return static_cast<int>(std::floor(x));
}

/** Which demodulator a frequency wants: broadcast FM, airband AM, everything else narrow FM. */
sdr::Demod mode_for(uint64_t hz) {
    if (hz >= 87'500'000 && hz <= 108'000'000) return sdr::Demod::WFM;
    if (hz >= 108'000'000 && hz < 137'000'000) return sdr::Demod::AM;
    if (hz >= 530'000 && hz <= 30'000'000) return sdr::Demod::AM;
    return sdr::Demod::NFM;
}

uint64_t step_for(sdr::Demod d) {
    switch (d) {
        case sdr::Demod::WFM: return 200'000;   // US FM channels sit on odd tenths, 200 kHz apart
        case sdr::Demod::AM: return 25'000;     // airband 25 kHz (8.33 kHz is Europe's)
        default: return 12'500;
    }
}

/** Where Audio opens: its last frequency, or the one Spectrum's Enter chose. */
uint64_t& last_audio_hz() { static uint64_t f = 98'100'000; return f; }

// ---- Spectrum ----------------------------------------------------------------------------------------------------

class SpectrumScreen final : public Screen {
public:
    using Screen::Screen;
    const char* title() const override { return "SPECTRUM"; }
    void build(lv_obj_t* body) override {
        ui_.rx().set_demod(sdr::Demod::None);
        freq_ = label(body, &lv_font_montserrat_14, color::kGold);
        lv_obj_set_pos(freq_, 6, 1);
        step_l_ = label(body, &lv_font_montserrat_10, color::kMuted);
        lv_obj_align(step_l_, LV_ALIGN_TOP_RIGHT, -6, 4);
        wf_ = std::make_unique<Waterfall>(body, 320, 116);
        lv_obj_set_pos(wf_->obj(), 0, 20);
        for (int i = 0; i < 3; ++i) {
            scale_[i] = label(body, &lv_font_montserrat_10, color::kMuted);
        }
        hint_ = label(body, &lv_font_montserrat_10, color::kMuted, "");
        refresh();
    }
    bool key(uint32_t k) override {
        uint64_t hz = 0;
        const int e = entry_.key(k, hz);
        if (e == 2) { ui_.rx().tune(hz); refresh(); return true; }
        if (e == 1) { refresh(); return true; }
        auto& rx = ui_.rx();
        if (k == LV_KEY_RIGHT || k == '/') { rx.tune(rx.tuned() + kSteps[step_]); refresh(); return true; }
        if (k == LV_KEY_LEFT || k == ',') { rx.tune(rx.tuned() > kSteps[step_] ? rx.tuned() - kSteps[step_] : rx.tuned()); refresh(); return true; }
        if (k == LV_KEY_UP || k == ';') { step_ = (step_ + 1) % 4; refresh(); return true; }
        if (k == LV_KEY_DOWN) { step_ = (step_ + 3) % 4; refresh(); return true; }
        if (k == LV_KEY_ENTER) { last_audio_hz() = rx.tuned(); ui_.open(AppId::Audio); return true; }   // listen here
        return false;
    }
    void tick() override {
        rows_.clear();
        ui_.rx().take_rows(rows_);
        for (const auto& r : rows_) wf_->push(r);
    }
private:
    void refresh() {
        auto& rx = ui_.rx();
        const uint64_t c = rx.status().center_hz;   // the radio's centre: the tuned frequency, or a recording's own
        lv_label_set_text(freq_, entry_.active ? (entry_.text + "_  MHz").c_str() : (mhz(rx.tuned(), 3) + " MHz").c_str());
        lv_obj_set_style_text_color(freq_, lv_color_hex(entry_.active ? color::kAccent : color::kGold), 0);
        char b[48];
        std::snprintf(b, sizeof b, "STEP %s  span 1.92 MHz", kStepNames[step_]);
        lv_label_set_text(step_l_, b);
        lv_obj_align(step_l_, LV_ALIGN_TOP_RIGHT, -6, 4);
        const uint64_t half = sdr::Receiver::kRate / 2;
        const std::string ls = mhz(c - half), mid = mhz(c), rs = mhz(c + half);
        lv_label_set_text(scale_[0], ls.c_str()); lv_obj_align(scale_[0], LV_ALIGN_BOTTOM_LEFT, 4, -1);
        lv_label_set_text(scale_[1], mid.c_str()); lv_obj_align(scale_[1], LV_ALIGN_BOTTOM_MID, 0, -1);
        lv_label_set_text(scale_[2], rs.c_str()); lv_obj_align(scale_[2], LV_ALIGN_BOTTOM_RIGHT, -4, -1);
        wf_->marker(column_of(rx.tuned(), c, 320));
    }
    static constexpr uint64_t kSteps[4] = {10'000, 100'000, 1'000'000, 10'000'000};
    static constexpr const char* kStepNames[4] = {"10 kHz", "100 kHz", "1 MHz", "10 MHz"};
    lv_obj_t *freq_ = nullptr, *step_l_ = nullptr, *hint_ = nullptr, *scale_[3] = {};
    std::unique_ptr<Waterfall> wf_;
    std::vector<std::vector<float>> rows_;
    FreqEntry entry_;
    int step_ = 1;
};

// ---- Audio and Weather Radio -------------------------------------------------------------------------------------

struct Wx { const char* name; uint64_t hz; };
// NOAA Weather Radio's seven channels, as the NWS numbers them
const Wx kWx[7] = {{"WX1", 162'550'000}, {"WX2", 162'400'000}, {"WX3", 162'475'000}, {"WX4", 162'425'000},
                   {"WX5", 162'450'000}, {"WX6", 162'500'000}, {"WX7", 162'525'000}};

class AudioScreen final : public Screen {
public:
    AudioScreen(Ui& ui, bool weather) : Screen(ui), weather_(weather) {}
    const char* title() const override { return weather_ ? "WEATHER RADIO" : "AUDIO"; }

    void build(lv_obj_t* body) override {
        auto& rx = ui_.rx();
        const uint64_t f = weather_ ? kWx[0].hz : last_audio_hz();
        rx.set_demod(weather_ ? sdr::Demod::NFM : mode_for(f));
        rx.tune(f);
        rx.take_same();   // nothing old

        mode_ = label(body, &lv_font_montserrat_12, color::kBg);
        lv_obj_set_style_bg_color(mode_, lv_color_hex(color::kAccent), 0);
        lv_obj_set_style_bg_opa(mode_, LV_OPA_COVER, 0);
        lv_obj_set_style_pad_hor(mode_, 5, 0);
        lv_obj_set_style_radius(mode_, 3, 0);
        lv_obj_set_pos(mode_, 6, 3);
        name_ = label(body, &lv_font_montserrat_12, color::kGold);
        lv_obj_set_pos(name_, 52, 3);
        lvl_ = label(body, &lv_font_montserrat_10, color::kMuted);

        freq_ = label(body, &lv_font_montserrat_28, color::kInk);
        lv_obj_set_pos(freq_, 6, 18);
        unit_ = label(body, &lv_font_montserrat_12, color::kMuted, "MHz");

        bar_ = lv_bar_create(body);
        lv_obj_set_size(bar_, 308, 5);
        lv_obj_set_pos(bar_, 6, 52);
        lv_bar_set_range(bar_, 0, 100);
        lv_obj_set_style_bg_color(bar_, lv_color_hex(color::kLine), 0);
        lv_obj_set_style_bg_color(bar_, lv_color_hex(color::kGreen), LV_PART_INDICATOR);

        if (weather_) {
            for (int i = 0; i < 7; ++i) {
                chips_[i] = label(body, &lv_font_montserrat_10, color::kMuted, kWx[i].name);
                lv_obj_set_style_bg_color(chips_[i], lv_color_hex(color::kSurface), 0);
                lv_obj_set_style_bg_opa(chips_[i], LV_OPA_COVER, 0);
                lv_obj_set_style_pad_hor(chips_[i], 4, 0);
                lv_obj_set_style_radius(chips_[i], 3, 0);
                lv_obj_set_pos(chips_[i], 6 + i * 44, 61);
            }
            alert_ = lv_obj_create(body);
            lv_obj_remove_style_all(alert_);
            lv_obj_set_size(alert_, 308, 54);
            lv_obj_set_pos(alert_, 6, 78);
            lv_obj_set_style_radius(alert_, 4, 0);
            lv_obj_set_style_bg_opa(alert_, LV_OPA_COVER, 0);
            lv_obj_set_style_bg_color(alert_, lv_color_hex(color::kSurface), 0);
            alert_t_ = label(alert_, &lv_font_montserrat_12, color::kMuted, "Scanning the 7 NOAA channels for the strongest...");
            lv_obj_set_width(alert_t_, 296);
            lv_label_set_long_mode(alert_t_, LV_LABEL_LONG_WRAP);
            lv_obj_set_pos(alert_t_, 6, 4);
        } else {
            wf_ = std::make_unique<Waterfall>(body, 320, 70);
            lv_obj_set_pos(wf_->obj(), 0, 62);
        }
        hint_ = label(body, &lv_font_montserrat_10, color::kMuted);
        lv_obj_align(hint_, LV_ALIGN_BOTTOM_LEFT, 6, -2);
        scan_until_ = weather_ ? lv_tick_get() + 1200 : 0;   // watch all seven at once for a second, then pick
        refresh();
    }

    bool key(uint32_t k) override {
        auto& rx = ui_.rx();
        uint64_t hz = 0;
        const int e = entry_.key(k, hz);
        if (e == 2) {
            if (!weather_) rx.set_demod(mode_for(hz));
            rx.tune(hz);
            seek_ = 0;
            refresh();
            return true;
        }
        if (e == 1) { refresh(); return true; }
        const uint64_t step = step_for(rx.demod());
        if (k == LV_KEY_RIGHT || k == '/') { if (weather_) next_wx(1); else rx.tune(rx.tuned() + step); seek_ = 0; refresh(); return true; }
        if (k == LV_KEY_LEFT || k == ',') { if (weather_) next_wx(-1); else rx.tune(rx.tuned() - step); seek_ = 0; refresh(); return true; }
        if (k == LV_KEY_UP || k == ';') { rx.set_volume(std::min(1.0f, rx.volume() + 0.1f)); refresh(); return true; }
        if (k == LV_KEY_DOWN) { rx.set_volume(std::max(0.0f, rx.volume() - 0.1f)); refresh(); return true; }
        if (k == 'm' && !weather_) {
            const auto d = rx.demod();
            rx.set_demod(d == sdr::Demod::WFM ? sdr::Demod::NFM : d == sdr::Demod::NFM ? sdr::Demod::AM : sdr::Demod::WFM);
            refresh();
            return true;
        }
        if (k == 's' && !weather_) { seek_ = 1; seek_from_ = lv_tick_get(); refresh(); return true; }
        if (k == 's' && weather_) { scan_until_ = lv_tick_get() + 1200; for (auto& p : wx_db_) p = -200; refresh(); return true; }
        return false;
    }

    void tick() override {
        auto& rx = ui_.rx();
        rows_.clear();
        rx.take_rows(rows_);
        const auto st = rx.status();
        for (const auto& r : rows_) {
            if (wf_) wf_->push(r);
            if (weather_) measure_wx(r, st.center_hz);
            if (seek_ && !weather_) seek_step(r, st.center_hz);
        }
        if (weather_ && scan_until_ && lv_tick_get() > scan_until_) pick_wx();
        if (weather_) for (const auto& e : rx.take_same()) show_alert(e);
        // the level bar, a few times a second
        if (lv_tick_elaps(lvl_at_) > 100) {
            lvl_at_ = lv_tick_get();
            const int pct = std::clamp(static_cast<int>((st.level_db + 60) * 100 / 55), 0, 100);
            lv_bar_set_value(bar_, pct, LV_ANIM_OFF);
            char b[32];
            std::snprintf(b, sizeof b, "%.0f dB", st.level_db);
            lv_label_set_text(lvl_, b);
            lv_obj_align(lvl_, LV_ALIGN_TOP_RIGHT, -6, 4);
        }
    }

private:
    void refresh() {
        auto& rx = ui_.rx();
        lv_label_set_text(mode_, sdr::demod_name(rx.demod()));
        std::string nm;
        if (weather_) for (const auto& w : kWx) if (w.hz == rx.tuned()) nm = w.name;
        if (seek_) nm = "SEEKING...";
        lv_label_set_text(name_, nm.c_str());
        lv_label_set_text(freq_, entry_.active ? (entry_.text + "_").c_str() : mhz(rx.tuned(), rx.demod() == sdr::Demod::WFM ? 1 : 3).c_str());
        lv_obj_set_style_text_color(freq_, lv_color_hex(entry_.active ? color::kAccent : color::kInk), 0);
        lv_obj_align_to(unit_, freq_, LV_ALIGN_OUT_RIGHT_BOTTOM, 4, -4);
        char b[96];
        if (weather_) std::snprintf(b, sizeof b, "< > channel   s rescan   ^ v vol %d%%", static_cast<int>(rx.volume() * 100 + 0.5f));
        else std::snprintf(b, sizeof b, "< > tune   m mode   s seek   0-9 freq   ^ v vol %d%%", static_cast<int>(rx.volume() * 100 + 0.5f));
        lv_label_set_text(hint_, b);
        if (wf_) wf_->marker(column_of(rx.tuned(), rx.status().center_hz, 320));
        if (!weather_ && rx.demod() != sdr::Demod::None && !entry_.active) last_audio_hz() = rx.tuned();
    }

    /** The channel's strength from a waterfall row: the strongest column within a channel width of it. */
    static float power_at(const std::vector<float>& row, uint64_t hz, uint64_t center) {
        // the channel's own column and its two neighbours (+-6 kHz: an FM voice channel's width); the next NOAA
        // channel is 25 kHz, four columns, away
        const int c = column_of(hz, center, static_cast<int>(row.size()));
        float best = -200;
        for (int x = c - 1; x <= c + 1; ++x) if (x >= 0 && x < static_cast<int>(row.size())) best = std::max(best, row[static_cast<size_t>(x)]);
        return best;
    }

    void measure_wx(const std::vector<float>& row, uint64_t center) {
        std::vector<float> s(row);
        std::nth_element(s.begin(), s.begin() + s.size() / 5, s.end());
        const float floor = s[s.size() / 5];
        for (int i = 0; i < 7; ++i) {
            const float p = power_at(row, kWx[i].hz, center);
            wx_db_[i] = wx_db_[i] < -150 ? p : wx_db_[i] + 0.2f * (p - wx_db_[i]);
            const float over = wx_db_[i] - floor;
            lv_obj_set_style_text_color(chips_[i], lv_color_hex(over > 18 ? color::kGreen : over > 10 ? color::kGold : color::kMuted), 0);
            lv_obj_set_style_border_width(chips_[i], kWx[i].hz == ui_.rx().tuned() ? 1 : 0, 0);
            lv_obj_set_style_border_color(chips_[i], lv_color_hex(color::kAccent), 0);
        }
        wx_floor_ = floor;
    }

    void pick_wx() {
        scan_until_ = 0;
        int best = 0;
        for (int i = 1; i < 7; ++i) if (wx_db_[i] > wx_db_[best]) best = i;
        if (wx_db_[best] - wx_floor_ > 8) {
            ui_.rx().tune(kWx[best].hz);
            lv_label_set_text(alert_t_, "Listening. An alert's SAME header shows here when it is broadcast; the weekly test (RWT) is usually Wednesdays.");
            ui_.flash(std::string(kWx[best].name) + " is the strongest", color::kGreen);
        } else {
            lv_label_set_text(alert_t_, "No weather radio heard. Pull the black whip out to about 44 cm (17 in), stand it upright, and press s to scan again.");
        }
        refresh();
    }

    void next_wx(int dir) {
        int i = 0;
        for (int j = 0; j < 7; ++j) if (kWx[j].hz == ui_.rx().tuned()) i = j;
        ui_.rx().tune(kWx[(i + dir + 7) % 7].hz);
    }

    void show_alert(const dsp::SameEvent& e) {
        if (e.kind == dsp::SameEvent::Tone) { ui_.flash("Alert tone " + e.raw, color::kRed); return; }
        if (e.kind == dsp::SameEvent::Eom) { ui_.flash("End of message", color::kMuted); return; }
        const auto& h = e.header;
        const bool test = h.event == "RWT" || h.event == "RMT" || h.event == "NPT" || h.event == "DMO";
        char when[64];
        std::snprintf(when, sizeof when, "%s - for %dh%02dm - day %d %02d:%02dZ", h.callsign.c_str(), h.dur_hours, h.dur_minutes, h.day, h.hour, h.minute);
        std::string areas = "FIPS";
        for (size_t i = 0; i < h.locations.size() && i < 5; ++i) areas += " " + h.locations[i].code;
        if (h.locations.size() > 5) areas += " +" + std::to_string(h.locations.size() - 5);
        const std::string text = h.event_name + "\n" + when + "\n" + areas;
        lv_obj_set_style_text_font(alert_t_, &lv_font_montserrat_12, 0);
        lv_label_set_text(alert_t_, text.c_str());
        lv_obj_set_style_text_color(alert_t_, lv_color_hex(test ? color::kInk : 0xffffff), 0);
        lv_obj_set_style_bg_color(alert_, lv_color_hex(test ? color::kSurface : 0x8a1020), 0);
        ui_.flash(test ? "SAME test: " + h.event_name : "ALERT: " + h.event_name, test ? color::kGold : color::kRed);
    }

    /** Seek: the first carrier above the noise on the US FM raster (odd tenths) past the dial; past the view, move on. */
    void seek_step(const std::vector<float>& row, uint64_t center) {
        auto& rx = ui_.rx();
        if (lv_tick_elaps(seek_from_) < 250) return;   // let the new span fill in first
        std::vector<float> s(row);
        std::nth_element(s.begin(), s.begin() + s.size() / 5, s.end());
        const float floor = s[s.size() / 5];
        const uint64_t step = step_for(rx.demod());
        const uint64_t top = center + sdr::Receiver::kRate / 2 - 50'000;
        for (uint64_t f = rx.tuned() + step; f < top; f += step) {
            if (power_at(row, f, center) - floor > 15) {
                rx.tune(f);
                seek_ = 0;
                refresh();
                return;
            }
        }
        uint64_t next = top;
        if (rx.demod() == sdr::Demod::WFM) {
            if (next > 107'900'000) next = 87'900'000;   // wrap the broadcast band
            next = next / 200'000 * 200'000 + 100'000;   // back on an odd tenth
        }
        rx.tune(next);
        seek_from_ = lv_tick_get();
        if (++seek_ > 40) seek_ = 0;   // give up after a lap
        refresh();
    }

    bool weather_;
    lv_obj_t *mode_ = nullptr, *name_ = nullptr, *lvl_ = nullptr, *freq_ = nullptr, *unit_ = nullptr, *bar_ = nullptr, *hint_ = nullptr;
    lv_obj_t *chips_[7] = {}, *alert_ = nullptr, *alert_t_ = nullptr;
    std::unique_ptr<Waterfall> wf_;
    std::vector<std::vector<float>> rows_;
    FreqEntry entry_;
    float wx_db_[7] = {-200, -200, -200, -200, -200, -200, -200}, wx_floor_ = -100;
    uint32_t scan_until_ = 0, lvl_at_ = 0, seek_from_ = 0;
    int seek_ = 0;
};

} // namespace

std::unique_ptr<Screen> make_spectrum(Ui& ui) { return std::make_unique<SpectrumScreen>(ui); }
std::unique_ptr<Screen> make_audio(Ui& ui, bool weather) { return std::make_unique<AudioScreen>(ui, weather); }

} // namespace ui
