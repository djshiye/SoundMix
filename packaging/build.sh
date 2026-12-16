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

# The mixer must use Qt's public interface only. A program that reaches into
# Qt's private one works with exactly one Qt point release, so the package
# would stop installing at the next Qt update.
if command -v objdump >/dev/null 2>&1; then
    if objdump -T target/release/soundmix-mixer | grep -q PRIVATE_API; then
        echo "soundmix-mixer uses private Qt symbols:" >&2
        objdump -T target/release/soundmix-mixer | grep PRIVATE_API >&2
        exit 1
    fi
else
    echo "objdump is missing, so the private Qt symbol check cannot run" >&2
    exit 1
fi
