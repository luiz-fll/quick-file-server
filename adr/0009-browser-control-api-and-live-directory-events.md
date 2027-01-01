# ADR-0009: Add a browser control API with SSE directory events and runtime configuration

## Status

accepted

## Date

2027-01-01

## Context and Problem Statement

The v0.1.x helper exposes only content routes (directory JSON, files, upload POST) plus the reserved `/_assets/` static namespace, and its desktop control plane is a stdin JSON protocol used solely for address enumeration. The v0.2.0 web UI needs (1) automatic refresh when the open folder changes on disk, (2) non-sensitive session configuration such as the host-visible folder path, and (3) streamed folder/selection ZIP archives, followed later by gated rename/delete actions. The chosen mechanism must work for a compiled Bun helper inside a Flatpak document-portal mount, must not add a second port or CORS surface, and must preserve the existing path confinement and no-new-runtime-dependency constraints. The host display path is not a valid path inside the sandbox, so it cannot be resolved or validated by the helper.

## Considered Options

- Polling-only directory refetch on a fixed interval
- Full-duplex WebSocket channel
- Server-Sent Events for server-to-client invalidation, backed by a per-directory `fs.watch`, with polling/visibility fallback, under a reserved `/_api/` namespace; extend stdin JSON with a `configure` message for runtime settings (chosen)
- Recursive watch of the entire shared root versus watching only the open directory
- A separate API process or listening port

## Decision Outcome

Chosen option: "Reserved `/_api/` control namespace with SSE directory events, per-directory watching plus polling fallback, and a stdin `configure` channel for runtime configuration."

The same Bun HTTP application serves `/_api/config`, `/_api/events`, and `/_api/zip` (and, in a later change, mutation endpoints) before normal root resolution, mirroring the existing `/_assets/` reservation. SSE carries lightweight `change`/`unavailable` notifications for one viewed directory; the client refetches the normal directory JSON rather than receiving file payloads over the event stream. A reference-counted watcher registry creates at most one non-recursive `fs.watch` per open directory, debounces events, heartbeats the stream, and closes watchers at zero subscribers. The browser keeps a slow poll and refetches on visibility/focus as a fallback for portal/FUSE mounts where watches do not fire. Runtime display settings are seeded by optional CLI flags and updated by a new `configure` stdin message; the host display path is stored and returned as an opaque string and is never resolved or used for file access.

### Consequences

- Good, because updates are near-instant on normal filesystems while polling guarantees eventual consistency on portal/FUSE mounts.
- Good, because one origin and port avoid CORS and extra Flatpak network permissions, and the `/_api` namespace gives later write/limit features a stable home.
- Good, because the opaque display path lets every client show the host path without exposing or depending on the portal/root path.
- Bad, because long-lived SSE connections and watchers add lifecycle and cleanup complexity; leaks are mitigated by reference counting, heartbeats, and abort handling.
- Bad, because `fs.watch` behavior is filesystem-dependent, so the polling fallback and manual portal verification remain necessary.
- Bad, because the reserved `_api` name shadows a shared folder of that exact name, matching the pre-existing `_assets` tradeoff.
- Follow-up: the gated rename/delete endpoints and write/limit configuration are specified in the client-write-access change and its ADR; any use beyond a trusted LAN requires revisiting authentication.
