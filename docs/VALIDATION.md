# Validation of `check --base` on open-source history

Date: 2026-12-05. Version: 0.10.0-beta.1, built from its tag. The product was not changed. No code from the analyzed repositories was installed or run: they were cloned (depth 500) and read.

## Most important finding: a silent PASS

At the head of spring-petclinic-rest, the controllers implement interfaces generated from OpenAPI. Cress reads **1 route** (`ANY /`), prints **no support notice**, and `check` answers `PASS`.

In a throwaway copy, all **36 `@PreAuthorize` annotations** under `src/main/java/**/*RestController*.java` were deleted. Result: `PASS`, exit 0. Deleting a single one gives the same result.

```
$ cress check . --base=HEAD
PASS: No differences that require review were observed.
0 change(s) against HEAD
```

This is a miss the stated limit does not cover: these are existing, ordinary Spring annotations, not a new or dynamic registration. The deletion test is synthetic; the repository itself did not do this.

## Method

For each repository, the last 80 first-parent commits (before its head) that touch `.ts .tsx .js .py .java .kt` files. Each commit was checked out and compared with its first parent: `cress check <root> --base=<parent> --format json`. One process at a time. Only removal-gate alerts are classified; the diff list and sibling notices are not.

| Repository | Stack | Head | Commits | Dates | Routes read at head | Commits with alerts | Alerts |
|---|---|---|---|---|---|---|---|
| ghostfolio/ghostfolio | NestJS | f4c25ec23 | 80 | 2026-10-30 to 2026-12-05 | 137 | 4 | 22 |
| sahat/hackathon-starter | Express | 11c0106fe | 80 | 2025-10-13 to 2026-12-04 | 103 | 11 | 549 |
| papra-hq/papra | Hono | fc6ab8c2a | 80 | 2026-08-22 to 2026-12-02 | **0** | 0 | 0 |
| fastapi/full-stack-fastapi-template | FastAPI | a79cf1cd4 | 48 (all found) | 2025-12-01 to 2026-10-08 | 23 | 2 | 25 |
| spring-petclinic/spring-petclinic-rest | Spring | 476026ae8 | 80 | 2017-03-12 to 2026-12-02 | **1** | 7 | 96 |

## Classes

- **useful**: which requests a protection applies to really changed, and a reviewer should read it.
- **noise**: literally true about the written code, but no protection was lost (formatting, session or CORS settings, a route deleted or moved on purpose).
- **error**: Cress read the code wrongly.

Classification was done by one reader (Claude), from the diffs and from `scan` of both sides. Nobody else reviewed it.

## Noise rate

Many alerts share one cause (one changed global middleware produces one alert per route), so both counts are given. A "cause" is one kind of change in one commit.

| | useful | noise | error | total |
|---|---|---|---|---|
| Alerts | 84 (12%) | **565 (82%)** | 43 (6%) | 692 |
| Causes | 3 (11%) | **20 (71%)** | 5 (18%) | 28 |

24 of 288 commits in the four repositories with alerts raised at least one (8%). Only 3 of those 24 had a useful alert. 82 of the 84 useful alerts are one single change.

| Repository | useful | noise | error |
|---|---|---|---|
| ghostfolio | 0 | 15 | 7 |
| hackathon-starter | 82 | 467 | 0 |
| full-stack-fastapi-template | 0 | 23 | 2 |
| spring-petclinic-rest | 2 | 60 | 34 |

## Examples

### Useful
- hackathon-starter `53c68ab30`: the path exempted from the CSRF middleware changed from `/ai/togetherai-camera` to `/ai/llm-camera` (82 alerts, one change).
- spring-petclinic-rest `40e1aa59b`: a new configuration adds `anyRequest().permitAll()` when security is disabled (`OPT_OUT_ADDED`).
- spring-petclinic-rest `981d102ad`: `antMatchers(...).permitAll()` introduced.

### Noise
- hackathon-starter `1c953ccd8`: `session({ resave: true })` became `resave: false`: 106 alerts.
- hackathon-starter `702ae37ae`, `8b5e6db9a`, `8530fee38`: edits to the middleware that only remembers the return URL: 266 alerts.
- hackathon-starter `3403a88d7`: `flash()` replaced by the app's own `flash`: 83 alerts.
- full-stack-fastapi-template `d85803bf6`: CORS origins simplified: 23 alerts.
- spring-petclinic-rest `72e03fcc8`, `5a35697a7`: `@PreAuthorize( "..." )` reformatted to `@PreAuthorize("...")`: 32 alerts for whitespace.
- ghostfolio `ea58e493e`: `@UseGuards(AuthGuard('oidc'))` became `@UseGuards(OidcEnabledGuard, AuthGuard('oidc'))`. A guard was **added**; reported as `DECLARATION_REMOVED`.
- ghostfolio `74d14435d`, `5f5184689`: controllers moved to another folder with the same guards. Reported as `ROUTE_UNREAD` although they are read in the new place; asking for approval on a move is documented, the type name misleads.

### Error
- ghostfolio `157e425ff`: a new public metadata route whose path Cress cannot resolve made 7 `ROUTE_SHADOWED` alerts on guarded routes in files the commit did not touch. All unresolved paths are treated as the same path.
- spring-petclinic-rest `a7de0994f`, `8655ad48e`: 32 `ROUTE_REMOVED` for routes that still exist with `@PreAuthorize`, now implementing generated interfaces that Cress does not read.
- spring-petclinic-rest `5a35697a7`: `currentPet.setOwner(pet.getOwner())`, a line of the handler body, reported as a removed declaration.
- full-stack-fastapi-template `352cded1c`: `session.add(user)` and `session.commit()` reported as removed declarations.

## Removals that passed

Searched by listing removed lines that mention guards, permissions, CSRF, 401/403 in commits without removal alerts, then reading them. This is a text search: removals written another way would be missed.

| Commit | What happened | Result |
|---|---|---|
| spring-petclinic-rest `310a844c0` | `POST /api/pets`, with `@PreAuthorize`, deleted (on purpose) | `PASS`: the route was already unread |
| spring-petclinic-rest, synthetic | all 36 `@PreAuthorize` deleted | `PASS` (above) |
| papra, 8 refactor commits (`b5763bb24` to `38cbf769c`) | `requireAuthentication(...)` replaced by `resolveContext: resolveAuthenticationContext(...)` | `UNKNOWN` (exit 3). Nothing was lost in the lines read, but Cress could not have told |

Not counted as removals after reading: ghostfolio `df7b81384` (check made stricter), spring-petclinic-rest `08778e600` and `3db0bb4e9` (configuration rewritten with the same rules).

## Coverage

- **Hono (papra):** 0 routes read. Every commit is `UNKNOWN`, so a CI gate would fail on all of them and say nothing about any. This is one project's routing style, not a measure of Hono support in general.
- **Spring:** 1 route read at head, with no warning. See the first section.
- ghostfolio has 15 routes with unresolved method or path.

## Limits of this validation

Five repositories, chosen by hand; two are example or template projects. Windows of different length in time. The Spring window reaches back to 2017. One reader, no second review. The rates describe this sample only.

## What would reduce the noise (not done here)

1. Say `Partially read` when controllers are found whose routes are not read.
2. Do not match unresolved paths with each other in the shadow check.
3. Compare declarations ignoring whitespace.
4. Report one alert per changed declaration, listing the routes.
5. Do not treat handler-body calls, session, flash or CORS setup as access declarations.
