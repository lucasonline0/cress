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
- [x] First verification
- [x] Second round: middleware noise, check wording, existing outputs, code font, 760x540; NestJS and Hono repeated
- [x] Independent security review
- [x] Removal gate for `check --base` with `cress approve`
- [x] Security round 1: role-tests, secrets, gate, method injection, three mediums
- [x] Security round 2: A, B, D, E, F, H fixed
- [ ] Security: C and G open (see AUDIT), lows open
- [x] Full suite (223), typecheck commit by commit, smoke, installer test, AppImage, NestJS and Hono end to end

## Waiting for the owner
- What to do about findings C and G (see AUDIT), and which lows to fix.
- Whether the design PDF is published. It is added by a single commit that can be dropped before the first push.
- `origin/main` is at the branch base (2232bdf): no rebase is needed today. Local `main` is three commits behind.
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
- `check` exits 3 for `REVIEW_REQUIRED` and `UNKNOWN`, including declarations removed against the base without approval.
- Literals are redacted unless they are identifier-shaped role names passed to a listed call; when the syntax cannot be followed, every argument is hidden.
- Unrelated middleware is matched by an explicit name list in `noise.ts`; a project function with one of those names would be left out of comparisons.
- The mono stack keeps the design token first and adds Linux fallbacks, because neither token font exists there.
