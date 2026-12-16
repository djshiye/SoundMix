#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Runs tests/integration/run.sh without installing anything: starts a
# throw-away session (its own D-Bus and PulseAudio with a silent output), the
# engine you built, and three quiet test tones, then runs the test in it.
# Nothing here touches your own session or your speakers.
#
#   tests/integration/with-local-engine.sh path/to/soundmixd path/to/soundmix-mixer
#
# Needs, on top of run.sh's list: dbus (dbus-run-session), pulseaudio and paplay.
# The three test apps come from test-apps.sh.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ $# = 2 ] || { echo "usage: $0 path/to/soundmixd path/to/soundmix-mixer"; exit 2; }
engine=$(realpath "$1")
mixer=$(realpath "$2")
[ -x "$engine" ] || { echo "not ok - no engine at $engine"; exit 2; }
[ -x "$mixer" ] || { echo "not ok - no mixer window at $mixer"; exit 2; }

if [ -z "${SOUNDMIX_IT_INSIDE:-}" ]; then
    work=$(mktemp -d)
    trap 'rm -rf "$work" 2>/dev/null || true' EXIT
    export XDG_RUNTIME_DIR="$work/run" HOME="$work/home"
    export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
    mkdir -p "$XDG_RUNTIME_DIR" "$HOME"
    chmod 700 "$XDG_RUNTIME_DIR"
    unset WAYLAND_DISPLAY DISPLAY PULSE_SERVER
    SOUNDMIX_IT_INSIDE="$work" exec dbus-run-session -- "$0" "$engine" "$mixer"
fi

# From here on: inside the throw-away session.
work=$SOUNDMIX_IT_INSIDE
pids=()
# shellcheck disable=SC2317,SC2329  # not dead code: called by the trap below
cleanup() {
    "$here/test-apps.sh" stop "$work/apps" || true
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    wait 2>/dev/null || true
    rm -rf "$work" 2>/dev/null || true
}
trap cleanup EXIT

pulseaudio -n --daemonize=no --exit-idle-time=-1 --log-target=file:"$work/pulse.log" \
    --load="module-null-sink sink_name=speakers sink_properties=device.description=Speakers" \
    --load="module-null-source source_name=microphone description=Microphone" \
    --load=module-native-protocol-unix &
pids+=($!)
for _ in $(seq 50); do pactl info > /dev/null 2>&1 && break; sleep 0.1; done

"$engine" 2> "$work/engine.log" &
pids+=($!)

"$here/test-apps.sh" start "$work/apps"

status=0
SOUNDMIX_IT_MIXER="$mixer" "$here/run.sh" || status=$?
if [ "$status" != 0 ]; then
    echo "# what the engine logged:"
    sed 's/^/# /' "$work/engine.log" | tail -n 40
fi
exit "$status"
