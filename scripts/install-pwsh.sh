#!/bin/sh
# Downloads a pinned PowerShell 7.4.6 into a local folder (default: /tmp/tools/pwsh).
# Used by CI to parse and test the Windows installer scripts on Linux.
# Usage: sh scripts/install-pwsh.sh [dest]
set -eu

PWSH_VERSION=7.4.6
DEST=${1:-/tmp/tools/pwsh}
URL="https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/powershell-${PWSH_VERSION}-linux-x64.tar.gz"

if [ "$(uname -s)" != "Linux" ]; then
    printf 'This script is for Linux only. On macOS use: brew install powershell\n' >&2
    exit 1
fi

mkdir -p "$DEST"
curl -fsSL "$URL" | tar -xz -C "$DEST"
chmod +x "$DEST/pwsh"
"$DEST/pwsh" -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
