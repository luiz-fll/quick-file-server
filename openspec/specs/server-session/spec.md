# server-session Specification

## Purpose

Owns the lifecycle of the local HTTP file server: choosing the shared folder, starting and stopping the server, configuring the listening port, and presenting reachable local-network URLs.

## Requirements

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

### Requirement: Start and stop the local HTTP server

The application SHALL provide controls to start and stop the HTTP server, SHALL begin in a stopped state, and SHALL show whether the server is currently running. On stop, the server MUST reject new connections and release its listening port.

#### Scenario: Start serving
- **GIVEN** a valid shared folder is selected and the application is stopped
- **WHEN** the user activates "Start"
- **THEN** the application shows the server as running, displays the client access URL, and responds to HTTP requests

#### Scenario: Stop serving
- **GIVEN** the server is running
- **WHEN** the user activates "Stop"
- **THEN** the application shows the server as stopped, connections to the previous address fail, and the port can be bound again

### Requirement: Configurable listening port

The application SHALL listen on a configurable TCP port, defaulting to `8080`. Ports outside the valid range `1`–`65535` MUST be rejected with feedback. When the requested port is already in use or cannot be bound, the server MUST fail to start, remain stopped, and report the error.

#### Scenario: Start on a custom port
- **GIVEN** the user has set the port to `9000`
- **WHEN** the server starts successfully
- **THEN** the displayed access URL uses port `9000` and the server accepts requests on that port

#### Scenario: Invalid port rejected
- **GIVEN** the user enters `0` or `70000` as the port
- **WHEN** the user attempts to start the server
- **THEN** the application rejects the value with a clear message and does not start the server

#### Scenario: Port already in use
- **GIVEN** another process is listening on TCP port `8080`
- **WHEN** the user starts the server on port `8080`
- **THEN** the application reports that the port could not be bound and keeps the server stopped

### Requirement: Local-network access and displayed addresses

While running, the server SHALL accept connections from other devices on the local network and SHALL display at least one non-loopback URL that clients on that network can open. When the host has multiple usable network addresses, the application SHALL make each reachable URL available. In a sandboxed Flatpak, address discovery SHALL use sandbox-accessible network APIs and MUST NOT depend on host-only command-line utilities such as `ip`.

#### Scenario: Another device reaches the server
- **GIVEN** the server is running on port `8080` and the host's local-network address is `192.168.1.20`
- **WHEN** a client on the same network opens `http://192.168.1.20:8080/`
- **THEN** the server responds with the browser file listing

#### Scenario: Advertised address is reachable from the network
- **GIVEN** the server is running on a host connected to a local network
- **WHEN** the application displays the access URL
- **THEN** the URL uses a non-loopback local-network address and the configured port rather than an address only reachable on the host itself

#### Scenario: Addresses discovered inside the Flatpak sandbox
- **GIVEN** the application is running from the Flatpak bundle on a host with IPv4 and IPv6 interfaces and without `ip` installed in the runtime
- **WHEN** the server starts
- **THEN** the application displays each usable non-loopback local-network URL with proper IPv6 formatting and prefers the active IPv4 address
