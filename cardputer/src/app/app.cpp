/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD (template lifecycle and display setup, MIT)
 * SPDX-FileCopyrightText: 2026 Mayhem Mobile contributors (Mayhem screens and receiver)
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The CardputerZero template's application loop with its demo screens replaced by Mayhem's: keys go to ui::Ui,
 * holding ESC on Home quits, PrintScreen saves a screenshot.
 */

#include "app.h"

#include "asset_manager.h"
#include "linux_input.h"
#include "logger.h"
#include "screenshot_service.h"
#include "theme.h"
#include "ui.h"

#include <memory>

#if USE_DESKTOP
#include "desktop_simulator_frame.h"
#endif

#if !USE_DESKTOP
#if APP_USE_DRM
#include "src/drivers/display/drm/lv_linux_drm.h"
#else
#include "src/drivers/display/fb/lv_linux_fbdev.h"
#endif
#endif

#ifndef APP_FRAMEBUFFER_DEVICE
#define APP_FRAMEBUFFER_DEVICE "/dev/fb0"
#endif
#ifndef APP_DRM_DEVICE
#define APP_DRM_DEVICE "/dev/dri/card0"
#endif
#ifndef APP_DRM_CONNECTOR_ID
#define APP_DRM_CONNECTOR_ID -1
#endif

namespace app {
namespace {

struct Keys {
    ui::Ui* ui = nullptr;
    bool* running = nullptr;
    uint32_t esc_down_at = 0;
};

bool on_key(uint32_t key, const char*, bool long_pressed, void* user_data) {
    auto* k = static_cast<Keys*>(user_data);
    if (key == platform::kKeyPrintScreen) {
        if (!long_pressed) {
            const auto r = platform::screenshot::capture_active_screen();
            k->ui->flash(r.success ? "saved " + r.path : "screenshot failed: " + r.error);
        }
        return true;
    }
    if (key == LV_KEY_ESC && long_pressed && k->ui->at_home()) {
        *k->running = false;   // hold ESC on Home to quit, as the template does
        return true;
    }
    if (key == LV_KEY_ESC && !long_pressed && k->ui->at_home()) {
        k->ui->flash("hold ESC to quit");
        return true;
    }
    return k->ui->key(key, long_pressed);
}

#if !USE_DESKTOP
lv_display_t* init_device_display() {
#if APP_USE_DRM
    auto* display = lv_linux_drm_create();
    if (!display) return nullptr;
    if (lv_linux_drm_set_file(display, APP_DRM_DEVICE, APP_DRM_CONNECTOR_ID) != LV_RESULT_OK) {
        lv_display_delete(display);
        return nullptr;
    }
#else
    auto* display = lv_linux_fbdev_create();
    if (!display) return nullptr;
    if (lv_linux_fbdev_set_file(display, APP_FRAMEBUFFER_DEVICE) != LV_RESULT_OK) {
        lv_display_delete(display);
        return nullptr;
    }
#endif
    platform::init_key_input(display);
    return display;
}
#endif

} // namespace

int Application::run() {
    logger::Logger::init();
    logger::Logger::set_tag("mayhem");
    lv_init();

    AssetManager assets;
#if USE_DESKTOP
    DesktopSimulatorFrame simulator_frame(assets);
    auto* display = simulator_frame.display();
#else
    auto* display = init_device_display();
#endif
    if (!display) {
        LOG_ERROR("failed to initialize display");
        return 1;
    }
    view::apply_lvgl_theme(display, true, &lv_font_montserrat_12);

    bool running = true;
    auto ui = std::make_unique<ui::Ui>();
    Keys keys{ui.get(), &running};
    platform::set_global_key_listener(on_key, &keys);
    ui->start();

    LOG_INFO("Mayhem started at {}x{}", lv_display_get_horizontal_resolution(display), lv_display_get_vertical_resolution(display));
    while (running
#if USE_DESKTOP
           && simulator_frame.process_events()
#endif
    ) {
        lv_timer_handler();
        lv_delay_ms(5);
    }
    platform::clear_global_key_listener(on_key, &keys);
    ui.reset();
    return 0;
}

} // namespace app
