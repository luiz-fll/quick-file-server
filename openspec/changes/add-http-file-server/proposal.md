## Why

Sharing a folder between devices on a home or office local network usually requires installing an app on every client or setting up a full file-sharing protocol. A lightweight, browser-based file server lets any device with a browser browse, download, and upload files with zero client installation, while its native GNOME interface keeps setup—folder selection, address display, and QR code—simple for the host user.

## What Changes

- Add a native GNOME desktop application (GJS, GTK4, libadwaita) that serves a user-chosen folder over HTTP on the local network.
- Start and stop the HTTP server from the application, showing the addresses clients can use and binding to the local network on a configurable port.
- Provide a browser-based client UI that works on mobile and desktop browsers without installing anything: navigate directories, download files, and upload files.
- Enforce read-only access for existing content: clients cannot modify or delete files; conflicting upload names are auto-renamed rather than overwriting.
- Generate and display a QR code in the application for the server URL so mobile users can connect quickly.
- Advertise a configurable human-readable alias (mDNS / Avahi `.local` hostname) on the local network so clients can use a friendly address in addition to the IP address.
- Leave the server open to clients on the local network (no authentication in this change).

## Capabilities

### New Capabilities

- `server-session`: Starting, stopping, and configuring the local HTTP file server for a chosen folder, including port selection, network binding, and exposing the client-facing address(es).
- `web-file-browsing`: Browser UI for navigating directories inside the shared folder and downloading files, including protection against escaping the shared folder.
- `web-file-upload`: Browser UI and server handling for uploading files into shared folders, including safe filename handling and automatic renaming when a name already exists, without allowing modification or deletion of existing files.
- `qr-code`: Generating and displaying a QR code that encodes the server's client access URL.
- `network-alias`: Configuring and advertising a human-readable `.local` alias for the server over mDNS/Avahi, including error reporting when the alias cannot be advertised.

### Modified Capabilities

None.

## Impact

- New greenfield application code in this repository (GJS/GTK4/libadwaita desktop UI, HTTP server, React browser UI, mDNS/Avahi integration).
- Build-time browser UI tooling: React 19, Vite, TypeScript, and `@gjsify/adwaita-web`; Vite produces bundled static browser assets under `helper/web/dist/` that are served locally by the helper with no CDN or client installation.
- Runtime dependencies on GNOME platform libraries available on the target Linux/GNOME system: GJS, GTK4, libadwaita, libsoup 3, QR code generation, and Avahi (via D-Bus or `avahi-publish`).
- No changes to existing behavior, APIs, or specs outside this change (repository currently contains only OpenSpec project files and earlier implementation tasks of this change).
