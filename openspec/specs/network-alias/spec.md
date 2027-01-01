# network-alias Specification

## Purpose

Lets the host expose the running file server under a human-readable `.local` mDNS alias and advertises it through Avahi, with clear feedback and safe fallback to the IP-based URL when advertising is unavailable or the name is already in use.

## Requirements

### Requirement: Configure a human-readable local alias

The application SHALL let the host user configure an optional human-readable host alias that is published as a `.local` name on the local network (for example `quickfiles.local`). The alias SHALL be validated as a single DNS host label: lowercase letters, digits, and hyphens, 1–63 characters, not starting or ending with a hyphen. Invalid aliases MUST be rejected with clear feedback and MUST NOT be advertised.

#### Scenario: Valid alias accepted
- **GIVEN** the server window is open
- **WHEN** the user enters `quickfiles` and enables the alias
- **THEN** the application treats the alias as `quickfiles.local`

#### Scenario: Invalid alias rejected
- **GIVEN** the server window is open
- **WHEN** the user enters `my_files` or `-server`
- **THEN** the application shows validation feedback and does not advertise that alias

#### Scenario: Alias left empty
- **GIVEN** the user has not configured an alias or has cleared it
- **WHEN** the server is running
- **THEN** no alias is advertised and the application continues to present the IP-based URL

### Requirement: Advertise the alias over mDNS while the server runs

When an alias is configured and the server is running, the application SHALL advertise `<alias>.local` on the local network via mDNS/Avahi only while the server is running and the alias is enabled. Advertising SHALL NOT create a reverse PTR record that conflicts with the host's existing `.local` name. Stopping the server, disabling or changing the alias, or quitting SHALL withdraw the advertisement. In Flatpak, advertising SHALL use host Avahi without the CLI.

#### Scenario: Client resolves the alias
- **GIVEN** the user configured `quickfiles` and the server is running on port `8080`
- **WHEN** a client on the same network opens `http://quickfiles.local:8080/`
- **THEN** the alias resolves to the host and the server responds with the browser file listing

#### Scenario: Alias coexists with an existing host `.local` record
- **GIVEN** the host already advertises an existing `.local` name such as `fedora.local` for its primary address
- **WHEN** the user enables `quickfiles` and starts the server
- **THEN** `quickfiles.local` is advertised and resolves to the host address without a collision, while the existing host name remains advertised

#### Scenario: Stopping the server withdraws the alias
- **GIVEN** `quickfiles.local` is advertised while the server is running
- **WHEN** the user stops the server or disables the alias
- **THEN** the alias is no longer advertised on the network until it is enabled again

#### Scenario: Changing the alias replaces the advertisement
- **GIVEN** `quickfiles.local` is currently advertised
- **WHEN** the user changes the alias to `files` while the server is running
- **THEN** `files.local` is advertised and the previous `quickfiles.local` advertisement is withdrawn

#### Scenario: Alias advertised from the installed Flatpak
- **GIVEN** the application is installed as a Flatpak with Avahi running on the host and no `avahi-publish-address` command available
- **WHEN** the user enables `quickfiles` and starts the server
- **THEN** `quickfiles.local` is advertised through Avahi and resolves to the primary local-network address

### Requirement: Report alias advertising failures without breaking IP access

If the alias cannot be advertised—because Avahi or mDNS is unavailable on the host, the sandbox cannot access the Avahi service, or the requested name is already in use on the network—the application SHALL report the failure clearly to the host user. In that case the IP-based access URL SHALL remain available and usable, and the QR code SHALL fall back to the IP-based URL.

#### Scenario: Alias already in use
- **GIVEN** another device on the local network already advertises `quickfiles.local`
- **WHEN** the user tries to advertise `quickfiles.local`
- **THEN** the application reports the conflict and keeps the IP-based URL available and shown in the QR code

#### Scenario: Avahi unavailable
- **GIVEN** the Avahi daemon is not running on the host
- **WHEN** the user enables an alias and starts the server
- **THEN** the application reports that the alias could not be advertised while the server still starts and serves clients through the IP-based URL

#### Scenario: Avahi service access denied in Flatpak
- **GIVEN** the Flatpak cannot reach the host Avahi service
- **WHEN** the user enables an alias and starts the server
- **THEN** the application reports that Avahi is unavailable, keeps the IP-based URL usable, and shows that URL in the QR code
