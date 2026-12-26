#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Which checks does a change need? Reads the names of the changed files, one per
# line, and prints "engine=true|false" and "ui=true|false" (for checks.yml).
#
#   git diff --name-only main | scripts/changed-parts.sh
set -euo pipefail

engine=false
ui=false
while IFS= read -r file; do
    case "$file" in
        crates/* | data/* | scripts/* | deny.toml | packaging/soundmix-sign | \
            packaging/sign-test.sh | packaging/sign-update-test.py | .github/workflows/ci.yml)
            engine=true ;;
    esac
    case "$file" in
        extension/* | mixer/* | tests/* | tools/* | data/dbus/* | package.json | \
            package-lock.json | eslint.config.js | .github/workflows/ui.yml)
            ui=true ;;
    esac
    case "$file" in
        Cargo.toml | Cargo.lock | rust-toolchain.toml | scripts/changed-parts.sh | \
            .github/workflows/checks.yml)
            engine=true ui=true ;;
    esac
done
echo "engine=$engine"
echo "ui=$ui"
