#!/bin/sh
# Rook installer for macOS and Linux.
# Installs into ~/.local/share/rook by default and creates ~/.local/bin/rook.
# Requires Node.js 20 or newer. No admin rights needed.

set -eu

MIN_NODE_MAJOR=20

fail() {
    printf '\nRook setup failed: %s\n\n' "$1" >&2
    exit 1
}

if [ -z "${HOME:-}" ]; then
    fail "HOME is not set. Run this installer as your normal user."
fi

BUNDLE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
APP_SOURCE="$BUNDLE_DIR/app"
if [ ! -f "$APP_SOURCE/bin/rook.js" ]; then
    fail "The app folder is missing. Extract the whole archive again and retry."
fi

if ! command -v node >/dev/null 2>&1; then
    printf '\nRook needs Node.js %s or newer.\n' "$MIN_NODE_MAJOR" >&2
    printf 'Install Node.js from https://nodejs.org/ (choose the LTS version),\n' >&2
    printf 'then run this installer again.\n\n' >&2
    exit 1
fi

NODE_VERSION=$(node -p "process.versions.node" 2>/dev/null || true)
NODE_MAJOR=${NODE_VERSION%%.*}
case "$NODE_MAJOR" in
    ''|*[!0-9]*)
        fail "Could not read the Node.js version. The installer saw: ${NODE_VERSION:-nothing}"
        ;;
esac
if [ "$NODE_MAJOR" -lt "$MIN_NODE_MAJOR" ]; then
    printf '\nRook needs Node.js %s or newer. This computer has %s.\n' "$MIN_NODE_MAJOR" "$NODE_VERSION" >&2
    printf 'Install the LTS version from https://nodejs.org/, open a new terminal, then retry.\n\n' >&2
    exit 1
fi

DATA_HOME=${XDG_DATA_HOME:-"$HOME/.local/share"}
INSTALL_DIR=${ROOK_INSTALL_DIR:-"$DATA_HOME/rook"}
BIN_DIR="$HOME/.local/bin"
APP_DIR="$INSTALL_DIR/app"
LAUNCHER="$BIN_DIR/rook"

printf '\nInstalling Rook for Node.js %s...\n' "$NODE_VERSION"

mkdir -p "$INSTALL_DIR" "$BIN_DIR" || fail "Could not create the install folders."
rm -rf "$APP_DIR" || fail "Could not remove the old app folder at $APP_DIR."
cp -R "$APP_SOURCE" "$APP_DIR" || fail "Could not copy the app files to $APP_DIR."

# Write a small launcher that points at the installed app folder.
ESCAPED_APP_DIR=$(printf '%s' "$APP_DIR" | sed 's/[\\"`$]/\\&/g')
{
    printf '%s\n' '#!/bin/sh'
    printf 'exec node "%s/bin/rook.js" "$@"\n' "$ESCAPED_APP_DIR"
} > "$LAUNCHER" || fail "Could not write the launcher at $LAUNCHER."
chmod 755 "$LAUNCHER" || fail "Could not make the launcher executable."

# Add ~/.local/bin to the shell profile when it is not already on PATH.
PATH_IS_SET=0
case ":${PATH}:" in
    *":${BIN_DIR}:"*) PATH_IS_SET=1 ;;
esac

PATH_UPDATED=0
RC_HAS_CONFIGURED_PATH=0
RC_FILE=""
SHELL_NAME=$(basename "${SHELL:-sh}")

add_to_path() {
    case "$SHELL_NAME" in
        zsh) RC_FILE="$HOME/.zshrc" ;;
        bash)
            if [ "$(uname -s 2>/dev/null || true)" = "Darwin" ]; then
                RC_FILE="$HOME/.bash_profile"
            else
                RC_FILE="$HOME/.bashrc"
            fi
            ;;
        fish) RC_FILE="$HOME/.config/fish/config.fish" ;;
        *) RC_FILE="$HOME/.profile" ;;
    esac

    mkdir -p "$(dirname "$RC_FILE")" 2>/dev/null || true
    if [ -f "$RC_FILE" ] && grep -F "rook path" "$RC_FILE" >/dev/null 2>&1; then
        return 2
    fi

    if [ "$SHELL_NAME" = "fish" ]; then
        printf '\n# rook path\nfish_add_path "$HOME/.local/bin"\n' >> "$RC_FILE" || return 1
    else
        printf '\n# rook path\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$RC_FILE" || return 1
    fi
    return 0
}

if [ "$PATH_IS_SET" -eq 0 ]; then
    if add_to_path; then
        PATH_UPDATED=1
        PATH_IS_SET=1
    else
        ADD_PATH_STATUS=$?
        if [ "$ADD_PATH_STATUS" -eq 2 ]; then
            RC_HAS_CONFIGURED_PATH=1
        fi
    fi
fi

# Check that the installed app runs.
VERSION=$(node "$APP_DIR/bin/rook.js" --version) || fail "Rook was copied to $APP_DIR, but the check did not run."

printf '\nRook is installed.\n\n'
printf '  Version:  %s\n' "$VERSION"
printf '  Location: %s\n' "$APP_DIR"
printf '  Command:  %s\n' "$LAUNCHER"
if [ "$PATH_UPDATED" -eq 1 ]; then
    printf '  PATH:     Added %s to %s\n' "$BIN_DIR" "$RC_FILE"
fi
printf '\nNext steps:\n'
if [ "$PATH_UPDATED" -eq 1 ] || [ "$RC_HAS_CONFIGURED_PATH" -eq 1 ]; then
    printf '  1. Open a new terminal (or reload your shell profile).\n'
    printf '  2. Run: rook --offline\n'
elif [ "$PATH_IS_SET" -eq 1 ]; then
    printf '  Run: rook --offline\n'
else
    printf '  Run: "%s" --offline\n' "$LAUNCHER"
    printf '  Add %s to your PATH to use the rook command from any folder.\n' "$BIN_DIR"
fi
printf '\nFor offline tasks, install Ollama and pull a model:\n'
printf '  ollama pull qwen3:4b\n\n'
