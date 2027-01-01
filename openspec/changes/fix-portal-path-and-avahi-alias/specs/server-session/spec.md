## MODIFIED Requirements

### Requirement: Choose the shared folder

The application SHALL let the host user select an existing local directory through a native folder chooser, and that directory SHALL become the root of the HTTP file server. The server MUST NOT serve any location outside the selected directory. For sandbox document-portal paths, the application SHALL use the portal path for file operations and display the folder's host-visible path in the window, never showing the portal path as the normal folder label.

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

#### Scenario: Nested portal suffix maps to the host subfolder
- **GIVEN** the host folder `/home/user/Shared` is exposed through `/run/user/1000/doc/doc123/Shared` and the application receives `/run/user/1000/doc/doc123/Shared/Reports`
- **WHEN** the application resolves the selected path
- **THEN** the displayed host path is `/home/user/Shared/Reports` without a repeated folder name

#### Scenario: Portal path cannot be resolved to a host path
- **GIVEN** the document portal does not return a host path for a selected folder
- **WHEN** the user selects it
- **THEN** the window shows a clear host-path-unavailable error rather than the portal path as the normal folder label, and the helper continues using only the portal-provided path
