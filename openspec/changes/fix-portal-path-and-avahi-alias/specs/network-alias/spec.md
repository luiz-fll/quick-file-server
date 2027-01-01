## MODIFIED Requirements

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
