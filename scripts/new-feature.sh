#!/usr/bin/env bash
# Start work on a feature in its own worktree next to this repo, on a fresh branch from main:
#   scripts/new-feature.sh recipe-timers   ->   ../kinwall-recipe-timers on branch recipe-timers
# Each worktree gets its own `npm ci` (never symlink node_modules: a branch's install would change
# main's packages). Finish with scripts/finish-feature.sh once the work is on main.
# If anything fails, the half-made worktree and branch are removed so the same name works again.
set -euo pipefail
name=${1:?usage: scripts/new-feature.sh <name>}
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "name must be lowercase letters, digits and dashes: $name" >&2; exit 2; }
root=$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)
cd "$root"
dir="$(dirname "$root")/kinwall-$name"
git show-ref -q --verify "refs/heads/$name" && { echo "branch $name already exists" >&2; exit 1; }
[ -e "$dir" ] && { echo "$dir already exists" >&2; exit 1; }
git fetch -q origin main
# --no-track: don't write an upstream into .git/config, so several of these can run at once.
git worktree add -q --no-track -b "$name" "$dir" origin/main
cleanup() { wait || true # an install still running would write into the folder being removed
  echo "setup failed; removing $dir and branch $name" >&2
  git worktree remove --force "$dir" 2>/dev/null || true; git branch -D -q "$name" 2>/dev/null || true; }
trap cleanup ERR; trap 'cleanup; exit 130' INT TERM
# Install both apps at once; wait on each so either failure stops the script.
(cd "$dir/server" && npm ci --silent) & server=$!
(cd "$dir/web" && npm ci --silent) & web=$!
wait $server; wait $web
trap - ERR INT TERM
# Copy the local code graph (AGENTS.md) so the worktree has one; scripts/graph.sh refreshes it.
if [ -d graphify-out ]; then cp -R graphify-out "$dir/"; fi
echo "Ready: $dir (branch $name). Run scripts/check.sh there before pushing."
