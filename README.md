# Cress

Cress is a local-first desktop tool for exploring route authorization declarations in TypeScript, Go, Python, Java, C#, PHP, Ruby and Rust APIs and reviewing changes between Git revisions. It reports what it observes in source; it does not determine runtime access or scan for vulnerabilities.

![Cress overview showing routes from three applications](docs/screenshots/overview.png)

## Desktop application

Download the unsigned package for your system from the [latest release](https://github.com/lucasonline0/cress/releases/latest): an AppImage for Linux, an `.exe` for Windows and a `.zip` for Apple silicon Macs. Interface tests run only on Linux. On Linux, the official one-command installer adds an application-menu entry and handles later AppImage updates. Standalone AppImages can also be launched manually after making them executable. AppImage requires a compatible Linux desktop and FUSE; it can also be extracted with `--appimage-extract`. Unsigned Windows and macOS builds may trigger SmartScreen or Gatekeeper warnings.

Choose **Open a project** and select a project directory. The access explorer searches routes and shows declarations with source locations. In **Authorization Review**, under **Git changes**, enter a local branch, tag, or commit and compare it with the working tree. Git must be installed for comparisons; scanning does not require Git. Export scan JSON from the overview, or diff JSON and offline HTML from that view. Choose an export destination outside the analyzed project.

Analysis stays on your computer and does not execute the project. Dynamic expressions, custom decorators, global guards, middleware, and runtime policy behavior can make effective authorization unknown. No missing guard or removed declaration proves that a route is public or vulnerable. Git comparison does not fetch remotes. Source symlinks are skipped.

## Authorization lockfile

`cress.lock` records, for every route, the method, path, handler, source file and declarations observed. Commit it, then review what changes against it.

```sh
node dist/cli.js lock path/to/project     # writes path/to/project/cress.lock
node dist/cli.js check path/to/project    # exit 3 when the project differs from the lock
```

The file is deterministic: no timestamps, line numbers or absolute paths. `check` reports guard removals and additions, reordered declarations, handler changes, added, removed and moved routes, and groups them into root causes with the file and, when Git can tell, the commit. It also lists a route that lacks a declaration its siblings share, always as review required and without changing the exit code; that comparison relies on names. `lock` is the only analysis command that writes into the project.

In the desktop app the same results are under **Authorization Review**, in the **Lockfile** and **Sibling routes** tabs.

When part of a project cannot be read, the CLI and the app say "Partially read" or "Not read" with the reasons before any result. A route missing from a partial read is not evidence that it was removed. A `PASS` on such a project prints as `PASS (partially read)`.

An application is also partially read when a protection known by name (an annotation, decorator, middleware or call such as `@PreAuthorize`, `UseGuards`, `login_required`, `before_action :authenticate_user!` or `requireAuth`) sits on code Cress does not tie to a route, or a controller file has no route that was read.

### Role tests

With roles saved in the Access Matrix and a `cress.lock`, `cress role-tests path/to/project --output roles.test.mjs` writes a `node:test` file. Run it against a server on your machine:

```sh
CRESS_TEST_BASE_URL=http://localhost:3000 CRESS_ROLE_ADMIN='Bearer …' node --test roles.test.mjs
```

It refuses any host other than this machine, skips cases that lack a credential or path parameter, and sends real requests: use disposable data. Requests other than GET, HEAD and OPTIONS are sent only with `CRESS_ALLOW_WRITES=1`. "allow" expects a 2xx status and "deny" expects 401 or 403; neither checks the response body.

### GitHub Action

The repository ships a composite action that comments the authorization diff on a pull request. It has been run on GitHub in a private test repository. It is released in 0.10.0-beta.1, a pre-release. **That version can answer `PASS` after protection was deleted** from code it does not tie to a route; the fix is in the source and not released yet.

The comment names the commit it checked. A failed analysis, or a report that cannot be published, replaces the earlier comment and fails the job; long sections are cut with a count of what is left out. On fork pull requests the token is read-only, so there is only a warning.

```yaml
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: cress-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  cress:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lucasonline0/cress@v0.10.0-beta.1
```

Inputs: `path`, `base`, `fail-on-review`, `comment`, `github-token`. Each `path` keeps its own comment. Pin a release tag or a commit, never `main`.

Use the `pull_request` event. **Do not use `pull_request_target`**: it hands a write token and secrets to a job that reads files from the pull request. The `concurrency` block stops an older run from finishing last and overwriting a newer result. If the job is cancelled or fails before the check runs, an earlier comment stays: trust the commit it names and the job status, not the comment alone.

## Analysis coverage and limitations

Cress discovers applications from dependency manifests, and can find NestJS controllers in a directory without a manifest. Mixed repositories are analyzed by application root. Generated and dependency directories are skipped. A supported framework with no recognized API routes is distinct from an unsupported project; neither proves that the project has no endpoints.

- **NestJS:** literal controller and HTTP method decorators, guards, roles, public markers and observed global guard or metadata declarations. Dynamic expressions and custom semantics require review.
- **Next.js:** App Router `app/api/**/route` and Pages Router `pages/api/**` files, including supported JavaScript and TypeScript extensions and dynamic segments. Pages Router methods are unresolved except for supported explicit switch cases with a rejecting default. Authorization-related calls and middleware matcher declarations are observations, not proof of enforcement. Middleware applicability, indirect exports and runtime behavior are not fully resolved.
- **Go/Chi:** direct router registrations and lexically nested route groups, middleware, and route-local `With` chains. Same-function named mounts and direct router-parameter helpers within the local Go module are recognized; dynamic registrations, other mounts, router aliases, indirect cross-package construction and custom middleware behavior may be unresolved. Go itself is not required to run Cress.
- **Hono, Express, Fastify, Koa, Elysia:** verb registrations on routers created in source, prefixes and mounts across relative imports, ordered middleware, plugin hooks, and register helpers named `app`, `router`, `server` or `fastify`. Package aliases, computed paths may be unresolved. Factory-built routers and Hono `openapi()` registrations are read when the factory is in the project.
- **Gin, Echo, Fiber, Gorilla Mux:** direct registrations, groups and subrouters, `Use` and per-route middleware, and helpers that receive a router.
- **FastAPI, Flask:** route decorators, routers and blueprints with prefixes, dependencies, and view decorators. **Django:** `urlpatterns` with `path`, `re_path` and `include`, view decorators and permission classes; viewset router registrations require review.
- **Spring:** controller mapping annotations and security annotations. Security filter chain matchers are not applied to individual routes.
- **ASP.NET Core:** controller attributes and minimal API `Map*` calls, including `MapGroup` and authorization fluent calls.
- **Laravel:** `routes/*.php` groups, prefixes, resources, middleware and controller checks. **Rails:** `config/routes.rb` resources, namespaces, scopes and `before_action` filters. Engine and gem-provided routes require review.
- **Axum, Actix Web:** router chains, nesting and layers; attribute routes, scopes and wraps.

Detection uses `package.json`, `go.mod`, `requirements*.txt`, `pyproject.toml`, `Pipfile`, `pom.xml`, Gradle files, `*.csproj`, `composer.json`, `Gemfile` and `Cargo.toml`. "Checks inside the handler" are calls whose names read like authorization checks; for the TypeScript server frameworks Cress also follows one call into imported project functions. Naming is evidence for review, not proof of what a call does. Test templates use each framework's test client and are generated skipped.

Git comparison uses local Git tree contents and the working tree. It does not check out or fetch a revision. Route moves, duplicate identities and dynamic constructs may be ambiguous; review source references. Reports are offline and do not establish runtime access.

### JSON schema

Scan and diff JSON now use `schemaVersion: 2`. Scan output contains `applications`, framework-neutral `routes`, `globalDeclarations`, and `warnings`; NestJS-only details appear in each NestJS route's `nestjs` field. Diff output contains framework and application identity alongside before/after source observations. Consumers of version 1 fields such as `findings` must migrate to `routes`. A route's declarations represent source observations rather than effective authorization.

## Install on Linux

On Linux x86_64, use the official installer after confirming the published endpoint:

```sh
curl -fsSL https://getcress.vercel.app/install.sh | bash
```

Cress checks official GitHub Releases for updates and verifies the published AppImage SHA-256 before installing. The public website manifest continues to provide the one-command Linux installer with its stable version. When a newer version is published, an amber download icon appears at the top right of the window only when a newer release exists. After confirmation, it becomes a byte-based circular download indicator; verification and installation use an indeterminate indicator until Cress restarts. No percentages are fabricated. Standalone AppImages can migrate into the managed installation. Windows and macOS builds are currently distributed as unsigned packages; automated installation is not supported there.

For installation details and checksum limitations, see [Linux installation](docs/linux-installation.md).

## Development

Requires Git and Node.js 22.12 or later. Electron 45's binary must be installed explicitly after npm installation:

```sh
npm ci
npx install-electron
npm run desktop:dev
```

For checks and packaging:

```sh
npm run typecheck
npm run desktop:typecheck
npm run lint
npm test
npm run build
npm run desktop:smoke
npm run desktop:package -- --linux --x64
```

The GUI smoke test requires a desktop display (on Linux, `xvfb-run -a npm run desktop:smoke` can provide one). It tests actual Electron interaction with native dialog responses mocked. Build output is under `release/`. The package includes Electron and needs no system Node installation.

## CLI

```sh
npm run build
node dist/cli.js scan path/to/project
node dist/cli.js scan path/to/project --format json
node dist/cli.js diff path/to/project --base main
node dist/cli.js report path/to/project --base main --output report.html
```

See `--help` for command options. Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). MIT licensed.

### Expected access review in CI

Add a `.cress.json` at the project root. Policies match an exact framework, method, and route path; add `application` when multiple applications expose the same route. Each required declaration is matched as a source expression or identifier in the route's observed declarations.

```json
{
  "policies": [{
    "framework": "go-chi",
    "method": "POST",
    "path": "/v1/admin/users",
    "requiredDeclarations": ["requireRuntimeAdminAuth"]
  }]
}
```

Run `cress check . --base main`, or add `--format json` for machine-readable output. `PASS` means all declarations were observed, not that runtime access is proven. `REVIEW_REQUIRED` means an expected declaration observed at the baseline is no longer observed on the matching route. `UNKNOWN` means the route or declaration could not be established with sufficient coverage. Other authorization may exist. Exit codes: `0` only for `PASS`, `3` for `REVIEW_REQUIRED` or `UNKNOWN`, `1` for an analysis, Git or configuration error, and `2` for invalid command options. Other route and declaration changes against `--base` are listed even when the exit code is `0`.

### Removed declarations

With `--base`, `check` compares the head source with the base source and the base `cress.lock`, so updating or deleting the lock in the same change does not hide a removal. It exits `3` when a declaration is gone (a replaced or changed one counts; reordering does not), or when a route that was read at the base can no longer be read. A route that had a declaration (its own, inherited or global) and is no longer read at the same method and path also exits `3`, with `ROUTE_REMOVED`: Cress cannot tell a deleted route from one registered in a way it does not read, such as `app['delete']`, an alias, a loop, a helper, or code moved into `build/` or `vendor/`. Deleting or renaming a protected route therefore needs approval; a route with no declaration does not. Policies from the base and the head `.cress.json` both apply.

Adding an opt-out exits `3` with `OPT_OUT_ADDED`. The built-in names are `Public`, `AllowAnonymous`, `permitAll`, `PermitAll`, `csrf_exempt`, `SkipAuth` and `IsPublic`, searched in source code outside comments, strings and imports. Add your own in `.cress.json` as `"optOuts": ["AllowGuests"]`; the base and head lists are joined, so a change can never shorten them.

Moving a protected route to another file also needs approval.

A known protection that no read route carries exits `3` with `DECLARATION_REMOVED` and method `SOURCE` when it leaves its file, changes, or moves to another declaration. The list of names is closed: a protection under another name, on code Cress does not read, is not seen. Inside such code, narrowing where it applies, negating the condition around it or editing a function body passed to it is not detected.

**Cress reads source and does not run it.** A protection that stays written but stops applying passes: a registration put behind `if (…)`, after a `return` or inside a function nobody calls. A changed import of a guard (the same name now pointing to something else) and a changed guard body are not detected either. Review those changes yourself. Every `check` result and pull request comment says so, including a passing one.

**Not detected:** a new route registered in a way Cress does not read. It never appears, so nothing compares it. An opt-out under a name that is not listed is not detected either, nor one in an ignored directory.

To record that a removal is intended, commit the entry written by:

```sh
node dist/cli.js approve . --base main --id <id> --reason "Why this is intended"
```

`check` prints each id. Only entries absent from the base `cress.approvals.json` count. The author of a pull request can write this file: it records a decision, it does not authorize it. Protect `cress.approvals.json`, `.cress.json` and `.github/workflows/` with `CODEOWNERS` and require code owner review. The desktop app does not show this gate.

Example GitHub Actions step (ensure the base branch is fetched):

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npm ci && npm run build
- run: node dist/cli.js check . --base origin/main
```

### Policy coverage and test templates

`cress coverage <path> [--openapi <file>]` prints JSON coverage and optional OpenAPI drift. Paths with ambiguous matches require review; static observations do not establish authorization. The OpenAPI document can be JSON or YAML.

`cress generate-test <path> --application <root> --framework <name> --method <method> --route <path> [--runner jest|vitest]` writes an editable test template to stdout. When runner detection is ambiguous or unavailable, select `--runner` explicitly. Configure the test harness, fixtures, credentials, and expected status codes before running it. Both commands exit 0 on successful generation and 1 on errors. The desktop Access Matrix saves developer expectations under `accessMatrix` in `.cress.json` while retaining existing policies.
