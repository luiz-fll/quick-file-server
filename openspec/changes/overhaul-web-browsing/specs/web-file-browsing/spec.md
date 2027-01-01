## ADDED Requirements

### Requirement: Keep the displayed directory synchronized automatically

The browser interface SHALL keep the currently displayed directory listing synchronized with host changes without a manual reload, using a server change-notification channel backed by a directory watcher, with polling and visibility/focus refresh as a fallback. Background updates MUST preserve the current path and avoid the full-page loading state, and changes inside subdirectories MUST NOT alter the current listing until navigation.

#### Scenario: An externally added file appears without reloading

- **GIVEN** a client is viewing the `/Photos` directory and the event channel is connected
- **WHEN** another process adds `vacation.jpg` to that directory on the host
- **THEN** the listing adds `vacation.jpg` automatically while staying on `/Photos`

#### Scenario: External removal and rename update the listing

- **GIVEN** a client is viewing a directory containing `old.txt`
- **WHEN** another process deletes `old.txt` or renames it to `new.txt`
- **THEN** the open listing reflects the removal or the new name without a manual reload

#### Scenario: Changes in a subdirectory do not disturb the current listing

- **GIVEN** a client is viewing the shared root which contains the `Documents/` folder
- **WHEN** a file is added inside `Documents/`
- **THEN** the root listing remains unchanged until the client opens `Documents/`

#### Scenario: Polling fallback updates when the event channel is unavailable

- **GIVEN** the event channel cannot connect or filesystem watching is unsupported for the selected folder
- **WHEN** the viewed directory changes on the host
- **THEN** the client still refreshes the listing automatically through its polling or visibility-based fallback

#### Scenario: The viewed directory disappears

- **GIVEN** a client is viewing `Reports/`
- **WHEN** `Reports/` is deleted or renamed on the host
- **THEN** the interface shows a clear message and offers navigation back to the parent or shared root instead of showing a stale or broken listing

### Requirement: Download a folder or multiple entries as a ZIP archive

The server SHALL stream a ZIP archive of one folder or several entries within one directory, preserving relative paths, names, and exact bytes, confined to the shared root and excluding dot-prefixed and root-escaping entries. A single folder archive keeps that folder as its top level and is named `<folder-name>.zip`; a multi-selection archive places selected entries at the root with a fixed selection name. The interface SHALL offer folder-row and selection download actions.

#### Scenario: Download a folder as a ZIP

- **GIVEN** the shared folder contains `Photos/a.jpg` and `Photos/sub/b.txt`
- **WHEN** a client activates the download action on the `Photos` folder
- **THEN** the response is a valid ZIP named `Photos.zip` whose entries are `Photos/a.jpg` and `Photos/sub/b.txt` with bytes identical to the source files

#### Scenario: Download a multi-selection as one ZIP

- **GIVEN** the viewed directory contains `a.txt` and the folder `Photos/`
- **WHEN** the client selects `a.txt` and `Photos/` and activates batch download
- **THEN** the response is a ZIP containing `a.txt` and `Photos/` with its contents at the archive root

#### Scenario: Archives exclude hidden and escaping entries

- **GIVEN** a folder contains `.secret`, a normal file, and a symbolic link pointing outside the shared root
- **WHEN** that folder is downloaded as a ZIP
- **THEN** the ZIP contains the normal file but not `.secret` or the escaping link target

#### Scenario: Missing or traversal archive targets are rejected

- **GIVEN** an archive request names a missing entry or a parent-directory traversal
- **WHEN** the server handles the request
- **THEN** it responds with the corresponding `404` or `400`/`403` error and streams no archive of outside content

#### Scenario: Folder download does not require write access

- **GIVEN** the server runs with client write access disabled
- **WHEN** a client downloads a folder as a ZIP
- **THEN** the archive is served successfully because archiving is a read operation

### Requirement: Select multiple entries for batch actions

The browser interface SHALL support selecting multiple entries through per-row controls, modifier-assisted clicks, and touch-friendly selection independent of hover, show a count with batch-download and clear actions, and clear selection on navigation. Batch download uses the ZIP behavior, and selection controls MUST NOT intercept ordinary row activation.

#### Scenario: Select several entries and download them together

- **GIVEN** a directory lists `a.txt`, `b.txt`, and `c.txt`
- **WHEN** the user selects `a.txt` and `c.txt` and activates batch download
- **THEN** the client requests an archive containing exactly those two entries and the selection bar shows the count `2`

#### Scenario: Clear the current selection

- **GIVEN** several entries are selected
- **WHEN** the user activates the clear action
- **THEN** all selection controls become unselected and the batch actions become unavailable

#### Scenario: Selection is cleared on navigation

- **GIVEN** entries are selected in the current directory
- **WHEN** the user opens a subfolder or uses breadcrumb navigation
- **THEN** the new directory renders with no entries selected

#### Scenario: Selection works without hover

- **GIVEN** a touch-sized viewport with no pointer hover
- **WHEN** the user uses the row selection control or touch selection affordance
- **THEN** the entry becomes selected and the selection bar appears without requiring a mouse hover

### Requirement: Represent entry types with Adwaita icons

The browser interface SHALL show a folder icon for directories and distinct Adwaita/Nautilus-style file-type icons by MIME type and extension, including image, audio, video, PDF/document, archive, text/code, and generic categories. Icons MUST be bundled static assets served by the helper with no host-theme, CDN, or runtime network dependency; every entry MUST resolve to a valid icon with a generic fallback, and upstream license and attribution MUST be retained.

#### Scenario: Known file categories show distinct icons

- **GIVEN** a directory contains a folder, `photo.jpg`, `clip.mp4`, `song.mp3`, `doc.pdf`, `archive.zip`, and `script.sh`
- **WHEN** the listing renders
- **THEN** each category displays its corresponding distinct Adwaita-style icon rather than the same generic document icon

#### Scenario: Unknown file type uses a generic icon

- **GIVEN** a file has an extension and MIME type with no specific icon
- **WHEN** the listing renders
- **THEN** it displays the generic file icon without a broken-image placeholder

#### Scenario: Icons are bundled and served locally

- **GIVEN** the browser UI has been built and the helper serves its assets
- **WHEN** the page requests an entry icon
- **THEN** the icon is served from the helper's own asset namespace and no external host is contacted

### Requirement: Show the host folder path in the browser interface

The browser interface SHALL show the host-visible absolute path of the shared folder to every client alongside navigation breadcrumbs, from a public configuration endpoint using the desktop-supplied display path. It MUST NOT expose the document-portal path or the helper internal root; when no display path exists it shows a neutral label, and late updates apply without restart.

#### Scenario: Any client sees the host path

- **GIVEN** the desktop resolved the shared folder's host path as `/mnt/data/Shared`
- **WHEN** any local-network client opens the browser interface
- **THEN** the path area displays `/mnt/data/Shared` while the breadcrumbs still navigate within the share

#### Scenario: Portal and internal paths are never exposed

- **GIVEN** the helper's root is a document-portal path such as `/run/user/1000/doc/doc123/Shared`
- **WHEN** a client reads the configuration endpoint or the rendered path area
- **THEN** neither contains the portal path or the helper's internal root, only the explicitly supplied host display path

#### Scenario: A late-resolved host path updates the interface

- **GIVEN** the server started before host-path resolution finished and the configuration initially had no display path
- **WHEN** the desktop supplies the resolved host path to the running helper
- **THEN** connected or refreshed clients display that host path without a server restart

#### Scenario: Unavailable host path shows a neutral label

- **GIVEN** the desktop has no host-visible path to supply for the selected folder
- **WHEN** the browser interface renders its path area
- **THEN** it shows a neutral label such as the shared folder name and never a `/run/user/.../doc/...` or `/run/flatpak/doc/...` path

### Requirement: Expose public browser session configuration

The server SHALL serve a public read-only JSON configuration endpoint in the reserved API namespace returning non-sensitive display settings, including the host display path. It MUST NOT expose the internal root, portal path, credentials, or other absolute paths, and SHALL send cache-control headers that prevent storing the configuration.

#### Scenario: Fetch the public configuration

- **GIVEN** the server is running with a host display path
- **WHEN** a client requests the configuration endpoint with an `Accept: application/json` header
- **THEN** it receives HTTP `200` JSON containing the host display path and no internal root or portal path

#### Scenario: Configuration is not cached

- **GIVEN** a client fetches the configuration
- **WHEN** the response headers are inspected
- **THEN** they include a `Cache-Control` value that prevents storing the configuration

## MODIFIED Requirements

### Requirement: Download files through the browser

The server SHALL serve files preserving exact bytes and the original name. Normal navigation opens renderable types inline with a correct `Content-Type` and `X-Content-Type-Options: nosniff`; the download directive (`?download=1`) forces a `Content-Disposition: attachment`. Active content (at minimum HTML, SVG, and scripting types) and non-renderable types MUST be downloaded rather than rendered as same-origin documents. Special-character names remain correct.

#### Scenario: Download a file

- **GIVEN** the shared folder contains `photo.jpg` with known bytes
- **WHEN** a client activates the item's download control, which requests the file with the download directive
- **THEN** the response contains the exact file bytes with a `Content-Disposition` attachment header using `photo.jpg`

#### Scenario: Open a renderable file inline

- **GIVEN** the shared folder contains `photo.jpg`, `clip.mp4`, `song.mp3`, `doc.pdf`, and `notes.txt`
- **WHEN** a client opens one of those files without the download directive
- **THEN** the server responds with HTTP `200`, a matching non-attachment `Content-Type`, the exact bytes, and `X-Content-Type-Options: nosniff`, allowing the browser to render it

#### Scenario: Active or non-renderable content is downloaded

- **GIVEN** the shared folder contains `page.html`, `graphic.svg`, `script.js`, and `mystery.xyz`
- **WHEN** a client opens any of those files without the download directive
- **THEN** the server responds with a `Content-Disposition` attachment or an equivalent non-rendering response so active content is not executed as a same-origin document and unknown content is not rendered inline

#### Scenario: Download a file with special characters in its name

- **GIVEN** the shared folder contains a file named `relatório final 2026.pdf`
- **WHEN** a client activates its download control
- **THEN** the server returns the file contents with the same name

#### Scenario: Request a missing file or directory

- **GIVEN** no entry named `missing.txt` exists in the viewed directory
- **WHEN** a client requests `missing.txt`
- **THEN** the server responds with HTTP `404`
