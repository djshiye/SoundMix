#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Checks every crate SoundMix is built from against deny.toml: known
# vulnerabilities, licences, sources, no C libraries. Fetches the checker as a
# release binary and runs it only if it has exactly the checksum below (the same
# value its publisher prints next to the file).
set -euo pipefail

version=0.22.3
sha256=f035cdae94653ba549241b4ef9e442b35649e9f7f5c1ee462381571763a9ff8c

cd "$(dirname "${BASH_SOURCE[0]}")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
file="cargo-deny-$version-x86_64-unknown-linux-musl.tar.gz"
curl -fsSLo "$dir/$file" "https://github.com/EmbarkStudios/cargo-deny/releases/download/$version/$file"
echo "$sha256  $dir/$file" | sha256sum -c -
tar -xzf "$dir/$file" -C "$dir" --strip-components=1 --no-same-owner
"$dir/cargo-deny" --locked check
