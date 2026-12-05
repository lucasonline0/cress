# Proposal: failing on removed checks, with explicit approval

Status: **waiting for the owner**. Nothing here is implemented.

## Gate
With `--base`, the reference is `cress.lock` **as it exists at the base** (or the base source when it has none), compared with the head source. The lock edited in the pull request is never the reference. Policies come from the base and the head `.cress.json` together, so deleting a policy does not drop it.

Exit 3 when a declaration is gone from a route or from the global registrations. A replaced declaration counts as removed. Reordering does not.

## Approval
- A committed file, `cress.approvals.json`, with one entry per removal: `{ "id", "route", "declaration", "reason" }`.
- `id` is a hash of application, framework, method, path, kind, scope and the full expression, so an approval cannot cover a different removal.
- `cress approve <path> --base <ref> --id <id> --reason "<text>"` writes the entry. `check` prints the id of each unapproved removal.
- Only entries **absent from the base** count. An old approval never covers the same removal made again.
- Approved removals still appear in the output and the comment, with the reason.

## What it does not do
The author of a pull request can write the file. It records a decision; it does not authorize it. The control is a `CODEOWNERS` rule for `cress.approvals.json` and the workflow files, plus branch protection requiring code owner review.

Rejected: a pull request label (stays after new commits, does not work locally, GitHub only).

## Needed first
Declarations are truncated at about 157 characters before comparison, so an edit past that point is invisible (security finding 5). The gate must compare the full expression.

## Open questions
1. Should a removed **route** also need approval? Proposed: no.
2. Should a partial read (a route that disappears because it could not be read) fail? Proposed: yes, as review required.
