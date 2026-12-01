// SPDX-License-Identifier: GPL-3.0-or-later
#include "ui.h"

#include <cstdio>
#include <cstdlib>

namespace ui {

lv_obj_t* label(lv_obj_t* parent, const lv_font_t* font, uint32_t c, const char* text) {
    lv_obj_t* l = lv_label_create(parent);
    lv_obj_set_style_text_font(l, font, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(c), 0);
    lv_label_set_text(l, text);
    return l;
}

std::string mhz(uint64_t hz, int decimals) {
    char b[32];
    std::snprintf(b, sizeof b, "%.*f", decimals, static_cast<double>(hz) / 1e6);
    return b;
}

uint64_t parse_mhz(const std::string& s) {
    if (s.empty()) return 0;
    char* end = nullptr;
    const double v = std::strtod(s.c_str(), &end);
    if (!end || *end || v <= 0 || v > 6000) return 0;
    return static_cast<uint64_t>(v * 1e6 + 0.5);
}

Ui::Ui() = default;
Ui::~Ui() {
    if (timer_) lv_timer_delete(timer_);
    cur_.reset();
    audio_.stop();
    rx_.disconnect();
}

void Ui::start() {
    scr_ = lv_obj_create(nullptr);
    lv_obj_remove_style_all(scr_);
    lv_obj_set_size(scr_, 320, 170);
    lv_obj_set_style_bg_color(scr_, lv_color_hex(color::kBg), 0);
    lv_obj_set_style_bg_opa(scr_, LV_OPA_COVER, 0);
    lv_obj_clear_flag(scr_, LV_OBJ_FLAG_SCROLLABLE);

    bar_ = lv_obj_create(scr_);
    lv_obj_remove_style_all(bar_);
    lv_obj_set_size(bar_, 320, 18);
    lv_obj_set_style_bg_color(bar_, lv_color_hex(color::kSurface), 0);
    lv_obj_set_style_bg_opa(bar_, LV_OPA_COVER, 0);
    lv_obj_set_style_border_side(bar_, LV_BORDER_SIDE_BOTTOM, 0);
    lv_obj_set_style_border_color(bar_, lv_color_hex(color::kLine), 0);
    lv_obj_set_style_border_width(bar_, 1, 0);
    title_ = label(bar_, &lv_font_montserrat_12, color::kAccent, "MAYHEM");
    lv_obj_align(title_, LV_ALIGN_LEFT_MID, 6, 0);
    radio_ = label(bar_, &lv_font_montserrat_10, color::kMuted, "");
    lv_obj_align(radio_, LV_ALIGN_RIGHT_MID, -6, 0);

    body_ = lv_obj_create(scr_);
    lv_obj_remove_style_all(body_);
    lv_obj_set_size(body_, 320, 152);
    lv_obj_set_pos(body_, 0, 18);
    lv_obj_clear_flag(body_, LV_OBJ_FLAG_SCROLLABLE);

    lv_screen_load(scr_);

    rx_.connect();
    if (!audio_.start([this](float* out, size_t n) { rx_.read_audio(out, n); }, audio_err_)) flash(audio_err_, color::kRed);
    timer_ = lv_timer_create([](lv_timer_t* t) { static_cast<Ui*>(lv_timer_get_user_data(t))->tick(); }, 33, this);
    home();
    tick();
}

void Ui::reconnect() {
    const auto d = rx_.demod();
    const auto f = rx_.tuned();
    rx_.connect();
    rx_.set_demod(d);
    rx_.tune(f);
    const auto s = rx_.status();
    flash(s.has_radio ? s.radio + " connected" : "no radio: " + s.message, s.has_radio ? color::kGreen : color::kRed);
}

void Ui::show(std::unique_ptr<Screen> s, bool home) {
    cur_.reset();
    lv_obj_clean(body_);
    cur_ = std::move(s);
    home_ = home;
    lv_label_set_text(title_, cur_->title());
    cur_->build(body_);
    bar_at_ = 0;
    update_bar();
}

void Ui::home() {
    // switched on the next tick: a screen may be asking from inside its own key handler
    pending_ = [this] { rx_.set_demod(sdr::Demod::None); show(make_launcher(*this), true); };
}

void Ui::open(AppId id) {
    pending_ = [this, id] { open_now(id); };
}

void Ui::open_now(AppId id) {
    switch (id) {
        case AppId::Audio: show(make_audio(*this, false), false); break;
        case AppId::Weather: show(make_audio(*this, true), false); break;
        case AppId::Spectrum: show(make_spectrum(*this), false); break;
        default: show(make_coming(*this, id), false); break;
    }
}

bool Ui::key(uint32_t k, bool long_press) {
    if (long_press) return false;              // the template's hold-ESC-to-quit
    if (cur_ && cur_->key(k)) return true;
    if (k == LV_KEY_ESC && !home_) { home(); return true; }
    return false;
}

void Ui::flash(const std::string& text, uint32_t c) {
    flash_ = text;
    flash_color_ = c;
    flash_until_ = lv_tick_get() + 4000;
    bar_at_ = 0;
}

void Ui::tick() {
    if (pending_) { auto p = std::move(pending_); pending_ = nullptr; p(); }
    if (cur_) cur_->tick();
    if (lv_tick_elaps(bar_at_) > 500) update_bar();
}

void Ui::update_bar() {
    bar_at_ = lv_tick_get();
    if (!flash_.empty() && lv_tick_get() < flash_until_) {
        lv_label_set_text(radio_, flash_.c_str());
        lv_obj_set_style_text_color(radio_, lv_color_hex(flash_color_), 0);
    } else {
        flash_.clear();
        const auto s = rx_.status();
        lv_label_set_text(radio_, s.has_radio ? s.radio.c_str() : "NO RADIO");
        lv_obj_set_style_text_color(radio_, lv_color_hex(s.has_radio ? color::kGreen : color::kRed), 0);
    }
    lv_obj_align(radio_, LV_ALIGN_RIGHT_MID, -6, 0);
}

// ---- Home --------------------------------------------------------------------------------------------------------

namespace {

struct AppRow { AppId id; const char* name; const char* what; bool ready; };
// Wichita's everyday listening first, as on the web app's Home
const AppRow kApps[] = {
    {AppId::Audio, "Audio", "FM  AM  NFM  scanner audio", true},
    {AppId::Weather, "Weather Radio", "NOAA WX  SAME alerts", true},
    {AppId::Dispatch, "Dispatch", "P25 trunking  next", false},
    {AppId::Flights, "Flights", "ADS-B 1090  next", false},
    {AppId::Devices, "Devices", "315 / 433 MHz  next", false},
    {AppId::Pagers, "Pagers", "POCSAG  FLEX  next", false},
    {AppId::Spectrum, "Spectrum", "waterfall  1.92 MHz", true},
};
constexpr int kAppCount = static_cast<int>(sizeof kApps / sizeof kApps[0]);

class Launcher final : public Screen {
public:
    using Screen::Screen;
    const char* title() const override { return "MAYHEM"; }
    void build(lv_obj_t* body) override {
        for (int i = 0; i < kAppCount; ++i) {
            lv_obj_t* row = lv_obj_create(body);
            lv_obj_remove_style_all(row);
            lv_obj_set_size(row, 316, 19);
            lv_obj_set_pos(row, 2, 3 + i * 20);
            lv_obj_set_style_radius(row, 4, 0);
            lv_obj_set_style_bg_color(row, lv_color_hex(color::kAccent), 0);
            char num[4];
            std::snprintf(num, sizeof num, "%d", i + 1);
            lv_obj_t* n = label(row, &lv_font_montserrat_12, color::kMuted, num);
            lv_obj_align(n, LV_ALIGN_LEFT_MID, 6, 0);
            lv_obj_t* name = label(row, &lv_font_montserrat_14, kApps[i].ready ? color::kInk : color::kMuted, kApps[i].name);
            lv_obj_align(name, LV_ALIGN_LEFT_MID, 22, 0);
            lv_obj_t* what = label(row, &lv_font_montserrat_10, color::kMuted, kApps[i].what);
            lv_obj_align(what, LV_ALIGN_RIGHT_MID, -6, 0);
            rows_[i] = row;
        }
        select(sel_);
    }
    bool key(uint32_t k) override {
        if (k == LV_KEY_DOWN || k == '.' || k == 'j') { select((sel_ + 1) % kAppCount); return true; }
        if (k == LV_KEY_UP || k == ';' || k == 'k') { select((sel_ + kAppCount - 1) % kAppCount); return true; }
        if (k == LV_KEY_ENTER || k == LV_KEY_RIGHT || k == '/') { ui_.open(kApps[sel_].id); return true; }
        if (k >= '1' && k < '1' + static_cast<uint32_t>(kAppCount)) { ui_.open(kApps[k - '1'].id); return true; }
        if (k == 'r') { ui_.reconnect(); return true; }
        return false;
    }
private:
    void select(int i) {
        sel_ = i;
        for (int j = 0; j < kAppCount; ++j) lv_obj_set_style_bg_opa(rows_[j], j == i ? LV_OPA_30 : LV_OPA_TRANSP, 0);
    }
    lv_obj_t* rows_[kAppCount] = {};
    static int sel_;
};
int Launcher::sel_ = 0;

class Coming final : public Screen {
public:
    Coming(Ui& ui, AppId id) : Screen(ui), id_(id) {}
    const char* title() const override {
        for (const auto& a : kApps) if (a.id == id_) return a.name;
        return "";
    }
    void build(lv_obj_t* body) override {
        const char* what = "";
        switch (id_) {
            case AppId::Dispatch: what = "P25 control channel: talkgroups, units and who is talking, with voice where it is not encrypted. Ported from the web app's Dispatch."; break;
            case AppId::Flights: what = "ADS-B on 1090 MHz: every aircraft in range with call sign, height and speed. Use the black whip collapsed (about 20 cm)."; break;
            case AppId::Devices: what = "Car keys, remotes, tire sensors and weather stations on 315 and 433 MHz, as the web app's Devices does."; break;
            case AppId::Pagers: what = "POCSAG and FLEX pagers, 929-932 MHz in the US."; break;
            default: break;
        }
        lv_obj_t* h = label(body, &lv_font_montserrat_16, color::kGold, "Coming in the next version");
        lv_obj_align(h, LV_ALIGN_TOP_LEFT, 8, 10);
        lv_obj_t* t = label(body, &lv_font_montserrat_12, color::kInk, what);
        lv_obj_set_width(t, 304);
        lv_label_set_long_mode(t, LV_LABEL_LONG_WRAP);
        lv_obj_align(t, LV_ALIGN_TOP_LEFT, 8, 36);
        lv_obj_t* b = label(body, &lv_font_montserrat_10, color::kMuted, "ESC  back");
        lv_obj_align(b, LV_ALIGN_BOTTOM_LEFT, 8, -6);
    }
    bool key(uint32_t) override { return false; }
private:
    AppId id_;
};

} // namespace

std::unique_ptr<Screen> make_launcher(Ui& ui) { return std::make_unique<Launcher>(ui); }
std::unique_ptr<Screen> make_coming(Ui& ui, AppId id) { return std::make_unique<Coming>(ui, id); }

} // namespace ui
