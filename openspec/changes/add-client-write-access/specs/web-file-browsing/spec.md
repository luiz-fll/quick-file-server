## MODIFIED Requirements

### Requirement: Existing content is read-only for clients

By default clients SHALL NOT modify, rename, move, or delete existing entries: no such controls or endpoints are exposed and unsupported HTTP methods are rejected. This is conditional on the host write-access setting; only when the host enables it MAY the server allow the rename/delete actions defined by `web-file-management`, with confinement, root protection, and no-overwrite rules still enforced. Write access defaults to disabled.

#### Scenario: Delete request is rejected

- **GIVEN** write access is disabled (the default) and the shared folder contains `photo.jpg`
- **WHEN** a client sends an HTTP `DELETE` request for `photo.jpg`
- **THEN** the server rejects the request with an error status and `photo.jpg` remains unchanged

#### Scenario: No destructive controls in the browser interface

- **GIVEN** write access is disabled and a client views a directory in the browser interface
- **WHEN** the page is rendered
- **THEN** it offers no controls to delete, rename, move, or edit existing entries

#### Scenario: The action API rejects mutations while write access is disabled

- **GIVEN** write access is disabled and the shared folder contains `photo.jpg`
- **WHEN** a client calls a rename or delete action endpoint
- **THEN** the server responds with HTTP `403`, performs no filesystem change, and leaves `photo.jpg` intact

#### Scenario: Enabling write access unlocks only the defined management actions

- **GIVEN** the host has enabled client write access
- **WHEN** a client uses the supported rename or delete actions
- **THEN** those actions are processed according to the `web-file-management` capability, while unsupported methods such as HTTP `DELETE`, `PUT`, or `PATCH` remain rejected
