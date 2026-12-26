#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Prints the release notes of one version: its part of CHANGELOG.md, and how to
# install. Fails when CHANGELOG.md has nothing about that version.
#
#   packaging/release-notes.sh 0.9.0
set -euo pipefail

version=${1:?which version?}
changelog="$(dirname "${BASH_SOURCE[0]}")/../CHANGELOG.md"
notes=$(awk -v version="$version" '
    /^## / { found = ($2 == version); next }
    found' "$changelog")
if [ -z "${notes//[[:space:]]/}" ]; then
    echo "CHANGELOG.md has no entry for $version" >&2
    exit 1
fi
printf '%s\n\n%s\n' "$(sed '/./,$!d' <<< "$notes")" \
    "Already have SoundMix? Your normal system update brings this version. New here? [How to install on Fedora, Ubuntu and Arch](https://github.com/djshiye/SoundMix#install)."
