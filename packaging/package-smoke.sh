#!/bin/bash
# Checks an installed SoundMix package, the same way on Fedora, Ubuntu and Arch.
#
#   packaging/package-smoke.sh            after installing: everything is there and starts
#   packaging/package-smoke.sh --removed  after removing: nothing is left behind
#
# Needs a session bus for the engine check; starts a private one if there is none.
set -euo pipefail
uuid=soundmix@djshiye.github.io
fail=0
ok()  { echo "  ok    $1"; }
bad() { echo "  FAIL  $1"; fail=1; }
have() { if [ -e "$1" ]; then ok "$1"; else bad "$1 is missing"; fi; }
gone() { if [ -e "$1" ] || [ -L "$1" ]; then bad "$1 is still there"; else ok "$1 is gone"; fi; }

files=(
    /usr/bin/soundmixd
    /usr/bin/soundmix-mixer
    /usr/lib/systemd/user/soundmixd.service
    /usr/share/dbus-1/services/io.github.djshiye.SoundMix.service
    /usr/share/dbus-1/interfaces/io.github.djshiye.SoundMix.Mixer1.xml
    "/usr/share/gnome-shell/extensions/$uuid/metadata.json"
    "/usr/share/gnome-shell/extensions/$uuid/extension.js"
    /usr/share/glib-2.0/schemas/org.gnome.shell.extensions.soundmix.gschema.xml
    /usr/share/applications/io.github.djshiye.SoundMix.desktop
    /usr/share/icons/hicolor/scalable/apps/io.github.djshiye.SoundMix.svg
    /usr/libexec/soundmix-first-run
    /etc/xdg/autostart/io.github.djshiye.SoundMix.FirstRun.desktop
)

if [ "${1:-}" = --removed ]; then
    for f in "${files[@]}"; do gone "$f"; done
    gone /etc/apt/sources.list.d/soundmix.sources
    gone /etc/apt/preferences.d/soundmix.pref
    gone /etc/yum.repos.d/soundmix.repo
    exit "$fail"
fi

for f in "${files[@]}"; do have "$f"; done

# The schema lives in the system folder only: a copy inside the extension would be used instead
# of the system one, and Elite's defaults override would be ignored.
if [ -e "/usr/share/gnome-shell/extensions/$uuid/schemas" ]; then bad "the extension has its own schemas/"; else ok "the extension has no schemas/ of its own"; fi

# Nothing in the package may be writable by anyone but root.
loose="$(find "${files[@]}" "/usr/share/gnome-shell/extensions/$uuid" -perm /022 2>/dev/null | head -5)"
if [ -z "$loose" ]; then ok "no file is writable by others"; else bad "writable by others: $loose"; fi

if soundmixd --version | grep -Eq '^soundmixd [0-9]+\.[0-9]+\.[0-9]+$'; then ok "soundmixd --version"; else bad "soundmixd --version"; fi

# The extension must say it supports the GNOME Shell on this system, or GNOME won't load it.
if command -v gnome-shell >/dev/null 2>&1; then
    major="$(gnome-shell --version | grep -Eo '[0-9]+' | head -1)"
    if grep -Eq "\"$major\"" "/usr/share/gnome-shell/extensions/$uuid/metadata.json"; then
        ok "the extension supports GNOME Shell $major"
    else
        bad "the extension does not list GNOME Shell $major in metadata.json"
    fi
fi

# The mixer links against this system's Qt and finds its QML modules (no display needed).
if ldd /usr/bin/soundmix-mixer | grep -q 'not found'; then bad "soundmix-mixer has missing libraries"; else ok "soundmix-mixer finds its libraries"; fi

# GNOME 51 is a Wayland desktop, so Qt's Wayland plugin has to come with the package.
# Without it the mixer window would fall back to a blurry compatibility mode.
if [ -n "$(find /usr/lib /usr/lib64 -path '*qt6/plugins/platforms/libqwayland*' -print -quit 2>/dev/null)" ]; then
    ok "Qt's Wayland plugin is installed"
else
    bad "Qt's Wayland plugin is missing"
fi

# The mixer window really opens: every QML module it loads is installed. There is no
# screen here, so Qt draws into memory. The mixer exits at once with an error when its
# window cannot be created, so still running after five seconds means it is open.
code=0
QT_QPA_PLATFORM=offscreen timeout 5 soundmix-mixer >"${TMPDIR:-/tmp}/soundmix-mixer-smoke.log" 2>&1 || code=$?
if [ "$code" -eq 124 ] && ! grep -Eiq 'is not installed|failed to load|cannot be created' "${TMPDIR:-/tmp}/soundmix-mixer-smoke.log"; then
    ok "the mixer window opens"
else
    bad "the mixer window did not open (exit $code): $(head -5 "${TMPDIR:-/tmp}/soundmix-mixer-smoke.log")"
fi
rm -f "${TMPDIR:-/tmp}/soundmix-mixer-smoke.log"

# The engine starts and answers on a session bus, started on demand by D-Bus itself,
# and stops again when that session ends.
run_engine_check() {
    local reply
    reply="$(busctl --user get-property io.github.djshiye.SoundMix /io/github/djshiye/SoundMix \
        io.github.djshiye.SoundMix.Mixer1 ApiVersion 2>&1)" || true
    if [ "$reply" = "u 1" ]; then ok "D-Bus starts the engine on demand and it answers"; else bad "engine on D-Bus: $reply"; fi
}
engines() {
    local exe
    for exe in /proc/[0-9]*/exe; do
        if [ "$(readlink "$exe" 2>/dev/null)" = /usr/bin/soundmixd ]; then
            exe="${exe#/proc/}"; echo "${exe%/exe}"
        fi
    done
}
if command -v busctl >/dev/null 2>&1 && command -v dbus-run-session >/dev/null 2>&1; then
    before="$(engines)"
    export -f run_engine_check ok bad
    # A private bus has no systemd behind it, so D-Bus runs the Exec= line itself.
    dbus-run-session -- bash -c run_engine_check || fail=1
    # The private bus is gone now. The engine it started must leave with it.
    left=
    for _ in $(seq 1 30); do
        left="$(comm -13 <(echo "$before") <(engines))"
        [ -z "$left" ] && break
        sleep 0.1
    done
    if [ -z "$left" ]; then
        ok "the engine stops when its session ends"
    else
        bad "the engine is still running after its session ended"
        # Stop what this check started, so nothing is left holding the output open.
        for pid in $left; do kill "$pid" 2>/dev/null || true; done
    fi
else
    echo "  skip  engine on D-Bus (busctl or dbus-run-session not installed)"
fi
exit "$fail"
