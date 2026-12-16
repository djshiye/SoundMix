#!/usr/bin/env bash
# Installs the built SoundMix package on a booted Linux and runs the popup and the
# mixer window against the real engine.
#
#   scripts/integration-test.sh ubuntu|fedora|arch IMAGE path/to/package [folder for screenshots]
#
# The other tests each prove one half: the engine tests talk to the engine over
# D-Bus, and the popup and mixer tests run against a stand-in engine. This one
# proves the whole thing as a user gets it. It boots IMAGE with systemd, installs
# the package with the system's package manager (so the package's own dependency
# list is what brings Qt and GNOME Shell in), logs a normal user in with a session
# bus and PipeWire, plays
# three test apps, and runs tests/integration/run.sh as that user. The engine is
# the packaged user service, started by D-Bus, inside its sandbox.
#
# Needs docker and a host with cgroup v2 (see scripts/lib/booted.sh).
set -euo pipefail

distro=${1:?ubuntu, fedora or arch}
image=${2:?container image}
package=$(realpath "${3:?the built package}")
shots=${4:-}
here=$(cd "$(dirname "$0")/.." && pwd)
name="soundmix-integration-$distro-$$"

[ -f "$package" ] || { echo "no package at $package" >&2; exit 2; }
# A missing test must fail here, loudly. A skipped test looks like a passed one.
for script in run.sh test-apps.sh; do
    [ -f "$here/tests/integration/$script" ] || { echo "FAIL  tests/integration/$script is missing" >&2; exit 1; }
done

# setup: what a login needs, and what the test scripts use to drive and read the two
# windows (a virtual display, a virtual mouse and keyboard, the screen-reader
# interface, a screenshot tool). SoundMix itself and everything it depends on come
# from the package. install: the command a user would type for a local package file.
file="/pkg/$(basename "$package")"
case "$distro" in
    ubuntu)
        setup='apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends systemd systemd-sysv libpam-systemd dbus-user-session dbus-daemon dbus-bin pipewire pipewire-pulse wireplumber pulseaudio-utils gjs gir1.2-glib-2.0 python3 python3-gi gir1.2-atspi-2.0 at-spi2-core xvfb xauth xdotool imagemagick libglib2.0-bin fonts-cantarell adwaita-icon-theme >/dev/null'
        install="DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends '$file' >/dev/null"
        versions="dpkg-query -W -f '\${Package} \${Version}\n' soundmix gnome-shell"
        ;;
    fedora)
        # The tools are asked for by the program they provide, so a renamed package
        # does not break the test.
        setup='dnf install -y -q --setopt=install_weak_deps=False systemd systemd-pam dbus-broker dbus-daemon dbus-tools pipewire pipewire-pulseaudio wireplumber pulseaudio-utils gjs python3 gawk python3-gobject at-spi2-core /usr/bin/xvfb-run /usr/bin/xauth /usr/bin/xdotool /usr/bin/import /usr/bin/gdbus abattis-cantarell-fonts adwaita-icon-theme >/dev/null'
        install="dnf install -y -q --setopt=install_weak_deps=False '$file' >/dev/null"
        versions='rpm -q soundmix gnome-shell'
        ;;
    arch)
        setup='pacman -Syu --noconfirm --needed systemd dbus pipewire pipewire-pulse wireplumber libpulse gjs python gawk python-gobject at-spi2-core xorg-server-xvfb xorg-xauth xdotool imagemagick glib2 cantarell-fonts adwaita-icon-theme >/dev/null'
        install="pacman -U --noconfirm '$file' >/dev/null"
        versions='pacman -Q soundmix gnome-shell'
        ;;
    *) echo "unknown distribution: $distro" >&2; exit 2 ;;
esac

# shellcheck source=scripts/lib/booted.sh
. "$here/scripts/lib/booted.sh"

# shellcheck disable=SC2329  # not dead code: called by the trap below
save_shots() {
    [ -n "$shots" ] || return 0
    mkdir -p "$shots"
    # /tmp is a memory-backed folder inside the container, which docker cp cannot read.
    docker exec "$name" tar -C /tmp/shots -cf - . 2>/dev/null | tar -C "$shots" -xf - 2>/dev/null || true
}
trap 'save_shots; booted_cleanup' EXIT

booted_start -v "$(dirname "$package"):/pkg:ro"

echo "--- installing the package"
root bash -c "$install"
root bash -c "$versions"
root gnome-shell --version
booted_login

echo "--- three apps start playing"
user bash /src/tests/integration/test-apps.sh start /tmp/test-apps

status=0
echo "--- the popup and the mixer window against the real engine"
user env SOUNDMIX_TEST_SHOTS=/tmp/shots bash /src/tests/integration/run.sh || status=1

# The tests must have talked to the packaged service, not to a stand-in. Ask the
# session bus who owns SoundMix's name right now.
echo "--- which engine answered"
owner=$(user busctl --user status io.github.djshiye.SoundMix 2>/dev/null || true)
pid=$(sed -n 's/^PID=//p' <<<"$owner")
unit=$(sed -n 's/^UserUnit=//p' <<<"$owner")
exe=$(root readlink "/proc/${pid:-none}/exe" 2>/dev/null || true)
if [ "$exe" = /usr/bin/soundmixd ] && [ "$unit" = soundmixd.service ]; then
    echo "ok    the packaged engine, running as the user's service, owns the D-Bus name"
else
    echo "FAIL  the D-Bus name is not held by the packaged service (program: ${exe:-none}, unit: ${unit:-none})"
    status=1
fi

user bash /src/tests/integration/test-apps.sh stop /tmp/test-apps || true
booted_service_report
exit "$status"
