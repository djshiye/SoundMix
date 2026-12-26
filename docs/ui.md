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
- **One row per app.** A browser with five noisy tabs is still one row. Its slider sets all of them.
- **Live level meters**, so you can see which app is the loud one.
- **Fast without a mouse.** `Super` + `Shift` + `A` opens the popup (you can change the shortcut). `↑` `↓` pick an app, `←` `→` change its volume, `M` or `Space` mutes it. The popup reminds you of the keys as soon as you use one.
- **Scroll anywhere.** Scroll on a row to nudge that app. Scroll on the top-bar icon to change the output volume. Middle-click the icon to mute everything.
- **Choose where the sound goes.** With more than one output, the line under the output's volume opens a list of them, the same list as in GNOME's own sound menu. People who have Audius get its "Listen on" presets and the Babyface's volumes there instead, and a button that opens it.
- **Follows your system.** Light, dark, high contrast and right-to-left languages come from your GNOME settings.
- **Works with a screen reader.** Every slider and button has a name, and says its volume and whether it is muted.
- **A full mixer window** when you want more room: a small mixing desk with one fader per app.

<div align="center">
<img src="screenshots/mixer-dark.png" width="760" alt="The SoundMix mixer window: one fader with a level meter per app">
</div>

**Many apps at once?** Both scroll, and long names stay readable.

<div align="center">
<img src="screenshots/popup-long-list.png" width="300" alt="The popup with a long list of apps, scrolled">
<img src="screenshots/mixer-many.png" width="430" alt="The mixer window with many apps: names such as Visual Studio Code take two lines">
</div>

## How it fits together

| Part | Where | Built with |
|---|---|---|
| Top-bar popup | [`extension/`](../extension/) | GNOME Shell extension (GJS). GNOME only lets its own toolkit draw inside the top bar. |
| Mixer window | [`mixer/`](../mixer/) | Qt 6 / QML for the interface, Rust for everything else. |
| Engine | [`crates/soundmixd/`](../crates/soundmixd/) | Rust service that talks to PipeWire / PulseAudio. |

The two interfaces talk to the engine over the session D-Bus. The one contract is the engine's interface description, [`data/dbus/io.github.djshiye.SoundMix.Mixer1.xml`](../data/dbus/io.github.djshiye.SoundMix.Mixer1.xml).

**The popup works without the engine.** It then uses GNOME's own volume control and only the level meters are missing. If the engine stops or is a different version, the popup says so in one line and keeps working.

<div align="center">
<img src="screenshots/popup-engine-stopped.png" width="300" alt="Popup when the engine has stopped, with a Restart button">
<img src="screenshots/mixer-engine-missing.png" width="430" alt="Mixer window when the engine is not running">
</div>

## Made for everyone

<div align="center">
<img src="screenshots/popup-keyboard.png" width="270" alt="Popup used with the keyboard: the focused app is highlighted and a line shows the keys">
<img src="screenshots/popup-high-contrast.png" width="270" alt="Popup in high contrast">
<img src="screenshots/popup-rtl.png" width="270" alt="Popup in a right-to-left layout">
</div>
<div align="center">
<img src="screenshots/mixer-light.png" width="270" alt="Mixer window, light style">
<img src="screenshots/mixer-high-contrast.png" width="270" alt="Mixer window in high contrast">
<img src="screenshots/mixer-rtl.png" width="270" alt="Mixer window in a right-to-left layout">
</div>

Keyboard, high contrast, right-to-left and the names a screen reader reads are checked by the automated tests on every change, not only by eye.

### The microphone icon

The level meters work by listening to what your speakers play. GNOME treats anything that listens as a recording, and has a short list of volume tools it ignores for exactly that reason. The extension adds SoundMix's own meters to that list, and nothing else. A meter is not recognised by its name, which any program could copy: the engine tells the extension exactly which streams it opened, and only those are ignored. Any real recording, from any app, lights the microphone icon as before. One known gap: if the extension is turned off and only the mixer window is open next to another volume tool, the icon can show while the window is open.

## Settings

Open them from the gear in the popup. To change the shortcut, select its row and press the new keys.

<div align="center">
<img src="screenshots/popup-settings.png" width="400" alt="SoundMix settings">
<img src="screenshots/popup-settings-shortcut.png" width="400" alt="Choosing a new shortcut">
</div>

## What it needs

| Part | Needs |
|---|---|
| Top-bar popup | GNOME 51. |
| Mixer window | Qt 6.5 or newer with Qt Quick. The packages pull in what is needed. From source, the run-time pieces are: Fedora `qt6-qtdeclarative qt6-qtsvg`, Debian and Ubuntu `qml6-module-qtquick qml6-module-qtquick-window qml6-module-qtquick-layouts qml6-module-qtcore qml6-module-qtqml-workerscript qt6-svg-plugins`, Arch `qt6-declarative qt6-svg`. |

If a Qt piece is missing, the mixer window does not hang around without a window: it prints which packages to install and exits with an error. The SVG piece is optional. Without it, apps whose icon only exists as an SVG get a coloured letter instead.

## Try it from source

**Popup** (GNOME 51):

```sh
cp -r extension/soundmix@djshiye.github.io ~/.local/share/gnome-shell/extensions/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/soundmix@djshiye.github.io/schemas
# log out and back in, then:
gnome-extensions enable soundmix@djshiye.github.io
```

**Mixer window** (needs Rust 1.89 or newer and the Qt 6 development packages for Qt Quick):

```sh
cargo run --release --manifest-path mixer/Cargo.toml
```

**No audio handy?** A stand-in engine serves a few fake apps with moving meters, and the window can be previewed on fake data with no build at all:

```sh
gjs -m tools/mock-engine.js      # pretend engine on the session bus
qml6 mixer/qml/preview.qml       # design preview (the tool is called `qml` on some distros)
```

## Tests

Everything below also runs on every pull request ([`ui.yml`](../.github/workflows/ui.yml)). Nothing touches your own session: each test starts its own throw-away desktop.

```sh
npm ci --ignore-scripts && npx eslint extension tools tests eslint.config.js   # code style
gjs -m tests/unit/grouping.test.js                                            # grouping logic
tests/shell/run.sh                                                            # the popup in a real, headless GNOME Shell 51
cargo test --manifest-path mixer/Cargo.toml                                   # the mixer's Rust code
tests/mixer/run.sh                                                            # the built mixer window
```

`tests/shell/run.sh` loads the extension into GNOME Shell and uses it with a virtual mouse and keyboard: clicks, the wheel, every key, the top-bar icon, a long list, the engine stopping and coming back, the settings window and the microphone icon. `SOUNDMIX_TEST_RTL=1`, `SOUNDMIX_TEST_HIGH_CONTRAST=1` and `SOUNDMIX_TEST_SCHEME=light` run the same checks in those modes. `tests/mixer/run.sh` does the same for the mixer window and reads it the way a screen reader does.

**Against the real engine.** The tests above use a stand-in engine, so one more test runs both interfaces against the real one, with a real audio server and three test apps, and reads every result back from the audio server itself: a click on a slider must change what `pactl` reports, and a change made elsewhere must show up in the open popup and window.

```sh
tests/integration/with-local-engine.sh path/to/soundmixd path/to/soundmix-mixer   # throw-away session, from a build
tests/integration/run.sh                                                         # in a session where the package is installed
```

The package workflow runs `tests/integration/run.sh` on a booted Ubuntu with the built package installed, PipeWire, and the engine running as its sandboxed service.

The mixer window at rest, measured in a container without a graphics card (Qt's software renderer, so a real desktop should do better): about 100 MB of memory of its own, 1% of one processor core with nothing playing and 4% with five level meters moving. The popup lives inside GNOME Shell and asks for levels only while it is open.

Not covered yet: listening to a real screen reader's speech (the tests check the names and values it is given), and how settings behave across real hardware being plugged in and out.

## Privacy and safety

SoundMix runs as you, never as root. It uses only your session's D-Bus, opens no network connections, and reads no files besides its own settings and the names and icons of your installed apps. The interfaces treat everything the engine sends as untrusted: values are type-checked, clamped and size-limited before they are shown.

## License

See [LICENSE](../LICENSE).
