## Why

In `v0.1.x` and the read-only web overhaul, clients can browse, download, and upload new files but cannot correct mistakes: an uploaded file cannot be renamed, and an accidental or unwanted file cannot be removed. The host should be able to optionally grant rename/delete management to trusted LAN clients without making that the default, and should be able to cap upload size. Because enabling destructive operations on an unauthenticated network server is sensitive, the host must authenticate with the system administrator password before the write toggle can turn on.

## What Changes

- Add an optional, default-off client write mode controlled by a desktop toggle. Enabling it requires polkit administrator authentication (the system password dialog); disabling it does not. The toggle can change a running server through the helper control channel, and the choice is passed at helper start.
- When write mode is on, add authenticated-by-the-host but otherwise unauthenticated LAN endpoints to rename an entry within its directory and to delete one or more files or folders (recursive folder deletion), with the same path confinement, dotfile policy, root protection, and no-overwrite rename rules as the rest of the server. When off, those endpoints and UI controls are absent/rejected exactly as before.
- Add browser management UI: inline rename with confirmation/cancel, per-item rename/delete actions, delete confirmation dialogs (including recursive-folder and multi-selection warnings), and Delete in the existing multi-selection bar. The UI reveals these controls only when the server advertises write access.
- Add a per-file upload size limit configured in the desktop settings (unlimited by default, with presets and a custom value), enforced authoritatively while streaming multipart uploads (`413` with cleanup) and pre-checked in the browser; advertise the limit to the UI.
- Harden the new mutation API against cross-site request forgery and DNS-rebinding-style requests: JSON-only mutation requests, a required custom header/preflight, and Host-header validation for the API namespace.
- Add the PolicyKit system-bus permission to the Flatpak manifest for the authentication call.
- Explicitly out of scope: per-client accounts/passwords or remote authentication, moving entries between folders, a recycle bin/undo, real root or privileged system-folder access, and persisting settings across launches.

## Capabilities

### New Capabilities

- `web-file-management`: Rename and delete existing entries through the browser and the helper API, including confirmation UX, batch deletion, conflict/validation errors, capability advertisement, and mutation-endpoint request hardening.

### Modified Capabilities

- `web-file-browsing`: The absolute read-only guarantee becomes a default: existing content stays protected unless the host enables write access, in which case rename/delete are permitted through the new management capability; read-only rejection scenarios remain valid when write access is off.
- `web-file-upload`: Adds an enforced per-file maximum upload size with client pre-check and clear errors; existing auto-rename and cleanup behavior is unchanged.
- `server-session`: Adds the host-gated write-access toggle and the configurable per-file upload size limit, including helper configuration and security warning copy.
- `flatpak-distribution`: Grants the PolicyKit system-bus talk name needed for the write-toggle authentication dialog while keeping the minimal filesystem permissions unchanged.

## Impact

- Helper: new `helper/src/management.ts` (rename/delete operations), mutation routing in `http-app.ts` under `/_api`, runtime config fields (`writeEnabled`, `maxUploadBytes`), upload streaming limit in `uploads.ts`/`multipart.ts`, Host/origin hardening, and extended stdin `configure`/CLI flags in `index.ts`.
- Desktop: new `src/authorizer.js` polkit client (injectable for tests), write toggle and size-limit controls in `src/window.js`, helper-client argument/configure support in `src/helper-client.js`, and updated security note.
- Web: management API client functions, inline rename and confirmation components, selection-bar delete, and capability/limit-aware upload checks in `helper/web/src/`.
- Packaging: one new `--system-talk-name=org.freedesktop.PolicyKit1` finish argument; no new filesystem access.
- Tests: Bun tests for rename/delete/limit/CSRF/Host behavior and runtime config; GJS tests for toggle/auth gating and size parsing with a fake authorizer; a mandatory real-desktop/Flatpak polkit verification spike because direct polkit calls from the sandbox may behave differently from source.
- Security: this intentionally reverses the "clients can never modify existing content" decision in ADR-0003 into a host-gated optional mode; a new ADR records that partial supersession.
