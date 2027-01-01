# ADR Review Manifest

- Status: completed
- Review date: 2027-01-01

## Review Summary

ADR review completed for this change. Reversing the absolute read-only rule into a host-gated optional write mode is a durable architectural and security decision, recorded as ADR-0010. ADR-0010 supersedes only the "clients can never modify or delete existing content" clause of ADR-0003; ADR-0003's canonical path confinement, hidden-entry policy, and conflict-safe upload decisions remain in force. The polkit mechanism, CSRF/Host hardening, and streaming size-limit approach are captured in `design.md`.

## In-Force ADRs Reviewed

- ADR-0001: GNOME desktop app in GJS with GTK4 and libadwaita
- ADR-0002: Bundle a compiled Bun JavaScript helper HTTP server process managed by the GJS app
- ADR-0003: Confine file access and keep existing content read-only with auto-renamed uploads (read-only clause partially superseded by ADR-0010; confinement and upload decisions remain in force)
- ADR-0005: Browser UI built with React, Vite, and @gjsify/adwaita-web
- ADR-0006: Distribute as a Flatpak with GNOME runtime and portal-based folder access
- ADR-0007: Publish mDNS alias through Avahi system D-Bus
- ADR-0008: Enumerate local network addresses through the compiled helper
- ADR-0009: Add a browser control API with SSE directory events and runtime configuration

ADR-0004 is accepted but superseded by ADR-0007 and is therefore not in force.

## New Durable ADRs Created

- ADR-0010: Optional host-gated client write access for rename and delete (`adr/0010-host-gated-optional-client-write-access.md`), accepted, supersedes the read-only clause of ADR-0003.
