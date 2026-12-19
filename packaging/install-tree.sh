#!/bin/sh
# Puts SoundMix's files into a package tree. The Fedora, Ubuntu and Arch packages all
# use it, so the three install exactly the same files.
#
#   packaging/install-tree.sh SOURCE_DIR DEST_DIR
#
# Run packaging/build.sh first. Needs glib-compile-schemas.
set -eu
src="$1"
dest="$2"
# This fills a package tree. It is not an installer: it sets the permissions of every
# folder under DEST_DIR, which must never be done to a live system.
case "$(realpath -m "$dest")" in
    /|/usr|/etc) echo "refusing: $dest is a live system folder, not a package tree" >&2; exit 1 ;;
esac
uuid=soundmix@djshiye.github.io

# The audio engine and the mixer window.
install -Dm755 "$src/target/release/soundmixd" "$dest/usr/bin/soundmixd"
install -Dm755 "$src/target/release/soundmix-mixer" "$dest/usr/bin/soundmix-mixer"

# The engine starts on demand: D-Bus starts it through the systemd user unit the first
# time the top-bar menu or the mixer asks for it. Nothing is enabled at boot.
install -Dm644 "$src/data/dbus/io.github.djshiye.SoundMix.service" "$dest/usr/share/dbus-1/services/io.github.djshiye.SoundMix.service"
install -Dm644 "$src/data/systemd/soundmixd.service" "$dest/usr/lib/systemd/user/soundmixd.service"
install -Dm644 "$src/data/dbus/io.github.djshiye.SoundMix.Mixer1.xml" "$dest/usr/share/dbus-1/interfaces/io.github.djshiye.SoundMix.Mixer1.xml"

# The GNOME Shell extension, for every user of the PC. Its settings schema goes in the system
# schemas folder (compiled there by the distro's glib trigger), not inside the extension: the
# extension finds it through the default schema source. Elite's defaults override
# (90_elite.gschema.override) only works that way, and a copy under schemas/ would be used
# instead of it.
ext="$dest/usr/share/gnome-shell/extensions/$uuid"
install -d "$ext"
cp -R "$src/extension/$uuid/." "$ext/"
install -d "$dest/usr/share/glib-2.0/schemas"
for x in "$ext"/schemas/*.gschema.xml; do
    install -m644 "$x" "$dest/usr/share/glib-2.0/schemas/"
done
rm -rf "$ext/schemas"
glib-compile-schemas --strict --dry-run "$dest/usr/share/glib-2.0/schemas"
find "$ext" -type d -exec chmod 755 {} +
find "$ext" -type f -exec chmod 644 {} +

# Turns the extension on once, at a person's first login after the install (it does nothing
# when Elite is installed: `elite setup` does that there).
install -Dm755 "$src/data/first-run/soundmix-first-run" "$dest/usr/libexec/soundmix-first-run"
install -Dm644 "$src/data/first-run/io.github.djshiye.SoundMix.FirstRun.desktop" "$dest/etc/xdg/autostart/io.github.djshiye.SoundMix.FirstRun.desktop"

# The mixer window in the app grid.
install -Dm644 "$src/mixer/data/io.github.djshiye.SoundMix.desktop" "$dest/usr/share/applications/io.github.djshiye.SoundMix.desktop"
install -Dm644 "$src/mixer/data/io.github.djshiye.SoundMix.svg" "$dest/usr/share/icons/hicolor/scalable/apps/io.github.djshiye.SoundMix.svg"

install -Dm644 "$src/LICENSE" "$dest/usr/share/licenses/soundmix/LICENSE"

# The same permissions whatever the builder's umask was.
find "$dest" -type d -exec chmod 755 {} +
