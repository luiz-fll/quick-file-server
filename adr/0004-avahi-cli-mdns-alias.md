# ADR-0004: Publish mDNS alias through Avahi CLI subprocess

## Status

accepted

## Date

2026-12-22

## Context and Problem Statement

The host should optionally expose a human-readable `.local` name (for example `quickfiles.local`) so local-network clients can reach the server without typing an IP address. The target system has an Avahi daemon and `avahi-publish-address` available, but no Avahi GObject Introspection typelib for GJS. Failures (name collision, missing daemon) must not break IP-based access.

## Considered Options

- Manage an `avahi-publish-address` child process with `Gio.Subprocess`
- Talk to Avahi directly over D-Bus with `Gio.DBus`
- Edit the host's `/etc/hosts` file
- Omit the alias feature

## Decision Outcome

Chosen option: "Manage an `avahi-publish-address` child process with `Gio.Subprocess`", because it publishes the `.local` A record with minimal code using an existing system utility, lets the app start/stop it with server and alias state, and makes failure detection straightforward from process errors.

### Consequences

- Good, because no Avahi typelib or complex D-Bus EntryGroup lifecycle is needed.
- Good, because alias advertisement is tied to server running state and is withdrawn on stop, disable, change, or quit.
- Bad, because the app depends on the `avahi-publish-address` CLI and spawns a child process to manage.
- Bad, because this version advertises the primary active address only; multi-homed hosts would need an Avahi D-Bus implementation later, which would supersede this decision.
