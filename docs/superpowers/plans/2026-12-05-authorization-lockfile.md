# Authorization lockfile implementation plan

**Goal:** Fix what the audit finds, then make `cress.lock` the product's central feature, with root causes, sibling anomalies, a GitHub Action, honest partial support and local role tests.

**Architecture:** Pure functions over `ProjectAnalysis` in `src/multiframework/` (`lock.ts`, `causes.ts`, `siblings.ts`, `support.ts`, `role-tests.ts`); CLI and the desktop worker call the same functions.

**Global constraints:** local-first; write into the analyzed project only on an explicit command; no scores; never "secure" or "vulnerable"; every result shows limits; design-system tokens only; exit codes 0 / 1 error / 2 invalid options / 3 review required.

**Execution:** inline, one commit per task, failing test first.

## Specs

**1. cress.lock.** JSON `{lockVersion:1, applications, routes, global}`. A route is `{application, framework, method, path, handler, file, guards:[{expression, kind, scope, file}]}`. Sorted, no timestamps, absolute paths or line numbers. `cress lock <path>` writes `<path>/cress.lock`. `cress check <path>` compares the working tree with the lock; `--base` keeps the Git comparison and policies. Differences exit 3. Missing lock without `--base`, unreadable, older or newer `lockVersion` exit 1 with the command to run. Edge cases: same handler and guards at a new path is `ROUTE_MOVED`; a global guard is listed once with its affected routes; applications are part of identity (monorepo).

**2. Root causes.** Group guard removals and additions by (direction, expression, application, framework, declaring file). Output: sentence, affected routes, file, and the commit that last changed that expression since the reference (`git log -S`), "uncommitted" or "Unavailable".

**3. Sibling anomalies.** Siblings share application, framework and parent path. With at least 3 siblings, when all but one declare a check-like guard, report the odd one as review required with the real counts.

**4. GitHub Action.** `action.yml` (composite): build Cress, run `check --format markdown`, create or update one PR comment, fail on exit 3 only when `fail-on-review` is true.

**5. Hono and support notice.** Read factory-built routers and `.openapi(createRoute, handler)`. `ProjectAnalysis.support` lists applications read partially or not at all, with reasons; CLI and desktop show it before results.

**6. Role tests.** `cress role-tests <path>` prints a `node:test` file from the lock and the access matrix. It refuses non-loopback base URLs, never sends a request without `CRESS_TEST_BASE_URL`, skips conditional expectations and routes with parameters lacking values.

## Tasks
1. Phase 2 fixes, one commit per finding in `docs/AUDIT.md`.
2. `lock.ts` + `lock`/`check` CLI (`test/lock.test.ts`).
3. `causes.ts` (`test/causes.test.ts`, temp Git repo).
4. `siblings.ts` (`test/siblings.test.ts`).
5. Hono adapter and `support.ts` (`test/support.test.ts`).
6. `role-tests.ts`, verified against a real local HTTP server (`test/role-tests.test.ts`).
7. `--format markdown` and `action.yml`.
8. Desktop tabs, support notice, role tests; smoke test and screenshots.
9. README and docs; final verification. The website design is not changed.

## Review focus
Lock produced on Windows paths or CRLF must not differ; a lock with duplicate route identities must not report false changes; a failed adapter must not read as "all routes removed" without saying so; hostile guard strings in the PR comment must not inject Markdown or mentions; role tests must reject `localhost.evil.com` and userinfo tricks.
