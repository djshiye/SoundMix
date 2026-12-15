# SoundMix D-Bus API (v1) — contract between the Rust daemon and the UIs

Status: **proposed by the UI thread**. The Rust daemon owns the implementation;
both UIs (GNOME Shell popup and the Qt mixer window) are clients.

| | |
|---|---|
| Bus | session bus |
| Well-known name | `io.github.djshiye.SoundMix` |
| Object path | `/io/github/djshiye/SoundMix` |
| Interface | `io.github.djshiye.SoundMix1` |

## Stream record — `a{sv}`

Every stream (one per playing app, i.e. a PipeWire/Pulse sink input) is a dict.
Clients must ignore unknown keys, so the daemon can add fields freely.

| key | type | meaning |
|---|---|---|
| `id` | `u` | stable for the life of the stream |
| `app_name` | `s` | human name, e.g. "Firefox" |
| `app_id` | `s` | desktop-file id without `.desktop`, e.g. `org.mozilla.firefox` (may be empty) |
| `icon_name` | `s` | themed icon name (may be empty; UI falls back to `app_id`, then a generic icon) |
| `title` | `s` | media / window title, e.g. "Lo-fi beats — YouTube" (may be empty) |
| `volume` | `d` | linear-cubic "UI" volume, 0.0 – 1.5 (1.0 = 100 %) |
| `muted` | `b` | |
| `active` | `b` | true while audio is actually flowing (not corked / paused) |
| `pid` | `u` | 0 if unknown |

## Methods

| method | signature | notes |
|---|---|---|
| `GetStreams` | `() → aa{sv}` | full snapshot |
| `SetVolume` | `(u id, d volume)` | clamp to 0 – 1.5 |
| `SetMute` | `(u id, b muted)` | |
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
| `StreamChanged` | `(u id, a{sv} changed)` | only the changed keys |
| `OutputChanged` | `(a{sv} output)` | default sink changed or its volume/mute changed |
| `Levels` | `(a(ud) peaks)` | `(id, peak 0.0–1.0)` per active stream, ≤ 30 Hz, only while ≥ 1 watcher; id `0` = output |

## Properties

`Version` (`u`, read-only) = `1`.

## Security

Session bus only, no system bus, no root. The daemon must not expose any method
that runs commands, reads files, or takes paths.
