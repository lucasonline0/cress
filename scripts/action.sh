#!/usr/bin/env bash
# Run `cress check`, publish the Markdown result and keep the command's exit code meaningful.
set -euo pipefail

report=$(mktemp)
args=(check "$CRESS_PATH" --format markdown)
[ -n "${CRESS_BASE:-}" ] && args+=(--base "$CRESS_BASE")
# Everything the check prints comes partly from the project: the runner must not read commands in it.
token=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
echo "::stop-commands::$token"
status=0
node "$CRESS_CLI" "${args[@]}" >"$report" || status=$?
if [ "$status" -eq 0 ] || [ "$status" -eq 3 ]; then cat "$report"; fi
printf '\n::%s::\n' "$token"
# 3 means review required; anything else that is not 0 is a failed analysis, never a clean result.
if [ "$status" -ne 0 ] && [ "$status" -ne 3 ]; then
  echo "::error::cress check could not complete (exit $status)."
  exit "$status"
fi
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$report" >>"$GITHUB_STEP_SUMMARY"

if [ "${CRESS_COMMENT:-true}" = "true" ] && [ -n "${CRESS_PR:-}" ]; then
  comments="repos/$GITHUB_REPOSITORY/issues/$CRESS_PR/comments"
  existing=$(gh api --paginate "$comments" --jq '.[] | select(.user.type == "Bot" and (.body | startswith("<!-- cress-authorization-diff -->"))) | .id' | head -n 1) || existing=""
  if [ -n "$existing" ]; then
    gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$existing" -F body=@"$report" >/dev/null || echo "::warning::Could not update the pull request comment."
  else
    gh api -X POST "$comments" -F body=@"$report" >/dev/null || echo "::warning::Could not comment on the pull request. Fork pull requests receive a read-only token."
  fi
fi

if [ "$status" -eq 3 ] && [ "${CRESS_FAIL:-true}" = "true" ]; then exit 3; fi
