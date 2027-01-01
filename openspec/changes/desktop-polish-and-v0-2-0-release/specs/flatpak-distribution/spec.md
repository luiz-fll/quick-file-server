## MODIFIED Requirements

### Requirement: Use one consistent application identity and release version

The application SHALL use `io.github.luiz_fll.QuickFileServer` as its application ID across the Flatpak manifest, installed Flatpak metadata, desktop entry, AppStream metainfo, and desktop application bootstrap. Each tagged release build SHALL report the version from its release tag consistently in package metadata, Flatpak build metadata, and AppStream metadata.

#### Scenario: Application identity matches installed metadata

- **GIVEN** the application is installed from the Flatpak bundle
- **WHEN** the Flatpak metadata, desktop entry, and AppStream metadata are inspected
- **THEN** all three use `io.github.luiz_fll.QuickFileServer` and the desktop application launches under the same ID

#### Scenario: Release version is consistent

- **GIVEN** a release build tagged `v0.2.0`
- **WHEN** package metadata, Flatpak build metadata, and AppStream metadata are inspected
- **THEN** each reports version `0.2.0`

### Requirement: Publish a versioned and verifiable Flatpak release

The release workflow SHALL build, test, and package the Flatpak for the pushed `vX.Y.Z` tag, sign the `.flatpak` artifact with the project release key, publish the signature and SHA-256 checksum alongside the bundle on GitHub Releases, and fail without publishing when tests fail, the version metadata does not match the tag, or the signing key is unavailable.

#### Scenario: Release tag produces signed artifact

- **GIVEN** the repository is at a commit tagged `v0.2.0` with the release signing key configured
- **WHEN** the release workflow runs
- **THEN** it validates the code and specs, builds the `.flatpak` bundle, signs it, and uploads the bundle, signature, and checksum to the GitHub Release

#### Scenario: Release fails closed

- **GIVEN** the version metadata does not match the tag or the release signing key is missing
- **WHEN** the release workflow runs
- **THEN** it fails and publishes no release artifact

## ADDED Requirements

### Requirement: Disclose the project's experimental and educational nature

The AppStream metainfo description SHALL include a clear disclaimer that the project was heavily vibe-coded and is primarily a pet project for learning agentic coding workflows with OpenCode, while retaining the functional feature description. The `0.2.0` release entry SHALL summarize the web overhaul, optional write access, and desktop polish.

#### Scenario: Metainfo carries the disclaimer and release notes

- **GIVEN** the `0.2.0` metainfo release metadata
- **WHEN** its description and releases are inspected
- **THEN** the description contains the vibe-coded/learning disclaimer and the `0.2.0` release entry describes the major user-facing changes
