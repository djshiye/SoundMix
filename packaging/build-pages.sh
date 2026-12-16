#!/bin/sh
# Builds the front page of the GitHub Pages site (pages.yml). Usage:
#   packaging/build-pages.sh SITE_DIR VERSION
# It only adds index.html and never replaces anything already in SITE_DIR (the signed
# rpms/, apt/, arch/ repositories, the key, the .repo file and version.txt).
set -eu
site=$1
version=$2
printf '%s' "$version" | grep -Eqx '[0-9A-Za-z.~^_+-]+' || { echo "bad version: $version"; exit 1; }
[ -d "$site" ] || { echo "no site folder: $site"; exit 1; }
[ ! -e "$site/index.html" ] || { echo "refusing: index.html is already in $site"; exit 1; }

# The version was checked above: only letters, digits and . ~ ^ _ + - get this far,
# so it is safe inside HTML.
cat > "$site/index.html" <<PAGE
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SoundMix package repository</title>
</head>
<body>
<h1>SoundMix</h1>
<p>Per-app volume in the GNOME top bar. Current version: $version.</p>
<p>This site holds the signed package repositories for Fedora, Ubuntu and Arch Linux.
Install SoundMix with the commands in the
<a href="https://github.com/djshiye/SoundMix#install">README</a>.
Everything here is signed with the maintainer's OpenPGP key:
<a href="RPM-GPG-KEY-soundmix">RPM-GPG-KEY-soundmix</a>
(fingerprint D49A 3081 6825 7FDB F9D5 AE14 BD1A C1C6 F56A 7252).</p>
</body>
</html>
PAGE
