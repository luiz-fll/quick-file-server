# ADR-0002: Bundle a compiled Bun JavaScript helper HTTP server process managed by the GJS app

## Status

accepted

## Date

2026-12-22

## Context and Problem Statement

The application must serve a user-selected folder over HTTP to local-network browsers while showing host-side state (running status, URLs, QR code, errors). It needs request routing for directory listings, file downloads, multipart uploads, and strict rejection of methods that would modify or delete existing content. We chose GJS/GTK4/libadwaita for the desktop UI (ADR-0001). Embedding libsoup 3 in the UI process raised concerns about request-body buffering and multipart upload streaming, so the HTTP stack was reconsidered in favor of a JavaScript helper built with Bun and compiled to a standalone executable.

Elysia and its `@elysia/static` plugin were evaluated for routing/multipart/static-file handling, including Elysia 2 beta/RC and large-file streaming viability.

## Considered Options

- Embedded libsoup 3 `Soup.Server` in the desktop process
- Manual HTTP server on `Gio.SocketListener`
- Python 3 standard-library helper process
- JavaScript helper process using Bun and raw `Bun.serve` with a custom streaming multipart boundary parser, compiled with `bun build --compile`
- JavaScript helper process using Bun + Elysia (with Elysia's built-in multipart parser, or with a custom parser), compiled with `bun build --compile`
- Go or Rust compiled helper binary

## Decision Outcome

Chosen option: "JavaScript helper process using Bun and raw `Bun.serve` with a custom streaming multipart boundary parser, compiled with `bun build --compile`", because it is the least resource-intensive option that still meets the streaming requirements, has zero npm dependencies, and produces a single executable so the target GNOME host does not need Bun installed at runtime.

Evaluation of Elysia, Elysia 2, and `@elysia/static`:

- **Elysia built-in multipart parser is not viable for large-file streaming uploads.** Elysia's parser still relies on Web Standard `Request.formData()` (confirmed in the Elysia 2 `kiana` web-standard adapter source), which buffers the complete multipart body in memory before handlers run; it does not spool upload parts to temporary files. Elysia 2's rewrite improves framework/route overhead, startup time, and bundle size, but not the buffering behavior of multipart uploads. Elysia also defaults `maxRequestBodySize` to 128 MB, and Elysia 1.4.x had 2026 multipart parser security advisories (including bounded multipart array parsing fixes in 1.4.31 and GHSA-xj99-v483-474c). Elysia 2 remains beta/RC as of late 2026.
- **`@elysia/static` does not solve the shared-folder use case.** It serves static assets via `Bun.file`, but it is designed for pre-known static frontend folders: it caches file listings/metadata in memory (`staticLimit`, default 1024 files), pre-registers or wildcard-matches assets at startup, and is documented as unsuitable for streaming large media/files. Our shared folder is dynamic (clients upload files while serving), user-selected, potentially large, and requires path confinement, hidden-file rules, and auto-rename, so a static-folder plugin is a poor fit and would add another dependency.
- **Elysia downloads also regressed Bun's native file streaming/Range handling.** Elysia 1.4.23+ re-wrapped `Response` bodies in a way that severed `Bun.file`'s association, breaking Bun's automatic `sendfile`/byte-range behavior (elysiajs/elysia#1868). Raw `new Response(Bun.file(path))` keeps Bun's native zero-copy/sendfile and range support.
- **Pure Bun vs Elysia with a custom streaming parser:** neither can use Elysia's built-in multipart parser if bounded-memory uploads are required, so both would use the same custom parser over `request.body`. Raw `Bun.serve` then wins on resource use: no framework dependency, no router/context/lifecycle/response-mapping overhead per request or compiled bundle code, lower baseline memory and smaller compiled executable, fewer dependencies and security surface. The helper has only a handful of routes (directory listing, file download, upload POST, static assets, method rejection), so Elysia's routing/validation/type-inference benefits are minimal. Therefore raw `Bun.serve` + custom streaming parser is the least resource-intensive solution.

Decision: the helper uses raw `Bun.serve` with streaming `Request`/`Response` bodies, `Bun.file`, and Node-compatible filesystem APIs (`node:fs`, `node:path`), zero npm dependencies, and a streaming multipart/form-data boundary parser over `request.body` written in TypeScript and tested with `bun test`. It is launched by the GJS app with `Gio.Subprocess` when the server starts and terminated when the server stops or the application quits. The UI passes the shared folder, port, and web-assets directory as arguments, receives readiness/errors over JSON lines on stdout, and relies on a stdin-EOF/parent-death watchdog so the helper cannot remain orphaned. All HTTP routing, path confinement, listings, downloads, uploads, and static browser assets are owned by the helper; GJS does not serve HTTP traffic.

### Consequences

- Good, because uploads and downloads stream through bounded `ReadableStream`/`Response` and file writers (Bun temp-file spooling) with native `Bun.file` sendfile/zero-copy downloads and no libsoup or Elysia buffering limits.
- Good, because the helper ships as a compiled executable with no Bun runtime dependency on the target host, zero npm packages, smaller bundle, and lower memory/CPU overhead than a framework-based helper.
- Good, because the UI's start/stop state maps directly to spawning/terminating the helper, and the helper's failure status can be surfaced in the window.
- Bad, because multipart parsing must be implemented as a streaming boundary parser and tested, increasing code and security surface compared with a mature HTTP framework.
- Bad, because building and testing the helper requires installing the Bun toolchain (not currently present on the development host), and the app manages a second process and an IPC/watchdog protocol.
- Bad, because Elysia's routing/validation/type inference and `@elysia/static` conveniences are not used; if upload buffering or framework features become priorities later, this decision can be revisited/superseded.
