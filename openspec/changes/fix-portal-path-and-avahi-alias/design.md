## Context

`v0.1.0` is already published as a Flatpak. The release introduced portal-based folder selection and an Avahi D-Bus alias implementation. Two regressions were reported against that release:

- The folder label can present the Flatpak document-portal path instead of the host-visible folder path. The current window sets the label to the portal path immediately when a folder is selected and only later applies the resolved path. The resolver also appends the full portal-relative suffix to the `GetHostPaths` result even though the document-portal entry for a folder exposes that folder under its own basename (for example `/run/user/1000/doc/<id>/screenshots` resolves to `/home/user/Downloads/screenshots`). Appending the suffix produces `/home/user/Downloads/screenshots/screenshots`.
- Enabling an alias such as `quickfiles.local` fails with `org.freedesktop.Avahi.CollisionError: Local name collision`. The previous CLI implementation passed `-R` (`AVAHI_PUBLISH_NO_REVERSE`), but the D-Bus migration publishes with flags `0`. Avahi then tries to create a reverse PTR record for the host's primary address, which collides with the host's existing `.local` record (for example `fedora.local`), even when `quickfiles.local` itself is unused.

ADR-0006 (Flatpak with portal folder access) and ADR-0007 (Avahi system D-Bus alias) remain accepted and in force. These fixes correct implementation behavior within those decisions; no architectural decision is superseded.

## Goals / Non-Goals

**Goals:**

- Show the correct host-visible folder path and never show the document-portal path as the window's normal folder label, including while resolution is pending.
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

### Resolve document-portal folders by stripping the document entry segment

`GetHostPaths` returns the host path of the document itself. For a folder document, the portal path is `/run/user/<uid>/doc/<id>/<entry>[/<subpath>...]`, where `<entry>` is the document entry name (normally the selected folder's basename) and `<subpath>` is nested content inside the document. Display resolution will:

1. Parse the portal path to obtain the document ID and the relative segments.
2. Resolve the host path for the document ID with `GetHostPaths`.
3. Drop the first relative segment (the document entry name) when present and join only the remaining nested suffix to the host document path. An empty relative path yields the host document path directly.

This works whether the portal entry name matches the host basename or was assigned by the portal, and it avoids duplicating the selected folder's name. Alternative considered: compare the first relative segment to the host basename only. Rejected because the portal can expose a document under a different entry name; dropping the document entry segment expresses the portal layout directly. `joinHostPath` remains responsible for safe suffix joining.

### Keep the portal path out of the window label until a host path exists

The window will track the selected portal path for operations but will not copy it into the displayed folder path while resolution is pending. While pending, the label shows a neutral resolving message with a matching tooltip. On successful resolution, the label and tooltip show the resolved host path. On failure, the label shows a clear host-path-unavailable message, and the tooltip explains the failure; the portal path stays internal and continues to be used for validation and helper `--root`. Alternative considered: show the portal path as an immediate/fallback display. Rejected because it is the reported bug and exposes an implementation detail that is not meaningful to the host user.

### Publish the Avahi address with `AVAHI_PUBLISH_NO_REVERSE`

Set the Avahi `AddAddress` publish flags to `AVAHI_PUBLISH_NO_REVERSE` (`16`) instead of `0`, matching the previous CLI `-R` behavior. This prevents a reverse PTR record attempt for the host's primary address from colliding with an already advertised host name. Existing `Reset`/`Free` withdrawal, cancellation, and generation guards remain in place and will be covered by tests that assert the no-reverse flag and the stop/disable/change/quit withdrawal paths. Alternative considered: use the Avahi CLI as before. Rejected by ADR-0007 and by the Flatpak runtime not including the CLI. Alternative considered: pick a different alias automatically on collision. Rejected because it would hide real name conflicts and change the meaning of the user's chosen alias.

### Minimal `v0.1.1` release preparation

Bump the package and AppStream release version to `0.1.1`, update the Flatpak smoke-test expected version, keep the existing release workflow/version validation, and document the patch release. The release is tagged only with explicit user permission after validation. No dependency or manifest restructuring is included.

## Risks / Trade-offs

- [Document-portal layout could vary across portal implementations] -> Unit-test both the observed `/doc/<id>/<basename>` layout and nested suffixes, and verify against a real portal entry in the installed Flatpak during manual validation.
- [Host-path resolution can fail or be delayed] -> Never use the portal path as the normal label; show a clear resolving/error state while continuing to operate on the portal path.
- [Local mDNS caches can briefly retain a withdrawn name] -> Verify Avahi withdrawal through EntryGroup state/resolution after cache expiry, and keep existing stop/change/quit tests; document normal cache behavior.
- [Other real hosts or devices can genuinely own the requested alias] -> Preserve collision reporting and IP/QR fallback; only remove the self-collision caused by the host's reverse record.
- [Hardcoded version references in release docs can drift] -> Limit updates to current release metadata/instructions and keep historical `v0.1.0` verification records intact.

## Migration Plan

Ship the fixes in a new signed `v0.1.1` Flatpak release. No persisted user settings or data migration is required. Users replace the installed `v0.1.0` bundle with `v0.1.1`; rollback is reverting to the previous bundle if needed.

## Open Questions

- None. Release signing and tag creation remain subject to explicit user approval during implementation.
