# Progress

Branch: `feat/authorization-lockfile`. Nothing is pushed, merged, released or deployed.
Plan and specs: `docs/superpowers/plans/2026-12-05-authorization-lockfile.md`. Audit: `docs/AUDIT.md`.

Pre-existing uncommitted edits to `CONTRIBUTING.md` and `desktop/renderer/WhatsNew.tsx` belong to the owner; they are left out of these commits.

## State
- [x] Sources read: design PDF (copied to `docs/design/`), design system artifact, design canvas, code, website
- [x] Baseline: typecheck, lint, 93 tests, build, desktop smoke, installer test, AppImage build and launch all pass
- [x] Audit (`docs/AUDIT.md`) and fixes
- [x] cress.lock, root causes, sibling review, support notice, role tests, GitHub Action
- [x] Desktop views, screenshots, README
- [x] Website audited only; the owner does not want its design changed (installer version updates only)
- [x] Final verification

## Waiting for the owner
- Push, merge, release.
- Whether to remove the unused `project:example` bridge call.
- Whether this release gets a "What's new" entry.

## Real repositories used (shallow clones, never executed)
nestjs-realworld-example-app c1c2cc4 · node-express-realworld-example-app 30b68e1 · hono-open-api-starter 0d5f3bf · honojs/examples 3b0b628 · full-stack-fastapi-template a79cf1c · golang-gin-realworld-example-app de2be2a · flask-realworld-example-app 4b95fb2 · spring-boot-realworld-example-app ee17e31 · laravel-realworld-example-app e45c37c · rails-realworld-example-app a2ae4ff

## Decisions
- The lock records source file and handler as origin, not line numbers, so unrelated edits do not churn it.
- New screens stay inside the six existing pages (design system rule): lockfile and sibling review are tabs of Authorization Review, role tests are in Test Studio.
- Non-NestJS routes keep status `REQUIRES_REVIEW`: naming alone does not justify `DECLARED`.
- The design canvas pages predate the current graphite theme; the newer tokens win and it has no lockfile screens, so existing app components were reused.
- `check --base` keeps its exit codes (3 only for lock or policy divergence); the wording now lists base changes.
