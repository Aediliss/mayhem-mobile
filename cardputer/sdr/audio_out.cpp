// SPDX-License-Identifier: GPL-3.0-or-later
#include "audio_out.h"

#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_GENERATION
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#include "miniaudio.h"

namespace sdr {

struct AudioOut::Impl {
    ma_device device{};
    bool open = false;
    Pull pull;
    static void cb(ma_device* d, void* out, const void*, ma_uint32 frames) {
        auto* self = static_cast<Impl*>(d->pUserData);
        self->pull(static_cast<float*>(out), frames);
    }
};

AudioOut::AudioOut() : impl_(std::make_unique<Impl>()) {}
AudioOut::~AudioOut() { stop(); }

bool AudioOut::start(Pull pull, std::string& err) {
    stop();
    impl_->pull = std::move(pull);
    ma_device_config cfg = ma_device_config_init(ma_device_type_playback);
    cfg.playback.format = ma_format_f32;
    cfg.playback.channels = 1;
    cfg.sampleRate = 48000;
    cfg.periodSizeInMilliseconds = 20;
    cfg.dataCallback = &Impl::cb;
    cfg.pUserData = impl_.get();
    if (ma_device_init(nullptr, &cfg, &impl_->device) != MA_SUCCESS) { err = "no sound output found"; return false; }
    if (ma_device_start(&impl_->device) != MA_SUCCESS) { ma_device_uninit(&impl_->device); err = "sound output would not start"; return false; }
    impl_->open = true;
    return true;
}

void AudioOut::stop() {
    if (!impl_ || !impl_->open) return;
    ma_device_uninit(&impl_->device);
    impl_->open = false;
}

bool AudioOut::running() const { return impl_ && impl_->open; }

} // namespace sdr
