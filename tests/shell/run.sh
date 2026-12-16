#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Runs the SoundMix popup inside a throw-away, headless GNOME Shell and drives
# it with virtual input devices. Needs gnome-shell, gjs, dbus and
# glib-compile-schemas; PulseAudio is used when present. Nothing here touches
# your own session: it gets its own D-Bus, home and runtime directory.
#
#   tests/shell/run.sh                    run every check
#   SOUNDMIX_TEST_ONLY=testKeyboard …     run one group
#   SOUNDMIX_TEST_SHOTS=dir …             also save screenshots there
#   SOUNDMIX_TEST_SCHEME=light            light style (default: dark)
#   SOUNDMIX_TEST_HIGH_CONTRAST=1         high contrast
#   SOUNDMIX_TEST_RTL=1                   right-to-left layout
#   SOUNDMIX_TEST_ICON_THEME=Yaru         icon theme (for nicer screenshots)
#
# tests/integration/run.sh uses one more switch, SOUNDMIX_TEST_SESSION=existing:
# the shell then joins the session it is started from (its D-Bus, its audio
# server, the real engine) and loads the installed extension if there is one.
set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
work=$(mktemp -d)
uuid=soundmix@djshiye.github.io
driver=soundmix-test@djshiye.github.io

existing=
[ "${SOUNDMIX_TEST_SESSION:-}" = existing ] && existing=1

export HOME="$work/home"
# The session's own runtime directory holds its D-Bus and audio sockets.
[ -n "$existing" ] || export XDG_RUNTIME_DIR="$work/run"
export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
export SOUNDMIX_REPO="$repo"
export SOUNDMIX_TEST_REPORT="$work/report.txt"
export GSETTINGS_BACKEND=keyfile
export NO_AT_BRIDGE=1
unset WAYLAND_DISPLAY DISPLAY
# Loaded as system extensions, so the shell does not ask extensions.gnome.org
# for updates of them.
extensions="$work/data/gnome-shell/extensions"
export XDG_DATA_DIRS="$work/data:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
mkdir -p "$HOME" "$extensions"
if [ -z "$existing" ]; then
    mkdir -p "$XDG_RUNTIME_DIR"
    chmod 700 "$XDG_RUNTIME_DIR"
fi
[ -n "${SOUNDMIX_TEST_SHOTS:-}" ] && mkdir -p "$SOUNDMIX_TEST_SHOTS"

pids=()
# shellcheck disable=SC2317,SC2329  # not dead code: called by the trap below
cleanup() {
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    wait 2>/dev/null || true
    # Helpers the session started can still be writing for a moment; a folder
    # that will not go away must not turn a passed test into a failed one.
    for _ in 1 2 3; do
        rm -rf "$work" 2>/dev/null && break
        sleep 0.5
    done
}
trap cleanup EXIT

# The shell wants a system bus. A bare container has none (or a dead socket
# left over from an earlier one), so it gets a private, empty stand-in.
if ! gdbus call --system --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.GetId > /dev/null 2>&1; then
    export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$work/system-bus"
    dbus-daemon --session --address="$DBUS_SYSTEM_BUS_ADDRESS" --nofork --nopidfile &
    pids+=($!)
    for _ in $(seq 50); do [ -S "$work/system-bus" ] && break; sleep 0.1; done
fi

# The shell asks systemd-logind about the session whenever /run/systemd/seats
# exists. Installing systemd in a container leaves that folder behind without
# the service, and the shell then fails to start.
if [ -d /run/systemd/seats ] && ! gdbus call --system --dest org.freedesktop.DBus \
        --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.NameHasOwner \
        org.freedesktop.login1 2>/dev/null | grep -q true; then
    echo "not ok - /run/systemd/seats exists but systemd-logind is not running." >&2
    echo "         In a container, remove that empty folder first: rmdir /run/systemd/seats" >&2
    exit 2
fi

if [ -z "$existing" ]; then
    export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
    dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --nofork --nopidfile &
    pids+=($!)
    for _ in $(seq 50); do [ -S "$XDG_RUNTIME_DIR/bus" ] && break; sleep 0.1; done

    if command -v pulseaudio > /dev/null; then
        pulseaudio -n --daemonize=no --exit-idle-time=-1 --log-target=file:"$work/pulse.log" \
            --load="module-null-sink sink_name=speakers sink_properties=device.description=Speakers" \
            --load="module-null-source source_name=microphone description=Microphone" \
            --load=module-native-protocol-unix &
        pids+=($!)
    fi
fi

cp -r "$repo/tests/shell/$driver" "$extensions/"
if [ -n "$existing" ] && [ -d "/usr/share/gnome-shell/extensions/$uuid" ]; then
    echo "# the installed extension is under test (/usr/share/gnome-shell/extensions/$uuid)"
else
    cp -r "$repo/extension/$uuid" "$extensions/"
    glib-compile-schemas "$extensions/$uuid/schemas"
fi

gsettings set org.gnome.shell enabled-extensions "['$uuid', '$driver']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
gsettings set org.gnome.desktop.interface color-scheme "prefer-${SOUNDMIX_TEST_SCHEME:-dark}"
gsettings set org.gnome.desktop.interface enable-animations false
# No banners: a notice from the session itself must not cover a screenshot.
gsettings set org.gnome.desktop.notifications show-banners false
if [ -n "${SOUNDMIX_TEST_ICON_THEME:-}" ]; then
    gsettings set org.gnome.desktop.interface icon-theme "$SOUNDMIX_TEST_ICON_THEME"
fi
if [ -n "${SOUNDMIX_TEST_HIGH_CONTRAST:-}" ]; then
    gsettings set org.gnome.desktop.a11y.interface high-contrast true
fi
if [ -n "${SOUNDMIX_TEST_RTL:-}" ]; then
    export CLUTTER_TEXT_DIRECTION=rtl
fi

# No Xwayland: nothing here needs X11, and it would leave lock files in /tmp.
gnome-shell --headless --no-x11 --virtual-monitor "${SOUNDMIX_TEST_MODE:-1280x800}" \
    > "$work/shell.log" 2>&1 &
shell=$!
pids+=("$shell")

for _ in $(seq "${SOUNDMIX_TEST_TIMEOUT:-240}"); do
    [ -s "$SOUNDMIX_TEST_REPORT" ] && break
    kill -0 "$shell" 2>/dev/null || break
    sleep 1
done

status=0
if [ -s "$SOUNDMIX_TEST_REPORT" ]; then
    cat "$SOUNDMIX_TEST_REPORT"
    grep -q '^not ok' "$SOUNDMIX_TEST_REPORT" && status=1
else
    echo "not ok - the shell produced no report"
    tail -n 40 "$work/shell.log"
    status=1
fi

# The shell log must be clean too: no errors, warnings or deprecation notices
# that come from the extension.
problems=$(grep -nE "JS ERROR|$uuid|[Ss]ound[Mm]ix|deprecat" "$work/shell.log" \
    | grep -vE "$driver" || true)
if [ -n "$problems" ]; then
    echo "not ok - shell log has messages about the extension:"
    grep -nE -A8 "JS ERROR|$uuid|[Ss]ound[Mm]ix|deprecat" "$work/shell.log" | head -n 60
    status=1
else
    echo "ok - shell log is clean"
fi
exit "$status"
