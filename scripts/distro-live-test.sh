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
# Needs docker and a host with cgroup v2. The container is privileged because a
# booting systemd needs to manage cgroups and mounts; it is a throwaway on a
# throwaway machine, and it is removed when the script ends.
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

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "--- preparing $image"
# The journal directory makes the journal keep one file per user, as on an installed
# system, so the test user can read the engine's own log.
docker build -q -t "$name" - >/dev/null <<EOF
FROM $image
RUN $setup && mkdir -p /var/log/journal
EOF

docker run -d --name "$name" --privileged --cgroupns=host \
    --tmpfs /run --tmpfs /run/lock --tmpfs /tmp \
    -v /sys/fs/cgroup:/sys/fs/cgroup:rw -v "$here:/src:ro" \
    "$name" /usr/lib/systemd/systemd >/dev/null
root() { docker exec "$name" "$@"; }

echo "--- booting"
if ! timeout 90 bash -c "until docker exec $name systemctl is-system-running 2>/dev/null | grep -Eq 'running|degraded'; do sleep 1; done"; then
    echo "FAIL  the system did not finish booting"; docker logs "$name" 2>&1 | tail -30; exit 1
fi
root systemctl --version | head -1
echo "GNOME Shell this release installs: $(root bash -c "$shell_version")"

root useradd -m tester
uid=$(root id -u tester)
root install -Dm755 "/src/$bin" /usr/bin/soundmixd
root install -Dm644 /src/data/systemd/soundmixd.service /usr/lib/systemd/user/soundmixd.service
root install -Dm644 /src/data/dbus/io.github.djshiye.SoundMix.service /usr/share/dbus-1/services/io.github.djshiye.SoundMix.service
# Lingering gives the user a systemd user manager and a session bus, as a desktop login has.
root loginctl enable-linger tester
if ! timeout 60 bash -c "until docker exec $name test -S /run/user/$uid/bus; do sleep 0.5; done"; then
    echo "FAIL  the user's session bus did not appear"
    root systemctl status "user@$uid.service" --no-pager | tail -20 || true
    exit 1
fi

user() {
    docker exec -u tester -w /home/tester \
        -e "XDG_RUNTIME_DIR=/run/user/$uid" -e "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$uid/bus" \
        -e EXPECT_SANDBOX=1 "$name" "$@"
}

echo "session bus: $(user bash -c 'for unit in dbus-broker.service dbus.service; do pid=$(systemctl --user show "$unit" -p MainPID --value); if [ "${pid:-0}" != 0 ]; then cat "/proc/$pid/comm"; exit; fi; done; echo unknown')"

echo "--- audio"
user systemctl --user start pipewire.socket pipewire-pulse.socket wireplumber.service
# A machine without a sound card still gets a dummy output to play to.
if ! user timeout 30 bash -c 'until pactl list short sinks 2>/dev/null | grep -q .; do sleep 0.5; done'; then
    echo "FAIL  the audio server has no output"
    user systemctl --user status pipewire.service pipewire-pulse.service wireplumber.service --no-pager | tail -40 || true
    exit 1
fi
user pactl info | grep -E "Server Name|Default Sink"

echo "--- the unit file"
user systemd-analyze --user verify /usr/lib/systemd/user/soundmixd.service

status=0
echo "--- end-to-end test against the D-Bus-activated service"
user bash /src/scripts/live-test.sh --installed || status=1
echo "--- what it costs with ten apps playing"
user bash /src/scripts/meter-cost.sh --installed || status=1
echo "--- the engine leaves when its session bus goes away"
user bash /src/scripts/bus-gone-test.sh /usr/bin/soundmixd || status=1

echo "--- the service"
user systemctl --user status soundmixd.service --no-pager | head -12 || true
user journalctl --user -u soundmixd.service --no-pager -o cat | grep -m1 'filesystem sandbox' || true
user systemd-analyze --user security soundmixd.service --no-pager | tail -1 || true
exit "$status"
