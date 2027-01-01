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
| Avahi | `avahi-daemon` over system D-Bus; `avahi-tools` optional | `.local` alias runtime and manual resolution checks |
| Flatpak | `flatpak`, `flatpak-builder`, `org.gnome.Platform//51`, `org.gnome.Sdk//51` | Building, installing, and smoke-testing the Flatpak bundle |
| Xvfb | `xvfb-run` (optional) | Optional GUI startup check in the Flatpak smoke test |
| OpenSpec | 2.4.2 (installed through `bun install`) | Specification validation |

### Fedora installation

The GNOME runtime libraries and GitHub CLI can be installed with `dnf`:

```bash
sudo dnf install gjs gtk4 libadwaita gnome-desktop4 avahi gh git
```

For building and smoke-testing the Flatpak bundle, install Flatpak, `flatpak-builder`, and optionally Xvfb:

```bash
sudo dnf install flatpak flatpak-builder elfutils xorg-x11-server-Xvfb
flatpak remote-add --if-not-exists --user flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub org.gnome.Platform//51 org.gnome.Sdk//51
```

On Debian or Ubuntu, `flatpak-builder` also needs `elfutils` for the `eu-strip` binary used when stripping build modules.

`avahi-tools` is optional and provides commands such as `avahi-resolve` for manual verification; the application itself talks to Avahi over system D-Bus and does not need `avahi-publish-address`. `iproute2` is not required either, because the helper enumerates local addresses itself.

Install Bun 1.5 or newer using the official instructions at [bun.com/docs/installation](https://bun.com/docs/installation). Verify it with:

```bash
bun --version
```

OpenSpec is a local `devDependency`, so `bun install` provides the version used by the scripts. A global `openspec` installation is optional.

Other Linux distributions need equivalent packages providing `gjs`, the GTK4, libadwaita, and GnomeQR typelibs, Bun, Git, and the GitHub CLI. Hosts that install the Flatpak bundle need only Flatpak and the GNOME Platform runtime; they do not need host `gjs`, Bun, `iproute2`, or `avahi-publish-address`.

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
| `bun run build` | Builds the browser UI assets and the trimmed helper executable |
| `bun run build:web` | Builds the React/Vite browser UI into `helper/web/dist/` |
| `bun run build:helper` | Compiles `helper/src/index.ts` with `bun build --compile --trim` to `build/quick-file-server-helper` |
| `bun run validate:specs` | Runs `openspec validate --all --strict` |
| `./scripts/flatpak-smoke.sh` | Builds the Flatpak bundle, installs it in a temporary user installation, and runs the Flatpak smoke checks |

New TypeScript sources and tests under `helper/src/`, `tests/helper/`, and `helper/web/src/` are picked up automatically by type-checking. The helper and browser UI implement the archived OpenSpec change `add-http-file-server`. `bun run build:web` produces bundled local assets with no CDN or external network requirement; the browser UI uses the Adwaita design language from `@gjsify/adwaita-web` and follows the browser's `prefers-color-scheme`.

The helper build uses Bun's experimental `--trim` flag and is pinned to Bun 1.5.0 through `.bun-version` and `packageManager`. Re-run the trimmed helper tests and Flatpak smoke test whenever the Bun version changes, because trimming behavior and output size can change between Bun releases.

## Flatpak build and installation

The Flatpak manifest at `packaging/flatpak/io.github.luiz_fll.QuickFileServer.yml` packages the prebuilt browser UI from `helper/web/dist/` and the trimmed helper from `build/quick-file-server-helper`. Build those outputs first, then build the bundle from the repository root:

```bash
bun install --frozen-lockfile
bun run build
flatpak-builder \
  --force-clean \
  --disable-rofiles-fuse \
  --state-dir=build/flatpak-state \
  --repo=build/flatpak-repo \
  build/flatpak-build \
  packaging/flatpak/io.github.luiz_fll.QuickFileServer.yml
flatpak build-bundle \
  build/flatpak-repo \
  build/quick-file-server-0.1.1-$(uname -m).flatpak \
  io.github.luiz_fll.QuickFileServer
```

This requires `flatpak`, `flatpak-builder`, and `org.gnome.Platform//51` plus `org.gnome.Sdk//51`. Install, run, and optionally remove the local bundle with:

```bash
flatpak install --user ./build/quick-file-server-0.1.1-$(uname -m).flatpak
flatpak run io.github.luiz_fll.QuickFileServer
flatpak uninstall --user io.github.luiz_fll.QuickFileServer
```

Installed Flatpaks include the GJS app, GTK4/libadwaita/GnomeQR libraries, helper, and browser UI. Hosts running the installed bundle do not need host `gjs`, Bun, `iproute2`, or `avahi-publish-address`; only Flatpak, the declared GNOME runtime, and optionally the host Avahi daemon for `.local` aliases are needed.

To run the automated build/install/smoke verification instead, use `./scripts/flatpak-smoke.sh` as described in [Flatpak smoke test](#flatpak-smoke-test).

## Project layout

The implementation follows the design in `openspec/changes/archive/2026-12-26-add-http-file-server/design.md`:

```text
src/                  GJS desktop app (window, helper client, network, QR, alias)
helper/src/           Bun HTTP helper (routing, confinement, multipart upload, fs access)
helper/web/           React/Vite browser UI source and generated dist/ assets served by the helper
packaging/            Flatpak manifest, desktop entry, AppStream metadata, icons, and launcher
tests/gjs/            GJS unit tests and the dependency-free test harness
tests/helper/         Bun unit and integration tests
adr/                  Accepted architecture decision records
openspec/             Specs, active changes, archived changes, and schema files
docs/                 Developer documentation
scripts/              Setup, Flatpak smoke, and GitHub configuration scripts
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

Run them with `bun run test:helper`. The helper process tests launch the TypeScript source through Bun by default; to verify the trimmed executable that is packaged in the Flatpak instead, set `HELPER_BIN`:

```bash
bun run build:helper
HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper
```

The `--trim` compile flag is experimental and version-sensitive; keep Bun pinned to 1.5.0 and run this check after any Bun upgrade.

### Flatpak smoke test

The Flatpak smoke script builds the browser UI and trimmed helper, builds the Flatpak bundle from `packaging/flatpak/io.github.luiz_fll.QuickFileServer.yml`, installs the bundle into a temporary user installation, and verifies the installed metadata, application ID, finish permissions, packaged files, trimmed helper hash, QR typelibs, QR generation, and sandboxed helper HTTP/static/shutdown behavior. It also runs an optional GUI startup check when `xvfb-run` is available. The sandboxed helper test uses only a temporary folder inside the sandbox and never reads or writes host `/mnt` or personal files.

```bash
./scripts/flatpak-smoke.sh
```

The script requires `flatpak`, `flatpak-builder`, `org.gnome.Platform//51`, and `org.gnome.Sdk//51`, installed either system-wide or for the user. If you already ran `bun run build`, skip the rebuild stage with:

```bash
QFS_SMOKE_SKIP_BUILD=1 ./scripts/flatpak-smoke.sh
```

Set `QFS_SMOKE_KEEP_STATE=1` to keep the temporary build/install state for debugging.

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

The alias publisher talks to the Avahi daemon over the system D-Bus (`org.freedesktop.Avahi`) and is covered by unit tests with a fake D-Bus client. To verify a source build against the real daemon on the GNOME host:

1. Confirm that the daemon is running and the system D-Bus service answers:

   ```bash
   systemctl is-active avahi-daemon
   gdbus call --system --dest org.freedesktop.Avahi --object-path / \
     --method org.freedesktop.Avahi.Server.GetVersionString
   ```

2. Start the app with `gjs -m src/main.js`, choose a shared folder, enable the alias, enter a label such as `quickfiles`, and start the server. The access list and QR code should switch to `http://quickfiles.local:<port>/`. On a host that already advertises its own `.local` name, such as `fedora.local`, the new alias should still publish without a name collision because it is added with the Avahi no-reverse publish flag.

3. From another terminal or device on the same network, resolve and open the alias. If `avahi-tools` is installed:

   ```bash
   avahi-resolve -4 -n quickfiles.local
   curl -I http://quickfiles.local:8080/
   ```

   Without `avahi-tools`, query Avahi over D-Bus:

   ```bash
   gdbus call --system --dest org.freedesktop.Avahi --object-path / \
     --method org.freedesktop.Avahi.Server.ResolveHostName -- -1 -1 quickfiles.local -1 0
   ```

   The result should report the host’s primary IPv4 address, and an HTTP request to that address should reach the helper.

4. Stop the server or switch the alias off. The advertisement should disappear: `avahi-resolve -4 -n quickfiles.local` or the `ResolveHostName` call should fail until the server is started with the alias enabled again.

5. Verify collision handling by publishing the same name from another process or host with a different address, then enabling that alias in the app. The following D-Bus test peer publishes `quickfiles.local` at `192.0.2.10` until you stop it with Ctrl+C:

   ```bash
   gjs -c '
   const Gio = imports.gi.Gio;
   const GLib = imports.gi.GLib;
   const system = imports.system;
   const loop = new GLib.MainLoop(null, false);
   const bus = Gio.DBus.system;
   const call = (path, iface, method, params) => new Promise((resolve, reject) => {
     bus.call(
       "org.freedesktop.Avahi", path, iface, method, params, null,
       Gio.DBusCallFlags.NONE, -1, null,
       (connection, result) => {
         try { resolve(connection.call_finish(result)); } catch (error) { reject(error); }
       },
     );
   });
   (async () => {
     const reply = await call("/", "org.freedesktop.Avahi.Server", "EntryGroupNew", null);
     const [group] = reply.deepUnpack();
     await call(group, "org.freedesktop.Avahi.EntryGroup", "AddAddress",
       new GLib.Variant("(iiuss)", [-1, -1, 16, "quickfiles.local", "192.0.2.10"]));
     await call(group, "org.freedesktop.Avahi.EntryGroup", "Commit", null);
     print("publishing quickfiles.local -> 192.0.2.10; press Ctrl+C to withdraw");
   })().catch((error) => {
     printerr(error.message);
     loop.quit();
     system.exit(1);
   });
   loop.run();
   '
   ```

   Avahi publishes the first registration; the app should report the name collision, withdraw its own advertisement, and keep showing and using the IP-based URL and QR code. Stopping the test peer withdraws its registration.

6. Optionally stop `avahi-daemon` temporarily (`sudo systemctl stop avahi-daemon`) and start the server with an alias enabled, then restore it with `sudo systemctl start avahi-daemon`. The app should report that Avahi is unavailable while the IP-based URL and QR code continue to work.

### Manual Flatpak verification checklist

The automated smoke test covers packaging, installed metadata, finish permissions, QR typelib availability, and the sandboxed helper. Use this checklist for the desktop, portal, QR, and Avahi scenarios that need a real session and network peers. Verify a release artifact or a locally built bundle; see [Flatpak build and installation](#flatpak-build-and-installation) for build commands.

#### Safe disposable test folders

Never share `/mnt`, `/mnt/Dados`, a home directory, or an existing personal directory. Use only a uniquely named disposable folder and select that exact folder in the file chooser.

1. First create a disposable folder under host `/tmp`:

   ```bash
   TEST_ROOT="$(mktemp -d /tmp/qfs-flatpak-test-XXXXXX)"
   printf 'qfs flatpak test marker\n' > "$TEST_ROOT/marker.txt"
   mkdir "$TEST_ROOT/subdir"
   printf 'nested\n' > "$TEST_ROOT/subdir/nested.txt"
   printf 'Selected test folder: %s\n' "$TEST_ROOT"
   ```

2. For secondary-drive validation, create a separate unique subdirectory on the drive (for example `/mnt/Dados`) and repeat the checks with it:

   ```bash
   TEST_ROOT="$(mktemp -d /mnt/Dados/qfs-flatpak-test-XXXXXX)"
   printf 'qfs flatpak test marker\n' > "$TEST_ROOT/marker.txt"
   mkdir "$TEST_ROOT/subdir"
   printf 'nested\n' > "$TEST_ROOT/subdir/nested.txt"
   printf 'Selected test folder: %s\n' "$TEST_ROOT"
   ```

   Substitute the actual secondary-drive mount point if it is not `/mnt/Dados`. Confirm the printed path is the unique `qfs-flatpak-test-*` subdirectory before selecting it in the dialog.

3. Remove only the confirmed unique test folder, after stopping the server and quitting the app:

   ```bash
   case "$TEST_ROOT" in
     /tmp/qfs-flatpak-test-?* | /mnt/Dados/qfs-flatpak-test-?*)
       rm -rf -- "$TEST_ROOT"
       ;;
     *)
       printf 'Refusing to remove unexpected path: %s\n' "$TEST_ROOT" >&2
       ;;
   esac
   ```

   Do not remove `/mnt`, `/mnt/Dados`, or any path outside that unique folder.

#### Installation, permissions, and launch

- Verify the release checksum and signature before installing a downloaded bundle:
  `sha256sum -c SHA256SUMS` and `gpg --verify <bundle>.asc <bundle>`.
- Install with `flatpak install --user ./quick-file-server-0.1.1-$(uname -m).flatpak` and launch with `flatpak run io.github.luiz_fll.QuickFileServer`.
- Confirm the application window opens under application ID `io.github.luiz_fll.QuickFileServer`; the app must not require host GJS, Bun, `iproute2`, or `avahi-publish-address`.
- Inspect permissions with `flatpak info --show-permissions io.github.luiz_fll.QuickFileServer`. Confirm network and Avahi system-talk access, desktop display sockets/device access, and no `filesystems=` entry granting `home`, `host`, `/mnt`, `/media`, or other broad host filesystem access.

#### Host path display, portal browsing, download, and uploads

1. Choose the exact `$TEST_ROOT` folder with **Choose Folder…**. The folder label and tooltip should display the host-visible path (`$TEST_ROOT`), not the `/run/user/<uid>/doc/...` or `/run/flatpak/doc/...` portal path. Repeat with a secondary-drive test folder to verify `/mnt/...` host-path resolution.
2. If the document-portal host-path xattr is unavailable, the selection must still work, display the selected path unchanged, and start the server using only the portal path.
3. Start the server and open the displayed URL from another device or the host browser. Browse into `subdir` and back, download `marker.txt` and `nested.txt`, and confirm the downloaded bytes match the files on the host.
4. Upload `report.pdf` through the browser and confirm it appears at `$TEST_ROOT/report.pdf` with the expected contents. Upload another file named `report.pdf`; confirm the original is unchanged and the new file is saved as `report (1).pdf`. Also test a name that conflicts with the existing `subdir` directory (for example an upload named `subdir`) and confirm it is auto-renamed rather than overwriting the directory.
5. After successful uploads and after cancelling or interrupting a larger upload, check for leftover temporary files with `find "$TEST_ROOT" -maxdepth 3 -name '.qfs-upload-*.tmp' -print`. It should print nothing.
6. Stop the server and confirm the served URLs no longer respond.

#### QR decoding

- Scan the QR code with a phone or decode it with a local QR reader. The decoded URL must match the primary access URL shown in the window, prefer the active IPv4 address, and open the browser listing.
- With a `.local` alias advertised successfully, the QR code must update to the alias URL. When the alias is disabled or fails, the QR code must fall back to the IP-based URL.

#### Avahi alias advertise, resolve, withdraw, and failures

- With `avahi-daemon` running, enable an alias such as `qfs-check` and start the server. Confirm the app reports it as active, the UI and QR code switch to `http://qfs-check.local:<port>/`, and `avahi-resolve -4 -n qfs-check.local` (or the D-Bus `ResolveHostName` call from [Manual Avahi alias verification](#manual-avahi-alias-verification)) resolves to the host's primary address. Open the alias URL from another device on the same network.
- Stop the server or disable the alias. Confirm `qfs-check.local` no longer resolves or responds and the advertisement is withdrawn. Start it again and confirm the alias is advertised again.
- Test collision: stop the server, start a second publisher for the same alias at a different address (the GJS D-Bus peer from step 5 of [Manual Avahi alias verification](#manual-avahi-alias-verification), changing the hostname to `qfs-check.local` and keeping the terminal open), then start the app server with the alias enabled. The app must report the name collision, withdraw its own attempt, and continue showing and using the IP-based URL and QR code. Stop the test peer with Ctrl+C afterwards. If host GJS is unavailable, run the peer inside the app sandbox with `flatpak run --command=gjs io.github.luiz_fll.QuickFileServer -c '<script>'`.
- Test daemon-down: quit the app, run `sudo systemctl stop avahi-daemon`, relaunch the Flatpak, and start the server with the alias enabled. The app must report that Avahi is unavailable while the IP-based URL and QR code remain usable. Restore the daemon with `sudo systemctl start avahi-daemon` afterwards.
- Test permission-denied fallback: deny the Flatpak's Avahi system-bus permission with `flatpak override --user --system-no-talk-name=org.freedesktop.Avahi io.github.luiz_fll.QuickFileServer`, confirm it with `flatpak override --user --show io.github.luiz_fll.QuickFileServer`, fully quit and relaunch the app, and start the server with the alias enabled. The app must report that Avahi is unavailable and keep the IP-based URL and QR code working. Restore permissions with `flatpak override --user --reset io.github.luiz_fll.QuickFileServer` before relaunching.

#### Cleanup

- Stop the server, quit the app, stop any collision test peer, restore `avahi-daemon`, and reset any Flatpak overrides.
- Remove only the confirmed unique `$TEST_ROOT` folder using the guarded command in [Safe disposable test folders](#safe-disposable-test-folders). Never remove `/mnt`, `/mnt/Dados`, or any other directory.
- Optionally uninstall the test Flatpak with `flatpak uninstall --user io.github.luiz_fll.QuickFileServer`.

#### v0.1.0 verification record (2026-12-31)

Automated validation ran on Fedora 45 (`x86_64`) with Bun 1.5.0, GJS 1.90.2, Flatpak 1.18.6, and the user-installed `org.gnome.Platform//51` and `org.gnome.Sdk//51` runtimes:

- `bun run lint`, `bun run typecheck`, `bun run test`, and `bun run check` passed.
- `HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper` passed against the trimmed helper (65 tests).
- `openspec validate prepare-flatpak-release --type change --strict` and `bun run validate:specs` passed.
- `./scripts/flatpak-smoke.sh` passed: it built and installed the bundle in a temporary user installation, verified metadata, permissions, packaged files, trimmed helper hash, GnomeQR typelibs and QR generation, and sandboxed helper HTTP/static/shutdown behavior.
- Installing the resulting bundle and launching it under the active GNOME Wayland session opened the desktop window without host runtime dependencies. `flatpak info --show-permissions` reported only `shared=ipc;network;`, `sockets=fallback-x11;wayland;`, `devices=dri;`, and `org.freedesktop.Avahi=talk`.

Environment-dependent results:

- The optional Xvfb GUI startup stage in `./scripts/flatpak-smoke.sh` was skipped because `xvfb-run` is not installed on the host.
- Interactive checklist scenarios that require a human file-chooser interaction, a physical QR scan, or a second device/network peer (portal folder selection, `/mnt/Dados` host-path display, uploads/auto-rename/temp cleanup, alias resolution/collision/daemon-down/permission-denied fallback) were not executed in this non-interactive validation session. They remain to be performed by a maintainer on a desktop host with a second network peer before publishing the release.
- The release signing secrets (`RELEASE_GPG_PRIVATE_KEY`, `RELEASE_GPG_PASSPHRASE`, and `RELEASE_GPG_KEY_ID`) are configured in GitHub Actions outside the repository, and the `v0.1.0` tag triggers the release workflow to publish the signed bundle, checksum, and detached signature.

#### v0.1.1 verification record (2027-01-01)

Validation ran on Fedora 45 (`x86_64`) with Bun 1.5.0, GJS 1.90.2, Flatpak 1.18.6, flatpak-builder 1.4.12, xdg-desktop-portal 1.22.2, and the user-installed `org.gnome.Platform//51` and `org.gnome.Sdk//51` runtimes:

- `bun run check` passed: Biome and markdownlint, type-checking, the browser build, 65 helper tests, and 69 GJS tests. `openspec validate fix-portal-path-and-avahi-alias --type change --strict` and `bun run validate:specs` passed.
- `./scripts/flatpak-smoke.sh` passed with `EXPECTED_VERSION=0.1.1`: it rebuilt the browser UI and trimmed helper, built and installed the bundle into the user Flatpak installation, and verified the application ID/runtime/command, the AppStream `0.1.1` release entry, minimal permissions (`shared=ipc;network;`, `sockets=fallback-x11;wayland;`, `devices=dri;`, and `org.freedesktop.Avahi=talk`, with no `--filesystem` entry), packaged sources and web assets, the trimmed-helper hash, in-sandbox GnomeQR generation, and sandboxed helper HTTP/static/shutdown behavior, before uninstalling its test app. The metainfo also passes `appstreamcli validate --pedantic`.
- Real document-portal verification in the installed sandbox: against live portal documents created by actual folder-chooser selections (`~/Downloads/screenshots`, `~/Downloads`, `~/Imagens`, and a localized Desktop folder), the packaged `resolveFolderHostPath` returned the host path for the selected `/run/user/<uid>/doc/<id>/<folder>` path and for the equivalent `/run/flatpak/doc/<id>/<folder>` path. Nested subfolders resolved without duplicating the folder basename, and the GIO hex-escaped non-ASCII Desktop path decoded correctly. The sandboxed helper also listed a real portal folder and downloaded a file through its portal root over HTTP.
- Real Avahi verification in the installed sandbox: the packaged `AliasManager` published a disposable `qfs-v011-check.local` alias for the host's primary LAN IPv4 with `AVAHI_PUBLISH_NO_REVERSE` (`16`), reached the active state without a collision, resolved from the host with `avahi-resolve`, coexisted with the existing `fedora.local` record, and was withdrawn so the name stopped resolving after stop/destroy.
- A short launch of the installed `0.1.1` app under the active GNOME Wayland session stayed running without console errors.

Environment-dependent results and follow-up checks:

- The maintainer completed the live file-chooser check in the installed `0.1.1` app on 2027-01-01: after choosing a real folder, the folder label and tooltip showed the host-visible path, with no `/run/user/<uid>/doc/...` or `/run/flatpak/doc/...` path and no duplicated folder basename. The label's pending/success/fallback rendering is additionally covered by `tests/gjs/window-validation.test.js`.
- A physical QR scan, a second-device HTTP/mDNS client, and the alias collision, daemon-down, and permission-denied UI fallbacks remain manual/network-peer checks; collision classification and the full withdrawal lifecycle are covered by `tests/gjs/alias.test.js`.
- The optional Xvfb GUI startup stage in `./scripts/flatpak-smoke.sh` was skipped because `xvfb-run` is not installed on the host; the real-session launch above covers basic startup.
- Maintainer approval to tag and release `v0.1.1` was granted on 2027-01-01 after reviewing these results. The `v0.1.1` annotated tag points at the merged release commit `d1b5bb6`, and the [Release workflow](https://github.com/luiz-fll/quick-file-server/actions/runs/53186744882) succeeded and published [the v0.1.1 GitHub Release](https://github.com/luiz-fll/quick-file-server/releases/tag/v0.1.1) with `quick-file-server-0.1.1-x86_64.flatpak`, its detached `quick-file-server-0.1.1-x86_64.flatpak.asc` signature, and `SHA256SUMS`. The downloaded checksum verified with `sha256sum -c`, and the detached signature verified with `gpg --verify` against release key fingerprint `10C9 8FA8 A0DB 449F 5C33 E212 F127 4F45 62F6 2360`. Task 4.3 is complete.

## Git hooks

The repository includes hooks under `.githooks/`:

- `commit-msg` rejects commit subjects that do not follow Conventional Commits (merge, revert, fixup, and squash commits are allowed).
- `pre-commit` runs `bun run lint`.
- `pre-push` runs `bun run check`.

`./scripts/setup-dev.sh` configures `git config core.hooksPath .githooks`. If hooks are not running, run that command yourself. Bypassing hooks with `--no-verify` is only for emergencies; CI still runs the same checks on every pull request.

## Continuous integration

The workflow in `.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. It has four jobs:

| Job | Checks |
| --- | --- |
| `lint` | `bun run lint`, `bun run typecheck` (helper and browser UI), `bun run validate:specs`, and Markdown link checking with lychee |
| `helper` | Builds the browser UI and trimmed helper, then runs `bun run test:helper` with `HELPER_BIN` pointing at the trimmed executable |
| `gjs` | Installs GJS, GTK4, and libadwaita from Ubuntu packages and runs `gjs -m tests/gjs/run.js` |
| `flatpak` | Installs Flatpak, `flatpak-builder`, and GNOME runtime/SDK 51, builds the browser UI and trimmed helper, and runs `./scripts/flatpak-smoke.sh` |

The `lint`, `helper`, `gjs`, and `flatpak` checks are required before a pull request can merge into `main`; rerun `./scripts/setup-github.sh` after workflow check names change to update the repository ruleset. Running `bun run check` locally covers most failures before you push; link checking, the Flatpak build/smoke test, and the Ubuntu/GJS environment differences are caught by CI.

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
- **Branch ruleset `Protect main`**: blocks branch deletion and force pushes, requires pull requests, requires linear history, allows squash merges only, requires resolved conversations, and requires the `lint`, `helper`, `gjs`, and `flatpak` checks with the branch up to date. There are no required reviewer approvals, so a single maintainer can merge their own PR after CI passes.

The script expects the default branch to already be `main`; it stops with instructions if it is not. Commit and push the workflow file before relying on the required checks.

### Creating initial issues from an OpenSpec change

Issue templates are in `.github/ISSUE_TEMPLATE/`. Create an issue with `gh issue create --web` or with `gh issue create --title ... --label ... --body ...`.

For each active change `<change>`, create issues from the task groups in `openspec/changes/<change>/tasks.md` (or split a group further if it is too large). Include the change name and task numbers in the issue body so the issue, branch, PR, and OpenSpec tasks stay connected.

## Documentation conventions

- Project documentation lives in Markdown files in the repository: `README.md`, `CONTRIBUTING.md`, `docs/`, `adr/`, and `openspec/`.
- Markdown is linted with markdownlint-cli2 and links are checked in CI with lychee. `openspec/` artifacts are validated with OpenSpec instead of markdownlint because they follow the OpenSpec schema format.
- Architecture decisions that should persist across changes are recorded as ADRs in `adr/` using `NNNN-kebab-title.md` numbering. Accepted ADR files are not edited later; supersede them with a new ADR instead.
- Update the README or `docs/` when setup, commands, or the development workflow changes.

## Releases and signing

The release workflow in `.github/workflows/release.yml` runs on `v*` tags. It verifies that the tag uses the `vX.Y.Z` form and that the version matches both `package.json` and the `release` version in `packaging/io.github.luiz_fll.QuickFileServer.metainfo.xml`. It then runs `bun run check`, builds the trimmed helper and runs the helper tests against that executable, builds the Flatpak bundle, generates and verifies `SHA256SUMS`, creates a detached ASCII-armored GPG `.asc` signature for `quick-file-server-<version>-<arch>.flatpak`, and verifies the signature. Only after all of those steps succeed does it create the GitHub Release, upload the three assets, and remove the draft flag. Any version mismatch, failed check, build error, missing signing secret, signing failure, or upload failure stops the workflow without publishing a release (fail closed).

### v0.1.1 release prerequisites

- `package.json` and the AppStream metainfo declare version `0.1.1`, and the release tag is `v0.1.1`. Create and push the tag only after implementation review and explicit approval.
- Configure the repository release signing secrets. The private key and passphrase must never be committed to Git:

  ```bash
  gh secret set RELEASE_GPG_PRIVATE_KEY < release-private-key.asc
  printf '%s' '<key-passphrase>' | gh secret set RELEASE_GPG_PASSPHRASE
  gh secret set RELEASE_GPG_KEY_ID --body '<fingerprint-or-key-id>'
  ```

  `RELEASE_GPG_PRIVATE_KEY` is the ASCII-armored private signing key, `RELEASE_GPG_PASSPHRASE` is its passphrase, and `RELEASE_GPG_KEY_ID` is the expected fingerprint or key ID used to verify that the imported secret key is the intended release key. Publish the corresponding public key fingerprint with the release so users can verify the signature. Keep the private key backup and passphrase out of the repository and CI logs.
- The runner installs Flatpak, `flatpak-builder`, `org.gnome.Platform//51`, and `org.gnome.Sdk//51` before building the bundle. The `v0.1.1` release assets are named `quick-file-server-0.1.1-<arch>.flatpak`, `quick-file-server-0.1.1-<arch>.flatpak.asc`, and `SHA256SUMS`, where `<arch>` is the release runner architecture such as `x86_64`.

### Verify a release locally

```bash
gpg --verify quick-file-server-0.1.1-x86_64.flatpak.asc quick-file-server-0.1.1-x86_64.flatpak
sha256sum -c SHA256SUMS
flatpak install --user ./quick-file-server-0.1.1-x86_64.flatpak
flatpak run io.github.luiz_fll.QuickFileServer
```

Import the published release public key first if it is not already in your keyring.

## Troubleshooting

- **`gjs: command not found`**: install GJS and the GTK4/libadwaita typelibs. On Fedora: `sudo dnf install gjs gtk4 libadwaita gnome-desktop4`.
- **Flatpak build or smoke test fails** with missing `flatpak-builder`, runtime, or SDK: install `flatpak` and `flatpak-builder`, then install `org.gnome.Platform//51` and `org.gnome.Sdk//51` from Flathub for the system or your user.
- **Release workflow fails before publishing**: check that `package.json` and the metainfo release version match the tag and that `RELEASE_GPG_PRIVATE_KEY`, `RELEASE_GPG_PASSPHRASE`, and `RELEASE_GPG_KEY_ID` are configured correctly; the workflow intentionally publishes nothing when signing or checks fail.
- **Hooks are not running**: run `git config core.hooksPath .githooks` or rerun `./scripts/setup-dev.sh`.
- **A commit is rejected by `commit-msg`**: amend the message to `<type>(optional scope): <summary>`.
- **`bun install --frozen-lockfile` fails**: `package.json` changed without updating `bun.lock`. Run `bun install` and commit `bun.lock`.
- **A PR cannot merge**: run `gh pr checks` and fix failing checks. If the branch is behind `main`, run `gh pr update-branch` or merge `origin/main` into the branch, then push.
- **OpenSpec validation fails**: run `bun run validate:specs` and fix the reported artifact issues in `openspec/changes/<name>/` or `openspec/specs/`.
