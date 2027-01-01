## ADDED Requirements

### Requirement: Enforce a maximum upload file size

When a per-file upload limit is configured, the server SHALL reject any uploaded file whose size exceeds the limit while its bytes are streamed, respond with HTTP `413`, and remove that file's temporary or partial data. The browser SHALL pre-check each selected file against the advertised limit and prevent obvious oversized uploads with a clear message. When no limit is configured, uploads remain unlimited. Existing conflict auto-rename, safe naming, and cleanup behavior are unchanged.

#### Scenario: Oversized upload is rejected and cleaned up

- **GIVEN** the per-file limit is `10` MiB and the target directory is writable
- **WHEN** a client uploads a `25` MiB file
- **THEN** the server responds with HTTP `413`, no final file is created, and no temporary upload artifact remains

#### Scenario: File within the limit is accepted

- **GIVEN** the per-file limit is `10` MiB
- **WHEN** a client uploads an `8` MiB file
- **THEN** the upload completes and the file appears with its bytes intact

#### Scenario: Limit applies per file in a multiple upload

- **GIVEN** the per-file limit is `10` MiB and a request contains a `2` MiB file and a `20` MiB file
- **WHEN** the server processes the request
- **THEN** the oversized file is rejected with `413` and its partial data is cleaned up

#### Scenario: Default configuration is unlimited

- **GIVEN** the host has not set an upload size limit
- **WHEN** a client uploads a large file
- **THEN** the server applies no size-based rejection

#### Scenario: Browser pre-checks file size

- **GIVEN** the advertised limit is `100` MB and the user selects a `250` MB file
- **WHEN** the upload is attempted from the browser
- **THEN** the interface reports that the file exceeds the limit and does not send it
