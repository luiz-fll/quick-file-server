## ADDED Requirements

### Requirement: Access upload controls from the application header

The browser interface SHALL place the primary upload control in the persistent header for every directory; activating it opens a multi-file picker uploading into the viewed directory using existing behavior. It SHALL show progress and result feedback, disable during upload, and stay usable without overflow on phone widths. It replaces the bottom upload card without changing naming, auto-rename, safety, or cleanup rules.

#### Scenario: Upload from the header into the viewed directory

- **GIVEN** a client is viewing the `Documents/` directory
- **WHEN** the user activates the header upload control, chooses `notes.txt`, and confirms the upload
- **THEN** `notes.txt` is saved in `Documents/` and appears in that directory's listing

#### Scenario: Upload multiple files from the header

- **GIVEN** a client is viewing the shared root
- **WHEN** the user selects `a.txt` and `b.txt` through the header upload control
- **THEN** both files are uploaded to the root using the existing multi-file upload behavior

#### Scenario: Header upload shows progress and prevents duplicate submission

- **GIVEN** an upload is in progress
- **WHEN** the upload is running
- **THEN** the header control is disabled and the interface shows an uploading state, and after completion it shows the existing success or failure summary

#### Scenario: Header upload is usable on a narrow screen

- **GIVEN** the browser viewport is phone-sized
- **WHEN** the header renders
- **THEN** the upload control remains visible and operable without horizontal scrolling or overlapping the title and path controls
