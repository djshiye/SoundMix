#!/bin/bash
# The engine must leave when its session bus goes away, even when no app is
# playing and no sound server is running (so it has nothing to send and would
# never notice a closed bus by writing to it).
#
#   scripts/bus-gone-test.sh [path to soundmixd]
#
# Starts a private session bus in a private directory. Needs dbus-daemon and busctl.
set -euo pipefail
bin="${1:-target/release/soundmixd}"
for tool in dbus-daemon busctl; do
    command -v "$tool" >/dev/null 2>&1 || { echo "FAIL  this test needs $tool, which is not installed"; exit 2; }
done
dir="$(mktemp -d)"
bus_pid=""; engine_pid=""
cleanup() {
    if [ -n "$engine_pid" ]; then kill "$engine_pid" 2>/dev/null || true; fi
    if [ -n "$bus_pid" ]; then kill "$bus_pid" 2>/dev/null || true; fi
    rm -rf "$dir"
}
trap cleanup EXIT

export XDG_RUNTIME_DIR="$dir"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$dir/bus"
dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --nofork 2>/dev/null &
bus_pid=$!
for _ in $(seq 1 50); do [ -S "$dir/bus" ] && break; sleep 0.1; done

"$bin" 2>"$dir/log" &
engine_pid=$!
reply=""
for _ in $(seq 1 50); do
    reply="$(busctl --user get-property io.github.djshiye.SoundMix /io/github/djshiye/SoundMix \
        io.github.djshiye.SoundMix.Mixer1 ApiVersion 2>/dev/null)" && break
    sleep 0.1
done
if [ "$reply" != "u 1" ]; then echo "FAIL  the engine did not answer on the bus"; cat "$dir/log"; exit 1; fi
echo "  ok    the engine answers on a private bus"

kill "$bus_pid"; bus_pid=""
for i in $(seq 1 30); do
    if ! kill -0 "$engine_pid" 2>/dev/null; then
        code=0; wait "$engine_pid" || code=$?
        engine_pid=""
        if [ "$code" -ne 0 ]; then echo "FAIL  the engine left with exit code $code"; cat "$dir/log"; exit 1; fi
        echo "  ok    the engine left within $((i * 100)) ms of the bus going away"
        exit 0
    fi
    sleep 0.1
done
echo "FAIL  the engine is still running 3 s after its bus went away"; cat "$dir/log"
exit 1
