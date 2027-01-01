# server-session Specification

## Purpose

Owns the lifecycle of the local HTTP file server: choosing the shared folder, starting and stopping the server, configuring the listening port, and presenting reachable local-network URLs.

## Requirements

### Requirement: Choose the shared folder

The application SHALL let the host user select an existing local directory through a native folder chooser, and that directory SHALL become the root of the HTTP file server. The server MUST NOT serve any location outside the selected directory. When the chooser returns a sandbox document-portal path, the application SHALL continue using that path for file operations and SHALL display the folder's host-visible path to the host user.

#### Scenario: Selected folder becomes the server root
- **GIVEN** the application is open and the user has selected `/home/user/Shared`
- **WHEN** the user starts the server
- **THEN** browsing the server's root URL lists the entries of `/home/user/Shared`

#### Scenario: Server cannot start without an available folder
- **GIVEN** no folder has been selected, or the selected folder no longer exists or is not readable
- **WHEN** the user attempts to start the server
- **THEN** the application keeps the server stopped and displays a clear error message

#### Scenario: Portal-selected folder displays its host path
- **GIVEN** the application runs in a sandbox that exposes a selected folder through a document-portal path
- **WHEN** the user selects `/mnt/data/Shared` through the file chooser
- **THEN** the window displays `/mnt/data/Shared` rather than the portal path while the helper serves that same folder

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
