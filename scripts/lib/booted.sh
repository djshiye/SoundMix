# shellcheck shell=bash
# Sourced by the tests that need a booted Linux system (scripts/distro-live-test.sh,
# scripts/integration-test.sh). Not a program of its own.
#
# It boots a container image with systemd as its first process and gives a normal
# user what a desktop login gives: a systemd user manager, a session bus and
# PipeWire. The caller sets these before calling booted_start:
#
#   name    container name (also used for the throwaway image)
#   image   the image to boot
#   setup   the command that installs what the test needs into the image
#   here    the source folder, mounted read-only at /src
#
# Needs docker and a host with cgroup v2. The container is privileged because a
# booting systemd has to manage cgroups and mounts; it is a throwaway on a
# throwaway machine, and booted_cleanup removes it.

# Sourcing this without the four settings is a mistake in the caller: stop at once.
: "${name:?}" "${image:?}" "${setup:?}" "${here:?}"

booted_cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }

# Runs a command in the booted system as root.
root() { docker exec "$name" "$@"; }

# Runs a command as the test user, inside that user's session.
user() {
    docker exec -u tester -w /home/tester \
        -e "XDG_RUNTIME_DIR=/run/user/$uid" -e "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$uid/bus" \
        -e EXPECT_SANDBOX=1 "$name" "$@"
}

# Builds the test image, boots it and creates the user "tester". Extra arguments
# go to docker run (more folders to mount, for example).
booted_start() {
    echo "--- preparing $image"
    # The journal directory makes the journal keep one file per user, as on an
    # installed system, so the test user can read the engine's own log.
    docker build -q -t "$name" - >/dev/null <<DOCKERFILE
FROM $image
RUN $setup && mkdir -p /var/log/journal
DOCKERFILE

    docker run -d --name "$name" --privileged --cgroupns=host \
        --tmpfs /run --tmpfs /run/lock --tmpfs /tmp \
        -v /sys/fs/cgroup:/sys/fs/cgroup:rw -v "$here:/src:ro" "$@" \
        "$name" /usr/lib/systemd/systemd >/dev/null

    echo "--- booting"
    if ! timeout 90 bash -c "until docker exec $name systemctl is-system-running 2>/dev/null | grep -Eq 'running|degraded'; do sleep 1; done"; then
        echo "FAIL  the system did not finish booting"
        docker logs "$name" 2>&1 | tail -30
        return 1
    fi
    root systemctl --version | head -1
    root useradd -m tester
    uid=$(root id -u tester)
}

# Gives the user a session. Call it after everything the session should find at
# its start (the engine's unit and D-Bus files) is installed.
booted_login() {
    # Lingering gives the user a systemd user manager and a session bus, as a desktop login has.
    root loginctl enable-linger tester
    if ! timeout 60 bash -c "until docker exec $name test -S /run/user/$uid/bus; do sleep 0.5; done"; then
        echo "FAIL  the user's session bus did not appear"
        root systemctl status "user@$uid.service" --no-pager | tail -20 || true
        return 1
    fi
    # shellcheck disable=SC2016  # the inner script runs in the container, not here
    echo "session bus: $(user bash -c 'for unit in dbus-broker.service dbus.service; do pid=$(systemctl --user show "$unit" -p MainPID --value); if [ "${pid:-0}" != 0 ]; then cat "/proc/$pid/comm"; exit; fi; done; echo unknown')"

    echo "--- audio"
    user systemctl --user start pipewire.socket pipewire-pulse.socket wireplumber.service
    # A machine without a sound card still gets a dummy output to play to.
    if ! user timeout 30 bash -c 'until pactl list short sinks 2>/dev/null | grep -q .; do sleep 0.5; done'; then
        echo "FAIL  the audio server has no output"
        user systemctl --user status pipewire.service pipewire-pulse.service wireplumber.service --no-pager | tail -40 || true
        return 1
    fi
    user pactl info | grep -E "Server Name|Default Sink"
}

# Prints how the engine's service looks after the tests.
booted_service_report() {
    echo "--- the service"
    user systemctl --user status soundmixd.service --no-pager | head -12 || true
    user journalctl --user -u soundmixd.service --no-pager -o cat | grep -m1 'filesystem sandbox' || true
    user systemd-analyze --user security soundmixd.service --no-pager | tail -1 || true
}
