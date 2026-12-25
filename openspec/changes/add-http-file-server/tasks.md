## 1. Project scaffolding and Bun helper build

- [x] 1.1 Install the Bun toolchain on the development host, verify `bun --version`, add a build script that runs `bun build --compile helper/src/index.ts --outfile build/quick-file-server-helper`, and add `build/` to `.gitignore`
- [x] 1.2 Create the project layout (`src/`, `helper/src/`, `helper/web/`, `tests/`) and implement `helper/src/index.ts` argument parsing (`--root`, `--port`, `--web-dir`), JSON-line readiness/error output, graceful shutdown, and the stdin-EOF watchdog so the helper cannot outlive the UI
- [x] 1.3 Verify the compiled helper executable starts, reports readiness on stdout, serves a basic response, and exits when stdin closes or it is terminated

## 2. Helper filesystem confinement and HTTP routing

- [x] 2.1 Implement `helper/src/fs-access.ts` path confinement: canonical root/target resolution, rejection of `..`, absolute paths, NUL bytes, encoded traversal, escaping symlinks, and dot-prefixed entries; add unit tests for these cases
- [x] 2.2 Implement directory listing rendering in `helper/src/http-app.ts` with folder/file entries, breadcrumb/parent navigation (no parent link at root), empty-directory state, hidden-entry filtering, download links, upload control, and static asset serving from `helper/web/` under a reserved prefix
- [x] 2.3 Implement `Bun.serve` routing for `GET`/`HEAD` directory listings and streamed file downloads (`Content-Disposition` attachment with spaces/non-ASCII names, `404` for missing entries) and `405` rejection for every other method; add HTTP integration tests
- [x] 2.4 Add HTTP confinement integration tests that request traversal payloads and outside-target symlinks and confirm no outside content is leaked and no destructive method changes existing files

## 3. Streaming uploads and auto-rename

- [x] 3.1 Implement `helper/src/multipart.ts` as a streaming `multipart/form-data` boundary parser over `request.body`, writing file parts incrementally; add unit tests for boundaries, multiple files, malformed input, and truncated uploads
- [x] 3.2 Implement `helper/src/uploads.ts` upload handling: reduce filenames to base names, reject empty/`.`/`..` names, write hidden temp files in the viewed directory, reserve final paths with exclusive creation probing `stem.ext`, `stem (1).ext`, `stem (n).ext` (and `name (n)` for extensionless names, directories count as conflicts), and return the saved names as JSON
- [x] 3.3 Add tests for conflict auto-rename cases, uploads into subfolders, concurrent same-name uploads, filename path-component confinement, and verify uploaded bytes download back intact
- [x] 3.4 Implement cleanup of hidden temp files and partial data on write failure, malformed upload, error, and client disconnect; add tests proving no temp artifacts remain and error responses are returned

## 4. Browser client UI

- [x] 4.1 Build the browser UI as a React 19 + Vite + TypeScript SPA in `helper/web/` using `@gjsify/adwaita-web`, and integrate the web build with root scripts: add `vite.config.ts` (base `/_assets/`, build to `helper/web/dist/`), `index.html`, React source, Adwaita-themed responsive styles, dependencies, and typecheck/build scripts; update `helper/src/http-app.ts` so valid directory requests serve the built SPA shell (`helper/web/dist/index.html`) while `Accept: application/json` returns directory listing data (`path`, `segments`, `entries`), keeping path confinement, hidden-entry filtering, downloads, uploads, `405` rejection, and `/_assets/` static serving intact; update helper tests accordingly; implement directory listing, breadcrumb/parent navigation (no parent at root), multiple-file picker, upload via `FormData`/`fetch` with result/error feedback and saved-name reporting, and usable phone-width layout without horizontal scrolling
- [x] 4.2 Verify UI flows in headless Chromium against the running helper built with the real Vite output: root listing, folder navigation, empty directory, download of special-character names, upload into subfolder, multiple uploads, conflict auto-rename feedback, and upload failure messaging; verify no horizontal scrolling at phone width, and run `bun run check`

## 5. GNOME desktop application (GJS + GTK4 + libadwaita)

- [x] 5.1 Implement `src/main.js` and `src/window.js` with an `Adw.ApplicationWindow`: folder chooser (`Gtk.FileDialog`), port entry defaulting to `8080` with `1`–`65535` validation, optional alias entry/toggle, Start/Stop control, status/error area, and accessible URL display
- [x] 5.2 Implement `src/helper-client.js` to spawn the compiled helper via `Gio.Subprocess`, parse JSON-line readiness/error messages, surface stderr/exit failures, and terminate/clean up the helper on stop or application quit; add unit tests for protocol parsing and lifecycle logic
- [x] 5.3 Implement `src/network.js` local address enumeration (prefer `ip -j address show up`, fallback to GLib hostname resolution), primary URL selection preferring default-route IPv4, IPv6 bracketed formatting when usable, and refresh on `Gio.NetworkMonitor` changes; add unit tests for URL construction/selection
- [x] 5.4 Wire window states (idle/stopped, running, error) to start/stop actions, folder validation, helper readiness/failure, port conflicts, and address list updates

## 6. QR code and mDNS alias

- [ ] 6.1 Implement `src/qr.js` using `GnomeQR`/`GnomeQRGtk` to render a scannable QR code encoding the exact primary access URL, show a placeholder when stopped, update on URL changes, and show a QR error without hiding the textual URL on failure; verify the QR content decodes to the shown URL
- [ ] 6.2 Implement `src/alias.js` DNS-label validation/normalization (`<alias>.local`), manage `avahi-publish-address -R <alias>.local <primary-address>` via `Gio.Subprocess` while running and enabled, withdraw on stop/disable/change/quit, and detect/report name collisions or missing Avahi while keeping the IP URL usable; add tests with a stub publisher and document manual verification against the real Avahi daemon
- [ ] 6.3 Wire primary URL preference (active advertised alias URL, otherwise IP URL) so the address display and QR code update when alias, port, server state, or network address changes

## 7. Documentation, validation, and end-to-end verification

- [ ] 7.1 Write a README covering runtime/build dependencies (GNOME libraries, GnomeQR, Avahi, Bun for building), build and test commands, how to run the app, hidden-file/read-only/auto-rename behavior, and open-on-LAN security caveat
- [ ] 7.2 Run all Bun helper tests (`bun test`) and GJS unit tests, and fix failures
- [ ] 7.3 Perform manual end-to-end verification on the GNOME host: select folder and start server, open root from a phone via QR code, resolve and use the `.local` alias from another device, navigate/download files, upload conflicting and multiple files, confirm existing files are never modified or deleted, and confirm alias withdrawal/failure fallback
- [ ] 7.4 Run `openspec validate add-http-file-server --type change --strict` and fix any reported issues
