## 1. Fix portal folder host-path display

- [ ] 1.1 Update `src/folder-path.js` so document-portal paths resolve by dropping the document entry segment from the portal-relative path and joining only nested suffix segments to the host document path; keep non-portal paths unchanged and preserve clear unresolved fallbacks
- [ ] 1.2 Update `tests/gjs/folder-path.test.js` to cover the real `/run/user/<uid>/doc/<id>/<folder>` layout, nested subfolders without duplicating the folder basename, empty relative paths, and resolution failures
- [ ] 1.3 Update `src/window.js` so selecting a portal folder never places `/run/user/<uid>/doc/...` in the normal folder label or tooltip while resolution is pending or after resolution fails; show a neutral resolving state while pending, the host-visible path on success, and a clear host-path-unavailable error on failure while keeping the portal path for validation and helper `--root`
- [ ] 1.4 Update `tests/gjs/window-validation.test.js` to verify the folder label and tooltip never expose the portal path during pending resolution or fallback, and show the corrected host path after resolution

## 2. Fix Avahi alias self-collision while preserving withdrawal

- [ ] 2.1 Publish alias addresses in `src/alias.js` with the Avahi `AVAHI_PUBLISH_NO_REVERSE` flag (`16`) instead of `0`, matching the previous `avahi-publish-address -R` behavior and avoiding collision with the host's existing `.local` reverse record
- [ ] 2.2 Add a named no-reverse flag constant and update `tests/gjs/alias.test.js` to assert the D-Bus `AddAddress` call uses it; keep and strengthen tests covering successful publication, collision reporting, and withdrawal via `Reset`/`Free` on stop, disable, alias change, and destroy/quit
- [ ] 2.3 Verify against the real host Avahi service that an alias such as `quickfiles.local` publishes and resolves alongside the existing `fedora.local` name, and is withdrawn after stopping the alias/server

## 3. Prepare the minimal v0.1.1 patch release

- [ ] 3.1 Bump the release version to `0.1.1` in `package.json`, `packaging/io.github.luiz_fll.QuickFileServer.metainfo.xml` (adding a `0.1.1` release entry while keeping `0.1.0`), and `scripts/flatpak-smoke.sh`; update current-release documentation/install references for `v0.1.1` without altering historical `v0.1.0` records
- [ ] 3.2 Confirm no dependency upgrades, manifest permission changes, or `v0.2.0` feature work are included in this change

## 4. Validation and release

- [ ] 4.1 Run `bun run lint`, `bun run typecheck`, `bun run test`, and `bun run validate:specs`; run `openspec validate fix-portal-path-and-avahi-alias --type change --strict` and fix any failures
- [ ] 4.2 Build and install the `v0.1.1` Flatpak locally or in CI, run the Flatpak smoke test, and verify the real portal folder selection shows the host path (not the document-portal path or a duplicated folder name) and the alias advertises/withdraws correctly in the installed sandbox
- [ ] 4.3 After implementation review and explicit user approval, tag `v0.1.1` and confirm the release workflow publishes the signed bundle, checksum, and detached signature
