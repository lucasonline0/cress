# Progress

Branch: `feat/authorization-lockfile`. Nothing is pushed, merged, released or deployed.
Plan and specs: `docs/superpowers/plans/2026-12-05-authorization-lockfile.md`. Audit: `docs/AUDIT.md`.

Pre-existing uncommitted edits to `CONTRIBUTING.md` and `desktop/renderer/WhatsNew.tsx` belong to the owner; they are left out of these commits.

## State
- [x] Sources read: design PDF (kept locally, not published), design system artifact, design canvas, code, website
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

## Third round (owner away, 2026-12-05)
The owner authorized commit, push, pull request, merge, tag and a pre-release, replacing the earlier "no push, merge, release or deploy", with conditions: stop before merge or release on any open high finding, failing test or CI, secret in history, or anything that deletes data or changes visibility or protections.

- [x] C, G and the lows marked to fix
- [x] Gate review; its highs 2-7 fixed
- [x] Design PDF removed from the branch history (local backup branches, never pushed, still hold it)
- [x] Pull request lucasonline0/cress#20 (draft)
- [x] Action run on GitHub in the private repository lucasonline0/cress-action-test (pull request 1), including the `##[` case. The repository was left in place: deleting data was not authorized.
- [ ] CI on the pull request: see the checks there
- [ ] Merge and pre-release: blocked by the open high in AUDIT (finding 1 of the third review)

## Fourth round (owner away for good)
The owner accepted "the gate reads, it does not run" as a documented limit for 0.10.0-beta.1 only, and asked for merge and pre-release once everything is green.

- [x] The limit is in every `check` output, the comment, the README and the release notes
- [x] Review of the six unreviewed fixes; its five highs and M2, F1 fixed
- [x] CI failed on macOS (bash 3.2 in the Action; no `127.0.0.2` in the tests); fixed, then green on Linux, macOS and Windows
- [x] lucasonline0/cress#20 merged (merge commit eedc97f)
- [x] Release v0.10.0-beta.1 published by CI as a pre-release; v0.9.0 stays "latest"
- [x] AppImage from the release: SHA-256 matches its `.sha256` file (56efc57a…); opened here with a throwaway profile and drew the first screen; full desktop smoke passed on the extracted release binary; the installed 0.9.0 was not touched. The release stays published.

### "GPU process exited unexpectedly: exit_code=132"
- 132 is SIGILL in Chromium's GPU process (core dumps agree). Machine: Wayland, Radeon RX 580, Linux 7.3.6.
- Not new in this beta: the installed 0.9.0 does the same (3 crashes).
- No crash with `--ozone-platform=x11` or `--disable-gpu`. `--disable-gpu-sandbox` and disabling Vulkan change nothing.
- After 3 crashes Chromium carries on without that process and the window works.
- The root cause inside Chromium or the graphics driver was not found (stripped binary). The app was not changed. Workaround: start with `--ozone-platform=x11`.

- The private repository lucasonline0/cress-action-test and the local backup branches were kept.

CI was followed with `gh run watch`, because the owner asked for it to be followed to the end.

## Left for the owner
- Whether "reads, does not run" stays accepted after the beta.
- Open items in AUDIT (M1, F2-F4, lows).
- Whether to remove the unused `project:example` bridge call.
- No "What's new" entry in this release, as asked. Website untouched; the stable installer stays at 0.9.0.

## Real repositories used (shallow clones, never executed)
nestjs-realworld-example-app c1c2cc4 · node-express-realworld-example-app 30b68e1 · hono-open-api-starter 0d5f3bf · honojs/examples 3b0b628 · full-stack-fastapi-template a79cf1c · golang-gin-realworld-example-app de2be2a · flask-realworld-example-app 4b95fb2 · spring-boot-realworld-example-app ee17e31 · laravel-realworld-example-app e45c37c · rails-realworld-example-app a2ae4ff

## Decisions
- A protected route that changes method, path or file needs approval, even if it kept its guards: otherwise a decoy stands in for it.
- Opt-outs and Spring filter-chain requirements are searched in source, whether or not a reader ties them to a route.
- Requests that change data in role tests need `CRESS_ALLOW_WRITES=1`.
- The Action was to be exercised in a private test repository, not by adding a workflow to this one.
- The lock records source file and handler as origin, not line numbers, so unrelated edits do not churn it.
- New screens stay inside the six existing pages (design system rule): lockfile and sibling review are tabs of Authorization Review, role tests are in Test Studio.
- Non-NestJS routes keep status `REQUIRES_REVIEW`: naming alone does not justify `DECLARED`.
- The design canvas pages predate the current graphite theme; the newer tokens win and it has no lockfile screens, so existing app components were reused.
- `check` exits 3 for `REVIEW_REQUIRED` and `UNKNOWN`, including declarations removed against the base without approval.
- Literals are redacted unless they are identifier-shaped role names passed to a listed call; when the syntax cannot be followed, every argument is hidden.
- Unrelated middleware is matched by an explicit name list in `noise.ts`; a project function with one of those names would be left out of comparisons.
- The mono stack keeps the design token first and adds Linux fallbacks, because neither token font exists there.
