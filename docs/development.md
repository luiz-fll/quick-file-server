# Development

This document explains how to set up the development environment, which tools the repository uses, and how to run the same checks locally that GitHub Actions runs in CI.

## Prerequisites

Quick File Server targets a Linux host running GNOME. The helper is written in TypeScript for Bun and compiled into a standalone executable; the browser UI is a React 19 + Vite + TypeScript single-page app using `@gjsify/adwaita-web` that builds to static assets under `helper/web/dist/`; the desktop app is written for GJS with GTK4 and libadwaita.

| Tool | Version on the current Fedora 45 host | Used for |
| --- | --- | --- |
| Git | Any recent version | Version control and Git hooks |
| GitHub CLI (`gh`) | 2.104.0 | Issues, branches, pull requests, repository settings |
| Bun | 1.5.0 | Helper build and tests, Vite browser UI build, JS/TS tooling, local OpenSpec CLI |
| GJS | 1.90.2 | Desktop application and GJS unit tests |
| GTK4 / libadwaita / GnomeQR | 4.24.2 / 1.10.0 / 4.0 typelibs | Running the desktop app and manual verification |
| Avahi tools | `avahi-publish-address` from `avahi-tools` | `.local` alias for manual verification |
| OpenSpec | 2.4.2 (installed through `bun install`) | Specification validation |

### Fedora installation

The GNOME runtime libraries and GitHub CLI can be installed with `dnf`:

```bash
sudo dnf install gjs gtk4 libadwaita gnome-desktop4 avahi-tools gh git
```

Install Bun 1.5 or newer using the official instructions at [bun.com/docs/installation](https://bun.com/docs/installation). Verify it with:

```bash
bun --version
```

OpenSpec is a local `devDependency`, so `bun install` provides the version used by the scripts. A global `openspec` installation is optional.

Other Linux distributions need packages providing `gjs`, the GTK4, libadwaita, and GnomeQR typelibs, the `avahi-publish-address` command, Bun, Git, and the GitHub CLI.

## Setup

Run the setup script from the repository root:

```bash
./scripts/setup-dev.sh
```

The script:

- checks that `git`, `bun`, `gjs`, and `gh` are available;
- installs the locked JavaScript dev dependencies with `bun install --frozen-lockfile`;
- sets `core.hooksPath` to `.githooks` so the repository's commit and push hooks run;
- warns if `gh` is not authenticated yet.

After setup, run the full check suite:

```bash
bun run check
```

## Commands

All commands run from the repository root.

| Command | What it does |
| --- | --- |
| `bun run check` | Runs lint, type-check, the Vite browser UI build, helper tests, GJS tests, and OpenSpec validation |
| `bun run lint` | Runs Biome code checks and markdownlint |
| `bun run lint:code` | Checks JavaScript, TypeScript, and JSON with Biome |
| `bun run lint:docs` | Checks Markdown with markdownlint-cli2 |
| `bun run format` | Applies Biome formatting and markdownlint fixes where available |
| `bun run typecheck` | Type-checks the helper/tests and the browser UI TypeScript sources |
| `bun run test` | Runs both helper and GJS test suites |
| `bun run test:helper` | Runs Bun tests under `tests/helper/` |
| `bun run test:gjs` | Runs GJS tests under `tests/gjs/` with the local harness |
| `bun run build` | Builds the browser UI assets and the compiled helper executable |
| `bun run build:web` | Builds the React/Vite browser UI into `helper/web/dist/` |
| `bun run build:helper` | Compiles `helper/src/index.ts` to `build/quick-file-server-helper` |
| `bun run validate:specs` | Runs `openspec validate --all --strict` |

New TypeScript sources and tests under `helper/src/`, `tests/helper/`, and `helper/web/src/` are picked up automatically by type-checking. The helper and browser UI are implemented incrementally under the active OpenSpec change. `bun run build:web` produces bundled local assets with no CDN or external network requirement; the browser UI uses the Adwaita design language from `@gjsify/adwaita-web` and follows the browser's `prefers-color-scheme`.

## Project layout

The implementation follows the design in `openspec/changes/add-http-file-server/design.md`:

```text
src/                  GJS desktop app (window, helper client, network, QR, alias)
helper/src/           Bun HTTP helper (routing, confinement, multipart upload, fs access)
helper/web/           React/Vite browser UI source and generated dist/ assets served by the helper
tests/gjs/            GJS unit tests and the dependency-free test harness
tests/helper/         Bun unit and integration tests
adr/                  Accepted architecture decision records
openspec/             Specs, active changes, archived changes, and schema files
docs/                 Developer documentation
scripts/              Setup and GitHub configuration scripts
```

## Testing

### Helper tests

Place Bun tests in `tests/helper/` with names like `fs-access.test.ts`. Use Bun's built-in test runner:

```ts
import { expect, test } from 'bun:test';

test('placeholder example', () => {
  expect(1 + 1).toBe(2);
});
```

Run them with `bun run test:helper`. The helper process tests launch the TypeScript source through Bun by default; to verify the compiled executable instead, set `HELPER_BIN`:

```bash
bun run build:helper
HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper
```

### Browser UI checks

Build the browser UI with `bun run build:web`, then start the helper against it:

```bash
bun helper/src/index.ts --root ./shared --port 8080 --web-dir helper/web/dist
```

Open `http://127.0.0.1:8080/` in a browser to verify navigation, downloads, uploads, and responsive layout. Browser UI flows are verified with headless Chromium against the built Vite output; the helper tests cover the JSON directory listing and SPA shell responses without requiring a browser.

### GJS tests

Place GJS tests in `tests/gjs/` with names ending in `.test.js`. The local harness in `tests/gjs/harness.js` provides `test`, `assert`, `assertEqual`, `assertDeepEqual`, and `assertThrows`:

```js
import { assertEqual, test } from './harness.js';

test('validates a port number', () => {
  assertEqual(Number('8080'), 8080);
});
```

The runner at `tests/gjs/run.js` discovers all `*.test.js` files under `tests/gjs/`, runs them, prints a summary, and exits non-zero on failure. Run it with `bun run test:gjs`. GJS tests that need GTK or libadwaita widgets should keep GUI-independent logic in separate modules so unit tests can run headlessly in CI.

### Manual Avahi alias verification

The alias publisher is covered by unit tests with a stub publisher. To verify it against the real Avahi daemon and `avahi-publish-address` on the GNOME host:

1. Confirm the daemon is running and the CLI is installed:

   ```bash
   systemctl is-active avahi-daemon
   command -v avahi-publish-address
   ```

2. Start the app with `gjs -m src/main.js` (or run it through the project’s desktop launcher), choose a shared folder, enable the alias, enter a label such as `quickfiles`, and start the server. The access list and QR code should switch to `http://quickfiles.local:<port>/`.

3. From another terminal or device on the same network, resolve and open the alias:

   ```bash
   avahi-resolve -4 -n quickfiles.local
   curl -I http://quickfiles.local:8080/
   ```

   `avahi-resolve` should return the host’s primary IPv4 address and the HTTP request should reach the helper.

4. Stop the server or switch the alias off. The advertisement should disappear:

   ```bash
   avahi-resolve -4 -n quickfiles.local
   ```

   The lookup should fail until the server is started with the alias enabled again.

5. Verify collision handling by publishing the same name from another process or host with a different address, then enabling that alias in the app:

   ```bash
   avahi-publish-address -R quickfiles.local 192.0.2.10
   ```

   Avahi publishes the first registration; the app should report the name collision, withdraw its own publisher, and keep showing and using the IP-based URL and QR code.

6. Optionally stop `avahi-daemon` temporarily (or run with the daemon unavailable) and start the server with an alias enabled. The app should report that Avahi is unavailable while the IP-based URL and QR code continue to work. Restore the daemon afterwards.

## Git hooks

The repository includes hooks under `.githooks/`:

- `commit-msg` rejects commit subjects that do not follow Conventional Commits (merge, revert, fixup, and squash commits are allowed).
- `pre-commit` runs `bun run lint`.
- `pre-push` runs `bun run check`.

`./scripts/setup-dev.sh` configures `git config core.hooksPath .githooks`. If hooks are not running, run that command yourself. Bypassing hooks with `--no-verify` is only for emergencies; CI still runs the same checks on every pull request.

## Continuous integration

The workflow in `.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. It has three jobs:

| Job | Checks |
| --- | --- |
| `lint` | `bun run lint`, `bun run typecheck` (helper and browser UI), `bun run validate:specs`, and Markdown link checking with lychee |
| `helper` | `bun run build:web`, `bun run test:helper`, and the compiled helper build when `helper/src/index.ts` exists |
| `gjs` | Installs GJS, GTK4, and libadwaita from Ubuntu packages and runs `gjs -m tests/gjs/run.js` |

The `lint`, `helper`, and `gjs` checks are required before a pull request can merge into `main`. Running `bun run check` locally covers most failures before you push; link checking and the Ubuntu/GJS environment differences are caught by CI.

Dependabot checks for Bun devDependency updates and GitHub Actions updates once a week and opens grouped pull requests.

## One-time GitHub setup

The repository was originally created with `master` as its default branch and no branch protection. Use `main` as the default branch and apply the repository settings once.

### Rename the default branch to `main`

From a clean checkout of `master`:

```bash
git branch -m master main
git push -u origin main
gh repo edit --default-branch main
git push origin --delete master
git fetch --prune
```

### Apply repository settings and the ruleset

Run the idempotent setup script:

```bash
./scripts/setup-github.sh
```

The script updates the GitHub repository settings and creates or updates:

- **Merge settings**: squash merges only, delete branches on merge, allow auto-merge and branch updates, disable the wiki.
- **Labels**: `task`, `dependencies`, and `area: desktop`, `area: helper`, `area: web-ui`, `area: docs`, `area: workflow`.
- **Branch ruleset `Protect main`**: blocks branch deletion and force pushes, requires pull requests, requires linear history, allows squash merges only, requires resolved conversations, and requires the `lint`, `helper`, and `gjs` checks with the branch up to date. There are no required reviewer approvals, so a single maintainer can merge their own PR after CI passes.

The script expects the default branch to already be `main`; it stops with instructions if it is not. Commit and push the workflow file before relying on the required checks.

### Creating initial issues from an OpenSpec change

Issue templates are in `.github/ISSUE_TEMPLATE/`. Create an issue with `gh issue create --web` or with `gh issue create --title ... --label ... --body ...`.

For the active change `add-http-file-server`, create issues from the task groups in `openspec/changes/add-http-file-server/tasks.md` (or split a group further if it is too large). Include the change name and task numbers in the issue body so the issue, branch, PR, and OpenSpec tasks stay connected.

## Documentation conventions

- Project documentation lives in Markdown files in the repository: `README.md`, `CONTRIBUTING.md`, `docs/`, `adr/`, and `openspec/`.
- Markdown is linted with markdownlint-cli2 and links are checked in CI with lychee. `openspec/` artifacts are validated with OpenSpec instead of markdownlint because they follow the OpenSpec schema format.
- Architecture decisions that should persist across changes are recorded as ADRs in `adr/` using `NNNN-kebab-title.md` numbering. Accepted ADR files are not edited later; supersede them with a new ADR instead.
- Update the README or `docs/` when setup, commands, or the development workflow changes.

## Releases

Release automation is not configured yet. When the project produces installable artifacts, releases will use semantic version tags (`vX.Y.Z`) and GitHub Releases with notes grouped by Conventional Commit types. Keeping PR titles in Conventional Commits format now makes that easier later.

## Troubleshooting

- **`gjs: command not found`**: install GJS and the GTK4/libadwaita typelibs. On Fedora: `sudo dnf install gjs gtk4 libadwaita gnome-desktop4`.
- **Hooks are not running**: run `git config core.hooksPath .githooks` or rerun `./scripts/setup-dev.sh`.
- **A commit is rejected by `commit-msg`**: amend the message to `<type>(optional scope): <summary>`.
- **`bun install --frozen-lockfile` fails**: `package.json` changed without updating `bun.lock`. Run `bun install` and commit `bun.lock`.
- **A PR cannot merge**: run `gh pr checks` and fix failing checks. If the branch is behind `main`, run `gh pr update-branch` or merge `origin/main` into the branch, then push.
- **OpenSpec validation fails**: run `bun run validate:specs` and fix the reported artifact issues in `openspec/changes/<name>/` or `openspec/specs/`.
