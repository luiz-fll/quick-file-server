# Quick File Server

Quick File Server is a GNOME desktop application for sharing a folder with other devices on the local network over HTTP. The host selects a folder, starts the server, and shows the access URLs, a QR code, and an optional human-readable `.local` alias. Clients only need a web browser to browse, download, and upload files.

> **Disclaimer:** This project was heavily vibe-coded and is primarily a pet project for learning agentic coding workflows with [OpenCode](https://opencode.ai). It is provided as-is, without warranty, and is intended for use on trusted local networks only.

> **Status:** early development. The behavior is specified in [OpenSpec](openspec/changes/archive/2026-12-26-add-http-file-server/proposal.md).

## Capabilities

- Native GNOME desktop app built with GJS, GTK4, and libadwaita.
- Bundled local HTTP helper that serves a folder chosen by the user and runs only while the app's server session is active.
- Browser UI for navigating folders, downloading files, and uploading files from phones and desktops without installing anything.
- Read-only existing content: clients cannot modify, rename, move, or delete existing files or folders. Upload name conflicts are automatically renamed instead of overwritten (`report.pdf` becomes `report (1).pdf`, `notes` becomes `notes (1)`, and existing directories also count as conflicts).
- Hidden entries whose names begin with `.` are omitted from listings and reject direct access with `404`. Path traversal, absolute paths, and symbolic links escaping the shared folder are rejected.
- QR code for the primary access URL and an optional mDNS `.local` alias published through Avahi, with automatic fallback to the IP-based URL and QR code if the alias cannot be advertised.
- Open access on the local network; authentication is explicitly out of scope for this change.

## Technology stack

| Part | Technology |
| --- | --- |
| Desktop UI | GJS, GTK4, libadwaita, GnomeQR |
| HTTP helper | TypeScript on Bun, compiled to a standalone executable with `bun build --compile --trim` |
| Browser UI | React 19, Vite, TypeScript, and `@gjsify/adwaita-web`; built to static assets in `helper/web/dist/` and served by the helper |
| Network alias | Avahi system D-Bus service (`org.freedesktop.Avahi`) |
| Packaging | Flatpak bundle built against `org.gnome.Platform//51` |
| Specifications | OpenSpec changes and ADRs in [`adr/`](adr/) |

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/` | GJS desktop application |
| `helper/src/` | Bun HTTP helper written in TypeScript |
| `helper/web/` | Browser UI source (React/Vite) and generated assets in `helper/web/dist/` |
| `tests/gjs/` | GJS unit tests |
| `tests/helper/` | Bun helper tests |
| `adr/` | Architecture decision records |
| `openspec/` | Specifications, active and archived changes, and schema files |
| `packaging/` | Flatpak manifest, desktop entry, AppStream metadata, icons, and launcher |
| `docs/` | Development documentation |
| `scripts/` | Local setup, Flatpak smoke, and GitHub configuration helpers |
| `build/` | Generated build output, ignored by Git |

## Development quick start

Prerequisites on the development host are explained in [docs/development.md](docs/development.md). On Fedora, the main development packages are `gjs`, `gtk4`, `libadwaita`, `gnome-desktop4`, and optionally `avahi-tools` for manual `.local` alias checks; Bun 1.5+ and the GitHub CLI are also required. Flatpak builds additionally need `flatpak`, `flatpak-builder`, and `org.gnome.Platform//51` plus `org.gnome.Sdk//51`.

```bash
./scripts/setup-dev.sh
bun run check
```

`bun run check` runs linting, type-checking, the Vite browser UI build, both test suites, and OpenSpec validation. See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete issue-to-pull-request workflow and the GitHub CLI commands used in this repository.

## Building and running

### Installing the Flatpak release

The published `v0.1.1` release provides `quick-file-server-0.1.1-<arch>.flatpak`, its detached `quick-file-server-0.1.1-<arch>.flatpak.asc` signature, and `SHA256SUMS` on GitHub Releases. Install the GNOME runtime if it is not already present, then install and run the bundle:

```bash
flatpak install flathub org.gnome.Platform//51
flatpak install --user ./quick-file-server-0.1.1-x86_64.flatpak
flatpak run io.github.luiz_fll.QuickFileServer
```

The installed Flatpak is self-contained and does not require host `gjs`, `Bun`, `iproute2` (`ip`), or `avahi-publish-address`. The host Avahi daemon is only needed for the optional `.local` alias; when it is unavailable or access is denied, the app falls back to the IP-based URL and QR code. Verify the release files before installing as described in [Releases](#releases).

### Dependencies

The installed Flatpak contains the GJS desktop app, GTK4/libadwaita/GnomeQR runtime, compiled helper, and browser UI, so none of the development tools below are needed on hosts that only run the Flatpak.

Running from source or building the Flatpak requires a Linux GNOME development host. Development dependencies are GJS, GTK4, libadwaita, and the `GnomeQR`/`GnomeQRGtk` 4.0 typelibs (provided by `gnome-desktop4` on Fedora). The app enumerates local addresses through the helper without `iproute2` and publishes `.local` aliases through Avahi's system D-Bus service without `avahi-publish-address`. Bun 1.5.0 (pinned by `.bun-version` and `packageManager`) builds and tests the helper and browser UI. Flatpak builds additionally need `flatpak` and `flatpak-builder`.

On Fedora:

```bash
sudo dnf install gjs gtk4 libadwaita gnome-desktop4 avahi flatpak flatpak-builder elfutils
```

`avahi-tools` is optional and only useful for manual checks such as `avahi-resolve`; it is not a runtime dependency. Other Linux distributions need equivalent packages providing GJS, GTK4, libadwaita, and the GnomeQR/GnomeQRGtk 4.0 typelibs. Install Bun 1.5+ from [bun.com/docs/installation](https://bun.com/docs/installation). GitHub CLI and the development tools from `bun.lock` are only needed for contributing and local checks.

### Build

From the repository root:

```bash
bun install --frozen-lockfile
bun run build
```

`bun run build` builds the React browser UI into `helper/web/dist/` and compiles the Bun helper to `build/quick-file-server-helper` with `bun build --compile --trim`. Both outputs are local and require no CDN or network access at runtime. The `--trim` flag is experimental; keep Bun pinned to 1.5.0 and rerun the helper suite against the trimmed executable when upgrading Bun.

To build the Flatpak bundle locally, first build the web UI and trimmed helper, then run `flatpak-builder` and `flatpak build-bundle`:

```bash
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

The manifest packages the prebuilt browser UI and trimmed helper, so they must exist before `flatpak-builder` runs. Use `./scripts/flatpak-smoke.sh` to build the bundle, install it into a temporary user installation, and run the automated smoke checks.

### Test

```bash
bun run test
```

`bun run test` runs the Bun helper unit/integration tests and the GJS unit tests. Individual suites and the full repository check are also available:

```bash
bun test tests/helper
gjs -m tests/gjs/run.js
bun run check
```

To validate the trimmed helper executable as well:

```bash
bun run build:helper
HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper
```

The trimmed helper is the exact executable packaged into the Flatpak. `--trim` behavior is tied to Bun 1.5.0, so treat changes to the pinned Bun version as requiring this check. The automated Flatpak smoke test is also available:

```bash
./scripts/flatpak-smoke.sh
```

It requires `flatpak`, `flatpak-builder`, the GNOME 51 runtime and SDK, and optionally `xvfb-run` for a GUI startup check. See [docs/development.md](docs/development.md) for all environment variables, the complete command table, and manual verification checklists.

### Run

Start an installed Flatpak with:

```bash
flatpak run io.github.luiz_fll.QuickFileServer
```

Or start the desktop application from source with GJS:

```bash
gjs -m src/main.js
```

In the window, choose a folder to share, optionally configure a port (`1`–`65535`, default `8080`) or `.local` alias, and click **Start Server**. The application displays the primary access URL and QR code; devices on the same local network can scan the QR code or open the displayed URL to browse, download, and upload files. When running as a Flatpak, the folder is selected through the file chooser portal and the selected folder's host-visible path is shown while all file operations stay on the portal path. When a `.local` alias is advertised successfully it becomes the primary URL and QR content; otherwise the IP-based URL remains available. Stopping the server, disabling the alias, or quitting withdraws the advertisement and stops the helper.

To use a helper or browser UI build from another location, set `QUICK_FILE_SERVER_HELPER` and `QUICK_FILE_SERVER_WEB_DIR` environment variables to those paths.

### Shared-folder behavior

- Existing files and folders are read-only to clients: the browser offers no delete, rename, move, or edit controls, and HTTP methods other than `GET`, `HEAD`, and upload `POST` are rejected.
- Uploads are written only into the currently viewed directory. Filenames are reduced to their base name; empty names and `.` or `..` are rejected.
- Name conflicts never overwrite: the helper reserves the first free name of the form `stem (n).ext` (or `name (n)` without an extension), treating existing directories as conflicts, and reports the saved names to the browser.
- Dot-prefixed hidden entries are excluded from listings and direct requests return `404`.
- Uploads and downloads stream without buffering whole files, and interrupted or failed uploads clean up temporary artifacts.

## Releases

Releases are built by `.github/workflows/release.yml` from `v*` tags and published on GitHub Releases only after version checks, lint, type-checking, tests against the trimmed helper, OpenSpec validation, Flatpak build, checksum generation, and GPG signing succeed. The `v0.1.1` release produces:

- `quick-file-server-0.1.1-<arch>.flatpak`
- `quick-file-server-0.1.1-<arch>.flatpak.asc` (detached ASCII-armored GPG signature)
- `SHA256SUMS`

Release signing requires repository secrets `RELEASE_GPG_PRIVATE_KEY`, `RELEASE_GPG_PASSPHRASE`, and `RELEASE_GPG_KEY_ID`; the workflow fails closed without publishing if any secret is missing, the tag/package/AppStream versions disagree, or signing fails. See [Releases and signing](docs/development.md#releases-and-signing) for key setup and local verification commands.

## Documentation

- [Contributing workflow](CONTRIBUTING.md)
- [Development setup, tooling, and commands](docs/development.md)
- [Manual Flatpak verification checklist](docs/development.md#manual-flatpak-verification-checklist)
- [Archived OpenSpec change: add-http-file-server](openspec/changes/archive/2026-12-26-add-http-file-server/proposal.md)
- [Architecture decision records](adr/)

## Security note

Quick File Server is intentionally open to clients on the local network in its initial scope. There is no authentication, so any device on the network can browse, download, and upload files while the server is running. Only share folders on networks you trust and stop the server when you are finished. The `.local` alias is published over mDNS/Avahi for the host's primary local address and is withdrawn when the server stops.

## License

Quick File Server is licensed under GPL-3.0-or-later. See [LICENSE](LICENSE).
