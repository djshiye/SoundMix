#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# The popup and the mixer window against the REAL engine and a real audio
# server. Nothing here is a stand-in, and every result is read back from the
# audio server with pactl.
#
# It does not build this state, it expects it (the package job in CI sets it
# up from the installed package; tests/integration/with-local-engine.sh sets it
# up from a build):
#   - a session bus on which the engine runs or can be started
#   - PipeWire (with pipewire-pulse) or PulseAudio
#   - the three test apps playing: `tests/integration/test-apps.sh start DIR`
#     ("SoundMix IT One" at 100%, "SoundMix IT Two" at 50% and muted,
#     "SoundMix IT Three" at 80%, each with its own app id)
#   - the extension installed (else the one in this repository is used) and
#     the mixer window at /usr/bin/soundmix-mixer (or SOUNDMIX_IT_MIXER)
#
# Needs: gnome-shell 51, gjs, pactl, glib tools, xvfb (xvfb-run), xauth,
# xdotool, python3 with PyGObject and the Atspi bindings, at-spi2-core.
# Run it as a normal user of that session, not as root.
#
#   tests/integration/run.sh
#   SOUNDMIX_TEST_SHOTS=dir …   also save screenshots there (needs ImageMagick)
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
mixer=${SOUNDMIX_IT_MIXER:-/usr/bin/soundmix-mixer}
name=io.github.djshiye.SoundMix

# A missing piece must stop the test by name, not surface later as a check
# that quietly found nothing.
for tool in gnome-shell gjs pactl gdbus xvfb-run xdotool python3; do
    command -v "$tool" > /dev/null 2>&1 || { echo "not ok - this test needs $tool, which is not installed"; exit 2; }
done
if [ -n "${SOUNDMIX_TEST_SHOTS:-}" ]; then
    command -v import > /dev/null 2>&1 || { echo "not ok - SOUNDMIX_TEST_SHOTS needs ImageMagick (import), which is not installed"; exit 2; }
fi
[ -x "$mixer" ] || { echo "not ok - no mixer window at $mixer (set SOUNDMIX_IT_MIXER)"; exit 2; }
pactl info > /dev/null 2>&1 || { echo "not ok - no audio server answers pactl in this session"; exit 2; }

# The first call may have to start the engine (D-Bus activation).
version=$(gdbus call --session --dest "$name" --object-path /io/github/djshiye/SoundMix \
    --method org.freedesktop.DBus.Properties.Get "$name.Mixer1" ApiVersion 2>&1) || {
    echo "not ok - the engine does not answer on the session bus: $version"; exit 2; }
backend=$(gdbus call --session --dest "$name" --object-path /io/github/djshiye/SoundMix \
    --method org.freedesktop.DBus.Properties.Get "$name.Mixer1" Backend 2>/dev/null || true)
echo "# engine: ApiVersion $version, backend $backend"
echo "# audio server: $(pactl info | sed -n 's/^Server Name: //p')"

playing=$(pactl --format=json list sink-inputs)
for app in "SoundMix IT One" "SoundMix IT Two" "SoundMix IT Three"; do
    grep -q "\"application.name\":\"$app\"" <<< "$playing" || {
        echo "not ok - \"$app\" is not playing; start the test apps with tests/integration/test-apps.sh"
        exit 2
    }
done

export SOUNDMIX_TEST_SESSION=existing
status=0
echo "# popup"
SOUNDMIX_TEST_ONLY=testIntegration "$here/../shell/run.sh" || status=1
echo "# mixer window"
"$here/../mixer/run.sh" "$mixer" || status=1
exit "$status"
