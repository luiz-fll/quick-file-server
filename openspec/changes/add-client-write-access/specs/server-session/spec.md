## ADDED Requirements

### Requirement: Control client write access with host authentication

The desktop SHALL provide a default-off toggle for client rename/delete access. Enabling it SHALL require administrator authentication via the system polkit dialog; cancel or failure leaves it off with an error, while disabling needs no authentication. The choice is passed at start and can update a running helper over the control channel; the helper defaults to disabled, and the window warns that any LAN client may then rename or delete files.

#### Scenario: Write access is off by default

- **GIVEN** the application and helper are started without changing the toggle
- **WHEN** the server becomes ready
- **THEN** the helper runs with write access disabled and the browser shows no rename or delete controls

#### Scenario: Enabling write access authenticates the host user

- **GIVEN** the server window is open and write access is off
- **WHEN** the user turns the toggle on and completes the administrator password dialog
- **THEN** the toggle stays on, the helper is configured with write access enabled, and the browser reveals management controls

#### Scenario: Cancelling or failing authentication keeps write access off

- **GIVEN** the user turns the toggle on
- **WHEN** the polkit dialog is dismissed or authentication fails
- **THEN** the toggle returns to off, the helper remains read-only, and an explanatory error is shown

#### Scenario: Disabling write access revokes it on a running server

- **GIVEN** write access is enabled while the server runs
- **WHEN** the user turns the toggle off
- **THEN** the helper is reconfigured to reject mutations without restarting the server, and connected browsers stop showing management controls on their next refresh

#### Scenario: An unavailable authorizer fails closed

- **GIVEN** the polkit service or system bus cannot be reached
- **WHEN** the user attempts to enable write access
- **THEN** the application does not enable write access and shows a clear error

### Requirement: Configure a per-file upload size limit

The desktop SHALL let the host choose an upload size limit of unlimited or a positive per-file cap using preset values and a custom value, validate the value as a positive whole size, and pass it to the helper at start. Invalid custom values MUST be rejected with feedback. The limit is applied when the server starts and the control SHALL be locked while the server is running, consistent with the port setting.

#### Scenario: Choose a preset limit and start

- **GIVEN** the user selects a `1 GB` per-file limit
- **WHEN** the server starts
- **THEN** the helper enforces a `1 GB` per-file upload cap and advertises that limit to the browser

#### Scenario: Choose a custom limit

- **GIVEN** the user selects the custom option and enters `500` MB
- **WHEN** the value is applied and the server starts
- **THEN** the helper enforces a `500` MB per-file cap

#### Scenario: Invalid custom size is rejected

- **GIVEN** the custom size field contains `0`, a negative number, or non-numeric text
- **WHEN** the user attempts to apply or start
- **THEN** the application shows validation feedback and does not start with an invalid limit

#### Scenario: Limit defaults to unlimited and is locked while running

- **GIVEN** a fresh window and a running server
- **WHEN** the settings are inspected
- **THEN** the limit is unlimited by default and the limit control cannot be changed until the server is stopped

### Requirement: Advertise write access and upload limit to the browser

The public configuration endpoint SHALL include a boolean write-access flag and the per-file upload limit as a byte count or `null` for unlimited, reflecting the running helper's current settings. These fields MUST NOT expose credentials, the internal root, or portal paths, and the write flag SHALL update after a live toggle without restarting the helper.

#### Scenario: Default configuration advertises read-only and unlimited uploads

- **GIVEN** the server starts with default settings
- **WHEN** a client fetches the configuration
- **THEN** it reports write access disabled and a `null` upload limit

#### Scenario: Enabled write access and a limit are advertised

- **GIVEN** write access is enabled and the limit is `104857600` bytes
- **WHEN** a client fetches the configuration
- **THEN** it reports write access enabled and the same byte limit

#### Scenario: Live toggle changes the advertised flag

- **GIVEN** a client previously fetched a configuration with write access disabled
- **WHEN** the host enables write access and the client refreshes its configuration
- **THEN** the new configuration reports write access enabled without a server restart
