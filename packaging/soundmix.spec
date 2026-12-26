Name:           soundmix
Version:        0.9.1
Release:        1%{?dist}
Summary:        Per-app volume in the GNOME top bar
# The licence of SoundMix itself. The Rust crates built into the two programs have their
# own licences; Cargo.lock names each of them.
License:        Apache-2.0
URL:            https://github.com/djshiye/SoundMix
Source0:        %{url}/archive/v%{version}/soundmix-%{version}.tar.gz
# Two compiled programs: this package is for one kind of PC only.
ExclusiveArch:  x86_64

# The release build already strips both programs (Cargo.toml: strip = true), so there is
# nothing for a debuginfo package to hold, and nothing for rpm to strip again.
%global debug_package %{nil}
%global __strip /bin/true
%global _build_id_links none
%global _missing_build_ids_terminate_build 0

# Rust 1.89 or newer, a C++17 compiler and Qt 6 (the mixer window), qmake6 on PATH
# (qt6-qtbase-devel has it) for cxx-qt, and glib-compile-schemas for the extension.
BuildRequires:  cargo
BuildRequires:  rust
BuildRequires:  gcc-c++
BuildRequires:  qt6-qtbase-devel
BuildRequires:  qt6-qtdeclarative-devel
BuildRequires:  glib2
BuildRequires:  systemd-rpm-macros
# For the store files' checks in %%check.
BuildRequires:  desktop-file-utils

# The libraries the two programs link (the C library, Qt) are found by rpm itself. These
# are the parts it cannot see: the QML modules the mixer loads when it runs (QtQuick with
# Window, Layouts, QtCore and WorkerScript are all in qt6-qtdeclarative), the GNOME Shell the extension runs in, an audio server that speaks
# the PulseAudio protocol (PipeWire's or PulseAudio itself) and the session bus.
# GNOME 51 is the one supported GNOME (Fedora 45). Older ones stay out here; the
# extension's metadata.json is what keeps it off a GNOME it was not tested with.
Requires:       gnome-shell >= 51
Requires:       (pipewire-pulseaudio or pulseaudio)
Requires:       qt6-qtbase
Requires:       qt6-qtdeclarative
# GNOME 51 is a Wayland desktop: the mixer window needs Qt's Wayland plugin.
Requires:       qt6-qtwayland
Requires:       dbus
# Lets the mixer show app icons that only exist as SVG. Without it they show as a letter.
Recommends:     qt6-qtsvg

%description
See every app that is making sound and set its volume or mute it, straight from the
top bar. Comes with a full mixer window and live level meters. Works with PipeWire
and PulseAudio.

%prep
%autosetup -n soundmix-%{version}

%build
# Cargo downloads the crates this build needs, so the build needs the network (the build
# containers in CI have it). Every crate is pinned by the checksums in Cargo.lock, and
# packaging/build.sh uses --locked, so cargo refuses a crate that is not exactly the one
# recorded there. The downloads are kept in the build folder, not
# in the home folder of whoever builds.
export CARGO_HOME="$PWD/.cargo-home"
sh packaging/build.sh

%install
# The same script the Ubuntu and Arch packages use, so all three install the same files.
sh packaging/install-tree.sh "$PWD" %{buildroot}
# Where `dnf upgrade` finds new versions.
install -Dm644 packaging/soundmix.repo %{buildroot}%{_sysconfdir}/yum.repos.d/soundmix.repo
# The public key that the packages in that repository are signed with.
install -Dm644 packaging/RPM-GPG-KEY-soundmix %{buildroot}%{_sysconfdir}/pki/rpm-gpg/RPM-GPG-KEY-soundmix

%check
# Nothing here needs a login session or an audio server.
# The files the software centres and GNOME read must be valid: an invalid one is dropped silently.
desktop-file-validate %{buildroot}%{_datadir}/applications/io.github.djshiye.SoundMix.desktop
desktop-file-validate %{buildroot}%{_sysconfdir}/xdg/autostart/io.github.djshiye.SoundMix.FirstRun.desktop
# The engine says the same version as the package.
test "$(%{buildroot}%{_bindir}/soundmixd --version)" = "soundmixd %{version}"

# No scriptlets. The engine is started on demand by D-Bus through its systemd user unit,
# and nothing is enabled at boot, so there is nothing to turn on, off or stop here. The
# extension is turned on at each person's first login by soundmix-first-run, and the
# icon and desktop caches are refreshed by rpm's own file triggers.

%files
%dir %{_licensedir}/%{name}
%license %{_licensedir}/%{name}/LICENSE
%{_bindir}/soundmixd
%{_bindir}/soundmix-mixer
%{_userunitdir}/soundmixd.service
%{_datadir}/dbus-1/services/io.github.djshiye.SoundMix.service
%{_datadir}/dbus-1/interfaces/io.github.djshiye.SoundMix.Mixer1.xml
%{_datadir}/gnome-shell/extensions/soundmix@djshiye.github.io/
# The extension's schema is in the system folder, compiled by glib2's own file trigger.
%{_datadir}/glib-2.0/schemas/org.gnome.shell.extensions.soundmix.gschema.xml
%{_libexecdir}/soundmix-first-run
%config(noreplace) %{_sysconfdir}/xdg/autostart/io.github.djshiye.SoundMix.FirstRun.desktop
%{_datadir}/applications/io.github.djshiye.SoundMix.desktop
%{_datadir}/icons/hicolor/scalable/apps/io.github.djshiye.SoundMix.svg
%config(noreplace) %{_sysconfdir}/yum.repos.d/soundmix.repo
%{_sysconfdir}/pki/rpm-gpg/RPM-GPG-KEY-soundmix

%changelog
* Sat Dec 26 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.9.1-1
- "Listen on" presets and Babyface volumes in the popup, with Audius 1.2.0 or newer

* Sat Dec 26 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.9.0-1
- Choose the output from the popup; a button for Audius when it is installed

* Sat Dec 26 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.1.3-1
- Popup works with the engine from login on; meters no longer freeze; no volume leap when a fader is dragged below 100%; quick mute presses, keyboard focus and right-to-left fixes

* Sat Dec 19 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.1.2-1
- Packages for Elite 0.2: each app installs from its own signed repository, and takes over its files from the old Elite package

* Wed Dec 16 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.1.1-1
- Fix startup races, slider jump, double mute and stale meters; fewer engine system calls

* Tue Dec 15 2026 Dino Klisura <115914552+djshiye@users.noreply.github.com> - 0.1.0-1
- First release
