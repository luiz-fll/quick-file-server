# Quick File Server

Quick File Server is a GNOME desktop application for sharing a folder with other devices on the local network over HTTP. The host selects a folder, starts the server, and shows the access URLs, a QR code, and an optional human-readable `.local` alias. Clients only need a web browser to browse, download, and upload files.

> **Status:** early development. The behavior is specified in [OpenSpec](openspec/changes/add-http-file-server/proposal.md).

## Planned capabilities

- Native GNOME desktop app built with GJS, GTK4, and libadwaita.
- Local HTTP helper that serves a folder chosen by the user and runs only while the app's server session is active.
- Browser UI for navigating folders, downloading files, and uploading files from phones and desktops without installing anything.
- Read-only existing content: clients cannot modify or delete existing files, and upload name conflicts are auto-renamed instead of overwriting.
- QR code for the primary access URL and an optional mDNS `.local` alias published through Avahi.
- Open access on the local network; authentication is explicitly out of scope for this change.

## Planned stack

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
| `openspec/` | Specifications, active changes, and schema files |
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

### Prerequisites

Install Bun 1.5 or newer and the GNOME runtime dependencies. On Fedora:

```bash
sudo dnf install gjs gtk4 libadwaita gnome-desktop4 avahi-tools
```

Other Linux distributions need equivalent packages providing GJS, GTK4, libadwaita, the GnomeQR/GnomeQRGtk 4.0 typelibs, and `avahi-publish-address`.

### Build

From the repository root:

```bash
bun install --frozen-lockfile
bun run build
```

`bun run build` builds the React browser UI into `helper/web/dist/` and compiles the Bun helper to `build/quick-file-server-helper`.

### Run

Start the desktop application with GJS:

```bash
gjs -m src/main.js
```

In the window, choose a folder to share, optionally configure a port or `.local` alias, and click **Start Server**. The application displays the primary access URL and QR code; devices on the same local network can scan the QR code or open the displayed URL to browse, download, and upload files.

To use a helper or browser UI build from another location, set the `QUICK_FILE_SERVER_HELPER` and `QUICK_FILE_SERVER_WEB_DIR` environment variables to those paths.

## Documentation

- [Contributing workflow](CONTRIBUTING.md)
- [Development setup, tooling, and commands](docs/development.md)
- [OpenSpec change: add-http-file-server](openspec/changes/add-http-file-server/proposal.md)
- [Architecture decision records](adr/)

## Security note

Quick File Server is intentionally open to clients on the local network in its initial scope. There is no authentication, so only share folders on networks you trust and stop the server when you are finished.

## License

Quick File Server is licensed under GPL-3.0-or-later. See [LICENSE](LICENSE).
