#!/usr/bin/env bash
# Remove a feature worktree and its branch once every commit on it is on main (merged, rebased or
# squashed) and the worktree has no uncommitted or untracked files. Refuses otherwise. With no
# name, lists which worktrees are safe to remove.
#   scripts/finish-feature.sh recipe-timers      scripts/finish-feature.sh --all
set -euo pipefail
cd "$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
git fetch -q origin main
landed() { # every commit has an equivalent on main (git cherry prints no "+"), or the whole branch
  # does as one squashed commit: the branch's changes as a single commit on its merge base.
  [ -z "$(git cherry origin/main "$1" 2>/dev/null | grep '^+' || true)" ] && return 0
  local base squash; base=$(git merge-base origin/main "$1") || return 1
  squash=$(git commit-tree "$1^{tree}" -p "$base" -m squash) || return 1
  [ -z "$(git cherry origin/main "$squash" 2>/dev/null | grep '^+' || true)" ]; }
worktree_of() { git worktree list --porcelain | awk -v b="refs/heads/$1" '/^worktree /{w=substr($0, 10)} $0=="branch "b{print w}'; }
dirty() { [ -n "$1" ] && [ -d "$1" ] && [ -n "$(git -C "$1" status --porcelain)" ]; }
finish() {
  local branch=$1 dir; dir=$(worktree_of "$branch")
  if ! landed "$branch"; then echo "skip $branch: has commits not on main"; return; fi
  if dirty "$dir"; then echo "skip $branch: $dir has uncommitted or untracked files"; return; fi
  [ -n "$dir" ] && git worktree remove --force "$dir" # --force only for ignored files (node_modules)
  git branch -D -q "$branch" && echo "removed $branch${dir:+ ($dir)}"
}
if [ "${1:-}" = "--all" ] || [ -z "${1:-}" ]; then
  for b in $(git worktree list --porcelain | awk '/^branch refs\/heads\//{sub("refs/heads/","",$2); print $2}' | grep -vx main); do
    if [ "${1:-}" = "--all" ]; then finish "$b"
    elif ! landed "$b"; then echo "in progress: $b"
    elif dirty "$(worktree_of "$b")"; then echo "uncommitted files: $b"
    else echo "can remove: $b"; fi
  done
else finish "$1"; fi
