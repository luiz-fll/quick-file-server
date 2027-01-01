## Context

The helper (`helper/src/http-app.ts`) is a single Bun `fetch` router. It reserves `/_assets/` for the built React app, resolves every other path through `RootAccess` (canonical confinement, dotfile rejection, symlink escape checks), serves directories as JSON when `Accept: application/json` and as the SPA shell otherwise, and serves files with `Content-Disposition: attachment`. The React UI (`helper/web/src/App.tsx`) is one component that fetches directory JSON, renders rows with two symbolic `<gtk-image>` names, and posts uploads from a bottom card. The desktop resolves the selected folder's host path asynchronously (`src/folder-path.js`) but currently passes only the portal path to the helper via `--root`.

This change modernizes the read-only browsing experience. It must preserve the security invariants in ADR-0003 (confinement, dotfile hiding, no modification of existing content) and ADR-0006 (portal-only access, no broad Flatpak filesystem grants). It also establishes the `/_api/` control namespace and runtime configuration channel that the later `add-client-write-access` change extends.

## Goals / Non-Goals

**Goals:**

- Reflect external and own changes in the open directory automatically, with no manual reload, on both normal filesystems and portal/FUSE mounts.
- Let users open renderable files in a new tab and force-download any file via an explicit arrow, without enabling stored XSS through active content.
- Download a folder or a multi-selection as a single streamed ZIP that obeys existing confinement and hidden-entry rules.
- Provide multi-selection state and a selection action bar reusable by later delete actions.
- Replace repetitive symbolic file icons with bundled Adwaita/Nautilus-style type icons.
- Move upload into the header without changing upload semantics.
- Show the resolved host absolute path in the web UI for all clients, without exposing the portal or internal root path.
- Keep all new behavior testable with the existing Bun helper tests and GJS tests; extract pure web logic for Bun unit tests.

**Non-Goals:**

- Rename, delete, move, or edit existing entries; the write toggle and its password gate (separate change).
- Upload size limits and write-capability advertisement (separate change).
- Real root/privileged system-folder access; system folders keep today's behavior (readable ones share, unreadable ones block at start).
- Drag-and-drop upload, grid view, thumbnails, a recursive tree, file content previews/lightbox, or client authentication.
- Persisting settings across launches.
- A browser component test runner or end-to-end browser automation; React behavior is verified by typecheck/build plus a manual checklist.

## Decisions

### 1. Reserve `/_api/` and keep all new v1 endpoints GET-only

Add a second reserved first segment, `_api`, handled before `RootAccess` resolution, mirroring `_assets`. Endpoints:

- `GET /_api/config` → `{ hostPath: string | null }` (extended by the write-access change).
- `GET /_api/events?dir=<share-path>` → `text/event-stream` for one directory.
- `GET /_api/zip?dir=<share-path>[&entry=<name>]...` → streamed `application/zip`.

All three are GET, so the existing method gate (`GET/HEAD/POST`) is unchanged in this change. A real shared folder named `_api` is shadowed by the namespace, the same accepted tradeoff already true for `_assets`; the name is fixed and documented. Query parsing uses the standard `URL`; the existing `extractRawPath` continues to strip the query for normal file routing.

### 2. Runtime display configuration is an opaque string, never a filesystem path inside the sandbox

Add a small runtime configuration holder (`helper/src/runtime-config.ts`) with `displayRoot: string | null`. It is seeded by an optional `--display-root <host-path>` argument and updated at runtime by a new helper stdin message (`{ type: 'configure', id?, displayRoot? }`, replied to with `{ type: 'configured', id }` when an id is supplied). The desktop sends `_folderHostPath` (the xattr-resolved host path), not the display fallback: when resolution fails the desktop keeps showing the selected path itself but sends no host path, so the browser never receives a `/run/user/.../doc/...` value.

The helper MUST NOT `stat`, resolve, or validate `displayRoot`: in the Flatpak mount namespace the host path (for example `/mnt/data/Shared`) may not exist as that path. It is an opaque display label returned verbatim by `/_api/config`. The config response never includes `rootDir` or the portal `--root`.

### 3. Live updates: per-directory `fs.watch` + SSE, with polling/visibility fallback

Add `helper/src/events.ts` with a reference-counted `DirectoryWatcherRegistry` keyed by canonical directory path. Each SSE connection resolves and validates its `dir` through `RootAccess`, subscribes, and the registry creates one non-recursive `fs.watch(dir)` per directory. Events are debounced (~200 ms) and fanned out as `event: change` messages; watcher errors emit an `unavailable` event and the watcher is removed. Heartbeat comments (~25 s) keep connections alive; `request.signal` abort and stream cancellation unsubscribe and close the watcher at zero subscribers.

The client (`EventSource` in a new `helper/web/src/events.ts`) refetches the current listing when a change event names the open directory, reconnects natively, and falls back to a slow poll (~15–20 s) plus an immediate refetch on `visibilitychange` to visible and on window focus. The poll also covers portal/FUSE mounts where inotify events are missing. Only the open directory is watched: nested changes are picked up when the user navigates, which matches the single-directory UI and avoids recursive watches and inotify-pressure on large trees. Background refreshes update data without the full-page loading state; if the open directory now resolves to 404, the UI shows the missing-folder state with parent/root navigation.

Alternative considered: recursive watch of the whole root. Rejected because the UI shows one directory, recursive `fs.watch` behavior is platform/filesystem-dependent, and large trees/portal mounts can exhaust watches. Alternative considered: polling only. Rejected as the primary mechanism because the requirement asks for immediate automatic updates; polling remains the safety net.

### 4. Inline open vs attachment download, with an explicit safe-type set

Add `helper/src/content-types.ts` with an extension/MIME map and an `isInlineSafe` classifier. Inline-safe categories are raster images (excluding SVG), audio, video, PDF, and plain text/data (for example `txt`, `md`, `csv`, `json`, logs). Active/scriptable types (`html/htm/xhtml`, `svg/svgz`, JavaScript MIME/extensions, XSLT/XML stylesheet contexts) and anything outside the safe set are served as attachments. A request with `?download=1` always forces attachment. `serveFile` gains a disposition mode and a generalized `contentDisposition(filename, mode)`; inline responses keep `Content-Type` from the map (falling back to `Bun.file.type` then `application/octet-stream`) and `X-Content-Type-Options: nosniff`.

Active user content is therefore never rendered as a same-origin document, which removes the stored-XSS path that inline HTML/SVG would otherwise open against the future write endpoints. Inline textual responses additionally receive a restrictive content-security policy that disables scripts and plugins; media/PDF responses rely on correct type, `nosniff`, and the active-content attachment rule so the browser's built-in viewers are not broken. The application shell and `/_assets` are not given this user-content policy in this change.

The web row's primary target is the file URL without the `download` attribute and opens in a new tab (`target="_blank" rel="noopener"`); the trailing arrow is a separate link to `path?download=1` with the `download` attribute. Folder rows keep in-place navigation; their arrow is the ZIP action.

### 5. Streamed ZIP writer using data descriptors

Add `helper/src/archive.ts` implementing a minimal store-method ZIP writer with CRC32, local headers, data descriptors (general-purpose bit 3), central directory, and end-of-central-directory record. Data descriptors let the helper stream each file without buffering it or knowing CRC/size up front. Entry names use `/` separators and the UTF-8 flag (bit 11) for non-ASCII names.

Before writing the response, all requested targets are resolved through `RootAccess` so a missing/traversal entry returns a normal error status before bytes stream. A recursive walker reuses the same confinement rules, skips dotfiles and escaping symlinks, and tracks canonical directories to avoid symlink loops. Internal symlinks whose canonical target stays inside the root are archived as their target content; escaping links are skipped. The response is `application/zip` with an attachment filename (`<folder>.zip`, or `quick-files.zip` for a multi-selection) and `Cache-Control: no-store`. If a read fails mid-stream the response is aborted; clients treat a truncated archive as failed.

The ZIP is uncompressed (store) deliberately: it is simple, CPU-cheap on a LAN, and safe to stream for already-compressed media; compression can be added later behind the same endpoint.

### 6. Multi-selection state is pure and reusable

Add `helper/web/src/selection.ts` with a pure reducer/helpers for selected entry paths (toggle, range/modifier selection, clear, replace-on-navigation). `App.tsx` owns the state and renders a selection bar (count, Download, Clear) and per-row checkboxes. The same selected-path set is the input to the ZIP query builder (`helper/web/src/archive.ts`); the later write-access change adds Delete to this bar and per-row Rename/Delete actions without redesigning selection. Selection is keyed by the entry `path` and reset on directory change.

### 7. Adwaita type icons are vendored color assets; action icons stay symbolic masks

The `@gjsify/adwaita-web` build only compiles a fixed subset of symbolic CSS masks and ships no MIME/color icons, so the Nautilus look cannot be reached through `<gtk-image icon-name="text-x-generic">`. Instead, vendor a curated set of Adwaita scalable SVGs into `helper/web/public/icons/adwaita/` (places + mimetypes + a few actions), with the upstream `COPYING`/license and a `NOTICE` mapping the subset to `adwaita-icon-theme`. Add `helper/web/src/icons.ts` mapping extension/MIME/category to a bundled file name with generic fallbacks; the React layer prefixes `import.meta.env.BASE_URL` (`/_assets/`) and renders color icons with `<img alt="">`. Action glyphs that already exist in the symbolic subset (for example add, clear, refresh) keep using `<gtk-image>`; a missing action glyph is vendored as a symbolic SVG and applied through a CSS mask so it still uses `currentColor`. Vite copies `public/` into `dist/`, which the helper already serves under `/_assets/`, so the Flatpak manifest needs no change.

The exact curated file list is chosen at implementation time from the installed `adwaita-icon-theme` (every referenced SVG must exist), covering at least: folder; generic text/code; image; audio; video; PDF/document; spreadsheet/presentation; archive/package; generic file.

### 8. Header upload reuses the existing upload pipeline

Move the file input and upload trigger into the header. A visually hidden `<input type="file" multiple>` is opened by the header button; the existing `uploadFiles` API, conflict-rename summary, and cleanup behavior are unchanged. Feedback becomes a dismissible `aria-live` banner above the list instead of the bottom card. The upload still targets `state.listing.path` (the viewed directory). After success the listing refetches; the SSE event for the same directory is de-duplicated by the existing request-id/path guard.

### 9. Pure web logic stays isomorphic for Bun tests

`icons.ts`, `selection.ts`, and `archive.ts` avoid DOM and `import.meta.env` at the logic boundary: icon mapping returns an icon key/path suffix, archive building returns a path/query string, and selection helpers operate on plain arrays. React components own `BASE_URL`, `EventSource`, and `fetch`. This lets `tests/helper/web-*.test.ts` import the pure modules under the root TypeScript project (ESNext + Bun types, no DOM lib).

## Risks / Trade-offs

- [Host absolute path is shown to every LAN client] -> Accepted explicitly; the config exposes only the supplied display string, never the internal/portal root. Document the disclosure in the README/security note in the release change; a future option can restrict it to loopback.
- [Filesystem watch events are unreliable on portal/FUSE/network mounts] -> SSE is an optimization; polling + visibility/focus refresh guarantees eventual consistency, and the manual Flatpak checklist verifies portal behavior.
- [Long-lived SSE connections and watchers could leak] -> Reference-counted registry, heartbeat, abort/cancel cleanup, and zero-subscriber watcher close; helper tests cover subscribe/unsubscribe cleanup.
- [ZIP data-descriptor support varies in minimal parsers] -> Data descriptors are part of the ZIP spec and supported by common unzip tools; verify with `unzip -t` and Python `zipfile` in tests/manual checks. Store method avoids compression ambiguity.
- [Streaming ZIP cannot set `Content-Length` or turn a mid-read error into a status] -> Validate all entries before streaming; accept that mid-stream I/O errors abort the archive, and surface a failed download in the UI.
- [Inline rendering of user files reintroduces XSS] -> Active/scriptable types are forced to attachment, `nosniff` and a restrictive CSP are applied to inline text, and no user HTML/SVG is rendered in the app origin; add tests asserting disposition for active types.
- [Vendored icons add third-party assets and license obligations] -> Keep the subset curated, retain LGPL/CC-BY-SA-3.0 license texts and a NOTICE, and avoid copying the whole theme.
- [Reserved `_api`/`_assets` names shadow equally named shared folders] -> Pre-existing pattern for `_assets`; document the reserved names; dotfiles remain hidden and these underscore names are unlikely user content.
- [Two refreshes (upload refetch + SSE) could race] -> Keep the request-id/path guard and treat SSE-triggered refreshes as background updates that do not clobber an in-flight upload summary.

## Migration Plan

This is additive for the API and a UI replacement for the browser; no persisted data or settings exist. Users upgrading the Flatpak get the new built assets with the new helper. The only intentional behavior change is that supported file types now open inline on row click instead of downloading, with the download arrow preserving the old action. Rollback is reinstalling the previous Flatpak bundle; the helper and web assets are versioned together. No desktop setting migration is needed because the display path is derived per session.

## Open Questions

- None blocking. The exact curated icon file list and whether to add drag-and-drop later are implementation details within the decisions above; drag-and-drop remains a non-goal for this change.
- No in-force ADR is superseded: ADR-0003's read-only guarantee remains intact (this change adds no mutation of existing content), and ADR-0006's portal model is unchanged. New durable decisions (real-time/control plane and icon vendoring) are recorded as new ADRs by the ADR step.
