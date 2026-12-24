#!/usr/bin/env bash
# Remove a feature worktree and its branch once every commit on it is on main (merged, rebased or
# squashed) and removing the worktree loses nothing: no uncommitted or untracked files, and no
# ignored ones beyond what a rebuild makes again (node_modules, dist, graphify-out). Refuses
# otherwise, naming the files. With no name, lists which worktrees are safe to remove.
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
# A worktree locked with `git worktree lock` (on a removable drive, say) is never removed: its owner
# unlocks it first. Prints "locked" when it is.
locked() { git worktree list --porcelain | awk -v b="refs/heads/$1" '/^worktree /{w=0} $0=="branch "b{w=1} w&&/^locked/{print "locked"; exit}'; }
# Files removing the worktree would lose, one per line. Ignored files count too (.env, .dev.vars,
# data/, *.db, .wrangler/ local state) except regenerable build output. A worktree git can't read
# prints a note, so it's never removed.
kept_files() { [ -n "$1" ] && [ -d "$1" ] || return 0; local out
  out=$(git -C "$1" status --porcelain --ignored 2>&1) || { echo "(git status failed: ${out%%$'\n'*})"; return 0; }
  grep -Ev '^!! (.*/)?(node_modules|dist|dist-demo|graphify-out)/$' <<< "$out" | sed 's/^...//' || true; }
finish() {
  local branch=$1 dir; dir=$(worktree_of "$branch")
  if ! landed "$branch"; then echo "skip $branch: has commits not on main"; return; fi
  if [ -n "$(locked "$branch")" ]; then echo "skip $branch: $dir is locked (git worktree unlock \"$dir\" first)"; return; fi
  local files; files=$(kept_files "$dir")
  if [ -n "$files" ]; then echo "skip $branch: $dir has files that would be lost:"; sed 's/^/  /' <<< "$files"; return; fi
  if [ -n "$dir" ] && ! git worktree remove --force "$dir"; then echo "skip $branch: git could not remove $dir"; return; fi # --force only for regenerable ignored files
  git branch -D -q "$branch" && echo "removed $branch${dir:+ ($dir)}"
}
if [ "${1:-}" = "--all" ] || [ -z "${1:-}" ]; then
  for b in $(git worktree list --porcelain | awk '/^branch refs\/heads\//{sub("refs/heads/","",$2); print $2}' | grep -vx main); do
    if [ "${1:-}" = "--all" ]; then finish "$b"
    elif ! landed "$b"; then echo "in progress: $b"
    elif [ -n "$(locked "$b")" ]; then echo "locked: $b"
    elif [ -n "$(kept_files "$(worktree_of "$b")")" ]; then echo "has files to keep: $b"
    else echo "can remove: $b"; fi
  done
else finish "$1"; fi
