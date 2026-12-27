## 1. Identity, version, and trimmed helper build

- [x] 1.1 Change `APPLICATION_ID` in `src/main.js` from `com.github.quickfileserver.QuickFileServer` to `io.github.luiz_fll.QuickFileServer`, update any tests/docs referencing the old ID, and verify the app still launches from source with the new ID
- [x] 1.2 Set the release version to `0.1.0` in `package.json` and keep `.bun-version` and `packageManager` pinned to Bun 1.5.0
- [x] 1.3 Change `build:helper` in `package.json` to run `bun build --compile --trim helper/src/index.ts --outfile build/quick-file-server-helper`, verify the output size and startup, and run `HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper` successfully

## 2. Sandbox-safe local address discovery

- [ ] 2.1 Add helper-side local address enumeration using Node/Bun `os.networkInterfaces()` plus `/proc/net/route` (and IPv6 route data where available) without spawning external commands, returning `address`, `family`, `interfaceName`, and default-route ranking metadata; add helper unit tests with injected interface/route fixtures
- [ ] 2.2 Extend the helper JSON-lines stdin/stdout protocol with `list-addresses` requests and `addresses` responses while preserving `ready`/`error` messages and the stdin-EOF shutdown watchdog; add helper process tests for requests, responses, malformed input, and EOF shutdown
- [ ] 2.3 Extend `src/helper-client.js` to send list-addresses requests with ids, route responses to pending callers, and clear pending work on exit/stop/destroy; add GJS unit tests for request/response correlation and failure paths
- [ ] 2.4 Replace the `ip` subprocess logic in `src/network.js` with helper-reported address entries, keeping usable-address filtering, IPv4-first/default-route ranking, IPv6 URL formatting, hostname-resolution fallback, and network-change refresh; update `tests/gjs/network.test.js` so no `ip` command is required
- [ ] 2.5 Wire `src/window.js` to request local addresses after helper readiness and on network changes, and keep alias/primary-URL updates in sync; add or update GJS tests covering address refresh and URL selection

## 3. Avahi alias through the system D-Bus service

- [ ] 3.1 Implement an injectable Avahi system D-Bus client for `src/alias.js` using `org.freedesktop.Avahi` (`EntryGroupNew`, interface selection, `AddAddress`, `Commit`, state/error signals, `Reset`/`Free`) and map established, collision, unavailable/access-denied, and failed states to the existing `AliasManager` snapshot/error codes
- [ ] 3.2 Replace the `avahi-publish-address` subprocess lifecycle and CLI helpers in `src/alias.js` with the D-Bus implementation while preserving validation, withdrawal on stop/disable/change/quit, and IP/QR fallback; remove obsolete spawn helpers and update `tests/gjs/alias.test.js` to use fake D-Bus clients
- [ ] 3.3 Wire the primary address entry's interface name and address into alias updates in `src/window.js`, and verify invalid, disabled, collision, unavailable, established, and withdrawn states through GJS tests

## 4. Portal folder selection and host-visible path display

- [ ] 4.1 Add a testable folder-path helper that parses document-portal paths (`/run/user/<uid>/doc/<id>/...`), resolves document IDs through `org.freedesktop.portal.Documents.GetHostPaths` with an injectable D-Bus call, joins the host path with any relative suffix, and falls back cleanly for non-portal or unresolvable paths; add GJS unit tests
- [ ] 4.2 Update `src/window.js` to keep the portal path as the only path used for folder validation and helper `--root`, while displaying and tooltipping the resolved host-visible path; ensure portal resolution failures keep selection usable with a clear fallback display
- [ ] 4.3 Verify `resolveApplicationPaths()` still works from source and from the planned `/app/share/quick-file-server` layout while honoring `QUICK_FILE_SERVER_HELPER` and `QUICK_FILE_SERVER_WEB_DIR`, adding or updating tests as needed

## 5. Flatpak manifest, metadata, and smoke test

- [ ] 5.1 Add `packaging/io.github.luiz_fll.QuickFileServer.desktop`, `packaging/io.github.luiz_fll.QuickFileServer.metainfo.xml`, and matching icon assets (including scalable/PNG sizes) with AppStream release `0.1.0`; validate desktop/metainfo/icon metadata with available desktop/AppStream validators
- [ ] 5.2 Add `packaging/flatpak/io.github.luiz_fll.QuickFileServer.yml` using `org.gnome.Platform//51` and `org.gnome.Sdk//51` with minimal finish args (`--share=network`, Wayland/fallback X11/IPC/DRM display args, `--system-talk-name=org.freedesktop.Avahi`) and no home/`/mnt`/host filesystem permissions
- [ ] 5.3 Configure the manifest module to install `/app/share/quick-file-server/{src,build/quick-file-server-helper,helper/web/dist}`, the `/app/bin/quick-file-server` launcher, desktop/metainfo/icons, and licenses from the prebuilt web assets and trimmed helper, preserving executable permissions; document any Flathub build-module follow-up in the manifest comments/docs
- [ ] 5.4 Verify `GnomeQR` and `GnomeQRGtk` 4.0 typelibs are present in `org.gnome.Platform//51`; if absent, add a pinned gnome-desktop/GnomeQR module to the manifest and verify QR generation in the installed Flatpak
- [ ] 5.5 Add `scripts/flatpak-smoke.sh` to build and install the bundle in a temporary/user installation, verify app metadata, application ID, finish permissions, packaged files, trimmed helper, and QR typelibs, run the helper inside the sandbox against a temporary sandbox-local test folder (never host `/mnt` or personal files) to verify HTTP/static assets/shutdown, and optionally launch the GUI under Xvfb where available; fail clearly when `flatpak-builder` or required runtime/SDK is missing

## 6. CI, release automation, and documentation

- [ ] 6.1 Update `.github/workflows/ci.yml` so the helper job runs the helper tests against the trimmed binary and a Flatpak job installs runtime/SDK 51 and `flatpak-builder`, builds the `.flatpak`, and runs the Flatpak smoke checks; keep lint, typecheck, GJS tests, and OpenSpec validation passing
- [ ] 6.2 Add `.github/workflows/release.yml` for `v*` tags that verifies tag/package/metainfo version equality, runs lint/typecheck/tests/spec validation/Flatpak build, produces `quick-file-server-<version>-<arch>.flatpak`, `SHA256SUMS`, and a detached GPG `.asc` signature from CI signing secrets, and publishes to GitHub Releases only when all checks and signing succeed (fail closed)
- [ ] 6.3 Update `README.md` and `docs/development.md` with Flatpak build/install/run instructions, the `v0.1.0` release/signing prerequisites, removal of host runtime dependencies for installed Flatpaks (`gjs`, `Bun`, `iproute2`, `avahi-publish-address`), `--trim` caveat, and updated development commands
- [ ] 6.4 Add a manual Flatpak verification checklist to `docs/development.md` covering installation/launch, permission inspection (`flatpak info --show-permissions`), safe disposable test folders (host `/tmp/qfs-flatpak-test-*` first, then a unique subdirectory under a secondary drive such as `/mnt/Dados/qfs-flatpak-test-*`; never `/mnt` or `/mnt/Dados` itself), host path display, portal browsing/download/uploads/auto-rename/temp cleanup, QR decoding, Avahi alias advertise/resolve/withdraw/collision/daemon-down/permission-denied fallback, and cleanup limited to the unique test folder

## 7. Validation and end-to-end verification

- [ ] 7.1 Run `bun run lint`, `bun run typecheck`, `bun run test`, and `HELPER_BIN=... bun run test:helper`; add or update tests for all changed modules and fix failures
- [ ] 7.2 Build the `v0.1.0` `.flatpak` locally or in CI and execute the Flatpak smoke test; where a desktop/session is available, manually verify the checklist scenarios using only unique disposable test folders (never pointing the app at `/mnt` or `/mnt/Dados` itself) and record any environment-dependent results
- [ ] 7.3 Run `openspec validate prepare-flatpak-release --type change --strict` and `bun run validate:specs`; fix any validation errors before finishing
- [ ] 7.4 After implementation and review approval, tag `v0.1.0` only with explicit user permission and confirm the release workflow publishes the signed bundle, signature, and checksum as specified
