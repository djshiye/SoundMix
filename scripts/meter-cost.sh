#!/usr/bin/env bash
# Measures what the engine costs with many apps playing.
#
#   scripts/meter-cost.sh [path/to/soundmixd]
#   scripts/meter-cost.sh --installed
#
# Plays ten quiet tones as ten separate apps and reads the engine's own CPU time
# from the kernel (/proc/PID/stat) over two ten-second windows:
#
#   idle       ten apps playing, nobody watching the meters
#   metering   a client watching the meters of all ten apps and the output
#
# Prints both as a share of one CPU core, with the engine's memory, and fails if
# either is over its budget. The budgets are several times what is normally
# measured, so a failure means a real regression and not a busy test machine.
#
# Needs a session bus, PipeWire (with pipewire-pulse) or PulseAudio, and the tools
# pactl, paplay, busctl, gjs and python3. With --installed it measures the installed
# systemd user service instead of a binary it starts itself.
set -euo pipefail

INSTALLED=
if [ "${1:-}" = --installed ]; then INSTALLED=1; shift; fi
BIN=${1:-target/release/soundmixd}
APPS=10
SECONDS_EACH=10
IDLE_BUDGET=0.5       # percent of one core
METERING_BUDGET=5.0   # percent of one core
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
NAME=io.github.djshiye.SoundMix
OBJ=/io/github/djshiye/SoundMix
IFACE=$NAME.Mixer1
tones=() daemon=""

for tool in pactl paplay busctl gjs python3; do
    command -v "$tool" >/dev/null 2>&1 || { echo "FAIL  this test needs $tool, which is not installed"; exit 2; }
done

cleanup() {
    for pid in "${tones[@]}" "$daemon"; do
        if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
    done
    rm -rf "$WORK"
}
trap cleanup EXIT
# This script must never stop without saying where.
trap 'echo "FAIL  meter-cost.sh stopped at line $LINENO"' ERR

python3 - "$WORK/tone.wav" <<'PY'
import math, struct, sys, wave
with wave.open(sys.argv[1], "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000)
    second = b"".join(struct.pack("<hh", *(int(3000 * math.sin(i * 440 * math.tau / 48000)),) * 2) for i in range(48000))
    w.writeframes(second * 120)
PY

if [ -n "$INSTALLED" ]; then
    busctl --user get-property "$NAME" "$OBJ" "$IFACE" ApiVersion >/dev/null
    pid=$(systemctl --user show soundmixd.service -p MainPID --value)
else
    "$BIN" 2>"$WORK/daemon.log" & daemon=$!
    pid=$daemon
    for _ in $(seq 1 50); do
        busctl --user get-property "$NAME" "$OBJ" "$IFACE" ApiVersion >/dev/null 2>&1 && break
        sleep 0.1
    done
fi
[ -d "/proc/$pid" ] || { echo "FAIL  the engine is not running"; exit 1; }

for n in $(seq 1 "$APPS"); do
    paplay --client-name="SoundMix Cost Test $n" --stream-name="Tone $n" "$WORK/tone.wav" & tones+=($!)
done
streams=0
for _ in $(seq 1 50); do
    # No match yet is an answer (zero), not a reason to stop.
    streams=$(busctl --user call "$NAME" "$OBJ" "$IFACE" GetStreams | { grep -o 'SoundMix Cost Test [0-9]*' || true; } | sort -u | wc -l)
    [ "$streams" -ge "$APPS" ] && break
    sleep 0.2
done
if [ "$streams" -lt "$APPS" ]; then echo "FAIL  only $streams of $APPS test apps showed up in the engine"; exit 1; fi

# CPU time the engine has used so far, in clock ticks (user + system).
ticks() { awk '{ sub(/.*\) /, ""); print $12 + $13 }' "/proc/$pid/stat"; }
hz=$(getconf CLK_TCK)
share() { awk -v t="$1" -v hz="$hz" -v s="$SECONDS_EACH" 'BEGIN { printf "%.2f", 100 * t / hz / s }'; }
over() { awk -v a="$1" -v b="$2" 'BEGIN { exit !(a > b) }'; }

before=$(ticks); sleep "$SECONDS_EACH"; idle=$(share $(( $(ticks) - before )))

before=$(ticks)
levels=$(gjs -m "$HERE/watch-levels.js" "$SECONDS_EACH")
metering=$(share $(( $(ticks) - before )))
metered=$(grep -c '^id=' <<<"$levels" || true)
rate=$(grep -o 'steady=[0-9.]*/s' <<<"$levels" | head -1 || true)
memory=$(awk '/^VmRSS:/ { printf "%.1f MB", $2 / 1024 }' "/proc/$pid/status")
threads=$(awk '/^Threads:/ { print $2 }' "/proc/$pid/status")

echo "$(pactl info | sed -n 's/^Server Name: //p'), $APPS apps playing"
echo "  idle, nobody watching:      $idle % of one core"
echo "  metering $metered streams (${rate:-no rate}):  $metering % of one core"
echo "  memory $memory, $threads thread(s)"

status=0
# All ten apps and the output must really have been metered, or the number means nothing.
if [ "$metered" -le "$APPS" ]; then echo "FAIL  only $metered streams were metered, expected $((APPS + 1))"; status=1; fi
if over "$idle" "$IDLE_BUDGET"; then echo "FAIL  idle cost is over the budget of $IDLE_BUDGET %"; status=1; fi
if over "$metering" "$METERING_BUDGET"; then echo "FAIL  metering cost is over the budget of $METERING_BUDGET %"; status=1; fi
exit "$status"
