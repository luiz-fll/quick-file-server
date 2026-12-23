#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

missing=0

check_command() {
  local command_name="$1"
  local hint="$2"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Missing required command '$command_name': $hint" >&2
    missing=1
  fi
}

check_command git "install Git"
check_command bun "install Bun 1.5 or newer (https://bun.com/docs/installation)"
check_command gjs "install GJS and the GNOME libraries (see docs/development.md)"
check_command gh "install the GitHub CLI (https://cli.github.com/)"

if [ "$missing" -ne 0 ]; then
  echo >&2
  echo "Install the missing tools, then run this script again. See docs/development.md." >&2
  exit 1
fi

echo "Installing dependencies with bun install..."
bun install --frozen-lockfile

git config core.hooksPath .githooks
echo "Configured Git hooks path: .githooks"

if ! gh auth status >/dev/null 2>&1; then
  echo "Warning: gh is not authenticated yet. Run 'gh auth login' before using GitHub workflows." >&2
fi

echo
echo "Development environment ready."
echo "Run 'bun run check' to lint, type-check, test, and validate specs."
