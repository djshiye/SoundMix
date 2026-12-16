#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# The three test apps that tests/integration/run.sh expects, so that every
# caller (the package job in CI, with-local-engine.sh, you) starts the same
# ones:
#
#   name               volume  muted  app id
#   SoundMix IT One    100%    no     org.example.SoundMixItOne
#   SoundMix IT Two     50%    yes    org.example.SoundMixItTwo
#   SoundMix IT Three   80%    no     org.example.SoundMixItThree
#
# Each plays a quiet tone to the default output of the session it is started
# in. Each has its own app id on purpose: SoundMix shows one row per app, and
# without an id three paplay processes are one app called "paplay".
#
#   tests/integration/test-apps.sh start DIR   start them; DIR keeps the tone and the process ids
#   tests/integration/test-apps.sh stop DIR    stop the ones started with that DIR
#
# Needs: paplay, pactl, python3.
set -euo pipefail

[ $# = 2 ] || { echo "usage: $0 start|stop DIR"; exit 2; }
action=$1
dir=$2

case "$action" in
stop)
    [ -f "$dir/test-apps.pids" ] || exit 0
    while read -r pid; do
        kill "$pid" 2>/dev/null || true
    done < "$dir/test-apps.pids"
    : > "$dir/test-apps.pids"
    exit 0
    ;;
start) ;;
*) echo "usage: $0 start|stop DIR"; exit 2 ;;
esac

for tool in paplay pactl python3; do
    command -v "$tool" > /dev/null 2>&1 || { echo "not ok - the test apps need $tool, which is not installed"; exit 2; }
done
mkdir -p "$dir"
: > "$dir/test-apps.pids"

# Ten minutes of a quiet 440 Hz tone.
python3 - "$dir/tone.wav" <<'PY'
import math, struct, sys, wave
with wave.open(sys.argv[1], "w") as tone:
    tone.setnchannels(2)
    tone.setsampwidth(2)
    tone.setframerate(48000)
    second = b"".join(struct.pack("<hh", *(int(6000 * math.sin(i * 440 * math.tau / 48000)),) * 2)
                      for i in range(48000))
    tone.writeframes(second * 600)
PY

# name, app id, volume, muted
play() {
    paplay --client-name="$1" --stream-name="Test tone" --property=application.id="$2" \
        "$dir/tone.wav" > /dev/null 2>&1 &
    echo $! >> "$dir/test-apps.pids"
    local index=
    for _ in $(seq 100); do
        index=$(pactl --format=json list sink-inputs | python3 -c '
import json, sys
print(next((i["index"] for i in json.load(sys.stdin)
            if i.get("properties", {}).get("application.name") == sys.argv[1]), ""))' "$1")
        [ -n "$index" ] && break
        sleep 0.1
    done
    [ -n "$index" ] || { echo "not ok - could not start the test app \"$1\""; exit 2; }
    pactl set-sink-input-volume "$index" "$3"
    pactl set-sink-input-mute "$index" "$4"
}
play "SoundMix IT One" org.example.SoundMixItOne 100% 0
play "SoundMix IT Two" org.example.SoundMixItTwo 50% 1
play "SoundMix IT Three" org.example.SoundMixItThree 80% 0
echo "# test apps are playing"
