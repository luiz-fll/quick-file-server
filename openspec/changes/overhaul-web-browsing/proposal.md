## Why

The `v0.1.x` browser UI works but feels static and generic compared with a native file manager such as Nautilus: the listing must be refreshed manually, every file is forced to download, folders cannot be downloaded, there is no multi-selection, every file uses the same two symbolic icons, upload lives in a bottom card, and the browser never shows the host folder path. For `v0.2.0` we want browsing to feel live and type-aware and to offer open, download, folder-archive, and multi-selection actions with upload in the header. This change delivers that read-only experience overhaul without changing the security model: existing content remains read-only, and rename/delete plus upload size limits arrive in the follow-up `add-client-write-access` change.

## What Changes

- Keep the open directory listing synchronized automatically with on-disk additions, removals, and renames through a new server-pushed event channel backed by a directory watcher, with polling and page-visibility fallback for filesystems where watching is unavailable.
- Distinguish opening a file from downloading it: clicking a file opens it inline in a new browser tab for safely renderable types (images, audio, video, PDF, and plain text/data), while a per-item download arrow always forces an attachment download. Active/scriptable content (at minimum HTML, SVG, and scripting types) and non-renderable types are served as downloads. Add a curated MIME/extension map and hardening headers.
- Add a download arrow to every folder that streams the folder as a ZIP archive, and add a multi-selection mode whose batch action downloads the selected entries as one ZIP. ZIP generation streams, preserves names and structure, and obeys the same confinement and hidden-entry rules as normal file access.
- Replace the repetitive symbolic icons with distinct Adwaita file-type icons (a vendored, curated SVG subset mapped by MIME/extension with generic category fallbacks), bundled into the web assets so no host icon theme or CDN is required.
- Move the upload control into the persistent application header, keeping the existing multipart upload, auto-rename, cleanup, and feedback behavior.
- Show the host-visible absolute path of the shared folder in the browser UI for every client, sourced from a new public configuration endpoint. The desktop passes its resolved host path to the helper; the portal path and the helper's real root are never exposed to browsers.
- Introduce a reserved `/_api/` namespace for the new configuration, event, and archive endpoints while leaving the existing file routes and `/_assets/` static serving intact.
- Explicitly out of scope: client rename/delete and the write-access toggle, upload size limits, real root/system-folder elevation, drag-and-drop upload, client authentication, and a recursive tree view.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `web-file-browsing`: Adds automatic live refresh, inline-open versus forced-download handling, folder and multi-selection ZIP downloads, multi-entry selection, Adwaita file-type icons, host-path display, and the public configuration/event/archive HTTP surface.
- `web-file-upload`: Moves the upload entry point to the application header so it is available while browsing any directory, without changing upload semantics.

## Impact

- Helper routing in `helper/src/http-app.ts` gains a reserved `/_api/` prefix and new `config`, `events`, and `zip` handlers; file responses gain inline/attachment disposition and content-security headers. New helper modules cover runtime configuration, directory watching/event fan-out, ZIP streaming/CRC, and MIME/icon classification; `fs-access.ts` confinement and hidden-entry rules are reused.
- Helper startup/protocol in `helper/src/index.ts` gains an optional display-root argument and a runtime configuration message; `src/helper-client.js` and `src/window.js` pass the resolved host path.
- The React UI in `helper/web/src/App.tsx` is reworked into header, path/breadcrumb, selection, list-row, and feedback regions, with new modules for the API/event client, selection state, icon mapping, and archive/download actions; a vendored Adwaita SVG subset and its license/attribution are added under `helper/web/public/`.
- Tests: new Bun helper tests for configuration exposure, event/watcher behavior, ZIP bytes/structure/confinement, and disposition/MIME classification; pure web logic (icon mapping, selection, archive naming) is extracted into testable modules and covered by Bun tests; React rendering and real browser behavior are covered by an explicit manual verification checklist because the project has no browser component test runner.
- No new runtime third-party dependency is required (ZIP writing uses built-in Node/Bun capabilities); vendored icons add third-party assets under their existing LGPL/CC-BY-SA-3.0 terms.
- Accepted tradeoff: the host absolute path is disclosed to every LAN client, not only the host browser.
- The read-only guarantee for existing content is unchanged by this change; the `add-client-write-access` change later modifies that requirement.
