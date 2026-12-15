# SoundMix D-Bus API (v1) — contract between the Rust daemon and the UIs

Status: **agreed**. The engine generates the authoritative XML
(`data/dbus/io.github.djshiye.SoundMix.Mixer1.xml`); this page is the UI side's
reading of it. Originally: agreed base (names follow the Rust engine thread's implementation);
the output and level-meter parts are requested additions the UIs treat as optional.
The Rust daemon owns the implementation; both UIs (GNOME Shell popup and the Qt mixer window) are clients.

| | |
|---|---|
| Bus | session bus |
| Well-known name | `io.github.djshiye.SoundMix` |
| Object path | `/io/github/djshiye/SoundMix` |
| Interface | `io.github.djshiye.SoundMix.Mixer1` |

## Stream record — `a{sv}`

Every stream (one per playing app, i.e. a PipeWire/Pulse sink input) is a dict.
Clients must ignore unknown keys, so the daemon can add fields freely.

| key | type | meaning |
|---|---|---|
| `id` | `u` | stable for the life of the stream |
| `app_key` | `s` | stable grouping key, e.g. `firefox` |
| `app_name` | `s` | human name, e.g. "Firefox" |
| `icon_name` | `s` | themed icon name (daemon falls back to `audio-x-generic`) |
| `title` | `s` | media / window title, e.g. "Lo-fi beats — YouTube" (may be empty) |
| `volume` | `d` | linear-cubic "UI" volume, 0.0 – 1.5 (1.0 = 100 %) |
| `muted` | `b` | |
| `active` | `b` | true while audio is actually flowing (not corked / paused) |

## Methods

| method | signature | notes |
|---|---|---|
| `GetStreams` | `() → aa{sv}` | full snapshot |
| `SetVolume` | `(u id, d volume)` | outside 0 – 1.5 or NaN → `InvalidArgs` error |
| `SetMute` | `(u id, b muted)` | |
| `SetAppVolume` | `(s app_key, d volume)` | all streams of one app |
| `SetAppMute` | `(s app_key, b muted)` | |
| *optional, requested:* | | UIs probe and hide the feature if the method is missing |
| `GetOutput` | `() → a{sv}` | default sink: `name s`, `description s`, `icon_name s`, `volume d`, `muted b` |
| `SetOutputVolume` | `(d volume)` | |
| `SetOutputMute` | `(b muted)` | |
| `ListOutputs` | `() → aa{sv}` | same keys as `GetOutput`, plus `default b` |
| `SetDefaultOutput` | `(s name)` | |
| `WatchLevels` | `(b enable)` | reference-counted per D-Bus client (unique name); daemon drops a client's watch when it leaves the bus. Meters cost nothing while nobody watches. |

## Signals

| signal | signature | notes |
|---|---|---|
| `StreamAdded` | `(a{sv} stream)` | |
| `StreamRemoved` | `(u id)` | |
| `StreamChanged` | `(a{sv} stream)` | full record |
| *optional:* `OutputChanged` | `(a{sv} output)` | default sink changed or its volume/mute changed |
| *optional:* `Levels` | `(a(ud) peaks)` | `(id, peak 0.0–1.0)` per active stream, ≤ 30 Hz, only while ≥ 1 watcher; id `0` = output |

## Properties

`ApiVersion` (`u`, read-only) = `1`; `Backend` (`s`) = `pipewire` or `pulseaudio`.

## Security

Session bus only, no system bus, no root. The daemon must not expose any method
that runs commands, reads files, or takes paths.
