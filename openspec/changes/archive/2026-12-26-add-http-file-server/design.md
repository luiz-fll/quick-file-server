## Context

This is a greenfield repository: it currently contains only OpenSpec configuration and skill files, no application code, and no in-force ADRs under `<repo>/adr/`.

The target host is a Linux system running GNOME. The application runs on the host, serves one user-selected folder over HTTP to any browser on the local network, and shows a QR code plus an optional mDNS `.local` alias for convenient access. Client devices need no installed application.

Confirmed constraints from the user:

- Desktop stack: GJS with GTK4 and libadwaita (GNOME JavaScript), with the HTTP server provided by a bundled local helper process built with Bun and compiled to a standalone executable.
- Read-only existing content: clients browse, download, and upload, but cannot modify or delete existing files or folders.
- Upload name conflicts are auto-renamed, never overwritten.
- No authentication in this change; access is open to the local network.
- Human-readable alias is in scope, implemented through mDNS/Avahi `.local` names.

Environment verified on the development host: GJS 1.90.2, GTK 4.24.2, libadwaita 1.10.0, `GnomeQR`/`GnomeQRGtk` 4.0 typelibs, Avahi (`avahi-daemon` active, `avahi-publish-address` available; no Avahi GObject typelib), and Bun 1.5.0. The compiled helper executable does not require Bun on the target host.

## Goals / Non-Goals

**Goals:**
- A native GNOME (GTK4/libadwaita) window to pick a folder, configure port and alias, start/stop the server, show access URLs, and show a QR code.
- A bundled local helper HTTP server (compiled Bun executable) serving only the selected folder, with a responsive browser UI for listing, navigating, downloading, and uploading files.
- Strict read-only behavior for existing content with race-safe auto-renaming on upload conflicts.
- Correct path confinement (traversal, encoded traversal, symlinks, hidden dotfiles).
- Bounded-memory streaming downloads and multipart uploads with cleanup on interruption/failure.
- mDNS `.local` advertisement with validation, lifecycle management, conflict reporting, and graceful fallback to IP URLs.
- Test coverage for path confinement, upload conflict handling, HTTP behavior, alias validation, and QR content.

**Non-Goals:**
- Authentication, user accounts, or access control (explicitly deferred; open on LAN for this change).
- TLS/HTTPS.
- Deleting, renaming, moving, or editing existing files; editing uploaded files.
- Persisting configuration across application launches (session-scoped settings in this change).
- Internet/WAN exposure, UPnP/NAT traversal, firewalls, or VPN.
- Multi-homed alias advertisement for every interface; alias targets the primary active address in this change.
- Upload quotas, resumable uploads, or folder uploads (uploading a zipped folder then extracting).
- Non-Linux hosts and additional desktop stacks.

## Decisions

### Runtime, UI, and process model

Use GJS ES modules with GTK4 and libadwaita for the desktop UI, and a bundled local HTTP helper process written in TypeScript for Bun and compiled with `bun build --compile` into a standalone executable. The GJS UI process owns the window, settings, URL display, QR code, and Avahi alias subprocess; it spawns the compiled helper via `Gio.Subprocess` when the server starts and terminates it when the server stops or the application quits. The helper needs no npm packages or Bun runtime on the target host; the Bun toolchain and web build toolchain are build-time and test-time dependencies only. The browser UI is a React/Vite application built into static bundled assets under `helper/web/dist/` and served by the helper; there are no CDN or external network dependencies at runtime.

Alternatives considered: embedded libsoup 3 `Soup.Server` in the GJS process (rejected after reviewing multipart/streaming concerns), Python 3 stdlib helper (rejected in favor of Bun JavaScript), Bun + Elysia / Elysia 2 beta / `@elysia/static` (evaluated in detail and rejected for large-file streaming: Elysia's multipart parser still buffers via `request.formData()`, `@elysia/static` caches static-folder listings and is unsuitable for a dynamic user-selected folder, and Elysia 1.4.23+ had a `Bun.file` Range regression; with a custom parser Elysia still adds framework overhead over raw `Bun.serve`), Rust/Python GTK4 desktop apps (user rejected), Go/Node server with a web control panel (not GNOME-native), external system HTTP server process (not bundled or controlled tightly enough).

Application structure:

- `src/main.js` — entry point and `Adw.Application` bootstrap.
- `src/window.js` — main libadwaita window and UI state.
- `src/helper-client.js` — launches the compiled Bun helper via `Gio.Subprocess`, handles JSON-line readiness/error messages, stop/cleanup, and watchdog state.
- `src/network.js` — local address enumeration and URL construction.
- `src/alias.js` — Avahi alias validation and advertisement lifecycle.
- `src/qr.js` — QR generation and GTK widget integration.
- `helper/src/index.ts` — helper entry point, argument parsing, `Bun.serve` startup, readiness/error JSON-line protocol, stdin-EOF watchdog.
- `helper/src/http-app.ts` — request routing, SPA shell and JSON directory listing responses, downloads, method enforcement.
- `helper/src/fs-access.ts` — path resolution/confinement, hidden-file rules, file metadata.
- `helper/src/uploads.ts` — filename sanitization, conflict auto-rename, temp cleanup.
- `helper/src/multipart.ts` — streaming multipart/form-data boundary parser over `ReadableStream`.
- `helper/web/` — React 19 + Vite + TypeScript browser SPA source, Adwaita-themed with `@gjsify/adwaita-web`, built as static assets into `helper/web/dist/`.
- `build/` — compiled helper executable output (generated, not committed).
- `tests/` — GJS unit tests for UI-side logic and Bun helper unit/integration tests.

The helper process is launched with the shared folder, port, and web-assets directory as arguments, binds the listening socket with `Bun.serve`, and reports readiness or bind errors as JSON lines on stdout. It exits when its stdin reaches EOF or when the UI terminates it, preventing orphaned servers. The UI only marks the server running after readiness is received and shows errors when the helper exits or fails to start. A build script runs the Vite production build for `helper/web/` into `helper/web/dist/` and runs `bun build --compile helper/src/index.ts --outfile build/quick-file-server-helper` (using the host's target architecture by default and allowing an explicit Bun target flag for other Linux architectures).

### HTTP server: Bun helper using `Bun.serve`

Use a Bun helper with zero npm dependencies, built on `Bun.serve`, streaming `Request`/`Response` bodies, `Bun.file`, and Node-compatible filesystem APIs (`node:fs`, `node:path`). It binds to all network interfaces (`0.0.0.0`) while running and owns all HTTP request parsing and response streaming so the GTK/GJS process never handles network requests. Raw `Bun.serve` was chosen over Elysia because Elysia's built-in parser buffers uploads, `@elysia/static` is not suitable for dynamic large-file folders, and with a custom parser raw `Bun.serve` has lower per-request memory/CPU and bundle overhead with zero dependencies.

Request routing is method- and path-based:

- `GET`/`HEAD` on a directory path (or `/`): serve the browser SPA shell HTML by default, or a JSON directory listing payload (`path`, `segments`, and `entries` with name/kind/size/path) when the request's `Accept` header asks for `application/json`.
- `GET`/`HEAD` on a file path: stream file contents as an attachment.
- `POST` on a directory path with `multipart/form-data`: accept uploads into that directory and return a JSON result describing saved names, which the browser UI uses to report auto-renamed names and refresh the listing.
- Any other method (`PUT`, `DELETE`, `PATCH`, `MOVE`, etc.) is rejected with `405 Method Not Allowed`. There are no endpoints that modify or delete existing entries.
- Static browser assets are served from a reserved path prefix (`/_assets/`) mapped to `helper/web/` (the Vite output directory, `helper/web/dist/` in production), not from the shared folder.

The browser app is a client-side React SPA that fetches directory data from the same validated directory URLs using `Accept: application/json`; the helper still validates and confines every URL before returning data, keeping all filesystem access server-side. Paths are decoded once and validated before filesystem access. `Bun.serve` handles requests concurrently so a large upload or download does not block browsing by other clients, with shared upload/rename operations protected against races by filesystem-exclusive operations.

### Request confinement and read-only semantics

Resolve every request to a canonical path under the canonical shared root (`fs.realpathSync`/`fs.promises.realpath` of root plus target) and require the result to remain within that root (relative-path prefix check that rejects `..` and absolute results). Reject parent segments (`..`), absolute-path inputs, NUL bytes, and encoded traversal after decoding. Symbolic links are only served if their resolved target stays inside the shared root; links escaping the root respond with an error. Any path segment starting with `.` is hidden from listings and rejected on direct access as `404`. Non-existent paths return `404`.

Uploads target only the canonical directory being viewed. Uploaded names are reduced to their base name; `.`/`..`/empty names are rejected. Each uploaded part is written to a hidden temporary file inside the target directory and moved into place only after the part completes. To avoid overwrite races, the helper reserves the final path with exclusive creation (`fs.open` with `wx`) while probing candidate names (`stem.ext`, `stem (1).ext`, `stem (2).ext`, ...), treats directories as conflicts, and never replaces an existing path. Temporary files are removed on error, cancellation, or client disconnect. Upload failures return an error status and the browser shows a message.

Alternatives considered: in-memory upload buffering (memory risk for large files), streaming directly to final name (leaves partial entries and needs overwrite checks), resolving paths lexically (symlink bypasses).

### Upload/download streaming

The Bun helper streams file downloads from disk handles/`Bun.file` chunks into a streaming `Response` with bounded memory (native `Bun.file` sendfile/zero-copy where Bun supports it), and parses multipart uploads incrementally from the request `ReadableStream` into hidden temporary files, so memory use stays bounded regardless of file size. Because the built-in form-data APIs buffer whole bodies, the helper includes its own boundary-based streaming multipart parser in `helper/src/multipart.ts` with tests for boundary edge cases, malformed input, and truncated uploads. If parsing or writing fails or the client disconnects, the helper closes and deletes partial temp files and reports an error when possible.

### Browser UI: React + Vite + Adwaita web components, no external assets

The browser UI is a React 19 + Vite + TypeScript single-page application in `helper/web/` using `@gjsify/adwaita-web` for Adwaita design tokens, utility classes, and web components, keeping visual cohesion with the GNOME desktop app. Vite builds bundled static assets into `helper/web/dist/` with a `/_assets/` base path, and the helper serves that directory; no CDN or external network dependency exists, so the UI works on isolated local networks. The theme follows the browser's `prefers-color-scheme` (light/dark) with the default Adwaita blue accent; synchronizing the GNOME desktop accent/color scheme to the browser is deferred to desktop integration (task 5.1).

The root view lists directories and files with breadcrumb/parent navigation, multiple-file picker, saved-name feedback, and an upload button. Upload uses `FormData`/`fetch` and displays the server's final saved names (including auto-renamed names); on failure it displays an error without pretending success and refreshes the listing after success. The page adapts to phone-width viewports without horizontal scrolling. Because `adwaita-web`'s slotted composite elements move light-DOM children into internal slots, React-managed dynamic lists use plain React containers with Adwaita classes/tokens and attribute-only Adwaita elements rather than React-managed slotted children.

Alternatives considered: hand-written Adwaita CSS with vanilla JS (no build step, rejected by user for cohesion/maintainability with component library), `@gjsify/adwaita-web` vanilla custom elements without React (rejected in favor of React for UI state), ADWaveCSS (CSS-only, not the selected library), other front-end frameworks (not evaluated as primary choice after user selected React + Vite + adwaita-web).

### Network address discovery and displayed URLs

While running, enumerate active non-loopback network addresses (prefer `ip -j address show up` via `iproute2`, falling back to GLib hostname resolution if unavailable) and display each reachable `http://<address>:<port>/` URL. Refresh when the network changes (`Gio.NetworkMonitor`). The primary URL prefers IPv4 on the default-route/active interface; IPv6 addresses are shown only if usable for clients, with bracketed URL formatting where needed. Binding failures and invalid ports are surfaced in the window and leave the server stopped.

### QR code

Generate the QR code from the exact primary access URL string displayed by the application using the `GnomeQR` GIR library and render it with the GTK4 widget (`GnomeQRGtk`/`GnomeQR`), which are present on the target GNOME environment. When the server is stopped, hide the QR area or show a placeholder. Re-render whenever the primary URL changes (alias advertised/withdrawn, port change, server restart, network address change). If QR generation fails, show an error in the QR area while keeping the textual URL usable.

Alternatives considered: embedding a JS QR generator in the browser (doesn't help the host user see the code), calling `qrencode` (extra external dependency; GnomeQR is available), generating QR in the web UI only (not visible on host before a client connects).

### mDNS alias via Avahi

Validate the alias as a single DNS label (lowercase letters, digits, hyphens; 1–63 chars; no leading/trailing hyphen), then advertise `<alias>.local` through `avahi-publish-address -R <alias>.local <primary-address>` as a managed `Gio.Subprocess` while the server is running and the alias is enabled. Stop/kill the subprocess when the server stops, the alias is disabled/changed, or the application quits. Monitor stderr/exit status to detect address-in-use/collision and Avahi-unavailable errors; report failures in the window, keep the IP URL usable, and fall back the QR code to the IP URL. Empty alias means no advertisement.

Alternatives considered: direct Avahi D-Bus API via `Gio.DBus` (no subprocess, but requires implementing interface enumeration and EntryGroup lifecycle without an Avahi typelib; better candidate for multi-address support later), rewriting `/etc/hosts` (requires privileges and only works on the host, not other clients), no alias (user requested it).

Trade-off: the CLI publishes the alias for the primary active address only; multi-homed hosts need a later Avahi D-Bus enhancement to publish all interface addresses in one entry group.

### Hidden files, UI states, and configuration scope

Dotfiles are hidden and unservable by default (protects `.git`, `.env`, and temp artifacts). The window has an idle/stopped state, running state with URL(s) and QR, and error states for folder/port/bind/alias/QR failures. Settings (folder, port, alias) are not persisted across launches in this change.

### Error handling and testing

Each failure mode (missing folder, port in use, invalid port/alias, helper start/bind failure, Avahi unavailable/collision, upload write failure, traversal/symlink attempts) produces an explicit user-visible or HTTP-level error, never a silent success. Bun helper tests use `bun test` and real local HTTP requests against a temporary shared folder for JSON listing and SPA shell serving, downloading, upload conflict/concurrency, method rejection, traversal/symlink confinement, multipart edge cases, and cleanup behaviors. Browser UI flows are verified against a running helper with headless Chromium, and the Vite web build is part of the checked build. GJS-side unit tests cover alias/port/URL validation, URL construction, and helper process lifecycle/IPC parsing; alias advertisement is tested with a controlled fake/stubbed publisher and documented for manual verification against a real Avahi daemon.

## Risks / Trade-offs

- **No authentication by design** -> Anyone on the local network can browse, download, and upload while the server runs. Mitigation: server only runs when explicitly started, the window clearly states the open-to-LAN behavior and current URLs, and auth is a deliberate future capability rather than an implicit guarantee.
- **Path traversal or symlink escape** -> Canonicalize root and targets, reject `..`/dot segments, verify resolved paths stay under root, and test encoded/absolute/symlink cases.
- **Concurrent upload overwrite** -> Exclusive final-name reservation plus atomic placement of completed temp files; test two concurrent same-name uploads.
- **Large upload/download memory** -> Bounded chunked streaming in the Bun helper and temp files on disk; covered by large-file streaming tests.
- **Helper process lifecycle or IPC failure** -> Readiness handshake before showing running, stdin-EOF/parent-death watchdog to avoid orphans, terminate on stop/quit, and surface helper stderr/exit errors in the UI.
- **Custom multipart parser bugs** -> Boundary-based parser with focused unit and integration tests for malformed, truncated, and oversized-boundary inputs; cleanup verified on disconnect/write failure.
- **Bun build toolchain absent on the development host** -> Install Bun for building/testing the helper and add a build script/check that produces `build/quick-file-server-helper`; the compiled helper has no Bun runtime dependency on the target host.
- **Browser UI bundle size and toolchain complexity** -> React + Vite + `@gjsify/adwaita-web` adds build-time dependencies and a production bundle of roughly 1.5 MB minified (~350 KB gzipped) because `adwaita-web` registers its component set and injects its stylesheet. Accepted for Adwaita cohesion and maintainable component UI; assets stay local with no CDN, Vite build is verified in `bun run check`, and the helper executable remains dependency-free.
- **Light-DOM custom-element slot mutation under React** -> `adwaita-web` composites can move/replace light-DOM children, which conflicts with React reconciliation. Keep dynamic React lists in plain React containers and use attribute-only Adwaita elements/classes/tokens for them.
- **Alias conflicts or Avahi failures** -> Detect subprocess failure/collision, report clearly, keep IP URL and QR fallback working.
- **QR library availability on other GNOME installs** -> Treat GnomeQR as a documented runtime dependency; show an error in QR area if missing, keeping the URL usable.
- **Multi-interface hosts** -> Show all reachable URLs, but Avahi alias publishes the primary address only in this version; document and revisit with Avahi D-Bus if needed.
- **Settings not persisted** -> Users re-enter port/alias each launch; acceptable for initial scope, can add GSettings/dconf persistence later.

## Migration Plan

Greenfield change: no existing data or behavior to migrate. Implementation adds the application, the Bun helper source, a Vite browser UI build producing static assets under `helper/web/dist/`, a build step producing the compiled helper executable, and tests; rollback is removal of the new files and the change remains only as archived/abandoned OpenSpec artifacts. No schema or on-disk data format migration is required. Uploaded files land directly in user-selected folders, and temp artifacts are hidden dotfiles cleaned up on failure.

## Open Questions

- None blocking for implementation. No in-force ADRs existed under `<repo>/adr/` before this change; durable decisions from this design are recorded as ADRs 0001–0005 (GJS/GTK4 UI stack, compiled Bun helper HTTP server process, read-only auto-rename file access model, Avahi CLI alias publishing, and React/Vite/`@gjsify/adwaita-web` browser UI stack).
