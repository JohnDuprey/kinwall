#!/usr/bin/env bash
# Runs the real finish-feature.sh in a throwaway repo: a landed worktree is removed only when
# nothing in it would be lost (regenerable ignored files like node_modules are fine).
set -euo pipefail
script="$(cd "$(dirname "$0")" && pwd)/finish-feature.sh"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
git init -q --bare -b main "$tmp/origin.git"
git clone -q "$tmp/origin.git" "$tmp/repo" 2>/dev/null; cd "$tmp/repo"
mkdir scripts && cp "$script" scripts/ && printf 'node_modules\ndata/\n*.db\n.env\n' > .gitignore && mkdir web && echo {} > web/package.json
git add . && git commit -qm init && git push -q origin HEAD:main
fails=0
# new_wt <name> [landed]: a worktree on its own branch with one commit, pushed to main if landed.
new_wt() { git fetch -q origin main; git worktree add -q -b "$1" "../$1" origin/main; echo "$1" > "../$1/$1.txt"
  git -C "../$1" add . && git -C "../$1" commit -qm "$1"
  if [ "${2:-}" = landed ]; then git -C "../$1" push -q origin HEAD:main; fi; }
expect() { local name=$1 want=$2 pattern=$3 out; out=$(scripts/finish-feature.sh "$name" 2>&1 | tr "\n" " " || true)
  local got=kept; [ -d "../$name" ] || got=removed
  if [ "$got" = "$want" ] && grep -q -- "$pattern" <<< "$out"; then echo "ok   $name: $got"
  else echo "FAIL $name: $got (wanted $want, output matching '$pattern'): $out"; fails=1; fi; }

new_wt env landed; echo SECRET=1 > ../env/.env
expect env kept "skip env: .*\.env"
new_wt modules landed; mkdir -p ../modules/node_modules/x ../modules/web/node_modules; touch ../modules/node_modules/x/i.js ../modules/web/node_modules/a
expect modules removed "removed modules"
new_wt db landed; mkdir ../db/data; touch ../db/data/kinwall.db
expect db kept "skip db: .*data/"
new_wt untracked landed; touch ../untracked/notes.txt
expect untracked kept "skip untracked: .*notes.txt"
new_wt broken landed; echo "gitdir: $tmp/nowhere" > ../broken/.git
expect broken kept "skip broken: .*git status failed"
new_wt unlanded
expect unlanded kept "skip unlanded: has commits not on main"
new_wt locked landed; git worktree lock --reason "on a USB drive" ../locked
expect locked kept "skip locked: .*locked"
# --all goes on past a locked worktree, and the list says why it stays.
new_wt after landed
out=$(scripts/finish-feature.sh 2>&1 || true)
if grep -q "locked: locked" <<< "$out" && ! grep -q "can remove: locked" <<< "$out"; then echo "ok   list: locked"; else echo "FAIL list: $out"; fails=1; fi
code=0; out=$(scripts/finish-feature.sh --all 2>&1) || code=$?
if [ $code = 0 ] && [ -d ../locked ] && [ ! -d ../after ] && grep -q "removed after" <<< "$out"; then echo "ok   --all past locked"; else echo "FAIL --all ($code): $out"; fails=1; fi
exit $fails
