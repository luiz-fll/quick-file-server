# ADR-0003: Confine file access and keep existing content read-only with auto-renamed uploads

## Status

accepted

## Date

2026-12-22

## Context and Problem Statement

Clients can browse and download files in the shared folder and upload new files, but must never modify or delete existing content. Because the service is open to the local network (no authentication in this change), filesystem access must be confined to the selected folder and resistant to traversal and symlink escapes, while uploads must not overwrite existing entries even under concurrent requests.

## Considered Options

- Canonical path confinement under the shared root, read-only existing content, upload-only with auto-rename on conflicts
- Lexical path checks with overwrite confirmation on upload
- Full file management (rename/delete) available to clients

## Decision Outcome

Chosen option: "Canonical path confinement under the shared root, read-only existing content, upload-only with auto-rename on conflicts", because it matches the confirmed product behavior: clients can add files but cannot change or remove existing ones, and conflicts preserve both files by saving the upload as `stem (n).ext` (or `name (n)` without an extension).

### Consequences

- Good, because existing files are never overwritten or deleted by clients; concurrent same-name uploads both survive under distinct names.
- Good, because resolving canonical paths and rejecting escaping symlinks, `..` segments, absolute paths, and dotfiles protects the rest of the host filesystem.
- Bad, because clients cannot manage or clean up uploaded files; deletion must happen on the host.
- Bad, because hidden dotfiles and symlinks pointing outside the shared folder are unavailable to clients, which could surprise users.
- Bad, because adding delete/rename or authentication later requires revisiting and superseding this decision.
