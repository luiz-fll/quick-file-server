## MODIFIED Requirements

### Requirement: Display a QR code for the server access URL

When the server is running, the application SHALL display a scannable QR code that encodes a valid client access URL for the server. When the server is stopped, the QR code SHALL be hidden or replaced by a non-scannable placeholder. In the installed Flatpak, QR generation SHALL use dependencies provided by the runtime or bundle and MUST NOT depend on host typelibs.

#### Scenario: QR code contains the access URL
- **GIVEN** the server is running at `http://192.168.1.20:8080/`
- **WHEN** the application shows the QR code
- **THEN** decoding the QR code yields the exact access URL shown by the application

#### Scenario: Phone scans the QR code
- **GIVEN** the server is running and a phone with a camera is connected to the same local network
- **WHEN** the user scans the QR code shown by the application
- **THEN** the phone browser opens the server root page without the user typing the address

#### Scenario: Server stopped
- **GIVEN** the server is not running
- **WHEN** the user views the application window
- **THEN** no scannable QR code for the server is shown

#### Scenario: QR code works in the installed Flatpak
- **GIVEN** the application is installed from the Flatpak bundle
- **WHEN** the server starts on a local-network address
- **THEN** the QR code is generated from the packaged runtime dependencies and decodes to the displayed access URL
