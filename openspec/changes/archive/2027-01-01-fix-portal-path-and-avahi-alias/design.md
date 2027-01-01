## Context

`v0.1.0` is already published as a Flatpak. The release introduced portal-based folder selection and an Avahi D-Bus alias implementation. Two regressions were reported against that release:

- The folder label can present the Flatpak document-portal path instead of the host-visible folder path. The current window sets the label to the portal path immediately when a folder is selected and only later applies the resolved path. The resolver also reconstructs host paths from `GetHostPaths` plus parsed portal path suffixes, which duplicates the selected folder basename and depends on the portal mount layout (`/run/user/<uid>/doc` vs `/run/flatpak/doc`).
- Enabling an alias such as `quickfiles.local` fails with `org.freedesktop.Avahi.CollisionError: Local name collision`. The previous CLI implementation passed `-R` (`AVAHI_PUBLISH_NO_REVERSE`), but the D-Bus migration publishes with flags `0`. Avahi then tries to create a reverse PTR record for the host's primary address, which collides with the host's existing `.local` record (for example `fedora.local`), even when `quickfiles.local` itself is unused.

ADR-0006 (Flatpak with portal folder access) and ADR-0007 (Avahi system D-Bus alias) remain accepted and in force. These fixes correct implementation behavior within those decisions; no architectural decision is superseded.

## Goals / Non-Goals

**Goals:**

- Show the host-visible folder path from the host-path xattr, hide the selected path while resolution is pending, and show the selected path unchanged when the attribute is unavailable.
- Resolve nested portal paths to the corresponding host subfolder without duplicating the document basename.
- Publish aliases in coexistence with the host's existing `.local` name and reverse record, while keeping withdrawal on stop, disable, alias change, and quit.
- Keep file operations on the portal path and keep IP/QR fallback behavior unchanged.
- Prepare only the minimal `v0.1.1` version/release metadata needed to ship the fixes.

**Non-Goals:**

- Dependency upgrades, including the open `@gjsify/*` dependency-bot changes (deferred to `v0.2.0`).
- Any larger `v0.2.0` feature or architecture work.
- Replacing the Avahi D-Bus or document-portal approach.
- Adding broad Flatpak filesystem permissions.

## Decisions

### Resolve document-portal folders from the host-path xattr

The document portal exposes the host path of every mounted file or folder as the read-only extended attribute `user.document-portal.host-path`, available through GIO as `xattr::document-portal.host-path`. Querying that attribute on the selected path returns the complete host-visible path directly, including nested subfolders, without parsing document IDs, mount locations, entry names, or relative suffixes.

The attribute is available in xdg-desktop-portal 1.19 for document roots and 1.20+ for nested entries; 1.20 shipped in 2025 and is present in current distributions such as Debian stable. On portals that do not expose the attribute, the resolver returns the selected path unchanged with no special display handling.

### Keep the selected path out of the window label while resolution is pending

The window tracks the selected path for operations but does not display it while the xattr query is pending. While pending, the label shows a neutral resolving message with a matching tooltip. On success, the label and tooltip show the host path from the xattr; if the attribute is unavailable, the selected path is displayed unchanged. The selected path stays internal for validation and helper `--root`.

### Publish the Avahi address with `AVAHI_PUBLISH_NO_REVERSE`

Set the Avahi `AddAddress` publish flags to `AVAHI_PUBLISH_NO_REVERSE` (`16`) instead of `0`, matching the previous CLI `-R` behavior. This prevents a reverse PTR record attempt for the host's primary address from colliding with an already advertised host name. Existing `Reset`/`Free` withdrawal, cancellation, and generation guards remain in place and will be covered by tests that assert the no-reverse flag and the stop/disable/change/quit withdrawal paths. Alternative considered: use the Avahi CLI as before. Rejected by ADR-0007 and by the Flatpak runtime not including the CLI. Alternative considered: pick a different alias automatically on collision. Rejected because it would hide real name conflicts and change the meaning of the user's chosen alias.

### Minimal `v0.1.1` release preparation

Bump the package and AppStream release version to `0.1.1`, update the Flatpak smoke-test expected version, keep the existing release workflow/version validation, and document the patch release. The release is tagged only with explicit user permission after validation. No dependency or manifest restructuring is included.

## Risks / Trade-offs

- [Older document portals may not expose the host-path xattr] -> Fall back to displaying the selected path unchanged, unit-test missing and failed xattr queries, and verify access against a real portal entry in the installed Flatpak during manual validation.
- [Host-path resolution can be delayed or fail] -> Do not display the selected path while the xattr query is pending; fall back to the selected path unchanged when the attribute is unavailable and continue operating on it.
- [Local mDNS caches can briefly retain a withdrawn name] -> Verify Avahi withdrawal through EntryGroup state/resolution after cache expiry, and keep existing stop/change/quit tests; document normal cache behavior.
- [Other real hosts or devices can genuinely own the requested alias] -> Preserve collision reporting and IP/QR fallback; only remove the self-collision caused by the host's reverse record.
- [Hardcoded version references in release docs can drift] -> Limit updates to current release metadata/instructions and keep historical `v0.1.0` verification records intact.

## Migration Plan

Ship the fixes in a new signed `v0.1.1` Flatpak release. No persisted user settings or data migration is required. Users replace the installed `v0.1.0` bundle with `v0.1.1`; rollback is reverting to the previous bundle if needed.

## Open Questions

- None. Release signing and tag creation remain subject to explicit user approval during implementation.
