# web-file-upload Specification

## Purpose

Lets clients upload one or more files into the directory they are viewing while auto-renaming name conflicts and ensuring existing entries remain untouched and partial uploads are cleaned up.

## Requirements

### Requirement: Upload files into the viewed directory

The browser interface SHALL let a client select and upload one or more files into the viewed directory without client-side installation. Successful uploads SHALL appear in the listing and be downloadable. Uploads, auto-renaming, temporary files, and cleanup SHALL also work for folders selected through the Flatpak portal.

#### Scenario: Upload a single file
- **GIVEN** a client is viewing an empty directory
- **WHEN** the client selects `report.pdf` and uploads it
- **THEN** `report.pdf` appears in the listing and its downloaded bytes match the uploaded bytes

#### Scenario: Upload multiple files at once
- **GIVEN** a client is viewing the shared root
- **WHEN** the client selects `a.txt` and `b.txt` and uploads them together
- **THEN** both files appear in the root listing with their uploaded contents

#### Scenario: Upload into a subfolder
- **GIVEN** a client is viewing the `Documents/` subfolder
- **WHEN** the client uploads `notes.txt`
- **THEN** `notes.txt` appears in `Documents/` and not in the shared root

#### Scenario: Upload into a Flatpak-selected folder
- **GIVEN** the application runs from the Flatpak bundle and the shared folder was selected through the file chooser portal
- **WHEN** a client uploads a conflicting file name into that folder
- **THEN** the upload is saved under the first available auto-renamed name in the host folder, the original file remains unchanged, and no temporary file remains

### Requirement: Automatically rename conflicting upload names

When an uploaded file's name already exists in the target directory, the server MUST NOT overwrite, modify, or delete the existing entry. Instead, it SHALL save the upload under the first available name of the form `<stem> (<n>)<extension>` (for example `report (1).pdf`), starting at `n = 1`, treating directories as conflicts too. Names without an extension SHALL use `<name> (<n>)`. The server SHALL report the final saved name to the client.

#### Scenario: First name conflict
- **GIVEN** the target directory contains `report.pdf` with known content
- **WHEN** a client uploads a different file named `report.pdf`
- **THEN** `report (1).pdf` is created with the new content, the original `report.pdf` keeps its content, and the client is told the saved name is `report (1).pdf`

#### Scenario: Multiple successive conflicts
- **GIVEN** the target directory already contains `report.pdf` and `report (1).pdf`
- **WHEN** a client uploads a new file named `report.pdf`
- **THEN** `report (2).pdf` is created and existing files remain unchanged

#### Scenario: Conflict with a name lacking an extension
- **GIVEN** the target directory contains a file named `notes`
- **WHEN** a client uploads a new file named `notes`
- **THEN** the upload is saved as `notes (1)`

#### Scenario: Conflict with an existing directory
- **GIVEN** the target directory contains a subfolder named `photos`
- **WHEN** a client uploads a file named `photos`
- **THEN** the upload is saved as `photos (1)` and the `photos` directory is unchanged

#### Scenario: Concurrent uploads with the same name
- **GIVEN** two clients upload different files named `data.csv` to the same directory at the same time
- **WHEN** both uploads complete
- **THEN** both files exist under distinct auto-renamed names and neither overwrote the other

### Requirement: Uploads only create new files safely

The server MUST write uploads only inside the directory targeted by the client's current location and MUST create each file without overwriting an existing path. Client-supplied filenames SHALL be reduced to their base name; empty names and names equal to `.` or `..` MUST be rejected. The server MUST NOT offer any upload operation that replaces, modifies, moves, or deletes existing entries.

#### Scenario: Filename containing path components is confined
- **GIVEN** a client uploads a file whose supplied name is `../../etc/cron.d/evil`
- **WHEN** the server processes the upload
- **THEN** nothing is written outside the viewed directory, and the file is handled only under a safe base name inside that directory

#### Scenario: Path-like upload names are rejected
- **GIVEN** a client sends an upload whose filename is `.` or `..` or empty
- **WHEN** the server processes the upload
- **THEN** the server rejects the upload with an error response and creates no file

### Requirement: Interrupted or failed uploads leave no partial entries

If an upload is interrupted before completion or fails while writing (for example due to permissions or disk space), the server MUST remove any temporary or partial data it created and MUST report the failure to the client without affecting existing entries.

#### Scenario: Client disconnects mid-upload
- **GIVEN** a client begins uploading a large file
- **WHEN** the connection is closed before the upload completes
- **THEN** the target directory contains no partial file or temporary upload artifact from that request

#### Scenario: Write failure reported and cleaned up
- **GIVEN** the target directory cannot be written to
- **WHEN** a client uploads a file there
- **THEN** the server responds with an error, the client shows a failure message, and no file or temporary artifact is left behind
