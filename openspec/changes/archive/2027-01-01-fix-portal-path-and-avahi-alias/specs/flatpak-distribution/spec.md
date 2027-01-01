## MODIFIED Requirements

### Requirement: Use one consistent application identity and release version

The application SHALL use `io.github.luiz_fll.QuickFileServer` as its application ID across the Flatpak manifest, installed Flatpak metadata, desktop entry, AppStream metainfo, and desktop application bootstrap. Each tagged release build SHALL report the version from its release tag consistently in package metadata, Flatpak build metadata, and AppStream metadata.

#### Scenario: Application identity matches installed metadata
- **GIVEN** the application is installed from the Flatpak bundle
- **WHEN** the Flatpak metadata, desktop entry, and AppStream metadata are inspected
- **THEN** all three use `io.github.luiz_fll.QuickFileServer` and the desktop application launches under the same ID

#### Scenario: Release version is consistent
- **GIVEN** a release build tagged `v0.1.1`
- **WHEN** package metadata, Flatpak build metadata, and AppStream metadata are inspected
- **THEN** each reports version `0.1.1`

### Requirement: Publish a versioned and verifiable Flatpak release

The release workflow SHALL build, test, and package the Flatpak for the pushed `vX.Y.Z` tag, sign the `.flatpak` artifact with the project release key, publish the signature and SHA-256 checksum alongside the bundle on GitHub Releases, and fail without publishing when tests fail, the version metadata does not match the tag, or the signing key is unavailable.

#### Scenario: Release tag produces signed artifact
- **GIVEN** the repository is at a commit tagged `v0.1.1` with the release signing key configured
- **WHEN** the release workflow runs
- **THEN** it validates the code and specs, builds the `.flatpak` bundle, signs it, and uploads the bundle, signature, and checksum to the GitHub Release

#### Scenario: Release fails closed
- **GIVEN** the version metadata does not match the tag or the release signing key is missing
- **WHEN** the release workflow runs
- **THEN** it fails and publishes no release artifact

### Requirement: Portal folder access supports folders outside the home directory

When the user selects a folder through the Flatpak file chooser portal, the application and helper SHALL operate on the portal-provided path and SHALL display the folder's host-visible path from the document-portal host-path extended attribute. The displayed path MUST NOT be the document-portal path or duplicate the selected folder's basename when the attribute is available. Folders on secondary drives such as `/mnt` SHALL work without broad filesystem permissions.

#### Scenario: Secondary-drive folder selected in Flatpak
- **GIVEN** an installed Flatpak and a folder `/mnt/data/Shared` on a secondary drive exposed through a document-portal path ending in `/Shared`
- **WHEN** the user selects that folder in the file chooser and starts the server
- **THEN** the application displays `/mnt/data/Shared` rather than the portal path or `/mnt/data/Shared/Shared`, clients can browse and download its files, and an uploaded file appears in `/mnt/data/Shared` on the host with no leftover temporary files

#### Scenario: Portal path cannot be resolved to a host path
- **GIVEN** the document portal does not expose the host-path extended attribute for a selected folder
- **WHEN** the user selects it
- **THEN** the application displays the selected path unchanged and continues using only the portal-provided path for file operations
