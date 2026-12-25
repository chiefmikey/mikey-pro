#!/usr/bin/env bash
# Runs a tool from .venv-build, the Python build environment at the repo root.
# It is untracked, so a linked git worktree borrows the main checkout's.
#
#   scripts/venv-build.sh TOOL [ARGUMENT...]
set -euo pipefail

tool=${1:?usage: venv-build.sh TOOL [ARGUMENT...]}
shift
root=$(cd "$(dirname "$0")/.." && pwd)
if [ ! -x "$root/.venv-build/bin/$tool" ]; then
  common=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)
  root=$(dirname "$common")
fi
exec "$root/.venv-build/bin/$tool" "$@"
