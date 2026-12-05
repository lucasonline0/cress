# Audit

Every function of the CLI, the desktop app and the website, what it promises, how it was exercised and what happened.
Results: **ok**, **fixed** (was broken or misleading, now covered by a test), **pointless** (no user effect), **not verified**.
Date: 2026-12-05. Platform: Arch Linux x86_64. Analyzed projects were never executed.

**Open items remain**: see "Open" at the end.

## How it was exercised

- CLI: built `dist/cli.js` run on shallow clones of public repositories (names and commits in [PROGRESS.md](PROGRESS.md)).
- Desktop: `npm run desktop:smoke` (real Electron under Xvfb, native dialogs answered by the test) plus a one-off script for the controls the smoke test does not touch. Screenshots of the new screens are in [screenshots/lockfile](screenshots/lockfile).
- Website: production build of `cress-website` opened in a browser at 1024 px and 375 px, plus HTTP checks of its links and the published installer.

## CLI

| Function | Promise | Evidence | Result |
| --- | --- | --- | --- |
| `scan` (terminal, json) | Inventory routes and declarations | Real repositories; empty folder reports "Not read"; missing path exits 1 | fixed (route reading, see below) |
| `diff --base` | Declaration changes against a Git revision | Exit 0 with 0 changes against HEAD; unknown ref exits 1 with the reason | ok |
| `lock` | Write `cress.lock` | 9 repositories: written, byte-identical on a second run; refuses symlinks; no lock for an unsupported folder (exit 1) | ok (new) |
| `check` (lock) | Exit 3 when the project differs from the lock | 9 repositories: clean exit 0, removed declaration exit 3 naming file and commit | ok (new) |
| `check --base` | Policy review against a revision | Printed "No differences that require review" while listing removed declarations, and the Markdown comment hid them when the lock was updated in the same change | fixed; exit codes unchanged |
| `check --format markdown` | Pull request comment | Test escapes source text; no verdict words | ok (new) |
| `report` | Offline HTML comparison | Written; a second run refuses to overwrite (exit 1, raw `EEXIST` message) | ok |
| `coverage [--openapi]` | Policy coverage and drift as JSON | With and without policies and an OpenAPI file | ok |
| `generate-test` | Editable template | Generated for Express; templates are skipped and carry `TODO` markers for the app import and fixtures, by design | ok |
| `role-tests` | `node:test` file per role, local only | Test runs it against a real local server; non-loopback hosts refused; missing roles exit 1 with the next step | ok (new) |
| Exit codes | 0, 1, 2, 3 | Unknown command and bad options exited 1 instead of 2 | fixed |

## Route reading on real repositories

Found and fixed, each with a test seen failing first (`test/audit-fixes.test.ts`):

| Item | Before | Framework |
| --- | --- | --- |
| F-01, F-02 | Invented routes for `only`/`except` resources; controller middleware applied to every action | Laravel |
| F-03 | Method shown as `ANY` for statically imported constants | Spring |
| F-04 | Routes duplicated for a group passed to a helper | Gin |
| F-05 | Every path unresolved when the prefix is a project constant | FastAPI |
| F-06 | 1 of 7 routes read (factory routers, `openapi()`, looped mounts) | Hono |
| F-07 | Swagger documentation decorators counted as declarations | NestJS |
| F-08 | `MiddlewareConsumer` middleware not observed | NestJS |

Exercised on real repositories: NestJS, Express, Hono, FastAPI, Gin, Flask, Spring, Laravel, Rails.
**Exercised only with fixtures:** Next.js, Fastify, Koa, Elysia, Chi, Echo, Fiber, Gorilla Mux, Django, ASP.NET Core, Axum, Actix Web.

Known limits, shown as such by the product:
- Outside NestJS every route stays `REQUIRES_REVIEW`, so Overview's "with declarations observed" is 0 for those projects.
- Middleware unrelated to access (`cors`, body parsers) is listed as a declaration; Cress does not infer purpose.
- Sibling comparison relies on names. A custom guard with an unusual name is not compared.

## Desktop

| Function | Evidence | Result |
| --- | --- | --- |
| Onboarding (name, theme) | Smoke | ok |
| Open, recent, add and switch projects | Smoke | ok |
| Clear recent list | Extra script | ok |
| Search (Ctrl K) and keyboard route selection | Smoke | ok |
| Overview: counts, shortcuts, applications, export scan JSON, rescan | Smoke and extra script | ok |
| Support notice (partial or not read) | Smoke | ok (new) |
| Access Explorer: search, filters, clear filters, details, hand-offs | Smoke and extra script | ok |
| Authorization Review, Git changes: compare, filters, exports, empty and error states | Smoke and extra script | ok |
| Lockfile tab: empty, confirm, cancel writes nothing, clean, differences, root causes, invalid lock | Smoke | ok (new) |
| Sibling routes tab | Smoke | ok (new); `requireUser`-style names were missed, fixed |
| Access Matrix: create, rename, remove profile; conditions; save; delete route policy | Smoke and extra script | ok |
| Test Studio: runner, scenarios, template | Smoke | ok |
| Test Studio: role tests (empty, generated, export) | Smoke | ok (new) |
| Coverage & Drift: coverage, OpenAPI import and source, recalculate, export | Smoke and extra script | ok |
| Exports inside the analyzed project are refused | Extra script | ok |
| Settings: sections, theme, accent, corners, density, animations | Smoke and extra script | ok |
| Sidebar collapse, 760×540 window | Smoke and extra script | ok |
| What's new window | Smoke | ok |
| Update indicator | Smoke with a stand-in update check; installer covered by `test/install/install.test.sh` | ok; a real update between two releases was **not verified** |
| `project:example` bridge call | No control in the interface calls it and the packaged app lacks the folder | pointless: removal proposed, awaiting approval |

## Website

| Item | Evidence | Result |
| --- | --- | --- |
| Header, footer and in-page links | All targets exist; GitHub, README, LICENSE, releases return 200 | ok |
| Install command and Copy | Published `install.sh` is identical to the repository copy | ok |
| Release manifest | Version 0.9.0 and SHA-256 match the GitHub release asset digest | ok |
| "Unsigned Windows and macOS builds" | The v0.9.0 release has an `.exe` and a mac `.zip` | ok (files present; running them **not verified**) |
| "21 frameworks" | 21 names listed, 21 adapters; 9 exercised on real repositories | ok |
| Removed-declaration illustration and route story | Matches app behavior; illustrative sample code | ok |
| App screenshot | Loads; sample project | ok (predates the partial support notice) |
| 375 px layout | No horizontal overflow | ok |
| Mascot without WebGL | Falls back to the SVG | ok; the 3D rendering was **not verified** |
| `design-qa.md` | Records visual verification as blocked | stale internal note, not published |

## Documentation

| Item | Result |
| --- | --- |
| README told users to download builds from Actions artifacts although releases are published | fixed |
| README did not describe `lock`, `check`, role tests, the Action or the support notice | fixed |

## Blocked or not verified

- Windows and macOS: no machine available.
- Code signing: no certificates.
- The GitHub Action on GitHub: needs a push, not authorized. `scripts/action.sh` is tested with a stand-in `gh`.

## Second round, 2026-12-05

| Item | Evidence | Result |
| --- | --- | --- |
| Unrelated middleware (`cors`, body parsers, loggers) reported as removed checks | `test/review-fixes.test.ts`, seen failing | fixed in lock and comparisons; `scan` still lists it |
| "No differences that require review" above a sibling marked review required | same file, seen failing | fixed |
| Raw `EEXIST` from `report` and `role-tests --output` | same file, seen failing | fixed |
| `<code>` in a Courier-like face | smoke test, seen failing | fixed |
| Sidebar scrollbars and highlight offset at 760x540 | smoke test, seen failing | fixed |
| NestJS and Hono end to end (lock, clean check, removed check, exit 3) | `nestjs-realworld-example-app`, `honojs/examples/basic` | ok |

## Security review, first round (independent subagent)

| # | Severity | Finding | Result |
| --- | --- | --- | --- |
| 1 | high | Role tests could send the credential to another host | fixed, `test/security-role-tests.test.ts` |
| 2 | high | A pull request could remove a check and pass | fixed, `test/security-gate.test.ts` |
| 3 | high | Forged `method` wrote Markdown, mentions and `::` commands | fixed, `test/security-method.test.ts` |
| - | high | Literal secrets in the lock and comment | fixed, `test/security-redaction.test.ts` |
| 4 | medium | Oversized or failed report left an older clean comment | fixed, `test/security-report.test.ts` |
| 5 | medium | Edits past 157 characters were invisible | fixed, `test/security-truncation.test.ts` (the code changed with redaction; the test was run against the old reader afterwards and failed) |
| 6 | medium | `UNKNOWN` exited 0 | fixed |
| 7-12 | low | see "Open" | open |

## Security review, second round (another subagent)

| # | Severity | Finding | Result |
| --- | --- | --- | --- |
| A | high | Source file turned into a symbolic link hid a removal | fixed |
| B | high | Project directory turned into a symbolic link disabled the gate | fixed: refused with exit 1 |
| C | high | A route registered in a way Cress does not read disappears and passes (`app['delete']`, aliases, loops, helpers) | **open** |
| D | high | A guarded handler moved onto an existing path passed | fixed |
| E | high | Literals in handler expressions were written | fixed |
| F | high | Regexes, comments, heredocs, raw and verbatim strings leaked literals | fixed: the whole argument list is redacted |
| G | medium | Adding an opt-out (`@Public()`) passes; only removals count | **open**, owner's decision |
| H | low | A cut comment could show no unapproved removal | fixed |
| I | low | A moved inline handler cannot be recognised | open |
| J | low | Stale comment if the build step fails, the job is cancelled, or an older run finishes last | open; the "cannot list comments" message was fixed |

Tests: `test/security-review2.test.ts`.

## Open

- **C and G above.** C means the removal gate is not a guarantee: it sees what Cress can read. This item makes a "passed" result misleading for such code and should be decided before publishing.
- Moving routes into ignored directories (`vendor`, `build`, `dist`, `target`, `obj`) has the same effect as C.
- Lows from the first round: one comment marker for every `path` (7); a symlinked `.cress.json` is followed and echoed on error (8); `##[` commands outside the stopped block (9); a `path` starting with `-` gives a green run and `fail-on-review: True` is ignored (10); unpinned `setup-node`, `@main` example, no `pull_request_target` warning (11); role tests send writes and deletes without opt-in (12).
- The removal gate has no desktop screen. Policies on redacted literals may show `UNKNOWN` in the desktop app. Route paths are not redacted. Some harmless strings are redacted (Spring SpEL, ASP.NET `Roles = "..."`, Python `scopes=`, `forRoutes` paths).
