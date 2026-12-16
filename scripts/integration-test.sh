#!/usr/bin/env bash
# Installs the built SoundMix package on a booted Ubuntu and runs the popup and the
# mixer window against the real engine.
#
#   scripts/integration-test.sh IMAGE path/to/soundmix.deb [folder for screenshots]
#
# The other tests each prove one half: the engine tests talk to the engine over
# D-Bus, and the popup and mixer tests run against a stand-in engine. This one
# proves the whole thing as a user gets it. It boots IMAGE with systemd, installs
# the package with apt (so the package's own dependency list is what brings Qt and
# GNOME Shell in), logs a normal user in with a session bus and PipeWire, plays
# three test apps, and runs tests/integration/run.sh as that user. The engine is
# the packaged user service, started by D-Bus, inside its sandbox.
#
# Needs docker and a host with cgroup v2 (see scripts/lib/booted.sh).
set -euo pipefail

image=${1:?container image}
deb=$(realpath "${2:?the built .deb}")
shots=${3:-}
here=$(cd "$(dirname "$0")/.." && pwd)
name="soundmix-integration-$$"

[ -f "$deb" ] || { echo "no package at $deb" >&2; exit 2; }
# A missing test must fail here, loudly. A skipped test looks like a passed one.
for script in run.sh test-apps.sh; do
    [ -f "$here/tests/integration/$script" ] || { echo "FAIL  tests/integration/$script is missing" >&2; exit 1; }
done

# What a login needs, and what the test scripts use to drive and read the two
# windows. SoundMix itself and everything it depends on come from the package.
setup='apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends systemd systemd-sysv libpam-systemd dbus-user-session dbus-daemon dbus-bin pipewire pipewire-pulse wireplumber pulseaudio-utils gjs gir1.2-glib-2.0 python3 python3-gi gir1.2-atspi-2.0 at-spi2-core xvfb xauth xdotool imagemagick libglib2.0-bin fonts-cantarell adwaita-icon-theme >/dev/null'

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

booted_start -v "$(dirname "$deb"):/pkg:ro"

echo "--- installing the package"
root bash -c "DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends '/pkg/$(basename "$deb")' >/dev/null"
# shellcheck disable=SC2016  # a dpkg format string, not a shell expression
root dpkg-query -W -f '${Package} ${Version}\n' soundmix gnome-shell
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
