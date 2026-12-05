# Audit

Every function of the CLI, the desktop app and the website, what it promises, how it was exercised and what happened.
Results: **ok**, **fixed** (was broken or misleading, now covered by a test), **pointless** (no user effect), **not verified**.
Date: 2026-12-05. Platform: Arch Linux x86_64. Analyzed projects were never executed.

**Open items remain**: see the security review below. The change is not ready to publish.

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

## Security review (independent subagent) — open

Findings 1 and 3 were reproduced a second time by the main session. Others are the reviewer's: reproduced unless noted. Nothing ran on GitHub.

| # | Severity | Finding |
| --- | --- | --- |
| 1 | high | Role tests send the credential to another host for a path starting `//` or `/\` in an edited lock |
| 2 | high | A pull request can remove a check, update or delete the lock, and pass. See [the proposal](PROPOSAL-removal-approval.md) |
| 3 | high | Unescaped `method` forges Markdown, mentions, links and `::` commands in the comment and log |
| 4 | medium | A report over GitHub's size limit leaves an older clean comment (API rejection reasoned) |
| 5 | medium | Edits past 157 characters of a declaration are invisible |
| 6 | medium | `UNKNOWN` exits 0 |
| 7 | low/medium | One comment marker for every project path (reasoned) |
| 8 | low | A symlinked `.cress.json` is followed and partly echoed |
| 9 | low | `##[` commands survive code spans (runner behaviour reasoned) |
| 10 | low | A `path` starting with `-` gives a green run; `fail-on-review: True` is ignored |
| 11 | low | Unpinned `setup-node`, `@main` in the example, no `pull_request_target` warning (reasoned) |
| 12 | low | Role tests send writes and deletes without opt-in |

Also open, found while repeating the Hono run: `cress.lock` and the comment record literal arguments, including a password written in `basicAuth(...)`.
