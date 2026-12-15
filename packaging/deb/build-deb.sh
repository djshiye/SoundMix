#!/bin/sh
# Builds the Ubuntu/Debian package: packaging/deb/build-deb.sh VERSION OUT_DIR
# Run from the source folder, after packaging/build.sh. Needs dpkg-dev and
# glib-compile-schemas (libglib2.0-bin).
set -eu
ver="$1"
out="$2"
case "$ver" in *[!0-9.]*|'') echo "bad version: $ver" >&2; exit 1 ;; esac
src="$(pwd)"
arch="$(dpkg --print-architecture)"
root="$(mktemp -d)"
work="$(mktemp -d)"
trap 'rm -rf "$root" "$work"' EXIT
chmod 755 "$root"
sh packaging/install-tree.sh "$src" "$root"
# Debian keeps licences with the docs.
install -d "$root/usr/share/doc/soundmix"
mv "$root/usr/share/licenses/soundmix/LICENSE" "$root/usr/share/doc/soundmix/copyright"
rm -r "$root/usr/share/licenses"
# The repository it updates from, its key and the pin that lets only soundmix through.
# The source and the pin are not conffiles: postinst puts them in /etc/apt from here and
# postrm takes them out again, so `apt remove` never leaves a source whose key is gone.
install -Dm644 packaging/deb/soundmix.sources "$root/usr/share/soundmix/apt/soundmix.sources"
install -Dm644 packaging/deb/soundmix.pref "$root/usr/share/soundmix/apt/soundmix.pref"
install -Dm644 packaging/RPM-GPG-KEY-soundmix "$root/usr/share/keyrings/soundmix.asc"

# The libraries the two programs link (the C library, Qt): asked of dpkg, never guessed.
mkdir -p "$work/debian"
printf 'Source: soundmix\n\nPackage: soundmix\nArchitecture: any\n' > "$work/debian/control"
shlibs="$(cd "$work" && dpkg-shlibdeps -O -e "$root/usr/bin/soundmixd" -e "$root/usr/bin/soundmix-mixer" | sed -n 's/^shlibs:Depends=//p')"
[ -n "$shlibs" ] || { echo "dpkg-shlibdeps found no libraries" >&2; exit 1; }

find "$root" -type d -exec chmod 755 {} +
install -d "$root/DEBIAN"
size="$(du -sk --exclude=DEBIAN "$root" | cut -f1)"
sed -e "s/@VERSION@/$ver-1/" -e "s/@ARCH@/$arch/" -e "s/@SIZE@/$size/" -e "s|@SHLIBS@|$shlibs|" \
    packaging/deb/control.in > "$root/DEBIAN/control"
install -m755 packaging/deb/postinst "$root/DEBIAN/"
# postrm knows our source and pin by their entries (comments aside), as postinst does.
entries_sum() { sed -e 's/[[:space:]]*$//' -e '/^#/d' -e '/^$/d' "$1" | sha256sum | cut -d' ' -f1; }
sed -e "s/@SOURCES_SUM@/$(entries_sum packaging/deb/soundmix.sources)/" \
    -e "s/@PREF_SUM@/$(entries_sum packaging/deb/soundmix.pref)/" packaging/deb/postrm > "$root/DEBIAN/postrm"
chmod 755 "$root/DEBIAN/postrm"
# No conffiles on purpose. dpkg keeps a conffile on `apt remove` (only purge deletes it),
# which would leave the first-login entry in /etc/xdg/autostart pointing at a helper that
# is gone. As a plain file it leaves with the package. To switch it off for one person,
# put a file of the same name with Hidden=true in ~/.config/autostart.
(cd "$root" && find . -path ./DEBIAN -prune -o -type f -printf '%P\n' | LC_ALL=C sort | xargs -d '\n' md5sum) > "$root/DEBIAN/md5sums"
mkdir -p "$out"
# xz for both members, so the signing script can read the control file with Python alone.
SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct 2>/dev/null || date +%s)}" \
    dpkg-deb --root-owner-group -Zxz --build "$root" "$out/soundmix_${ver}-1_${arch}.deb" >/dev/null
echo "$out/soundmix_${ver}-1_${arch}.deb"
