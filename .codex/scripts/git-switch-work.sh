#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  printf '%s\n' '使い方: sh .codex/scripts/git-switch-work.sh BRANCH' >&2
  exit 2
fi

case "$1" in
  feature/*|bugfix/*) ;;
  *)
    printf '%s\n' '切り替え先にはローカルの feature/* または bugfix/* を指定してください。' >&2
    exit 2
    ;;
esac

git show-ref --verify --quiet "refs/heads/$1"
exec git switch --no-guess -- "$1"
