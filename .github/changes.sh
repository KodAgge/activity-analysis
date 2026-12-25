#!/usr/bin/env bash
# Says whether a CI job's slow steps must run: prints run=true or run=false.
# Usage, from the repository root: bash .github/changes.sh python|web|e2e
#
# A job lists the paths it does not read, so a path nobody listed runs it.
# Anything but a pull request's merge commit runs it too.
#
# `python` gates pytest and mypy only; ruff always runs. pytest reads files
# under web/ (the generated schema.d.ts, the *Contract.json files and
# tests/fixtures) and the documents the planner serves, docs/reference/plans.md
# and four under docs/reference/math/. A test that starts reading anything else
# listed below needs the list changed with it.
set -euo pipefail

job=${1:-}
case $job in
  python | web | e2e) ;;
  *) echo "usage: $0 python|web|e2e" >&2 && exit 2 ;;
esac

# Whether the job does not read this path. In these patterns * matches / too.
ignores() {
  case $1 in
    CLAUDE.md | README.md | LICENSE | .claude/* | docs/BACKLOG.md | docs/specs/* | docs/images/*)
      return 0
      ;;
  esac
  case $job in
    python)
      case $1 in
        web/*.json | web/*.d.ts | web/tests/fixtures/*) return 1 ;;
        docs/reference/plans.md | docs/reference/math/*) return 1 ;;
        web/* | docs/*) return 0 ;;
      esac
      ;;
    web)
      case $1 in
        web/*.md | docs/* | tests/* | scripts/* | data/* | install.sh | install.ps1) return 0 ;;
      esac
      ;;
    e2e)
      case $1 in
        web/*.md | docs/* | tests/* | scripts/* | install.sh | install.ps1) return 0 ;;
      esac
      ;;
  esac
  return 1
}

# actions/checkout gives a pull request's merge commit, whose first parent is
# the base branch, so the diff against it is what the pull request changes.
if [[ ${GITHUB_EVENT_NAME:-} != pull_request ]] || ! git rev-parse --quiet --verify 'HEAD^2' >/dev/null; then
  echo "not a pull request's merge commit: running" >&2
  echo run=true
  exit
fi

files=$(git diff --no-renames --name-only 'HEAD^1' HEAD)
if [[ -z $files ]]; then
  echo "no changed files: running" >&2
  echo run=true
  exit
fi

while IFS= read -r file; do
  if ! ignores "$file"; then
    echo "$job reads $file: running" >&2
    echo run=true
    exit
  fi
done <<<"$files"

echo "$job reads none of the changed files: skipping" >&2
echo run=false
