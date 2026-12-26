# web-file-browsing Specification

## Purpose

Provides a mobile- and desktop-friendly browser interface for navigating the shared folder, downloading files exactly as stored, and protecting existing content and paths outside the shared root from client access.

## Requirements

### Requirement: Browse directories in the shared folder

The server SHALL provide an HTML browser interface that lists the folders and files in the currently viewed directory, lets the user open subfolders, and lets the user navigate back toward the shared root. The root directory MUST NOT offer navigation to a parent directory.

#### Scenario: Root listing
- **GIVEN** the shared folder contains `Documents/` and `photo.jpg`
- **WHEN** a client opens the server root URL
- **THEN** the page lists `Documents/` as a navigable folder and `photo.jpg` as a downloadable file, with no parent-directory link

#### Scenario: Navigate into a subfolder and back
- **GIVEN** the shared folder contains `Documents/notes.txt`
- **WHEN** the client opens `Documents/` and then uses the parent navigation
- **THEN** the first page lists `notes.txt` and the second page returns to the shared root listing

#### Scenario: Empty directory
- **GIVEN** the viewed directory contains no entries
- **WHEN** a client opens that directory
- **THEN** the page indicates that the directory is empty and still offers navigation back

### Requirement: Download files through the browser

The server SHALL serve file contents for download from the browser while preserving the exact file bytes and the original file name. File names containing spaces or non-ASCII characters SHALL be downloadable correctly.

#### Scenario: Download a file
- **GIVEN** the shared folder contains `photo.jpg` with known bytes
- **WHEN** a client requests the file
- **THEN** the response contains the exact file bytes with a `Content-Disposition` attachment header using `photo.jpg`

#### Scenario: Download a file with special characters in its name
- **GIVEN** the shared folder contains a file named `relatório final 2026.pdf`
- **WHEN** a client activates its download link
- **THEN** the server returns the file contents with the same name

#### Scenario: Request a missing file or directory
- **GIVEN** no entry named `missing.txt` exists in the viewed directory
- **WHEN** a client requests `missing.txt`
- **THEN** the server responds with HTTP `404`

### Requirement: Existing content is read-only for clients

The server and browser interface SHALL NOT allow clients to modify, rename, move, or delete existing files or directories. There MUST be no UI controls or endpoints for those operations, and HTTP methods other than those required for browsing, downloading, and uploading new files MUST be rejected.

#### Scenario: Delete request is rejected
- **GIVEN** the shared folder contains `photo.jpg`
- **WHEN** a client sends an HTTP `DELETE` request for `photo.jpg`
- **THEN** the server rejects the request with an error status and `photo.jpg` remains unchanged

#### Scenario: No destructive controls in the browser interface
- **GIVEN** a client views a directory in the browser interface
- **WHEN** the page is rendered
- **THEN** it offers no controls to delete, rename, move, or edit existing entries

### Requirement: Confine requests to the shared folder

The server MUST resolve every requested path inside the shared folder and MUST reject requests that attempt to escape it, including parent-directory segments, encoded traversal sequences, absolute paths, and symbolic links whose targets lie outside the shared folder. Entries whose names begin with `.` SHALL be hidden from listings and MUST NOT be downloadable.

#### Scenario: Parent-directory traversal is blocked
- **GIVEN** the shared folder is `/home/user/Shared` and `/home/user/secret.txt` exists outside it
- **WHEN** a client requests `/../../secret.txt` or its URL-encoded equivalent
- **THEN** the server does not return the outside file and responds with an error status

#### Scenario: Symbolic link escaping the shared folder is blocked
- **GIVEN** `/home/user/Shared/link` is a symbolic link pointing to `/etc/passwd`
- **WHEN** a client requests the link
- **THEN** the server does not return the target content and responds with an error status

#### Scenario: Hidden entries are not exposed
- **GIVEN** the shared folder contains a file named `.env`
- **WHEN** a client lists the directory or requests `.env` directly
- **THEN** the listing omits `.env` and the direct request is rejected with HTTP `404`

### Requirement: Browser interface requires no client installation

The browser interface SHALL be usable in current mobile and desktop web browsers without installing applications, extensions, or plugins, and SHALL adapt its layout for both desktop and phone-sized viewports.

#### Scenario: Access from a mobile browser
- **GIVEN** the server is running on the local network
- **WHEN** a phone browser opens the server URL
- **THEN** the page renders a usable file listing and upload controls without horizontal scrolling or missing functionality
