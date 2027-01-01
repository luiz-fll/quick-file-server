# flatpak-distribution Specification

## Purpose

Defines how Quick File Server is packaged, sandboxed, versioned, and released as a Flatpak bundle, including portal-based folder access and consistent application identity.

## Requirements

### Requirement: Install the application as a self-contained Flatpak

The project SHALL build an installable Flatpak bundle using the GNOME Platform runtime that contains the GJS desktop application, the compiled standalone helper, the built browser UI assets, desktop entry, AppStream metadata, and icons. The installed application SHALL launch and provide the complete folder-sharing feature set without host GJS, Bun, `iproute2`, `avahi-publish-address`, or host GnomeQR typelibs.

#### Scenario: Fresh install launches without development tools

- **GIVEN** a host with Flatpak and the declared GNOME runtime installed, but without host Bun, GJS, GnomeQR typelibs, or Avahi CLI tools
- **WHEN** the user installs the `.flatpak` bundle and launches the application
- **THEN** the desktop window opens and the server can start, browse, download, and upload files

#### Scenario: Installed bundle contains the built helper and browser UI

- **GIVEN** the release `.flatpak` bundle
- **WHEN** its installed files are inspected
- **THEN** it contains the compiled helper executable and the built browser UI assets under the application prefix, and the helper runs without Bun installed on the host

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

### Requirement: Request only minimal sandbox permissions

The Flatpak manifest SHALL request host network access, the display and GPU access needed by the GTK application, and access to the Avahi system service, and MUST NOT request host filesystem access such as `--filesystem=home`, `--filesystem=/mnt`, or `--filesystem=host`. Shared-folder access SHALL come only from the user's selection through the file chooser portal.

#### Scenario: Manifest grants no broad filesystem access

- **GIVEN** the Flatpak manifest and built bundle metadata
- **WHEN** their finish arguments and permissions are inspected
- **THEN** they include `--share=network` and `--system-talk-name=org.freedesktop.Avahi`, and contain no home, `/mnt`, or host filesystem permission

#### Scenario: Unselected host paths remain hidden

- **GIVEN** the application is running without user overrides
- **WHEN** it attempts to access a host folder that the user did not select through the portal
- **THEN** the sandbox denies access

### Requirement: Build release artifacts with the trimmed standalone helper

The helper release build SHALL compile `helper/src/index.ts` with `bun build --compile --trim` using the pinned Bun version, and the resulting executable SHALL be the one packaged into the Flatpak bundle. Helper tests SHALL pass against the trimmed executable.

#### Scenario: Trimmed helper passes tests

- **GIVEN** the helper is compiled with `bun build --compile --trim`
- **WHEN** the helper test suite runs with that executable
- **THEN** all helper tests pass

#### Scenario: Flatpak uses the trimmed helper

- **GIVEN** the release Flatpak build
- **WHEN** the packaged helper executable is compared with the trimmed build output
- **THEN** it is the trimmed standalone executable and starts successfully inside the sandbox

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
