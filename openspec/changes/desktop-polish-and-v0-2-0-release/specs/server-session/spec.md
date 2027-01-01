## MODIFIED Requirements

### Requirement: Choose the shared folder

Selecting a directory in the native chooser makes it the HTTP server root; the server MUST NOT serve locations outside it. For portal paths the app uses the portal path for operations and shows the host path from the host-path xattr, with a neutral resolving state and the selected path unchanged as fallback. The primary Start control SHALL be disabled until a folder is selected, while validation still blocks starting when a selected folder is missing or unreadable.

#### Scenario: Selected folder becomes the server root
- **GIVEN** the application is open and the user has selected `/home/user/Shared`
- **WHEN** the user starts the server
- **THEN** browsing the server's root URL lists the entries of `/home/user/Shared`

#### Scenario: Start control is disabled until a folder is selected
- **GIVEN** the application is open with no folder chosen
- **WHEN** the action area renders
- **THEN** the Start Server control is disabled, and choosing a readable folder enables it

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

### Requirement: Start and stop the local HTTP server

The application SHALL provide one primary start/stop action, begin stopped, and convey state through that control. Stopped shows a suggested blue Start Server button; running shows a destructive red Stop Server button; transitions show busy labels and ignore repeat activation. The persistent standalone Stopped text is removed, while an accessible live status remains for assistive technology. On stop the server rejects new connections and releases its port.

#### Scenario: Start serving
- **GIVEN** a valid shared folder is selected and the application is stopped
- **WHEN** the user activates Start Server
- **THEN** the application shows the server as running, displays the client access URL, and responds to HTTP requests

#### Scenario: Stop serving
- **GIVEN** the server is running
- **WHEN** the user activates Stop Server
- **THEN** the application shows the server as stopped, connections to the previous address fail, and the port can be bound again

#### Scenario: Button label and style transition with state
- **GIVEN** a valid folder is selected
- **WHEN** the server starts and later stops
- **THEN** the button changes from the suggested-action Start Server style to the destructive-action Stop Server style while running and returns afterward

#### Scenario: Persistent stopped label is removed
- **GIVEN** the application is stopped with a folder selected
- **WHEN** the window renders
- **THEN** no standalone Stopped status line is shown, and the Start Server button remains the visible state control

## ADDED Requirements

### Requirement: Present access URLs as clickable links

Each displayed access URL SHALL be an activatable link that opens the URL in the host's default web browser, while remaining selectable and copyable. The links SHALL use the same current URL set as the URL labels and QR code and update when the port, network address, or active alias changes.

#### Scenario: Open a displayed URL on the host

- **GIVEN** the server is running and an access URL is shown
- **WHEN** the host user activates the URL link
- **THEN** the default browser opens that exact URL

#### Scenario: Multiple URLs are each clickable

- **GIVEN** the host has several usable network addresses
- **WHEN** the URLs render
- **THEN** each URL is its own activatable link and can also be selected or copied

#### Scenario: Links track the active alias and port

- **GIVEN** the server is running with an active `.local` alias
- **WHEN** the alias or port changes and the URL list re-renders
- **THEN** the link targets match the newly displayed primary and alternate URLs
