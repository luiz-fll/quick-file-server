# ADR-0007: Publish mDNS alias through Avahi system D-Bus

## Status

accepted, supersedes ADR-0004

## Date

2026-12-26

## Supersedes

ADR-0004: Publish mDNS alias through Avahi CLI subprocess

## Context and Problem Statement

ADR-0004 chose `avahi-publish-address` subprocesses because the host had the CLI and no Avahi GObject Introspection typelib. In the Flatpak distribution, the GNOME runtime does not provide `avahi-publish-address`, and any sandboxed process still needs explicit system D-Bus access to reach Avahi. Bundling the CLI would keep a subprocess dependency while still requiring the same system-service permission. The alias must optionally advertise the running server's primary address as `<alias>.local`, withdraw it on stop/change/quit, report collisions and unavailability, and keep the IP URL and QR code usable on failure.

## Considered Options

- Talk to the Avahi daemon over the system D-Bus (`org.freedesktop.Avahi`) as an `EntryGroup` client (chosen)
- Bundle and manage `avahi-publish-address` as a subprocess with system D-Bus permission
- Omit the alias feature when running as a Flatpak
- Edit `/etc/hosts` or require host-side configuration

## Decision Outcome

Chosen option: "Talk to the Avahi daemon over the system D-Bus (`org.freedesktop.Avahi`) as an `EntryGroup` client".

`src/alias.js` creates an Avahi `EntryGroup` over `Gio.DBus.system`, resolves the interface index when available from the primary address entry (falling back to the Avahi unspecified interface), adds an address record using the address family's Avahi protocol, the `AVAHI_PUBLISH_NO_REVERSE` flag so the host's existing `.local` reverse record is not conflicted, and the validated `<alias>.local` hostname, commits it, and subscribes to EntryGroup state changes. Established publication, name collision, daemon/service absence, access denial, and other failures map to the existing `AliasManager` error codes and snapshot states. Reset/free operations are asynchronous with cancellation and generation guards tied to server running state, alias enablement, alias changes, and application shutdown. A D-Bus abstraction is injected for unit testing, and the Flatpak manifest grants `--system-talk-name=org.freedesktop.Avahi` with `--share=network`. This decision supersedes ADR-0004 while preserving that accepted record as history.

### Consequences

- Good, because the app no longer depends on the host `avahi-publish-address` binary or spawns a subprocess, and works in the Flatpak sandbox with an explicit minimal permission.
- Good, because the D-Bus client can observe collision/failure states directly and can support interface-specific or multi-home advertisement in the future.
- Bad, because the Avahi D-Bus EntryGroup lifecycle, asynchronous callbacks, cancellation, and state/error mapping are more complex than managing a subprocess.
- Bad, because host Avahi must expose the system service and policy allowed by the Flatpak permission, and environments without Avahi still fall back to IP-only access.
- Bad, because this version still advertises only the primary active address; multi-homed advertisement remains future work.
