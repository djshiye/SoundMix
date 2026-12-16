#!/usr/bin/env bash
# End-to-end test of soundmixd against a real audio server.
#
# Needs a session bus, PipeWire (with pipewire-pulse) or PulseAudio, and the
# tools pactl, paplay, busctl, gjs and python3. It plays a quiet test tone
# for a few seconds and changes that tone's volume, nothing else.
#
#   scripts/live-test.sh [path/to/soundmixd]
#   scripts/live-test.sh --installed
#
# With --installed it starts nothing itself: the first D-Bus call must start
# the installed systemd user unit (D-Bus activation), and the checks run
# against that service, with its sandbox and system-call filter in force.
# Set EXPECT_SANDBOX=1 where the kernel is known to have Landlock.
set -euo pipefail

INSTALLED=
if [ "${1:-}" = --installed ]; then INSTALLED=1; shift; fi
BIN=${1:-target/release/soundmixd}
UNIT=soundmixd.service
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
NAME=io.github.djshiye.SoundMix
OBJ=/io/github/djshiye/SoundMix
IFACE=$NAME.Mixer1
pass=0 fail=0

# A refused call is an answer to check, not a reason to stop the script.
call() { busctl --user call "$NAME" "$OBJ" "$IFACE" "$@" 2>&1 || true; }
check() { # check "description" "expected regex" "actual"
    if grep -Eq -- "$2" <<<"$3"; then pass=$((pass + 1)); echo "  ok    $1"
    else fail=$((fail + 1)); echo "  FAIL  $1"; echo "        wanted /$2/ got: $3"; fi
}
daemon_log() { # what the engine logged during this test
    if [ -n "$INSTALLED" ]; then journalctl --user -u "$UNIT" --since "$STARTED" -o cat --no-pager 2>/dev/null || true
    else cat "$WORK/daemon.log"; fi
}
cleanup() {
    [ -n "${KEEP_LOG:-}" ] && daemon_log >"$KEEP_LOG"
    for pid in "${TONE:-}" "${DAEMON:-}" "${MONITOR:-}" "${WATCHER:-}"; do
        if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
    done
    rm -rf "$WORK"
}
trap cleanup EXIT

# A missing tool must stop the test by name, not surface later as a check that
# quietly found nothing.
for tool in pactl paplay busctl dbus-monitor gjs python3 awk; do
    command -v "$tool" >/dev/null 2>&1 || { echo "FAIL  this test needs $tool, which is not installed"; exit 2; }
done

python3 - "$WORK/tone.wav" <<'PY'
import math, struct, sys, wave
with wave.open(sys.argv[1], "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000)
    second = b"".join(struct.pack("<hh", *(int(6000 * math.sin(i * 440 * math.tau / 48000)),) * 2) for i in range(48000))
    w.writeframes(second * 120)
PY

STARTED=$(date '+%Y-%m-%d %H:%M:%S')
if [ -n "$INSTALLED" ]; then
    systemctl --user stop "$UNIT" 2>/dev/null || true
else
    SOUNDMIX_LOG=${SOUNDMIX_LOG:-info} "$BIN" 2>"$WORK/daemon.log" & DAEMON=$!
fi
dbus-monitor --session "type='signal',interface='$IFACE'" \
    "type='signal',interface='org.freedesktop.DBus.Properties',path='$OBJ'" >"$WORK/signals.log" 2>&1 & MONITOR=$!
sleep 1
paplay --client-name="SoundMix Test" --stream-name="Test tone" "$WORK/tone.wav" & TONE=$!
sleep 1.5

if [ -n "$INSTALLED" ]; then
    echo "Service"
    check "the engine is not running before anyone asks" 'inactive|failed|unknown' "$(systemctl --user is-active "$UNIT" || true)"
    check "the first D-Bus call starts it" '^u 1$' "$(busctl --user get-property "$NAME" "$OBJ" "$IFACE" ApiVersion 2>&1 || true)"
    check "it runs as the systemd user unit" '^active$' "$(systemctl --user is-active "$UNIT" || true)"
    pid=$(systemctl --user show "$UNIT" -p MainPID --value)
    check "it can never gain privileges" 'NoNewPrivs:[[:space:]]+1' "$(grep NoNewPrivs "/proc/$pid/status" || true)"
    check "the system-call filter is on" 'Seccomp:[[:space:]]+2' "$(grep '^Seccomp:' "/proc/$pid/status" || true)"
    check "it runs as you, not as root" "^$(id -u)\$" "$(stat -c %u "/proc/$pid")"
    sleep 1 # let it find the test tone
fi

echo "Streams"
streams=$(call GetStreams)
check "the test tone is listed" '"app_name" s "SoundMix Test"' "$streams"
check "it has a title" '"title" s "Test tone"' "$streams"
check "it is active" '"active" b true' "$streams"
id=$(grep -o '"id" u [0-9]*' <<<"$streams" | tail -1 | awk '{print $3}')
index=$((id - 1))
vol() { pactl list sink-inputs | awk -v i="$index" '$0 ~ "Sink Input #" i "$" {f=1} f && /Volume:/ {print; exit}'; }

echo "Volume and mute"
call SetVolume ud "$id" 0.5 >/dev/null; sleep 0.3
check "SetVolume 0.5 gives 50%" ' 50%' "$(vol)"
call SetVolume ud "$id" 99 >/dev/null; sleep 0.3
check "out-of-range volume is clamped to 150%" '150%' "$(vol)"
pactl set-sink-input-volume "$index" 80% 40%; sleep 0.3
call SetVolume ud "$id" 0.5 >/dev/null; sleep 0.3
check "left/right balance survives" '50%.*25%' "$(vol)"
call SetMute ub "$id" true >/dev/null; sleep 0.3
check "SetMute mutes" '"muted" b true' "$(call GetStreams)"
call SetMute ub "$id" false >/dev/null
call SetAppVolume sd pacat 0.7 >/dev/null; sleep 0.3
check "SetAppVolume reaches the stream" ' 70%' "$(vol)"
pactl set-sink-input-volume "$index" 30%; sleep 0.3
check "outside changes are picked up" '"volume" d 0\.29' "$(call GetStreams)"

echo "Bad input"
check "unknown stream is refused" 'no such stream' "$(call SetVolume ud 4000000 0.5)"
check "id 0 is refused" 'no such stream' "$(call SetVolume ud 0 0.5)"
check "NaN is refused" 'finite' "$(call SetVolume ud "$id" nan)"
check "empty app key is refused" 'app_key must be' "$(call SetAppVolume sd '' 0.5)"
check "unknown output is refused" 'no such' "$(call SetDefaultOutput s 'not-a-device')"

echo "Output"
output=$(call GetOutput)
check "there is a default output" '"default" b true' "$output"
if grep -q '"default" b true' <<<"$output"; then
    before=$(grep -o '"volume" d [0-9.]*' <<<"$output" | awk '{print $3}')
    call SetOutputVolume d 0.4 >/dev/null; sleep 0.3
    check "SetOutputVolume works" '"volume" d 0\.(4|39)' "$(call GetOutput)"
    call SetOutputVolume d "$before" >/dev/null
fi

echo "Meters"
check "no meter streams while nobody watches" '^0$' "$(pactl list short source-outputs | wc -l)"
call SetVolume ud "$id" 1.0 >/dev/null
levels=$(gjs -m "$HERE/watch-levels.js" 4 || true)
# PulseAudio only feeds a new meter when the device's current buffer ends,
# which can take up to two seconds; PipeWire starts within a tenth.
check "the first level arrives within 2.5 s" 'first_after=([0-9]{1,3}|1[0-9]{3}|2[0-4][0-9]{2})ms' "$(head -1 <<<"$levels")"
check "then 20 to 30 levels a second, never more" 'steady=(2[0-9]\.[0-9]|30\.0)/s' "$levels"
check "the stream has a non-zero peak" "id=$id peak=0\.[0-9]*[1-9]" "$levels"
sleep 0.3
check "meters stop when the watcher stops" '^0$' "$(pactl list short source-outputs | wc -l)"
# The engine says which of the server's recording streams are its meters, by the
# server's own numbers. Compared here with what the server itself lists.
meter_streams() { busctl --user get-property "$NAME" "$OBJ" "$IFACE" MeterStreams 2>&1 | cut -d' ' -f3- | tr ' ' '\n' | sort -n | xargs; }
check "MeterStreams is empty while nobody watches" '^$' "$(meter_streams)"
gjs -m "$HERE/watch-levels.js" 3 >/dev/null & WATCHER=$!
sleep 1.5
ours=$(meter_streams)
theirs=$(pactl list short source-outputs | cut -f1 | sort -n | xargs)
wait "$WATCHER" || true
sleep 0.3
check "MeterStreams names the server's meter streams exactly" "^$theirs\$" "$ours"
check "and there are two of them: the app and the output" '^[0-9]+ [0-9]+$' "$ours"
check "MeterStreams is empty again afterwards" '^$' "$(meter_streams)"
check "the change was announced" '[1-9]' "$(grep -c 'string "MeterStreams"' "$WORK/signals.log" || true)"
gjs -m "$HERE/watch-levels.js" 1 leave-rudely >/dev/null || true; sleep 0.4
check "meters stop when the watcher vanishes" '^0$' "$(pactl list short source-outputs | wc -l)"

echo "Lifecycle"
kill "$TONE"; sleep 0.5
check "a stopped app disappears" '^0$' "$(call GetStreams | grep -c 'SoundMix Test' || true)"
signals=$(grep -o 'member=[A-Za-z]*' "$WORK/signals.log" | sort | uniq -c | tr '\n' ' ' || true)
check "StreamAdded was signalled" 'StreamAdded' "$signals"
check "StreamChanged was signalled" 'StreamChanged' "$signals"
check "StreamRemoved was signalled" 'StreamRemoved' "$signals"
log=$(daemon_log)
check "the daemon logged no warnings" '^0$' "$(grep -ci 'warn\|error\|panic' <<<"$log" || true)"
if [ -n "$INSTALLED" ]; then
    check "the service is still healthy" '^active$' "$(systemctl --user is-active "$UNIT" || true)"
    check "it was never restarted" '^0$' "$(systemctl --user show "$UNIT" -p NRestarts --value)"
fi
sandbox=$(grep -o 'filesystem sandbox: .*' <<<"$log" | head -1 || true)
if [ -n "${EXPECT_SANDBOX:-}" ]; then
    check "the filesystem sandbox is enforced" 'sandbox: (fully|partially) enforced' "$sandbox"
fi

echo
# The kernel decides how much of the sandbox it can enforce.
echo "${sandbox:-filesystem sandbox: not reported}"
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
