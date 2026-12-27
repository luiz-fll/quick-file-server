# ADR-0008: Enumerate local network addresses through the compiled helper

## Status

accepted

## Date

2026-12-26

## Context and Problem Statement

The application needs to display every usable non-loopback local-network URL while the server runs, prefer the active IPv4 address, format IPv6 URLs correctly, and refresh on network changes. `src/network.js` currently spawns `ip -j address show up` and `ip -j route show default`, but the Flatpak runtime does not include `iproute2`. The Flatpak shares the host network namespace when `--share=network` is granted, so network information is available inside the sandbox, but GJS has no direct interface-enumeration API and no additional system-bus permission should be required for address discovery.

## Considered Options

- Extend the existing helper stdin/stdout protocol and enumerate interfaces in the compiled Bun helper (chosen)
- Bundle `iproute2` inside the Flatpak and keep the current JSON parsing
- Query NetworkManager over the system D-Bus
- Rely only on GLib hostname resolution
- Read `/proc` directly from the GJS process

## Decision Outcome

Chosen option: "Extend the existing helper stdin/stdout protocol and enumerate interfaces in the compiled Bun helper".

While the helper is running, the desktop app sends a JSON-line list-addresses control request on the helper's stdin and receives a JSON-line response on stdout containing usable interface addresses (`address`, `family`, `interfaceName`) and any available default-route interface metadata. The helper enumerates interfaces using Node/Bun-compatible `os.networkInterfaces()` APIs and reads Linux route information from `/proc/net` without spawning an external binary. Stdout remains reserved for protocol messages and stderr for diagnostics; the existing stdin-EOF shutdown watchdog continues to work while control lines are parsed.

The GJS network layer keeps validation, filtering, IPv4-first ordering, interface/default-route ranking where available, IPv6 URL formatting, and hostname-resolution fallback. It requests addresses after helper readiness and refreshes when the portal-aware `Gio.NetworkMonitor` (or the Network Monitor portal when needed) reports a change. No system NetworkManager D-Bus permission is added. Tests cover helper enumeration/protocol behavior, GJS ranking/selection, and helper shutdown/EOF handling.

### Consequences

- Good, because the Flatpak no longer depends on the host `ip` binary and needs no extra D-Bus or filesystem permission for local address discovery.
- Good, because interface enumeration runs in the helper process that already exists for the server session and can be tested with Bun tests.
- Good, because filtering, ordering, and URL selection remain in the existing GJS network module with deterministic unit coverage.
- Bad, because the helper gains a bidirectional JSON-line control protocol alongside readiness/error output, adding parsing and lifecycle complexity.
- Bad, because route ranking relies on Linux `/proc`/`os.networkInterfaces()` details rather than `ip -j` output and may be less precise on unusual or multi-homed network setups; hostname fallback and additional ranking can be revisited if needed.
