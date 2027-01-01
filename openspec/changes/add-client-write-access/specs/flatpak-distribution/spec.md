## MODIFIED Requirements

### Requirement: Request only minimal sandbox permissions

The Flatpak manifest SHALL request host network access, the display and GPU access needed by the GTK application, access to the Avahi system service, and access to the PolicyKit system service used by the write-access authentication gate, and MUST NOT request host filesystem access such as `--filesystem=home`, `--filesystem=/mnt`, or `--filesystem=host`. Shared-folder access SHALL come only from the user's selection through the file chooser portal.

#### Scenario: Manifest grants no broad filesystem access

- **GIVEN** the Flatpak manifest and built bundle metadata
- **WHEN** their finish arguments and permissions are inspected
- **THEN** they include `--share=network`, `--system-talk-name=org.freedesktop.Avahi`, and `--system-talk-name=org.freedesktop.PolicyKit1`, and contain no home, `/mnt`, or host filesystem permission

#### Scenario: Unselected host paths remain hidden

- **GIVEN** the application is running without user overrides
- **WHEN** it attempts to access a host folder that the user did not select through the portal
- **THEN** the sandbox denies access
