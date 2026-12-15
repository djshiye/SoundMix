<!-- The interface half of the project README. The engine work owns README.md and
     can lift any section or screenshot from here. -->
<div align="center">

<img src="../mixer/data/io.github.djshiye.SoundMix.svg" width="96" alt="">

# SoundMix

**Per-app volume, right in the GNOME top bar.**

See every app that is making sound. Drag a slider. Done.
No more digging through Settings.

<img src="screenshots/popup-dark.png" width="410" alt="The SoundMix popup in the top bar, dark style">
<img src="screenshots/popup-light.png" width="410" alt="The SoundMix popup in the top bar, light style">

</div>

## What you get

- **One click from the top bar.** Every app that is playing, each with its own slider and mute button.
- **Live level meters**, so you can see which app is the loud one.
- **Fast without a mouse.** `Super` + `Shift` + `V` opens the popup. `↑` `↓` pick an app, `←` `→` change its volume, `M` mutes it.
- **Scroll anywhere.** Scroll on a row to nudge that app. Scroll on the top-bar icon to change the output volume. Middle-click the icon to mute everything.
- **Follows your system.** Light, dark and high-contrast come from your GNOME theme.
- **A full mixer window** when you want more room: a small mixing desk with one fader per app.

<div align="center">
<img src="screenshots/mixer-dark.png" width="760" alt="The SoundMix mixer window: one fader with a level meter per app">
</div>

## How it fits together

| Part | Where | Built with |
|---|---|---|
| Top-bar popup | [`extension/`](../extension/) | GNOME Shell extension (GJS). GNOME only lets its own toolkit draw inside the top bar. |
| Mixer window | [`mixer/`](../mixer/) | Qt 6 / QML for the interface, Rust for everything else. |
| Engine | repo root | Rust service that talks to PipeWire / PulseAudio. |

The two interfaces talk to the engine over the session D-Bus. The contract is in [`dbus-api.md`](dbus-api.md).

**The popup works without the engine.** It then uses GNOME's own volume control and only the level meters are missing. If the engine stops or is a different version, the popup says so in one line and keeps working.

<div align="center">
<img src="screenshots/popup-engine-stopped.png" width="300" alt="Popup when the engine has stopped, with a Restart button">
<img src="screenshots/mixer-engine-missing.png" width="430" alt="Mixer window when the engine is not running">
</div>

## Settings

Open them from the gear in the popup.

<div align="center">
<img src="screenshots/popup-settings.png" width="520" alt="SoundMix settings">
</div>

## Try it from source

**Popup** (GNOME Shell 46 or newer):

```sh
cp -r extension/soundmix@djshiye.github.io ~/.local/share/gnome-shell/extensions/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/soundmix@djshiye.github.io/schemas
# log out and back in, then:
gnome-extensions enable soundmix@djshiye.github.io
```

**Mixer window** (needs Rust and the Qt 6 development packages for Qt Quick):

```sh
cargo run --release --manifest-path mixer/Cargo.toml
```

**No audio handy?** A stand-in engine serves a few fake apps with moving meters, and the window can be previewed on fake data with no build at all:

```sh
gjs -m tools/mock-engine.js      # pretend engine on the session bus
qml6 mixer/qml/preview.qml       # design preview (the tool is called `qml` on some distros)
```

## Privacy and safety

SoundMix runs as you, never as root. It uses only your session's D-Bus, opens no network connections and reads no files besides its own settings. The interfaces treat everything the engine sends as untrusted: values are type-checked, clamped and size-limited before they are shown.

## License

See [LICENSE](../LICENSE).
