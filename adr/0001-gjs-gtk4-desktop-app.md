# ADR-0001: GNOME desktop app in GJS with GTK4 and libadwaita

## Status

accepted

## Date

2026-12-22

## Context and Problem Statement

The file server targets a Linux host running GNOME and needs a native way to choose a shared folder, configure the server, show access addresses, and display a QR code. The server and its browser UI must run from that same application without requiring clients to install anything. The user selected the GNOME JavaScript stack.

## Considered Options

- GJS with GTK4 and libadwaita
- Rust with GTK4 and libadwaita
- Python with GTK4 and libadwaita
- Go or Node single binary with a browser control panel

## Decision Outcome

Chosen option: "GJS with GTK4 and libadwaita", because it is the user's selected stack and matches the GNOME runtime libraries already present on the target system (GJS 1.90.2, GTK 4.24.2, libadwaita 1.10.0, libsoup 3.8.2, GnomeQR 4.0), so the application runs natively without a separate UI toolkit or web framework.

### Consequences

- Good, because the desktop UI uses native GNOME widgets and integrates with the host's libraries directly.
- Good, because the desktop UI stays in GJS with no Node/web build toolchain required for the UI.
- Bad, because GJS is a smaller ecosystem than Python/Rust; contributors need GNOME JavaScript and GObject Introspection knowledge.
- Bad, because packaging and distributing the app depends on GNOME platform libraries being available on the host; building the HTTP helper additionally requires the Bun toolchain, though the compiled helper needs no Bun runtime.
