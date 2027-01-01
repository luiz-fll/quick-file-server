## MODIFIED Requirements

### Requirement: Choose the shared folder

Selecting a local directory through the native folder chooser SHALL make it the HTTP file server root, and the server MUST NOT serve locations outside it. For sandbox document-portal paths, the application SHALL use the portal path for operations and display the host path from the document-portal host-path extended attribute, showing a neutral resolving state while pending and the selected path unchanged when the attribute is unavailable.

#### Scenario: Selected folder becomes the server root
- **GIVEN** the application is open and the user has selected `/home/user/Shared`
- **WHEN** the user starts the server
- **THEN** browsing the server's root URL lists the entries of `/home/user/Shared`

#### Scenario: Server cannot start without an available folder
- **GIVEN** no folder has been selected, or the selected folder no longer exists or is not readable
- **WHEN** the user attempts to start the server
- **THEN** the application keeps the server stopped and displays a clear error message

#### Scenario: Portal-selected folder displays its host path
- **GIVEN** the application runs in a sandbox that exposes `/mnt/data/Shared` through the document-portal path `/run/user/1000/doc/doc123/Shared`
- **WHEN** the user selects that folder through the file chooser
- **THEN** the window displays `/mnt/data/Shared` rather than the portal path or `/mnt/data/Shared/Shared`, while the helper serves the same folder

#### Scenario: Resolving a portal folder never presents the portal path as the folder label
- **GIVEN** the host-path resolution for a selected portal folder is still pending
- **WHEN** the user selects the folder
- **THEN** the folder label shows a neutral resolving state rather than the `/run/user/<uid>/doc/...` path, and updates to the host-visible path when resolution completes

#### Scenario: Flatpak-native portal layout displays its host path
- **GIVEN** the application runs in a Flatpak that exposes `/home/user/Downloads/screenshots` through `/run/flatpak/doc/doc123/screenshots`
- **WHEN** the user selects that folder
- **THEN** the window displays `/home/user/Downloads/screenshots` rather than the portal path or `/home/user/Downloads/screenshots/screenshots`

#### Scenario: Nested portal suffix maps to the host subfolder
- **GIVEN** the host folder `/home/user/Shared` is exposed through `/run/user/1000/doc/doc123/Shared` and the application receives `/run/user/1000/doc/doc123/Shared/Reports`
- **WHEN** the application resolves the selected path
- **THEN** the displayed host path is `/home/user/Shared/Reports` without a repeated folder name

#### Scenario: Portal host-path attribute is unavailable
- **GIVEN** the document portal does not expose the host-path extended attribute for a selected folder
- **WHEN** the user selects it
- **THEN** the window displays the selected path unchanged and the helper continues using only the portal-provided path
