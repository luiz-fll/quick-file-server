# Quick File Server

Quick File Server is a GNOME desktop application for sharing a folder with other devices on the local network over HTTP. The host selects a folder, starts the server, and shows the access URLs, a QR code, and an optional human-readable `.local` alias. Clients only need a web browser to browse, download, and upload files.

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
| HTTP helper | TypeScript on Bun, compiled to a standalone executable with `bun build --compile` |
| Browser UI | React 19, Vite, TypeScript, and `@gjsify/adwaita-web`; built to static assets in `helper/web/dist/` and served by the helper |
| Network alias | `avahi-publish-address` managed by the desktop app |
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
| `docs/` | Development documentation |
| `scripts/` | Local setup and GitHub configuration helpers |
| `build/` | Generated build output, ignored by Git |

## Development quick start

Prerequisites on the development host are explained in [docs/development.md](docs/development.md). On Fedora, the main runtime packages are `gjs`, `gtk4`, `libadwaita`, `gnome-desktop4`, and `avahi-tools`; Bun 1.5+ and the GitHub CLI are also required.

```bash
./scripts/setup-dev.sh
bun run check
```

`bun run check` runs linting, type-checking, the Vite browser UI build, both test suites, and OpenSpec validation. See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete issue-to-pull-request workflow and the GitHub CLI commands used in this repository.

## Building and running

### Dependencies

The desktop app runs on a Linux GNOME host. Runtime dependencies are GJS, GTK4, libadwaita, the `GnomeQR`/`GnomeQRGtk` 4.0 typelibs (provided by `gnome-desktop4` on Fedora), and `avahi-publish-address` from `avahi-tools` when using a `.local` alias. Bun 1.5 or newer is required to install dependencies, build the helper and browser UI, and run the tests; the compiled helper needs no Bun runtime on the target host.

On Fedora:

```bash
sudo dnf install gjs gtk4 libadwaita gnome-desktop4 avahi-tools
```

Other Linux distributions need equivalent packages providing GJS, GTK4, libadwaita, the GnomeQR/GnomeQRGtk 4.0 typelibs, and `avahi-publish-address`. Install Bun 1.5+ from [bun.com/docs/installation](https://bun.com/docs/installation). `iproute2` (`ip`) is optional at runtime for preferred address/route discovery (the app falls back to GLib hostname resolution). GitHub CLI and the development tools from `bun.lock` are only needed for contributing and local checks.

### Build

From the repository root:

```bash
bun install --frozen-lockfile
bun run build
```

`bun run build` builds the React browser UI into `helper/web/dist/` and compiles the Bun helper to `build/quick-file-server-helper`. Both outputs are local and require no CDN or network access at runtime.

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

To validate the compiled helper executable as well:

```bash
bun run build:helper
HELPER_BIN="$PWD/build/quick-file-server-helper" bun run test:helper
```

`bun run check` runs linting, type-checking, the Vite browser UI build, both test suites, and OpenSpec validation. See [docs/development.md](docs/development.md) for the complete command table, compilation-check details, and manual Avahi verification steps.

### Run

Start the desktop application with GJS:

```bash
gjs -m src/main.js
```

In the window, choose a folder to share, optionally configure a port (`1`–`65535`, default `8080`) or `.local` alias, and click **Start Server**. The application displays the primary access URL and QR code; devices on the same local network can scan the QR code or open the displayed URL to browse, download, and upload files. When a `.local` alias is advertised successfully it becomes the primary URL and QR content; otherwise the IP-based URL remains available. Stopping the server, disabling the alias, or quitting withdraws the advertisement and stops the helper.

To use a helper or browser UI build from another location, set `QUICK_FILE_SERVER_HELPER` and `QUICK_FILE_SERVER_WEB_DIR` environment variables to those paths.

### Shared-folder behavior

- Existing files and folders are read-only to clients: the browser offers no delete, rename, move, or edit controls, and HTTP methods other than `GET`, `HEAD`, and upload `POST` are rejected.
- Uploads are written only into the currently viewed directory. Filenames are reduced to their base name; empty names and `.` or `..` are rejected.
- Name conflicts never overwrite: the helper reserves the first free name of the form `stem (n).ext` (or `name (n)` without an extension), treating existing directories as conflicts, and reports the saved names to the browser.
- Dot-prefixed hidden entries are excluded from listings and direct requests return `404`.
- Uploads and downloads stream without buffering whole files, and interrupted or failed uploads clean up temporary artifacts.

## Documentation

- [Contributing workflow](CONTRIBUTING.md)
- [Development setup, tooling, and commands](docs/development.md)
- [Archived OpenSpec change: add-http-file-server](openspec/changes/archive/2026-12-26-add-http-file-server/proposal.md)
- [Architecture decision records](adr/)

## Security note

Quick File Server is intentionally open to clients on the local network in its initial scope. There is no authentication, so any device on the network can browse, download, and upload files while the server is running. Only share folders on networks you trust and stop the server when you are finished. The `.local` alias is published over mDNS/Avahi for the host's primary local address and is withdrawn when the server stops.

## License

Quick File Server is licensed under GPL-3.0-or-later. See [LICENSE](LICENSE).
