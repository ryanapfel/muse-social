#!/bin/bash
# One-line install:
#   curl -fsSL https://raw.githubusercontent.com/ryanapfel/muse-social/main/install.sh | bash
# Puts muse-social in ~/muse-social (or $MUSE_SOCIAL_DIR), then runs setup.
# Anything after `bash -s --` is passed to setup, e.g. --handle @me --yes.
set -euo pipefail

REPO="https://github.com/ryanapfel/muse-social"
DIR="${MUSE_SOCIAL_DIR:-$HOME/muse-social}"

say() { printf '\n%s\n' "$*"; }
# Questions read from the terminal, since this script itself arrives on stdin.
ask() { [ -r /dev/tty ] && [ -t 1 ] || return 1; printf '%s (y/n) [y]: ' "$1"; read -r a < /dev/tty; [[ -z "$a" || "$a" =~ ^[Yy] ]]; }

[ "$(uname)" = "Darwin" ] || { echo "muse-social schedules its pickups with macOS launchd, so it needs a Mac."; exit 1; }

# Node 22 or newer
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; }
if ! node_ok; then
  if command -v brew >/dev/null && ask "muse-social needs Node 22 or newer. Install it with Homebrew?"; then
    brew install node
  fi
  node_ok || { say "Install Node 22 or newer from https://nodejs.org, then run this again."; exit 1; }
fi

# The code. config.json and the post folders aren't in the repo, so updating never touches them.
# Apple's /usr/bin/git opens an "install developer tools" dialog when they're missing; use the tarball then.
has_git() { command -v git >/dev/null && { [ "$(command -v git)" != /usr/bin/git ] || xcode-select -p >/dev/null 2>&1; }; }
if [ -d "$DIR/.git" ]; then
  say "Updating $DIR"
  git -C "$DIR" pull --ff-only --quiet
elif [ -e "$DIR" ] && [ ! -f "$DIR/bin/muse-social.mjs" ]; then
  echo "$DIR already exists and isn't muse-social. Set MUSE_SOCIAL_DIR to install somewhere else."; exit 1
elif [ ! -e "$DIR" ] && has_git; then
  say "Downloading to $DIR"
  git clone --quiet "$REPO" "$DIR"
else
  say "Downloading to $DIR"
  mkdir -p "$DIR"
  curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" | tar -xz -C "$DIR" --strip-components 1
fi

# Muse Code, from Meta's installer
if ! command -v muse >/dev/null && ! "${SHELL:-/bin/zsh}" -lc 'command -v muse' >/dev/null 2>&1; then
  if ask "Muse Code isn't installed. Install it now (Meta's installer from dev.meta.ai)?"; then
    curl -fsSL https://dev.meta.ai/install.sh | bash
  fi
fi

cd "$DIR"
if [ -r /dev/tty ] && [ -t 1 ]; then
  node bin/muse-social.mjs setup "$@" < /dev/tty
else
  node bin/muse-social.mjs setup "$@"
fi
