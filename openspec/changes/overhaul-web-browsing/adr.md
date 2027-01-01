# ADR Review Manifest

- Status: completed
- Review date: 2027-01-01

## Review Summary

ADR review completed for this change. The new browser control plane, SSE-based directory events, and runtime display configuration are durable architectural additions and are recorded as ADR-0009. Streamed ZIP packaging, inline-versus-attachment disposition, multi-selection state, and vendored icon assets were judged implementation-level decisions captured in `design.md` rather than separate ADRs. No in-force ADR is superseded: ADR-0003's read-only guarantee is unchanged by this change, and ADR-0006's portal model remains in force.

## In-Force ADRs Reviewed

- ADR-0001: GNOME desktop app in GJS with GTK4 and libadwaita
- ADR-0002: Bundle a compiled Bun JavaScript helper HTTP server process managed by the GJS app
- ADR-0003: Confine file access and keep existing content read-only with auto-renamed uploads
- ADR-0005: Browser UI built with React, Vite, and @gjsify/adwaita-web
- ADR-0006: Distribute as a Flatpak with GNOME runtime and portal-based folder access
- ADR-0007: Publish mDNS alias through Avahi system D-Bus
- ADR-0008: Enumerate local network addresses through the compiled helper

ADR-0004 is accepted but superseded by ADR-0007 and is therefore not in force.

## New Durable ADRs Created

- ADR-0009: Add a browser control API with SSE directory events and runtime configuration (`adr/0009-browser-control-api-and-live-directory-events.md`), accepted.
