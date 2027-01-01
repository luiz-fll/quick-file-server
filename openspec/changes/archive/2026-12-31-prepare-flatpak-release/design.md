## Context

The project currently runs the GJS/GTK4/libadwaita desktop app directly from its source checkout on a GNOME host with system GJS, GnomeQR typelibs, `iproute2`, and `avahi-publish-address`. The helper is a Bun-compiled standalone executable in `build/quick-file-server-helper`; its stock compile size is about 154 MiB, while `bun build --compile --trim` with Bun 1.5.0 produces about 89 MiB and passes all 60 helper tests.

The in-force architecture decisions are ADR-0001 (GJS/GTK4/libadwaita desktop UI), ADR-0002 (compiled Bun helper process), ADR-0003 (read-only confined file access with auto-renamed uploads), ADR-0004 (Avahi CLI subprocess alias), and ADR-0005 (React/Vite/`@gjsify/adwaita-web` browser UI). ADR-0004 must be revisited for Flatpak because the runtime neither contains `avahi-publish-address` nor grants system bus access by default.

The first release, `v0.1.0`, is to be distributed as a Flatpak bundle on GitHub Releases, not yet submitted to Flathub. The development host has GNOME 51 libraries and Flatpak runtime 50 installed; Flathub has runtime 51 and SDK 51 available. The host path `/mnt` is not visible in a Flatpak sandbox by default, and dedicated host filesystem permission must be avoided if the file chooser portal already grants access.

## Goals / Non-Goals

**Goals:**

- Build an installable, signed/verifiable Flatpak bundle for `v0.1.0` with the package, desktop, AppStream, and D-Bus identity `io.github.luiz_fll.QuickFileServer`.
- Keep sandbox permissions minimal: host network, display/GPU, and Avahi system service only; no broad filesystem permissions.
- Preserve all existing behavior—folder sharing, browsing, download, upload auto-rename/cleanup, QR code, local-network URLs, and `.local` aliases—when installed as a Flatpak.
- Make folder selection work through the XDG document portal for paths outside the home directory, including secondary drives under `/mnt`, and show the host-visible folder path to the host user.
- Remove runtime dependence on host-only `ip` and `avahi-publish-address` binaries.
- Use the trimmed standalone helper in release builds and verify the exact artifact used by the Flatpak.
- Add automated unit/integration/smoke checks and a documented manual Flatpak verification checklist.

**Non-Goals:**

- Flathub submission or Flathub repository publication in this change.
- Supporting architectures beyond the host/release architecture initially; the manifest and build scripts should not hard-code assumptions that prevent multi-arch later.
- Authentication, TLS, multi-interface mDNS alias publication, persisted settings, or new file-management features.
- Compressing or self-extracting the helper inside the installed Flatpak (Flatpak already compresses transport/downloads; installed files remain unpacked).
- Changing the helper's HTTP routes, confinement rules, or browser UI behavior.

## Decisions

### Application identity, version, and desktop metadata

Use `io.github.luiz_fll.QuickFileServer` as the single application ID. GitHub usernames with hyphens are normalized to underscores in Flathub-style app IDs, and the repository is `luiz-fll/quick-file-server`. Update `src/main.js`'s `APPLICATION_ID`, the Flatpak manifest and bundle metadata, the desktop entry filename/contents, and the AppStream metainfo ID so they all match. Set the first release version to `0.1.0` in `package.json`, metainfo release metadata, and release validation.

Package desktop integration under `packaging/` (desktop entry `io.github.luiz_fll.QuickFileServer.desktop`, AppStream `io.github.luiz_fll.QuickFileServer.metainfo.xml`, and application icon assets) and a Flatpak manifest at `packaging/flatpak/io.github.luiz_fll.QuickFileServer.yml`. The desktop launcher `quick-file-server` invokes `gjs -m` against the installed GJS sources inside `/app`.

Alternatives considered: keeping `com.github.quickfileserver.QuickFileServer` (rejected: does not match the GitHub repository owner and would cause identity/Flathub mismatch), using a different reverse-DNS domain (no domain owned by the project), or using `io.github.luiz-fll.QuickFileServer` (rejected: Flathub convention converts hyphens in the account segment to underscores).

### Runtime and package layout

Target `org.gnome.Platform//51` with `org.gnome.Sdk//51` for builds. Runtime 51 matches the GNOME 51 host and is present on Flathub; verify during implementation that `GnomeQR`/`GnomeQRGtk` typelibs are included. If runtime 51 lacks them, add a pinned `gnome-desktop`/GnomeQR module to the manifest rather than relying on host typelibs or inventing a new QR implementation. Keep the existing `src/qr.js` behavior and tests.

Install the app's files in the same relative layout under `/app/share/quick-file-server/` that they have in the repository checkout: `src/`, `build/quick-file-server-helper`, and `helper/web/dist/`. This lets `resolveApplicationPaths()` continue resolving helper and web assets relative to `import.meta.url` without fragile host-path assumptions, while preserving the `QUICK_FILE_SERVER_HELPER` and `QUICK_FILE_SERVER_WEB_DIR` overrides. Install a small `/app/bin/quick-file-server` launcher that runs the GJS entry point.

The Flatpak manifest uses the checkout/staged build produced by CI: install the built web assets and the trimmed helper (rather than requiring Bun inside the Flatpak build sandbox or fetching toolchains during a sandboxed build). The release pipeline first runs `bun install --frozen-lockfile`, builds the web UI, compiles the helper with `bun build --compile --trim`, runs tests against the trimmed binary, and then packages the Flatpak. Structure the manifest so a later Flathub submission can move the web/helper build into manifest modules without changing runtime layout.

Alternative considered: request host GJS/GnomeQR/Bun instead of packaging a runtime (rejected: not reproducible and not valid for a sandboxed Flatpak), or install helper/web into unrelated `/app/libexec` and `/app/share` paths (rejected for this change because it adds path-resolution branches with no release benefit).

### Flatpak sandbox permissions and portal folder access

Use the following minimal finish arguments:

- `--share=network` for serving HTTP and using local-network services;
- `--socket=wayland`, `--socket=fallback-x11`, `--share=ipc`, and `--device=dri` for the GTK4/libadwaita desktop app;
- `--system-talk-name=org.freedesktop.Avahi` for mDNS alias publication.

Do not add `--filesystem=home`, `--filesystem=/mnt`, `--filesystem=/media`, or `--filesystem=host`. Rely on `Gtk.FileDialog`'s native chooser behavior, which uses the XDG FileChooser portal when running inside Flatpak. Keep the returned portal path as the helper's `--root` and use it for all file operations (browse, download, upload temp files, exclusive-name rename, cleanup). Do not attempt to reopen the host path directly.

For display only, resolve the portal document ID (from `/run/user/<uid>/doc/<id>/...`) through the session-bus `org.freedesktop.portal.Documents` service (`GetHostPaths`) and show the joined host path in the folder label/tooltip. If host-path resolution fails or the selected path is not a document-portal path, keep operating on the portal path and display a clear fallback (the portal path with an indication that the host path is unavailable), rather than failing folder selection. Store the two paths separately so validation and helper args always use the accessible portal path.

Alternative considered: adding user-selected `--filesystem` permissions through Flatseal (rejected as default; violates least privilege and would be surprising for a file server). Alternative considered: rejecting `/mnt` folders (rejected; the portal should support them without broad access).

### Sandbox-safe local-network address discovery

Remove the `ip` command dependency from `src/network.js`. Since `--share=network` shares the host network namespace, the helper can enumerate host interfaces inside the sandbox using Node/Bun-compatible APIs (`os.networkInterfaces()`), and can inspect `/proc/net/route` (and IPv6 route data if available) for ranking the default-route interface without invoking external binaries. Keep filtering, validation, IPv4 preference, and URL formatting in the existing JS network logic.

Extend the helper's existing JSON-lines stdin/stdout protocol with a control request/response: the desktop app sends a list-addresses request with an id, and the helper replies with address entries (`address`, `family`, `interfaceName`) plus any default-interface metadata. Keep helper stdout reserved for protocol messages and stderr for diagnostics. The helper continues watching stdin for EOF; line reading and EOF cleanup must coexist. The desktop app requests addresses after helper readiness and on network-change notifications. Use the portal-aware `Gio.NetworkMonitor` (or the session-bus Network Monitor portal if GIO's default monitor does not deliver changes) for refresh events; no additional Flatpak permission, such as system NetworkManager talk access, is required.

Keep the hostname-resolution fallback if helper/control enumeration fails, but do not shell out to `ip`. Add unit tests for helper enumeration/protocol parsing and GJS address ranking/selection using injected fixtures.

Alternative considered: querying NetworkManager over the system bus (rejected: extra permission and not guaranteed to be installed), or bundling `iproute2` in the Flatpak (rejected: unnecessary binary and parsing dependency).

### Avahi alias through the system D-Bus service

Replace `avahi-publish-address` subprocess management in `src/alias.js` with a GJS Avahi D-Bus client using `Gio.DBus.system` against `org.freedesktop.Avahi`. Create an EntryGroup on the Avahi `Server`, resolve the interface index for the selected address's interface when available (fallback to the Avahi unspecified interface), add an address record with the family-appropriate protocol and the validated `<alias>.local` hostname, and commit the group. Subscribe to EntryGroup state/error signals so established, collision, and failure states map to the existing `AliasManager` snapshot/error codes (`invalid-alias`, `alias-collision`, `avahi-unavailable`, `alias-publish-failed`). Reset/free the group asynchronously with cancellation and generation guards when the server stops, the alias is disabled/changed, or the app quits.

Keep the public surface used by `window.js` (validation, snapshot fields, update lifecycle, fallback behavior) stable where practical. Inject a D-Bus client/proxy abstraction into `AliasManager` so GJS unit tests can simulate daemon absence, access denial, collision, established publication, withdrawal, and out-of-order async replies without a running Avahi daemon. Update the real-system manual verification steps to resolve/withdraw/conflict using Avahi's D-Bus/daemon behavior rather than the removed CLI.

This supersedes ADR-0004 and is recorded as a new ADR. Alternative considered: bundling `avahi-publish-address` and its libraries (rejected: still requires system D-Bus permission and adds a subprocess). Alternative considered: editing `/etc/hosts` (rejected: privileged, host-only, and not multicast DNS).

### Trimmed helper and release artifact

Change the helper build script to use `bun build --compile --trim` and keep Bun pinned at 1.5.0 via `.bun-version`/`packageManager`. Run helper tests both against the source and with `HELPER_BIN` pointing at the trimmed executable, and package that exact executable in the Flatpak. Document the experimental status of `--trim` and add it to the release checklist if Bun changes behavior.

Add a release workflow triggered by `v*` tags that verifies tag/package/metainfo version consistency, runs lint/typecheck/spec validation/tests and the Flatpak smoke build, builds `quick-file-server-<version>-<arch>.flatpak` with `flatpak-builder`/`flatpak build-bundle`, creates a SHA-256 checksum, and creates a detached GPG signature (`.asc`) using a repository secret. Publish bundle, signature, and checksum only when all checks pass; fail closed if the signing key or version check fails. A repository secret/key ID is a release prerequisite and is not stored in Git. Use GitHub Releases as the delivery channel for v0.1.0; Flathub submission remains later work.

### Automated and manual verification

Add a Flatpak smoke script used locally and in CI that builds the web/helper outputs, builds/installs the bundle in a temporary user installation, verifies the bundle metadata/app ID/permissions, checks packaged files and trimmed helper, checks runtime QR typelibs, and starts the packaged helper inside the sandbox against a temporary folder inside the sandbox to verify served assets/HTTP/helper shutdown. The automated smoke test never reads or writes host `/mnt` or personal files. Run GUI startup under Xvfb where practical; keep portal folder selection, uploads/renames, QR scanning, real Avahi resolution/collision/withdrawal, and display/GPU behavior in a documented manual checklist because they require a desktop session and network peers. Use `flatpak-builder` and runtime/SDK 51 in CI; document local prerequisites.

Manual Portal verification uses disposable test folders so no real user data is at risk:

- First, create a uniquely named folder in host `/tmp` (for example `mktemp -d /tmp/qfs-flatpak-test.XXXXXX`) and select that exact folder through the Flatpak file dialog. This validates the document-portal path and host-path display at low risk, though it does not exercise a separate filesystem mount.
- For real secondary-drive validation, create a uniquely named scratch folder on that drive (for this host, `mktemp -d /mnt/Dados/qfs-flatpak-test.XXXXXX`), select only that folder in the dialog, and perform uploads, conflict renames, and cleanup solely within it. Never select `/mnt`, `/mnt/Dados`, or an existing personal directory as the shared root. Cleanup removes only the confirmed unique test directory after the app is stopped.
- Podman is not used for acceptance testing of the Flatpak: a nested container cannot faithfully reproduce the host document portal, FUSE mount, display, and Avahi integration without exposing host session services, and adding those hooks makes the test less isolated. Non-GUI helper/network behavior is already covered by automated tests and the smoke check.

Unit tests cover: application ID/path resolution and installed layout assumptions; portal document-ID/host-path parsing with an injected portal call; helper address enumeration/protocol and fallback ranking; Avahi D-Bus client state transitions and errors; QR unchanged behavior; helper tests run against trimmed executable. Keep `openspec validate --all --strict` in CI and add the new change/spec checks as applicable.

## Risks / Trade-offs

- [Runtime 51 lacks GnomeQR typelibs or differs from host] -> Verify during initial Flatpak build; if missing, add a pinned gnome-desktop/GnomeQR module to the manifest; do not fall back to host typelibs.
- [Document portal folder mount rejects upload temp-file/rename operations] -> Test real portal uploads, conflict auto-renames, and cleanup early; if a portal limitation appears, solve within portal semantics rather than adding broad filesystem permissions.
- [Host-path resolution fails for portal paths] -> Always retain the portal path for operations; display a clear fallback path/error and log the portal resolution failure.
- [`--trim` is experimental and may remove an API used by an untested path] -> Pin Bun 1.5.0, run the complete helper suite against the trimmed binary, include the Flatpak smoke test, and document version sensitivity.
- [Trimmed helper still makes the app large (~89 MiB installed, ~43 MiB compressed)] -> Accept for v0.1.0; Flatpak shares the GNOME runtime and compresses downloads; revisit a smaller helper architecture in a later change if needed.
- [Helper stdin protocol change conflicts with stdin-EOF watchdog] -> Test line requests and EOF/shutdown together; keep protocol messages JSON-lines and stderr separate.
- [Avahi D-Bus API, interface index, or collision signal differences] -> Inject fake D-Bus in unit tests and verify against real Avahi manually; preserve fail-open behavior to IP URLs when Avahi unavailable/denied.
- [Release signing secret unavailable or misconfigured] -> Release workflow fails closed without publishing; document local verification and key setup; never commit private keys.
- [Headless CI cannot cover desktop portals/real hardware] -> Automated smoke covers packaging/helper/runtime; maintain a concrete manual Flatpak checklist for UI, `/mnt`, QR, and mDNS scenarios.

## Migration Plan

1. Update identity/version and code paths, add packaging metadata and Flatpak manifest, then build and test locally/CI.
2. Verify runtime 51 QR support and portal behavior on a real GNOME host; fix issues before tagging.
3. Configure release signing secrets and push a `v0.1.0` tag only after CI passes; publish the signed `.flatpak`, signature, and checksum on GitHub Releases.
4. Users install the bundle with Flatpak; the app uses portal-selected folders and requires no host GJS/Bun/`ip`/`avahi-publish-address` installation. Existing repository-based development still works on a GNOME host with the documented tools.
5. No persisted user data or schema migration is involved. Rollback is reverting the release commit/tag and removing the Flatpak installation; no host configuration or `/etc/hosts` changes are made.

## Open Questions

- Does `org.gnome.Platform//51` include the required `GnomeQR`/`GnomeQRGtk` 4.0 typelibs? Verify before finalizing the manifest; the fallback is a bundled module (not host typelibs).
- Which repository secret/key ID will be used for release signing? Needed before publishing `v0.1.0`; workflow must fail without it.
- Does the document portal backend grant write access sufficient for the helper's hidden temp file plus exclusive rename workflow for a selected folder on `/mnt`? Verify in a real Flatpak session; if not, adjust portal usage rather than adding broad filesystem permissions.
- Can the automated Flatpak smoke test exercise enough of the GUI/portal in CI without a desktop session? Basic sandbox/helper checks are automated; remaining desktop/portal/Avahi/QR checks stay in the documented manual checklist unless a stable headless portal harness is added later.

Existing accepted ADR-0004 is intentionally revisited: its Avahi CLI subprocess decision is superseded by the system D-Bus Avahi client described above (recorded in the ADR step). All other accepted ADRs remain in force: GJS/GTK4/libadwaita desktop stack, compiled Bun helper, read-only confined file access with auto-renamed uploads, and React/Vite/`@gjsify/adwaita-web` browser UI.
