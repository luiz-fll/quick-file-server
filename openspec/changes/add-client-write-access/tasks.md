## 1. Polkit authorization spike and desktop authorizer

- [ ] 1.1 Spike first: from the installed Flatpak, make a non-interactive `CheckAuthorization` call to `org.freedesktop.PolicyKit1.Authority` for `org.freedesktop.policykit.exec`, then one real interactive toggle on a throwaway folder; record whether the sandboxed system-bus call identifies the subject and shows the host password dialog. If it fails, stop and choose the host-broker/custom-policy fallback before building the UI.
- [ ] 1.2 Add `src/authorizer.js` with an `Authorizer` interface and `PolkitAuthorizer` that connects to the system bus, builds the `system-bus-name` subject, calls `CheckAuthorization` with `ALLOW_USER_INTERACTION`, and resolves allowed/denied/error; keep the action id in one constant.
- [ ] 1.3 Add GJS tests with a fake authorizer for allowed, denied/dismissed, and bus-error outcomes; ensure no real polkit call runs in tests.

## 2. Helper write configuration and mutation hardening

- [ ] 2.1 Extend `runtime-config.ts` with `writeEnabled: boolean` (default `false`) and `maxUploadBytes: number | null`; extend CLI flags (`--allow-writes`, `--max-upload-bytes`) and the `configure` stdin message; add parsing/validation tests.
- [ ] 2.2 Add a mutation guard in `http-app.ts`: action routes require write mode (`403 write-disabled` otherwise), `Content-Type: application/json`, and the `X-QFS-Action: 1` custom header; never emit permissive CORS headers and do not answer `OPTIONS`.
- [ ] 2.3 Add Host-authority validation for `/_api` mutations allowing loopback, IP literals, and `*.local`/configured authorities on the active port; add tests for accepted local Hosts and rejected rebinding Hosts.

## 3. Rename action

- [ ] 3.1 Add `helper/src/management.ts` with a safe `renameEntry(rootAccess, path, newName)` that resolves the target, validates the single-segment new name (empty/`.`/`..`/separators/NUL/dot-prefix rejected), resolves the destination, rejects existing destinations with a conflict error, and performs `fs.rename` within the same parent.
- [ ] 3.2 Add `POST /_api/rename` JSON parsing and response/error mapping (`400` invalid name, `404` missing, `409` conflict, `403` disabled/outside root); add helper tests for file/folder rename, conflict no-overwrite, invalid names, missing target, and write-disabled rejection.

## 4. Delete action

- [ ] 4.1 Add `deleteEntries(rootAccess, paths)` that resolves each path, rejects the shared root and traversal, detects ancestor/duplicate overlaps, removes files/symlinks with `unlink` and directories with recursive `fs.rm`, and returns per-entry `{ path, ok, errorCode? }` results.
- [ ] 4.2 Add `POST /_api/delete` JSON parsing and response mapping; add helper tests for file delete, recursive folder delete, multi-entry partial failure, root refusal, traversal refusal, symlink-not-target behavior, and write-disabled rejection.

## 5. Per-file upload size limit

- [ ] 5.1 Extend `saveUploads`/multipart handling to count bytes for the active file part and abort with an `UploadError(413, 'file-too-large')` plus temp cleanup when `maxUploadBytes` is exceeded; cancel/drain the request body safely.
- [ ] 5.2 Wire the limit from runtime config into the upload route; add tests for an oversized file (`413`, no final/temp artifact), an under-limit file, a mixed multi-file request, and unlimited default.

## 6. Capability and limit advertisement

- [ ] 6.1 Extend `GET /_api/config` to include `writable: boolean` and `maxUploadBytes: number | null` alongside `hostPath`, with no internal paths or credentials.
- [ ] 6.2 Add tests for default `{ writable:false, maxUploadBytes:null }`, enabled+limit values, and that a runtime `configure` update changes subsequent config responses without restart.

## 7. Desktop write toggle and size-limit settings

- [ ] 7.1 Add a write-access switch row with a warning subtitle in `src/window.js`; on off→on call the injected authorizer, keep the switch off and show an error on denial/failure, and on success store state and send `configure { writeEnabled:true }` (or pass `--allow-writes` at start); on→off sends `writeEnabled:false` without prompting.
- [ ] 7.2 Add a size-limit control (Unlimited, 100 MB, 1 GB, 10 GB, Custom with numeric MB entry) backed by a pure `parseSizeLimit` helper; validate custom input, lock the control while starting/running, and pass `--max-upload-bytes` at start.
- [ ] 7.3 Update the security note copy to explain that enabled write access lets any LAN client rename/delete; update `tests/gjs/window-validation.test.js` and helper-client tests for args/configure and toggle gating.

## 8. Browser management UI

- [ ] 8.1 Extend `api.ts` with `renameEntry(path, newName)` and `deleteEntries(paths)` JSON helpers sending the custom header, plus typed config fields and error descriptions for `403/409/413`.
- [ ] 8.2 Render per-row rename/delete actions and inline rename editing (Enter/blur confirm, Escape cancel) only when `config.writable`; wire to the API and refresh the listing.
- [ ] 8.3 Add confirmation dialogs for single delete, recursive folder delete, and multi-selection delete; add Delete to the selection bar; clear selection and show per-item failure feedback after batch delete.
- [ ] 8.4 Add browser-side size pre-checks using `maxUploadBytes`, blocking oversized files with a clear message before upload; hide all management controls when writable is false.

## 9. Packaging, docs, validation, and manual verification

- [ ] 9.1 Add `--system-talk-name=org.freedesktop.PolicyKit1` to the Flatpak manifest finish-args; update the Flatpak permission spec expectations and smoke checks if they assert finish-args.
- [ ] 9.2 Update `README.md` security/shared-folder sections for optional write mode, the password gate, rename/delete, size limits, and the LAN trust warning.
- [ ] 9.3 Run `bun run lint`, `bun run typecheck`, `bun run build:web`, `bun run test:helper`, `bun run test:gjs`; fix failures.
- [ ] 9.4 Run `openspec validate add-client-write-access --type change --strict` and `openspec validate --specs --strict`.
- [ ] 9.5 Manually verify on the host and installed Flatpak: polkit prompt and cancel, live revoke, rename/delete/confirm flows, recursive and batch delete, size `413` and browser pre-check, CSRF/Host rejection with a crafted request, and that default read-only mode shows no management controls.
