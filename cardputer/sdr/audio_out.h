// SPDX-License-Identifier: GPL-3.0-or-later
// The speaker / headphone jack, through miniaudio (public domain / MIT-0), which finds ALSA (or PulseAudio on a desktop)
// at run time. 48 kHz mono float.
#pragma once

#include <cstddef>
#include <functional>
#include <memory>
#include <string>

namespace sdr {

class AudioOut {
public:
    using Pull = std::function<void(float* out, size_t frames)>;
    AudioOut();
    ~AudioOut();
    bool start(Pull pull, std::string& err);
    void stop();
    bool running() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace sdr
