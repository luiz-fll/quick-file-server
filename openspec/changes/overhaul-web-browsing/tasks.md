## 1. Runtime configuration and the `/_api` namespace

- [x] 1.1 Add `helper/src/runtime-config.ts` with a mutable `displayRoot: string | null` holder (structured so `writeEnabled`/`maxUploadBytes` can be added later), a `configure(patch)` updater, and a snapshot getter; add unit tests for defaults and updates.
- [x] 1.2 Add the optional `--display-root <path>` argument in `helper/src/index.ts`, seed the runtime config, and extend the stdin JSON protocol with a `configure` request/response (`{type:'configure', id?, displayRoot?}` → `{type:'configured', id?}`) without breaking `list-addresses`; update `parseHelperRequest` types and tests.
- [x] 1.3 In `helper/src/http-app.ts`, reserve the first segment `_api` before `RootAccess` resolution and add `GET /_api/config` returning `{ hostPath }` from runtime config with `Cache-Control: no-store`; assert the internal root and portal path are never serialized.
- [x] 1.4 Add helper tests covering config default `null`, the `--display-root` value, a runtime `configure` update, and that unknown `/_api` routes return a clear `404`/`405`.

## 2. Inline open versus forced download and content typing

- [x] 2.1 Add `helper/src/content-types.ts` with an extension/MIME map, a `classifyContent(name)` result containing `contentType` and `inlineSafe`, and an explicit active-content set (`html`, `htm`, `xhtml`, `svg`, `svgz`, JavaScript types/extensions, XML/XSLT as needed).
- [x] 2.2 Generalize `contentDisposition` to support `inline` and `attachment`, and update `serveFile` to accept a disposition mode while preserving RFC 5987 UTF-8 filenames.
- [x] 2.3 Parse the `download=1` query parameter and route file responses: explicit download or non-inline-safe/active types use attachment; safe image/audio/video/PDF/text types use inline with correct `Content-Type`, `X-Content-Type-Options: nosniff`, and a restrictive CSP for inline text that does not break built-in media/PDF viewers.
- [ ] 2.4 Add HTTP tests for inline headers on image/PDF/text, attachment on `?download=1`, attachment for HTML/SVG/JS/unknown types, special-character filenames, and unchanged `404` behavior.

## 3. Streamed folder and selection ZIP archives

- [ ] 3.1 Add `helper/src/archive.ts` implementing a streaming store-method ZIP writer with CRC32, local file headers, bit-3 data descriptors, central directory, EOCD, and the UTF-8 flag for non-ASCII entry names.
- [ ] 3.2 Add archive request parsing for `dir` plus repeated `entry` query parameters; resolve and validate every target through `RootAccess` before writing the response; derive `<folder>.zip` for one folder and `quick-files.zip` for a multi-selection.
- [ ] 3.3 Implement the recursive walker with dotfile exclusion, escaping-symlink skip, canonical-directory loop protection, and internal-symlink handling; wire `GET /_api/zip` to stream `application/zip` with attachment filename and `Cache-Control: no-store`.
- [ ] 3.4 Add helper tests that download a folder and verify structure/bytes with a ZIP reader, download a multi-selection, exclude hidden/escaping entries, reject traversal/missing targets before streaming, and allow ZIP while write access is disabled.

## 4. Live directory events over SSE

- [ ] 4.1 Add `helper/src/events.ts` with a reference-counted watcher registry keyed by canonical directory: one non-recursive `fs.watch` per directory, ~200 ms debounce, error/`unavailable` emission, subscriber fan-out, and close at zero subscribers.
- [ ] 4.2 Add `GET /_api/events?dir=<share-path>` as an SSE response that resolves the directory through `RootAccess`, sends an initial ready event and ~25 s heartbeat, forwards change notifications, and unsubscribes/closes the watcher on request abort or stream cancel.
- [ ] 4.3 Add tests that create/remove/rename files in a temp watched directory and assert registry notifications and cleanup, plus an SSE integration test that receives a change event and closes cleanly within a timeout.

## 5. Desktop host-path plumbing

- [ ] 5.1 Extend `buildHelperArgs` and `HelperClient.start` in `src/helper-client.js` to pass `--display-root` from the resolved host path, and add a `configure(patch)` client method/request; update `tests/gjs/helper-client.test.js`.
- [ ] 5.2 In `src/window.js`, pass `_folderHostPath` at helper start and send a `configure` update when xattr resolution completes; never send the portal display fallback as the host path; update `tests/gjs/window-validation.test.js` for the new args/configure calls.

## 6. Web data layer and pure logic

- [ ] 6.1 Extend `helper/web/src/api.ts` with `fetchConfig()`, a `downloadUrl(path)` helper, a `zipArchiveUrl(dir, entries)` builder, and an `openDirectoryEvents(path)` EventSource factory with typed config/listing responses.
- [ ] 6.2 Add `helper/web/src/icons.ts` mapping extension/MIME/category to a bundled icon key with generic category/file fallbacks; add `tests/helper/web-icons.test.ts`.
- [ ] 6.3 Add pure `helper/web/src/selection.ts` (toggle, modifier/range selection, clear, selected paths, reset on navigation) and keep archive URL building pure; add `tests/helper/web-selection.test.ts` and archive-builder tests.
- [ ] 6.4 Keep `icons.ts`, `selection.ts`, and archive helpers free of DOM and `import.meta.env` usage so the root TypeScript project can typecheck their Bun tests.

## 7. React UI overhaul

- [ ] 7.1 Add the curated Adwaita SVG subset under `helper/web/public/icons/adwaita/` plus `NOTICE` and the upstream license texts; add an icon component that renders color type icons with `<img>` and keeps `<gtk-image>` masks for existing action glyphs (vendoring any missing action glyph as a CSS mask).
- [ ] 7.2 Move the upload control into a persistent header with a hidden multi-file input, reuse the existing upload/auto-rename pipeline, render progress/success/error in an `aria-live` banner, and remove the bottom upload card.
- [ ] 7.3 Add a path area showing the config host path plus the existing breadcrumbs, with a neutral fallback when `hostPath` is null and a short config retry for late resolution; never render a portal path.
- [ ] 7.4 Rework file rows: the primary file target opens the file URL in a new tab without the `download` attribute, folders navigate in place, and a trailing arrow triggers `?download=1` for files or the ZIP endpoint for folders; show type icons and sizes.
- [ ] 7.5 Add selection checkboxes, a selection bar with count/Download/Clear, modifier and touch selection, clear-on-navigation, and wire batch download to the ZIP builder without intercepting ordinary row activation.
- [ ] 7.6 Subscribe to SSE for the current directory and refetch on change, with background (non-loading) updates, slow polling plus `visibilitychange`/focus fallback, a missing-directory state with parent/root navigation, and the existing request-id/upload-summary guards.
- [ ] 7.7 Verify keyboard focus order, visible focus rings, reduced-motion-safe transitions, and phone-width layout with no horizontal overflow.

## 8. Documentation, validation, and manual verification

- [ ] 8.1 Update `README.md` feature and shared-folder sections for live refresh, open-vs-download, folder/selection ZIP, multi-select, type icons, header upload, and the web host path.
- [ ] 8.2 Run `bun run lint`, `bun run typecheck`, `bun run build:web`, `bun run test:helper`, and `bun run test:gjs`; fix all failures.
- [ ] 8.3 Run `openspec validate overhaul-web-browsing --type change --strict` and `openspec validate --specs --strict`.
- [ ] 8.4 Manually verify in a desktop browser and a phone viewport: external add/remove/rename updates, openable vs downloaded types, folder and multi-select ZIP integrity, icon rendering, header upload, host-path display, and portal-folder behavior in the installed Flatpak.
