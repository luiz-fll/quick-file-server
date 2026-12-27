## Why

The application currently runs only from its source checkout on a GNOME host and relies on host-specific binaries and typelibs, has an application ID that does not match the repository's GitHub ownership, and has no installable release artifact. Preparing the first `v0.1.0` release requires distributing it as a sandboxed Flatpak that works without host GJS, Bun, `ip`, or `avahi-publish-address`, while preserving all existing file-sharing behavior.

## What Changes

- Distribute the application as an installable `.flatpak` bundle built against `org.gnome.Platform//51`, with the compiled helper, built browser UI, desktop entry, AppStream metainfo, and icon packaged under the application ID.
- **BREAKING** Standardize the application ID on `io.github.luiz_fll.QuickFileServer` across the desktop app, Flatpak manifest/bundle, desktop entry, and AppStream metadata, replacing `com.github.quickfileserver.QuickFileServer`.
- Keep the sandbox permission set minimal: host network access via `--share=network`, desktop display/GPU access, and the Avahi system D-Bus service; do not request `--filesystem=home`, `--filesystem=/mnt`, or other broad filesystem access.
- Use the XDG FileChooser/document portal for folder selection, keep file operations on the portal-provided path, and display the selected folder's host-visible path to the host user.
- Discover local network addresses inside the sandbox without the host `ip` command, preserving IPv4/IPv6 filtering and primary-address ordering.
- Publish the optional `.local` mDNS alias through the Avahi system D-Bus service instead of spawning `avahi-publish-address`, preserving collision/unavailable reporting and IP/QR fallback.
- Ensure QR code generation is provided by the Flatpak runtime or bundled manifest dependencies rather than host typelibs.
- Build the standalone helper with `bun build --compile --trim` and verify the trimmed executable in unit and Flatpak smoke tests.
- Set the release version to `0.1.0`, build a signed/verifiable `v0.1.0` `.flatpak` release artifact in CI, and add automated checks plus a manual Flatpak verification checklist for sandboxed behavior.

## Capabilities

### New Capabilities

- `flatpak-distribution`: Build, install, launch, and release the application as a self-contained Flatpak with consistent identity, desktop metadata, minimal permissions, and a verifiable `v0.1.0` bundle.

### Modified Capabilities

- `server-session`: Folder selection and path display work through Flatpak portals without broad filesystem permissions, and local-network address discovery works inside the Flatpak runtime without host CLI tools.
- `qr-code`: QR generation remains available in an installed Flatpak using packaged/runtime dependencies rather than host typelibs.
- `network-alias`: Alias advertisement works from a sandboxed Flatpak through Avahi's system service and reports failures without breaking IP access.
- `web-file-upload`: Uploads, conflict auto-renaming, temporary files, and cleanup work inside a folder selected through the Flatpak document portal.

## Impact

- Affects `src/main.js`, `src/window.js`, `src/network.js`, `src/alias.js`, `src/qr.js`, `src/helper-client.js`, `helper/src/index.ts`, helper/GJS tests, `package.json`, `.bun-version`, CI/release workflows, and documentation.
- Adds Flatpak manifest/module packaging, desktop entry, AppStream metadata, icon assets, Flatpak build/test scripts, and release artifact signing configuration.
- Removes runtime dependencies on host `avahi-publish-address` and `ip`; host development still uses GJS/GTK4/libadwaita/GnomeQR and Bun 1.5.0 for local checks.
- Supersedes ADR-0004's Avahi CLI subprocess decision and records the Flatpak sandbox/runtime and network-integration decisions as new ADRs.
