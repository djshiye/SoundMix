#!/bin/sh
# Builds SoundMix's two programs from this source folder:
#
#   packaging/build.sh
#
#   target/release/soundmixd        the audio engine
#   target/release/soundmix-mixer   the Qt mixer window
#
# Every crate of both is pinned in Cargo.lock, and cargo checks each download
# against the checksum recorded there (--locked refuses any other version).
# Needs: cargo, a C++ compiler, and the Qt 6 base and declarative development files.
set -eu
cd "$(dirname "$0")/.."
cargo build --release --locked --workspace
