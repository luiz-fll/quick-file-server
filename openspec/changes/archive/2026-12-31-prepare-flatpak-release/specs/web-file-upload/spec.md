## MODIFIED Requirements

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
