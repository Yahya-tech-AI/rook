#!/bin/sh
# Installs the pinned NSIS 3.13 into a local folder (default: /tmp/tools/nsis).
# Used by CI and local builds. No root access needed (deb files are unpacked, not installed).
# After it runs, use:
#   MAKENSIS=<dest>/root/usr/bin/makensis
#   NSISDIR=<dest>/root/usr/share/nsis
# Usage: sh scripts/install-nsis.sh [dest]
set -eu

NSIS_VERSION=3.13-1
DEST=${1:-/tmp/tools/nsis}
BASE=https://deb.debian.org/debian/pool/main/n/nsis
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$DEST"
curl -fsSL -o "$TMP/nsis.deb" "$BASE/nsis_${NSIS_VERSION}_amd64.deb"
curl -fsSL -o "$TMP/nsis-common.deb" "$BASE/nsis-common_${NSIS_VERSION}_all.deb"
dpkg-deb -x "$TMP/nsis-common.deb" "$DEST/root"
dpkg-deb -x "$TMP/nsis.deb" "$DEST/root"
NSISDIR="$DEST/root/usr/share/nsis" "$DEST/root/usr/bin/makensis" -VERSION
printf 'MAKENSIS=%s\nNSISDIR=%s\n' "$DEST/root/usr/bin/makensis" "$DEST/root/usr/share/nsis"
