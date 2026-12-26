<div align="center">

<img src="mixer/data/io.github.djshiye.SoundMix.svg" width="104" alt="">

# SoundMix

**Per-app volume, right in the GNOME top bar.**

See every app that is making sound. Drag a slider. Done.<br>
No more digging through Settings.

<img src="docs/screenshots/popup-dark.png" width="400" alt="The SoundMix popup open from the top bar on GNOME 51, dark style: the output and one row per app, each with a slider, a mute button and a live level meter">
<img src="docs/screenshots/popup-light.png" width="400" alt="The same popup in light style">

Made for **GNOME 51** on **Fedora 45**, **Ubuntu 26.10** and **Arch Linux**.<br>
Works with **PipeWire** and **PulseAudio** ([one small difference](#if-something-is-off)).

</div>

## Install

One line for your Linux. Paste it into a terminal, then log out and back in: the SoundMix icon is in the top bar.
From then on your normal system update brings every new version.

SoundMix is installed for everyone who uses this PC. It switches itself on once, at each person's next login. Whoever switches it off in the Extensions app keeps it off.

**Fedora**

<!-- install-line: dnf -->
```sh
k=$(mktemp) && curl -fsSLo "$k" https://djshiye.github.io/SoundMix/RPM-GPG-KEY-soundmix && { [ "$(gpg --show-keys --with-colons "$k" | awk -F: '$1 == "pub" { getline; print $10 }')" = D49A308168257FDBF9D5AE14BD1AC1C6F56A7252 ] || { echo "Stopped: not the SoundMix key."; false; }; } && sudo install -Dm644 "$k" /etc/pki/rpm-gpg/RPM-GPG-KEY-soundmix && sudo rpm --import "$k" && printf '[soundmix-setup]\nname=SoundMix\nbaseurl=https://djshiye.github.io/SoundMix/rpms/\nincludepkgs=soundmix\ngpgcheck=1\nrepo_gpgcheck=1\ngpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-soundmix\nmetadata_expire=1h\n' | sudo tee /etc/yum.repos.d/soundmix-setup.repo >/dev/null && sudo dnf install soundmix; sudo rm -f /etc/yum.repos.d/soundmix-setup.repo
```

**Ubuntu**

<!-- install-line: apt -->
```sh
k=$(mktemp) && wget -qO "$k" https://djshiye.github.io/SoundMix/RPM-GPG-KEY-soundmix && { [ "$(gpg --show-keys --with-colons "$k" | awk -F: '$1 == "pub" { getline; print $10 }')" = D49A308168257FDBF9D5AE14BD1AC1C6F56A7252 ] || { echo "Stopped: not the SoundMix key."; false; }; } && sudo install -Dm644 "$k" /usr/share/keyrings/soundmix.asc && printf 'Types: deb\nURIs: https://djshiye.github.io/SoundMix/apt/\nSuites: ./\nSigned-By: /usr/share/keyrings/soundmix.asc\n' | sudo tee /etc/apt/sources.list.d/soundmix-setup.sources >/dev/null && sudo apt update && sudo apt install soundmix; sudo rm -f /etc/apt/sources.list.d/soundmix-setup.sources
```

**Arch Linux**

<!-- install-line: pacman -->
```sh
k=$(mktemp) && curl -fsSLo "$k" https://djshiye.github.io/SoundMix/RPM-GPG-KEY-soundmix && { [ "$(gpg --show-keys --with-colons "$k" | awk -F: '$1 == "pub" { getline; print $10 }')" = D49A308168257FDBF9D5AE14BD1AC1C6F56A7252 ] || { echo "Stopped: not the SoundMix key."; false; }; } && sudo pacman-key --add "$k" && sudo pacman-key --lsign-key D49A308168257FDBF9D5AE14BD1AC1C6F56A7252 && { grep -q '^\[soundmix\]' /etc/pacman.conf || printf '\n[soundmix]\nSigLevel = Required DatabaseRequired\nServer = https://djshiye.github.io/SoundMix/arch\n' | sudo tee -a /etc/pacman.conf >/dev/null; } && sudo pacman -Syu soundmix
```

<details>
<summary><b>What that line does</b> (nothing is piped into a shell, nothing is trusted unchecked)</summary>

1. Downloads the public signing key to a temporary file.
2. Stops unless the key's fingerprint is exactly `D49A 3081 6825 7FDB F9D5 AE14 BD1A C1C6 F56A 7252` and it is the only key in the file.
3. Tells your package manager to trust that one key, for the SoundMix repository only.
4. Installs `soundmix` from the signed repository on this project's GitHub Pages. Your package manager checks the signature of the package and of the repository index.

The package brings its own repository entry, so updates come with `dnf upgrade`, `apt upgrade` or `pacman -Syu`. On Arch the line runs a full `-Syu`, because Arch does not support installing one package onto an out-of-date system.
Packages are built by GitHub Actions and signed on the maintainer's own PC. The private key is never online. [How signing works](docs/SIGNING.md).

</details>

## What you get

- **One click from the top bar.** Every app that is playing, each with its own slider and mute button.
- **Live level meters**, so you can see which app is the loud one.
- **Fast without a mouse.** `Super` + `Shift` + `A` opens the popup. `↑` `↓` pick an app, `←` `→` change its volume, `M` mutes it.
- **Scroll anywhere.** Scroll on a row to nudge that app. Scroll on the top-bar icon to change the output volume. Middle-click the icon to mute everything.
- **Follows your system.** Light, dark and high-contrast come from your GNOME theme.
- **Choose where the sound goes.** Speakers, headphones, HDMI: when there is more than one output, the popup lists them.
- **A full mixer window** when you want more room: a small mixing desk with one fader per app.
- **Works with [Audius](https://github.com/djshiye/audius).** If you use it for your RME Babyface, the popup switches between headphones and speakers and sets their volume, with Audius's own quiet starts and limits. That needs Audius 1.2.0 or newer. With an older one you get a button that opens it. Either takes the place of the list of outputs.
- **Costs nothing when idle.** The engine starts on demand, sleeps until something changes, and meters only while you are looking.

<div align="center">
<img src="docs/screenshots/mixer-dark.png" width="760" alt="The SoundMix mixer window: one fader with a level meter per app">
</div>

## Settings

Open them from the gear in the popup.

<div align="center">
<img src="docs/screenshots/popup-settings.png" width="520" alt="SoundMix settings">
</div>

## Safe by design

- **No root, no network.** The engine runs as you, talks only to your session's audio server and D-Bus, and never opens a network connection.
- **Locked down.** On your disk it can read the folders that list your installed apps, Flatpak's included (for names and icons), the sound server's folder with its access key, and this computer's ID (both to connect), and nothing else. It cannot write files or start programs. Linux enforces this (Landlock and a system-call filter), not good intentions.
- **Signed end to end.** Every package and every repository index is signed. Your package manager refuses anything else.
- **Written in Rust**, with `unsafe` code forbidden in the engine and no C libraries in it.

## Remove

| Linux | Command |
|---|---|
| Fedora | `sudo dnf remove soundmix` |
| Ubuntu | `sudo apt remove soundmix` |
| Arch | `sudo pacman -Rns soundmix`, then delete the `[soundmix]` block from `/etc/pacman.conf` |

Your volumes are kept by the audio server itself, so nothing is lost and nothing is left behind.

## If something is off

- **The install stops over `gnome-shell`.** SoundMix needs GNOME 51. Fedora 44 and Ubuntu 26.04 have GNOME 50, so the package manager refuses and changes nothing. Check yours with `gnome-shell --version`.
- **No icon in the top bar after installing.** Log out and back in once. Then check that it is on: `gnome-extensions enable soundmix@djshiye.github.io`.
- **The popup says the engine stopped.** Press **Restart** in the popup. To see why it stopped: `journalctl --user -u soundmixd -b`.
- **Level meters take a moment to start.** With PipeWire, which Fedora, Ubuntu and Arch use, they move at once. With PulseAudio the first movement can take about two seconds after the popup opens.
- **Found a bug?** [Report it with this short form](https://github.com/djshiye/SoundMix/issues/new?template=bug.yml).
- **Found a security problem?** Please [report it privately](SECURITY.md).

What changed in each version is in the [changelog](CHANGELOG.md).

## How it fits together

| Part | What it is | Built with |
|---|---|---|
| Top-bar popup | [`extension/`](extension/) | A GNOME Shell extension. GNOME only lets its own toolkit draw inside the top bar. |
| Mixer window | [`mixer/`](mixer/) | Qt 6 / QML for the interface, Rust for everything else. |
| Engine | [`crates/soundmixd/`](crates/soundmixd/) | A small Rust service that talks to PipeWire or PulseAudio. |

The popup and the mixer talk to the engine over the session D-Bus. The contract is one file: [`io.github.djshiye.SoundMix.Mixer1.xml`](data/dbus/io.github.djshiye.SoundMix.Mixer1.xml).
The popup also works without the engine: it then uses GNOME's own volume control, and only the level meters are missing.

## From source

You need Rust 1.89 or newer, a C++ compiler and the Qt 6 development packages (base and declarative).

```sh
git clone https://github.com/djshiye/SoundMix && cd SoundMix
sh packaging/build.sh        # builds the engine and the mixer window
```

To try the result without installing anything system-wide, follow [the interface guide](docs/ui.md#try-it-from-source). The packages above are the supported way to install.

More for developers: the [engine](crates/soundmixd/README.md), the [interface](docs/ui.md), [signing and releases](docs/SIGNING.md).

## License

[Apache-2.0](LICENSE)
