## Context

ADR-0003 made existing content permanently read-only and limited clients to browsing, downloading, and conflict-safe uploads. `v0.2.0` reverses the *absolute* part of that decision: the host may opt into rename/delete for trusted LAN clients. The helper already centralizes path safety in `RootAccess` and streams multipart uploads, and change `overhaul-web-browsing` introduces the `/_api` namespace, a runtime configuration holder, and a stdin `configure` message. This change extends those seams.

Two constraints shape the design. First, the server has no client authentication and binds `0.0.0.0`, so a write mode is dangerous both on the LAN and against the host user's own browser (cross-site request/DNS-rebinding). Second, the Flatpak cannot register a custom polkit action: a no-interaction probe shows an unknown action fails with `Action ... is not registered`, while the built-in `org.freedesktop.policykit.exec` resolves to `auth_admin` and drives the system password dialog.

## Goals / Non-Goals

**Goals:**

- Keep the default behavior exactly as today: no rename/delete controls or endpoints.
- Let the host enable write mode behind an administrator password prompt, live-toggle it on a running server, and have the helper enforce it independently of the UI.
- Provide safe rename and recursive/batch delete with the existing confinement guarantees and clear per-item results.
- Add an authoritative per-file upload size limit with browser pre-check.
- Protect the new mutation API from cross-site and DNS-rebinding abuse.
- Keep all decision logic testable with Bun and GJS unit tests using injected fakes.

**Non-Goals:**

- Client accounts, per-user permissions, or client-facing passwords/tokens.
- Moving entries between folders, copy/paste, drag-move, a recycle bin, or undo.
- Real root/privileged access to system folders (explicitly declined for `v0.2.0`).
- A custom host-installed polkit `.policy` action or native package (future work).
- Persisting the toggle or size limit across app restarts.
- Hardening the pre-existing multipart upload endpoint against CSRF beyond current behavior (the new action API is hardened; upload hardening can follow).

## Decisions

### 1. Write mode is server-side runtime state, not just hidden UI

Extend the runtime configuration from change 1 with `writeEnabled: boolean` (default `false`) and `maxUploadBytes: number | null` (default `null`). Seed both from optional CLI flags (`--allow-writes`, `--max-upload-bytes`) and update at runtime through the existing `configure` stdin message. Every mutation handler checks the current flag and returns `403 write-disabled` when off; the browser only hides controls as a convenience and is never the enforcement point.

### 2. Desktop authentication uses polkit through an injectable `Authorizer`

Add `src/authorizer.js` with a `PolkitAuthorizer` that connects to the **system** bus and calls `org.freedesktop.PolicyKit1.Authority.CheckAuthorization` for action `org.freedesktop.policykit.exec`, subject `system-bus-name` of the system-bus connection, flags `ALLOW_USER_INTERACTION (0x1)`. The window receives an `authorizer` dependency (like `aliasManager`) so tests supply a fake resolving allowed/denied/error. The switch transitions off→on only after an allowed result; denial, dismissal, or bus/action error reverts the switch and shows an error (fail closed). On→off needs no prompt and immediately sends `configure { writeEnabled:false }`.

The Flatpak manifest adds `--system-talk-name=org.freedesktop.PolicyKit1`. The system polkit agent (GNOME Shell) renders the password dialog outside the sandbox. Because the chosen action is the generic exec action, its dialog wording is generic; the window shows an explanatory warning before/around the toggle so the host understands the prompt authorizes LAN file management. A tailored action (`io.github.luiz_fll.QuickFileServer.manage-writes`) requires a host `.policy` file and is deferred; the authorizer is the single place to switch the action id later.

**De-risking spike (first implementation task):** from the installed Flatpak, perform a non-interactive `CheckAuthorization` and then one real interactive toggle on a throwaway folder. If the sandboxed call cannot reach polkit or cannot identify the subject, stop and choose between (a) a host helper/portal or (b) shipping the custom policy via native packaging, rather than building the whole feature on an unverified path.

### 3. Mutation API: JSON POST actions under `/_api`

Keep the HTTP method gate as `GET/HEAD/POST` and use action endpoints rather than enabling `DELETE`/`PUT`/`PATCH`:

- `POST /_api/rename` body `{ "path": "/Dir/old.txt", "newName": "new.txt" }`.
- `POST /_api/delete` body `{ "paths": ["/a.txt", "/Dir"] }`.

Both require write mode and the request hardening in decision 5. Paths are share-relative URL paths parsed with the existing `parseRequestPath`/`RootAccess` machinery.

Rename resolves the target, derives its parent directory, validates `newName` as a single segment (reject empty, `.`, `..`, separators, NUL, and dot-prefixed names), resolves the destination, rejects an existing destination with `409` (no overwrite), and performs `fs.rename`. It stays within the same parent (no move).

Delete resolves every path, rejects the root (empty segments) with `400`, rejects ancestor/duplicate overlaps, and removes files with `unlink` and directories with `fs.rm({ recursive: true })`; symlinks are removed as links. The response is `{ results: [{ path, ok, errorCode? }] }` with `200` when the request was processed (per-entry failures reported in the body); authorization, validation of the whole request shape, or root/traversal violations return `403`/`400` before any deletion.

### 4. Upload size limit is enforced while streaming

`saveUploads(directory, request, { maxBytes })` counts bytes for the active file part. Exceeding the cap aborts that upload with an `UploadError(413, 'file-too-large')`, closes/removes the temp file, and stops processing the request. The browser reads `maxUploadBytes` from config and checks every selected `File.size` before building `FormData`, so an oversized batch is blocked client-side; the server check remains authoritative. The limit is per file, not per request.

### 5. Harden the action API against cross-site and rebinding attacks

Mutation routes require:

- `Content-Type: application/json` (a CORS non-safelisted type, so cross-origin browsers preflight; the server sends no `Access-Control-Allow-*` and does not answer `OPTIONS`), and
- a custom header such as `X-QFS-Action: 1` (also triggers preflight), and
- a `Host` authority check allowing only loopback, IP literals, and `*.local`/the configured alias authority on the active port.

Rejections happen before any filesystem operation. The bundled React client sends the JSON content type and custom header for these calls. Read/download/upload routes keep their current behavior in this change.

### 6. Browser management UX reuses the selection model

`api.ts` gains `renameEntry` and `deleteEntries` JSON helpers. Rename renders the row name as an input (Enter/blur confirms, Escape cancels) and calls the API; delete opens an `Adw`-style confirmation dialog (the web app uses its existing component/styling approach) naming the target and warning for folders/multiple items. The selection bar from change 1 gains a Delete action. All management controls render only when `config.writable === true`; after a successful mutation the directory refetches and selection clears. Errors surface in the existing `aria-live` feedback region without removing rows optimistically.

### 7. Settings lifecycle

The size limit is a start-time setting like the port: preset dropdown (Unlimited, 100 MB, 1 GB, 10 GB, Custom) plus a numeric custom field, validated by a pure `parseSizeLimit` helper, and disabled while starting/running. The write toggle is live (its value is sent at start and via `configure` on change) because immediate revocation matters. The security note under the settings updates to describe write mode.

## Risks / Trade-offs

- [Direct polkit calls from the Flatpak may be blocked or misidentify the subject] -> Early spike on the installed bundle; fail closed; fallback is a host broker/native policy tracked as a follow-up rather than silently weakening the gate.
- [Write mode lets any LAN client delete/rename without a client password] -> Accepted product decision for a trusted home/office LAN; the host password only gates enabling the mode. Warnings, default-off, live revoke, and the future option of client auth mitigate it.
- [Malicious web page could drive the API via the host browser] -> JSON + custom header preflight and Host allowlist block simple CSRF and DNS rebinding; tests assert both.
- [Recursive delete is irreversible and may remove hidden contents of a selected folder] -> Explicit confirmation with folder/multi warnings, root/ancestor guards, and per-entry results; no recycle bin in v0.2.0.
- [A batch delete can partially succeed] -> Per-entry results and a refreshed listing; the UI reports failures instead of assuming all-or-nothing.
- [Size abort mid-stream can leave a connection/temp artifact] -> Reuse the existing upload cleanup path and add a 413 cleanup test; cancel the request body.
- [Host allowlist could reject access via a raw hostname] -> Advertised URLs are IP and `.local`; loopback/IP/`.local` cover them, and the configured alias can be added explicitly if needed.
- [The generic polkit exec wording is confusing] -> Explain purpose in the window copy; custom action deferred to host packaging.

## Migration Plan

Default configuration preserves v0.1.x read-only behavior, so upgrading changes nothing until the host enables the toggle. No data migration. The new Flatpak permission is additive. Rollback is reinstalling the previous bundle; a running helper restarted by the old desktop receives no write flag.

## Open Questions

- Whether to ship a host-installed custom polkit action (tailored wording) via native packages or a setup script after the Flatpak spike; not required for the generic admin gate.
- Whether future versions add client authentication/tokens or restrict the host path/config to loopback; explicitly out of scope here.
- ADR-0003's read-only clause is intentionally superseded by the new write-access ADR; its confinement and upload-rename decisions remain in force.
