## Why

The shipped `v0.1.0` Flatpak has two user-visible regressions: the window can present the Flatpak document-portal path instead of the selected folder's host path, and enabling a `.local` alias collides with the host's existing mDNS reverse record because the D-Bus migration dropped the no-reverse publish behavior of the previous `avahi-publish-address -R` implementation. Both prevent normal use of features advertised in the first release and require a focused `v0.1.1` patch release.

## What Changes

- Resolve selected document-portal folders to the correct host-visible path from the document-portal host-path xattr without duplicating the document basename, keep the portal path out of the normal folder label while resolution is pending, and fall back to showing the selected path unchanged when the xattr is unavailable.
- Publish the mDNS alias without creating a reverse PTR record, matching the previous CLI `-R` behavior so an existing host `.local` record (such as `fedora.local`) does not cause a false alias collision, while preserving withdrawal on stop, disable, alias change, and quit.
- Prepare the minimal `v0.1.1` release metadata and validation so the two fixes can be shipped without dependency upgrades or `v0.2.0` feature work.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `server-session`: Selecting a portal folder displays the host-visible path from the host-path xattr during normal resolution, resolves nested folders directly, and falls back to the selected path unchanged without breaking portal-based file access.
- `flatpak-distribution`: Portal-selected folders display the exact host-visible path from the document-portal host-path xattr instead of the document-portal path when available, and release metadata/validation describes the tagged patch release consistently.
- `network-alias`: Alias advertising coexists with the host's existing `.local` name and reverse mDNS records and remains withdrawn when the server stops or the alias is disabled or changed.

## Impact

- Desktop app folder selection, portal path resolution, and folder label rendering in `src/folder-path.js` and `src/window.js`, plus their GJS tests.
- Avahi D-Bus publishing in `src/alias.js` and its GJS tests.
- `v0.1.1` version metadata, Flatpak smoke-test expectation, release documentation, and validation.
- Explicitly out of scope: dependency upgrades (including the open `@gjsify/*` bots) and larger `v0.2.0` changes.
