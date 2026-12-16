#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Tests the built mixer window: first that it fails loudly when Qt's QML
# modules are missing, then the real window with real clicks and key presses
# against the stand-in engine (tests/mixer/drive.py).
#
# Needs: xvfb (xvfb-run), xdotool, dbus, gjs, qmake6, python3 with PyGObject
# and the Atspi bindings, at-spi2-core. Nothing here touches your own session.
#
#   tests/mixer/run.sh [path/to/soundmix-mixer]
#   SOUNDMIX_TEST_SHOTS=dir …   also save screenshots there (needs ImageMagick)
set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
binary=${1:-"$repo/mixer/target/release/soundmix-mixer"}
[ -x "$binary" ] || { echo "not ok - no mixer binary at $binary (build it first)"; exit 2; }
binary=$(realpath "$binary")

work=$(mktemp -d)
trap 'rm -rf "$work" 2>/dev/null || true' EXIT
# tests/integration/run.sh sets SOUNDMIX_TEST_SESSION=existing: the window then
# joins the session it is started from (its D-Bus, its audio server, the real
# engine) and is checked against that, see drive.py.
existing=
[ "${SOUNDMIX_TEST_SESSION:-}" = existing ] && existing=1

export HOME="$work/home"
export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
export LC_ALL=C.UTF-8
mkdir -p "$HOME"
if [ -z "$existing" ]; then
    # The session's own runtime directory holds its D-Bus and audio sockets.
    export XDG_RUNTIME_DIR="$work/run"
    mkdir -p "$XDG_RUNTIME_DIR"
    chmod 700 "$XDG_RUNTIME_DIR"
fi
if [ -n "${SOUNDMIX_TEST_SHOTS:-}" ]; then
    command -v import > /dev/null 2>&1 || { echo "not ok - SOUNDMIX_TEST_SHOTS needs ImageMagick (import), which is not installed"; exit 2; }
    mkdir -p "$SOUNDMIX_TEST_SHOTS"
fi
status=0

export QT_QPA_PLATFORM=xcb QT_SCALE_FACTOR=1 QT_QPA_PLATFORMTHEME=
# Qt only builds the screen-reader tree when it sees a screen reader.
export QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1
export SOUNDMIX_MIXER_LOG="$work/mixer.log"

if [ -z "$existing" ]; then
    # 1. A copy of the program that cannot find any QML module must say so and
    #    exit with an error, not sit there without a window.
    mkdir "$work/broken"
    cp "$binary" "$work/broken/soundmix-mixer"
    # (A qt.conf next to a program moves Qt's whole install prefix there, so the
    # copy has to be told where the platform plugins really are.)
    plugins=$(qmake6 -query QT_INSTALL_PLUGINS 2>/dev/null || true)
    [ -d "$plugins" ] || { echo "not ok - qmake6 is needed to find Qt's plugin folder"; exit 2; }
    printf '[Paths]\nPlugins=%s\nQmlImports=%s\n' "$plugins" "$work/no-such-folder" > "$work/broken/qt.conf"
fi

# 2. The real window, with a mouse, a keyboard and a stand-in engine.
cat > "$work/session.sh" <<SESSION
status=0
if [ -z "$existing" ]; then
    code=0
    QT_QPA_PLATFORM=offscreen timeout 20 "$work/broken/soundmix-mixer" > "$work/broken.log" 2>&1 || code=\$?
    if [ "\$code" = 1 ] && grep -q "the mixer window could not be opened" "$work/broken.log" \\
            && grep -q "sudo apt install" "$work/broken.log"; then
        echo "ok - without Qt's QML modules it exits with an error and says what to install"
    else
        echo "not ok - without Qt's QML modules: exit code \$code, output:"
        cat "$work/broken.log"
        status=1
    fi
fi
python3 "$repo/tests/mixer/drive.py" "$binary" || status=1
exit \$status
SESSION
if [ -n "$existing" ]; then
    xvfb-run -a -s "-screen 0 1280x800x24" sh "$work/session.sh" 2> "$work/session.log" || status=1
else
    xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- sh "$work/session.sh" 2> "$work/session.log" || status=1
fi
[ "$status" = 0 ] || { echo "# session log:"; sed 's/^/# /' "$work/session.log"; }

exit "$status"
