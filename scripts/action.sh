#!/usr/bin/env bash
# Run `cress check`, publish the Markdown result and keep the command's exit code meaningful.
set -euo pipefail

report=$(mktemp)
marker='<!-- cress-authorization-diff -->'
commit=""
[[ "${CRESS_HEAD:-}" =~ ^[0-9a-f]{40,64}$ ]] && commit=$CRESS_HEAD
commenting=false
if [ "${CRESS_COMMENT:-true}" = "true" ] && [ -n "${CRESS_PR:-}" ]; then commenting=true; fi
comments="repos/${GITHUB_REPOSITORY:-}/issues/${CRESS_PR:-}/comments"

# The id of the comment an earlier run left, or nothing.
earlier() {
  local ids
  ids=$(gh api --paginate "$comments" --jq '.[] | select(.user.type == "Bot" and (.body | startswith("<!-- cress-authorization-diff -->"))) | .id') || return 1
  printf '%s' "${ids%%$'\n'*}"
}
update() { gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$1" "${@:2}" >/dev/null; }
# Replaces an earlier result, which must not keep standing for a commit it never saw.
retract() {
  update "$1" -f body="$marker
### Cress authorization diff

**$2** Earlier results do not apply${commit:+ to commit $commit}."
}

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
  if $commenting; then
    if ! existing=$(earlier); then
      echo "::error::Could not list pull request comments, so an earlier result may be out of date."
    elif [ -n "$existing" ]; then
      retract "$existing" "The check could not complete." || echo "::error::The earlier pull request comment is out of date and could not be replaced."
    fi
  fi
  exit "$status"
fi
[ -n "$commit" ] && printf '\n_Checked commit %s._\n' "$commit" >>"$report"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then cat "$report" >>"$GITHUB_STEP_SUMMARY"; fi

if $commenting; then
  if ! existing=$(earlier); then
    echo "::error::Could not list pull request comments, so an earlier result may be out of date."
    exit 1
  fi
  if [ -n "$existing" ]; then
    if ! update "$existing" -F body=@"$report"; then
      retract "$existing" "The result could not be published; see the job log." || true
      echo "::error::Could not update the pull request comment."
      exit 1
    fi
  else
    gh api -X POST "$comments" -F body=@"$report" >/dev/null || echo "::warning::Could not comment on the pull request. Fork pull requests receive a read-only token."
  fi
fi

if [ "$status" -eq 3 ] && [ "${CRESS_FAIL:-true}" = "true" ]; then exit 3; fi
