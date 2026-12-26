# soundmixd

The SoundMix audio engine. A small per-user daemon that tells the UIs which
apps are playing sound, changes their volume and mute state, and meters them
live. The GNOME Shell popup and the Qt mixer window are both thin clients of
it over the session D-Bus.

| | |
|---|---|
| Bus name | `io.github.djshiye.SoundMix` (session bus) |
| Object | `/io/github/djshiye/SoundMix` |
| Interface | `io.github.djshiye.SoundMix.Mixer1` |
| Contract | [`data/dbus/io.github.djshiye.SoundMix.Mixer1.xml`](../../data/dbus/io.github.djshiye.SoundMix.Mixer1.xml) |

The XML file is generated from `src/dbus.rs` and a unit test fails if the two
ever differ, so it is safe to build a client against it.

## What it adds over GNOME's built-in stream list

GNOME Shell can already list streams through its private `Gvc` library, but
only inside the shell process. The engine exists for four things `Gvc` does
not give you:

- **Live meters.** Peak levels per app and for the output, measured by the
  audio server, at up to 30 updates a second, and only while a client asks.
- **One backend for every UI.** The shell popup and the Qt window see the
  same state and the same ids, and neither links an audio library.
- **Proper names and icons.** Streams that call themselves `spotify` with no
  icon are matched to their desktop entry.
- **Grouping.** Every stream carries an `app_key`, and `SetAppVolume` /
  `SetAppMute` act on all streams of one app at once.

## Design

```
 GNOME Shell popup ─┐                       ┌─ PipeWire (pipewire-pulse)
                    ├─ D-Bus ─ soundmixd ───┤        or
 Qt mixer window ───┘                       └─ PulseAudio
```

- **Pure Rust, no C libraries.** The audio side speaks the PulseAudio native
  protocol directly (`pulseaudio` crate for the wire format, our own tokio
  transport in `src/pulse/conn.rs`). PipeWire and PulseAudio both serve that
  protocol, so one code path covers both. D-Bus is `zbus`. `unsafe` is
  forbidden for the whole workspace.
- **Event driven.** One task (`src/engine.rs`) owns all state and reacts to
  audio-server events, D-Bus calls and meter data. Nothing is polled. The
  only timer is the reconnect backoff while the audio server is down.
- **Self-healing.** If the audio server restarts, clients get `StreamRemoved`
  for everything, calls answer `Unavailable`, and the engine reconnects.
  If it ever misses events it reloads the full state and reports the
  difference.

| File | Job |
|---|---|
| `src/model.rs` | Data types and pure logic (volume maths, app identity). No I/O. |
| `src/desktop.rs` | Read-only index of desktop entries, for names and icons. |
| `src/sandbox.rs` | Landlock filesystem sandbox, entered before any thread starts. |
| `src/pulse/conn.rs` | Async client for the audio protocol. |
| `src/engine.rs` | The state machine. |
| `src/dbus.rs` | Argument validation and the D-Bus interface. |

## Security

- Runs as the logged-in user. No root, no polkit, no setuid.
- Opens exactly two sockets, both local (`AF_UNIX`): the session bus and the
  audio server. No network code is compiled in.
- Runs no commands and writes no files. It reads desktop entries (standard
  XDG directories only, size capped) and the audio server's cookie, which is
  never logged.
- Every D-Bus argument is validated: volumes must be finite and are clamped
  to 0–150 %, text is length and character checked, and an output can only be
  selected by a name the engine itself reported.
- Text that comes from other apps (names, titles) is stripped of control
  characters and length capped before it reaches a UI.
- The systemd unit (`data/systemd/soundmixd.service`) adds a seccomp filter,
  `NoNewPrivileges`, `RestrictAddressFamilies=AF_UNIX`, a 64 MB memory cap, and
  a read-only view of the system and the home folder where the system lets a
  user service have one. CI starts the unit for real, with and without that.
- The daemon sandboxes itself with Landlock (`src/sandbox.rs`) before it
  starts any thread. It can then read only the application directories it
  scans (and where their symlinks point), the audio server's cookie and the
  machine id. It can write, create and execute nothing, open no TCP or UDP
  ports and signal no other process. On Linux 7.1 and later it can also
  connect only to the audio server's socket directory and the session bus.
  This needs no privileges, so it works in a user unit on any distribution.
  The log says how much of it the kernel enforces.

  Its limits: it is best effort, so a kernel without Landlock runs the daemon
  unconfined, and an older kernel enforces only what it knows. An application
  directory that does not exist when the daemon starts stays unreadable until
  the next start. Landlock does not restrict `stat` and other metadata calls,
  so the daemon can still see that files exist, just not read them.

## Cost

With ten apps playing: 0 % CPU while nobody watches the meters, about 1 % of
one core while a client watches all ten and the output, under 5 MB of memory,
one thread, a 2.5 MB binary.

`scripts/meter-cost.sh` measures this from the kernel's own CPU accounting.
CI runs it on every change, on each tested system, and fails if idle cost
goes over 0.5 % or metering over 5 % of a core.

## Known limits

- **GNOME's microphone icon.** Level meters are listening streams on what
  apps play, and GNOME counts every listening stream as a recording. The
  engine therefore says exactly which of the audio server's recording
  streams are its meters: the `MeterStreams` property lists them by the
  server's own index and announces every change. The extension uses that to
  keep the icon honest. The meters also carry a fixed app id
  (`io.github.djshiye.SoundMix`) and stream name (`Peak detect`), which are
  part of the contract. With the extension switched off and only the mixer
  window open, the icon does show while the window is open.
- **First meter value on PulseAudio.** On PipeWire the first level arrives
  within about 0.25 s. PulseAudio itself can take up to about 2 s to start a
  meter stream. After that both deliver 20 to 30 levels a second.

## Build and test

```sh
cargo build --release          # needs Rust 1.89+, nothing else
cargo test                     # unit tests and scripted-server scenarios
cargo clippy --all-targets     # must be silent
scripts/live-test.sh           # end-to-end checks against your real audio server
scripts/meter-cost.sh          # CPU and memory with ten apps playing
scripts/bus-gone-test.sh       # the engine leaves when its session bus does
```

`scripts/live-test.sh` plays a quiet tone for a few seconds and drives the
daemon over D-Bus. It needs `pactl`, `paplay`, `busctl`, `dbus-monitor`, `gjs`
and `python3`. With `--installed` it tests the installed systemd user service
instead of a binary it starts itself.

CI (`.github/workflows/ci.yml`) runs all of this on every change to the engine, and runs
the `--installed` test on a GitHub runner with PipeWire and with PulseAudio,
and on booted Fedora 45, Ubuntu 26.10 and Arch Linux, the releases that ship
GNOME 51 (`scripts/distro-live-test.sh`).

When the packages are built (`.github/workflows/packages.yml`), one more test
runs the whole product: `scripts/integration-test.sh` installs each built
package on a booted copy of its own system (Fedora 45, Ubuntu 26.10, Arch
Linux), logs a user in, plays three apps and runs the popup and the mixer
window against the packaged engine (`tests/integration/run.sh`). It fails
unless the packaged user service is the one that owns the D-Bus name.

Try it by hand:

```sh
target/release/soundmixd &
busctl --user call io.github.djshiye.SoundMix /io/github/djshiye/SoundMix \
    io.github.djshiye.SoundMix.Mixer1 GetStreams
```

Set `SOUNDMIX_LOG=debug` for more logging.
