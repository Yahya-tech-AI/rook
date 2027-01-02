#!/bin/sh
# Rook installer for macOS and Linux.
# Installs into ~/.local/share/rook by default and creates ~/.local/bin/rook.
# Requires Node.js 20 or newer. No admin rights needed.
# Local models are optional. Pick a tier at the prompt (1 low memory, 2 mid range,
# 3 high end, 4 none), or set ROOK_MODELS (for example "qwen3:8b" or none).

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

find_node() {
    if [ -n "${ROOK_NODE:-}" ] && [ -x "$ROOK_NODE" ]; then
        printf '%s' "$ROOK_NODE"
        return 0
    fi
    if command -v node >/dev/null 2>&1; then
        command -v node
        return 0
    fi
    for candidate in \
        /opt/homebrew/bin/node \
        /usr/local/bin/node \
        /usr/bin/node \
        /opt/local/bin/node \
        "$HOME/.volta/bin/node" \
        "$HOME/.local/bin/node" \
        "$HOME/.nodenv/shims/node" \
        "$HOME/.asdf/shims/node"; do
        if [ -x "$candidate" ]; then
            printf '%s' "$candidate"
            return 0
        fi
    done
    # If npm or npx is on PATH, check the same folder for node.
    for tool in npm npx; do
        tool_path=$(command -v "$tool" 2>/dev/null || true)
        if [ -n "$tool_path" ]; then
            tool_dir=$(dirname "$tool_path")
            if [ -x "$tool_dir/node" ]; then
                printf '%s' "$tool_dir/node"
                return 0
            fi
        fi
    done
    for candidate in \
        "$HOME"/.nvm/versions/node/*/bin/node \
        "${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin/node \
        "${FNM_DIR:-$HOME/.local/share/fnm}"/node-versions/*/installation/bin/node; do
        if [ -x "$candidate" ]; then
            printf '%s' "$candidate"
            return 0
        fi
    done
    return 1
}

NODE_BIN=$(find_node || true)
if [ -z "$NODE_BIN" ]; then
    printf '\nRook needs Node.js %s or newer.\n' "$MIN_NODE_MAJOR" >&2
    printf 'Node.js was not found as node, npm, or npx on this computer.\n' >&2
    printf 'Install Node.js from https://nodejs.org/ (choose the LTS version),\n' >&2
    printf 'then run this installer again.\n\n' >&2
    exit 1
fi

NODE_VERSION=$("$NODE_BIN" -p "process.versions.node" 2>/dev/null || true)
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
ESCAPED_NODE=$(printf '%s' "$NODE_BIN" | sed 's/[\\"`$]/\\&/g')
{
    printf '%s\n' '#!/bin/sh'
    printf 'if command -v node >/dev/null 2>&1; then\n'
    printf '    exec node "%s/bin/rook.js" "$@"\n' "$ESCAPED_APP_DIR"
    printf 'fi\n'
    printf 'exec "%s" "%s/bin/rook.js" "$@"\n' "$ESCAPED_NODE" "$ESCAPED_APP_DIR"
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

# Models are optional. Pick the tier for your computer by number, or skip with 4.
SELECTION=""
if [ "${ROOK_MODELS+x}" = "x" ]; then
    SELECTION=$ROOK_MODELS
elif [ -t 0 ]; then
    printf '\nModels are optional. Pick the tier that fits your computer, or none.\n'
    printf '  1) qwen3:4b         2.6 GB  low memory (8 GB RAM, default)\n'
    printf '  2) qwen3:8b         5.2 GB  mid range (16 GB RAM)\n'
    printf '  3) qwen3-coder:30b  19 GB   high end, complex tasks (32 GB RAM)\n'
    printf '  4) none\n'
    printf 'Choose models by number, comma separated (Enter for 1: low memory): '
    ANSWER=""
    if read -r ANSWER; then
        :
    fi
    SELECTION=$ANSWER
    if [ -z "$SELECTION" ]; then
        SELECTION=1
    fi
else
    SELECTION=none
fi

MODELS=""
PICKED_FIRST=""
add_model() {
    case " $MODELS " in
        *" $1 "*) ;;
        *)
            if [ -z "$MODELS" ]; then
                MODELS=$1
            else
                MODELS="$MODELS $1"
            fi
            if [ -z "$PICKED_FIRST" ]; then
                PICKED_FIRST=$1
            fi
            ;;
    esac
}

case "$SELECTION" in
    ''|n|N|none|NONE|0|4|5) SELECTION=none ;;
esac

if [ "$SELECTION" != "none" ]; then
    OLD_IFS=$IFS
    IFS=', '
    set -f
    for pick in $SELECTION; do
        case "$pick" in
            ''|n|N|none|NONE|0|4|5) ;;
            1) add_model qwen3:4b ;;
            2) add_model qwen3:8b ;;
            3) add_model qwen3-coder:30b ;;
            *[!A-Za-z0-9._:/-]*) printf 'Ignoring unknown choice: %s\n' "$pick" ;;
            *) add_model "$pick" ;;
        esac
    done
    set +f
    IFS=$OLD_IFS
fi

PULL_LATER=""
OLLAMA_MISSING=0
if [ -n "$MODELS" ]; then
    if command -v ollama >/dev/null 2>&1; then
        for model in $MODELS; do
            printf '\nDownloading model %s. This can take several minutes.\n' "$model"
            if ! ollama pull "$model"; then
                printf 'Could not download %s. Pull it later: ollama pull %s\n' "$model" "$model"
                PULL_LATER="${PULL_LATER}ollama pull ${model}
"
            fi
        done
    else
        OLLAMA_MISSING=1
        printf '\nOllama is not installed. Models need Ollama.\n'
        printf 'Install it from https://ollama.com/download, then run pull-models.sh.\n'
        for model in $MODELS; do
            PULL_LATER="${PULL_LATER}ollama pull ${model}
"
        done
    fi
fi

PULL_SCRIPT="$INSTALL_DIR/pull-models.sh"
if [ -n "$PULL_LATER" ]; then
    {
        printf '%s\n' '#!/bin/sh'
        printf '%s\n' 'echo "Pulling the Rook models you picked. This can take several minutes."'
        printf '%s' "$PULL_LATER"
    } > "$PULL_SCRIPT" || PULL_SCRIPT=""
    if [ -n "$PULL_SCRIPT" ]; then
        chmod 755 "$PULL_SCRIPT" 2>/dev/null || true
        printf 'Wrote %s\n' "$PULL_SCRIPT"
    fi
fi

# Make the first picked model the default offline model when there is no config yet.
if [ -n "$PICKED_FIRST" ] && [ "$PICKED_FIRST" != "qwen3:4b" ]; then
    ROOK_CFG_DIR=${ROOK_HOME:-"$HOME/.rook"}
    if [ ! -f "$ROOK_CFG_DIR/config.json" ]; then
        if mkdir -p "$ROOK_CFG_DIR" 2>/dev/null; then
            printf '{\n  "profiles": {\n    "local": {\n      "model": "%s"\n    }\n  }\n}\n' "$PICKED_FIRST" > "$ROOK_CFG_DIR/config.json"
            printf 'Default offline model set to %s.\n' "$PICKED_FIRST"
        fi
    fi
fi

# Check that the installed app runs.
VERSION=$("$NODE_BIN" "$APP_DIR/bin/rook.js" --version) || fail "Rook was copied to $APP_DIR, but the check did not run."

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
elif [ "$PATH_IS_SET" -eq 0 ]; then
    printf '  Run: "%s" --offline\n' "$LAUNCHER"
    printf '  Add %s to your PATH to use the rook command from any folder.\n' "$BIN_DIR"
fi
if [ -n "$MODELS" ]; then
    printf '  2. Run: rook --offline\n'
else
    printf '  2. Run: rook --offline   (after you pull a model: ollama pull qwen3:4b)\n'
    printf '     Or use online mode: set ARK_API_KEY, then run: rook --online\n'
fi
if [ "$OLLAMA_MISSING" -eq 1 ] && [ -n "$PULL_SCRIPT" ]; then
    printf '\nModels still need Ollama. After you install it, run:\n  sh %s\n' "$PULL_SCRIPT"
fi
printf '\n'
