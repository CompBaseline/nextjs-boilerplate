#!/bin/sh
set -eu

usage() {
  printf '%s\n' '使い方: sh .codex/scripts/git-switch-new.sh BRANCH [START_POINT]' >&2
  exit 2
}

case "$#" in
  1|2) ;;
  *) usage ;;
esac

case "$1" in
  feature/*|bugfix/*|hotfix/*) ;;
  *) usage ;;
esac

for argument do
  case "$argument" in
    ''|-*) usage ;;
    *) : ;;
  esac
done

git check-ref-format --branch "$1" >/dev/null || usage

branch=$1
case "$branch" in
  feature/*|bugfix/*)
    base=$(make -s base-branch)
    case "$base" in
      release/v*) ;;
      *) usage ;;
    esac
    if [ "$#" -eq 2 ] && [ "$2" != "origin/$base" ]; then
      printf '%s\n' "最新リリースの分岐元を指定してください: origin/$base" >&2
      exit 2
    fi
    git fetch origin "refs/heads/$base:refs/remotes/origin/$base"
    start_point="refs/remotes/origin/$base"
    ;;
  hotfix/*)
    [ "$#" -eq 2 ] || usage
    start_point=$2
    ;;
esac

start_commit=$(git rev-parse --verify "$start_point^{commit}")
exec git switch --no-track -c "$branch" "$start_commit"
