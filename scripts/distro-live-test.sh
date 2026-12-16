#!/usr/bin/env bash
# Runs the end-to-end test on a booted copy of a Linux distribution.
#
#   scripts/distro-live-test.sh ubuntu|fedora|arch IMAGE [path/to/soundmixd]
#
# The GitHub runner itself is an older Ubuntu. SoundMix supports GNOME 51, so the
# service has to be proven on the releases that ship it, with their own systemd,
# session bus, PipeWire and WirePlumber. This boots IMAGE with systemd as its first
# process, gives a normal user a login session (systemd user manager, session bus,
# PipeWire), installs the engine the way the packages do, and runs
# scripts/live-test.sh --installed and scripts/bus-gone-test.sh as that user.
#
# Needs docker and a host with cgroup v2 (see scripts/lib/booted.sh).
set -euo pipefail

distro=${1:?ubuntu, fedora or arch}
image=${2:?container image}
bin=${3:-target/release/soundmixd}
here=$(cd "$(dirname "$0")/.." && pwd)
name="soundmix-live-$distro-$$"

case "$distro" in
    ubuntu)
        setup='apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends systemd systemd-sysv libpam-systemd dbus-user-session dbus-daemon dbus-bin pipewire pipewire-pulse wireplumber pulseaudio-utils gjs gir1.2-glib-2.0 python3 >/dev/null'
        shell_version="apt-cache policy gnome-shell | sed -n 's/ *Candidate: //p'"
        ;;
    fedora)
        setup='dnf install -y -q --setopt=install_weak_deps=False systemd systemd-pam dbus-broker dbus-daemon dbus-tools pipewire pipewire-pulseaudio wireplumber pulseaudio-utils gjs python3 gawk >/dev/null'
        shell_version="dnf repoquery -q --latest-limit=1 --qf '%{version}-%{release}\n' gnome-shell.x86_64 2>/dev/null | tail -1"
        ;;
    arch)
        setup='pacman -Syu --noconfirm --needed systemd dbus pipewire pipewire-pulse wireplumber libpulse gjs python gawk >/dev/null'
        shell_version="pacman -Si gnome-shell | sed -n 's/^Version *: //p'"
        ;;
    *) echo "unknown distribution: $distro" >&2; exit 2 ;;
esac

# shellcheck source=scripts/lib/booted.sh
. "$here/scripts/lib/booted.sh"
trap booted_cleanup EXIT

# shellcheck disable=SC2119  # no extra folders to mount
booted_start
echo "GNOME Shell this release installs: $(root bash -c "$shell_version")"
root install -Dm755 "/src/$bin" /usr/bin/soundmixd
root install -Dm644 /src/data/systemd/soundmixd.service /usr/lib/systemd/user/soundmixd.service
root install -Dm644 /src/data/dbus/io.github.djshiye.SoundMix.service /usr/share/dbus-1/services/io.github.djshiye.SoundMix.service
booted_login

echo "--- the unit file"
user systemd-analyze --user verify /usr/lib/systemd/user/soundmixd.service

status=0
echo "--- end-to-end test against the D-Bus-activated service"
user bash /src/scripts/live-test.sh --installed || status=1
echo "--- what it costs with ten apps playing"
user bash /src/scripts/meter-cost.sh --installed || status=1
echo "--- the engine leaves when its session bus goes away"
user bash /src/scripts/bus-gone-test.sh /usr/bin/soundmixd || status=1

booted_service_report
exit "$status"
