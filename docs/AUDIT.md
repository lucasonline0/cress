# Audit

Every function of the CLI, the desktop app and the website, what it promises, how it was exercised and what happened.
Results: **ok**, **fixed** (was broken or misleading, now covered by a test), **pointless** (no user effect), **not verified**.
Date: 2026-12-05. Platform: Arch Linux x86_64. Analyzed projects were never executed.

No item is left **broken** or **misleading**.

## How it was exercised

- CLI: built `dist/cli.js` run on shallow clones of public repositories (names and commits in [PROGRESS.md](PROGRESS.md)).
- Desktop: `npm run desktop:smoke` (real Electron under Xvfb, native dialogs answered by the test) plus a one-off script for the controls the smoke test does not touch. Screenshots of the new screens are in [screenshots/lockfile](screenshots/lockfile).
- Website: production build of `cress-website` opened in a browser at 1024 px and 375 px, plus HTTP checks of its links and the published installer.

