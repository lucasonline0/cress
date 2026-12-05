# Progress

Branch: `feat/authorization-lockfile`. Nothing is pushed, merged, released or deployed.
Plan and specs: `docs/superpowers/plans/2026-12-05-authorization-lockfile.md`. Audit: `docs/AUDIT.md`.

Pre-existing uncommitted edits to `CONTRIBUTING.md` and `desktop/renderer/WhatsNew.tsx` belong to the owner; they are left out of these commits.

## State
- [x] Sources read: design PDF (copied to `docs/design/`), design system artifact, code
- [x] Baseline: typecheck, lint, 93 tests, build, desktop smoke, installer test, AppImage build and launch all pass
- [ ] Phase 1 audit (CLI done on 10 repos; desktop and site pending)
- [ ] Phase 2 fixes
- [ ] cress.lock (`lock`, `check`)
- [ ] Root causes and sibling anomalies
- [ ] GitHub Action, Hono adapter and partial support notice, role tests
- [ ] Desktop, website, docs, screenshots
- [ ] Final verification and report

## Real repositories used (shallow clones, never executed)
nestjs-realworld-example-app c1c2cc4 · node-express-realworld-example-app 30b68e1 · hono-open-api-starter 0d5f3bf · honojs/examples 3b0b628 · full-stack-fastapi-template a79cf1c · golang-gin-realworld-example-app de2be2a · flask-realworld-example-app 4b95fb2 · spring-boot-realworld-example-app ee17e31 · laravel-realworld-example-app e45c37c · rails-realworld-example-app a2ae4ff

## Decisions
- The lock records source file and handler as origin, not line numbers, so unrelated edits do not churn it.
- New screens stay inside the six existing pages (design system rule): lockfile and sibling review are tabs of Authorization Review, role tests are in Test Studio.
- Non-NestJS routes keep status `REQUIRES_REVIEW`: naming alone does not justify `DECLARED`.
