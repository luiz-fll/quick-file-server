# web-file-management Specification Delta

## Purpose

Lets trusted LAN clients rename and delete existing entries only after the host explicitly enables write access, with safe path handling, explicit confirmation in the browser, and request hardening for the mutation API.

## ADDED Requirements

### Requirement: Rename an existing entry

When write access is enabled, the server SHALL accept a rename action that changes the name of one existing file or directory within its current parent directory. The new name MUST be a single safe segment with no path separators, MUST NOT be empty, `.`, `..`, or dot-prefixed, and MUST NOT overwrite an existing entry. The target and destination MUST remain inside the shared root. Rename MUST NOT move entries between directories in this version.

#### Scenario: Rename a file

- **GIVEN** write access is enabled and the viewed directory contains `old.txt`
- **WHEN** a client renames `old.txt` to `new.txt`
- **THEN** `old.txt` no longer exists, `new.txt` exists with the same contents, and the updated listing reflects the new name

#### Scenario: Rename a folder

- **GIVEN** write access is enabled and the shared folder contains `Reports/notes.txt`
- **WHEN** a client renames `Reports` to `Archive`
- **THEN** the folder becomes `Archive/` and `Archive/notes.txt` is preserved

#### Scenario: Rename conflict does not overwrite

- **GIVEN** the directory contains both `a.txt` and `b.txt`
- **WHEN** a client renames `a.txt` to `b.txt`
- **THEN** the server rejects the action with HTTP `409`, both files remain, and their contents are unchanged

#### Scenario: Invalid rename is rejected

- **GIVEN** write access is enabled
- **WHEN** a client supplies an empty name, `.`, `..`, a dot-prefixed name, or a name containing `/` or `\`
- **THEN** the server rejects the action with HTTP `400` and performs no rename

#### Scenario: Rename a missing entry

- **GIVEN** write access is enabled and no entry named `gone.txt` exists
- **WHEN** a client renames `gone.txt` to `x.txt`
- **THEN** the server responds with HTTP `404` and changes nothing

### Requirement: Delete entries

When write access is enabled, the server SHALL delete one or more files or folders identified by their share-relative paths. Folders SHALL be deleted recursively. The server MUST refuse to delete the shared root itself, MUST confine every path to the shared root, and SHALL report the outcome of each requested entry. Deleting a symbolic link MUST remove the link rather than its target.

#### Scenario: Delete a file

- **GIVEN** write access is enabled and the directory contains `junk.txt`
- **WHEN** a client deletes `junk.txt`
- **THEN** the file is removed and subsequent listings omit it

#### Scenario: Delete a folder recursively

- **GIVEN** write access is enabled and `Old/` contains files and subfolders
- **WHEN** a client deletes `Old/`
- **THEN** the `Old/` directory and all of its contents are removed

#### Scenario: Delete multiple entries and report per-entry results

- **GIVEN** write access is enabled and the directory contains `a.txt`, `b.txt`, and `c.txt`
- **WHEN** a client requests deletion of `a.txt`, `b.txt`, and a missing `x.txt`
- **THEN** `a.txt` and `b.txt` are deleted and the response reports the missing `x.txt` as an error without restoring the deleted files

#### Scenario: Refuse to delete the shared root

- **GIVEN** write access is enabled
- **WHEN** a client requests deletion of the root path
- **THEN** the server rejects the request with HTTP `400` and the shared folder and its contents remain

#### Scenario: Delete request escapes the root

- **GIVEN** write access is enabled
- **WHEN** a delete path contains traversal or resolves outside the shared root
- **THEN** the server rejects it with an error and deletes nothing outside the share

### Requirement: Confirm and perform management actions in the browser

The interface SHALL reveal rename/delete controls only when write access is advertised. Rename uses an inline editor with confirm/cancel; delete requires a confirmation naming the target and warning for folders or multiple items; the selection bar offers delete for selected entries. Success refreshes the listing; failure shows the server error without optimistic data loss.

#### Scenario: Inline rename succeeds

- **GIVEN** write access is enabled and a file row shows a rename action
- **WHEN** the user activates rename, changes the name, and confirms
- **THEN** the interface calls the rename action and shows the entry under its new name after the listing refreshes

#### Scenario: Cancel an inline rename

- **GIVEN** a rename editor is open with an unsaved change
- **WHEN** the user cancels or presses Escape
- **THEN** the editor closes and the original name remains unchanged

#### Scenario: Delete requires confirmation

- **GIVEN** write access is enabled
- **WHEN** the user activates delete on a file or folder
- **THEN** a confirmation identifies the item and, for a folder or multiple selection, warns that its contents are removed, and deletion proceeds only after confirmation

#### Scenario: Delete the current selection

- **GIVEN** write access is enabled and several entries are selected
- **WHEN** the user activates delete in the selection bar and confirms
- **THEN** all selected entries are deleted and the selection bar clears

#### Scenario: Management controls are absent in read-only mode

- **GIVEN** the server advertises write access as disabled
- **WHEN** the interface renders rows and the selection bar
- **THEN** it shows no rename or delete controls

### Requirement: Protect mutation endpoints from cross-site requests

Mutation endpoints SHALL accept only JSON `POST` requests carrying a required custom header, return no permissive CORS headers, and reject requests whose `Host` is not loopback, an IP literal, or an advertised `.local`/configured host, mitigating cross-site and DNS-rebinding attacks. Same-origin requests from the bundled UI continue to work.

#### Scenario: Cross-site simple request is rejected

- **GIVEN** a malicious website causes a browser to submit a cross-site form or simple request to a mutation endpoint
- **WHEN** the request lacks the required JSON content type or custom header
- **THEN** the server rejects it and performs no mutation

#### Scenario: Rebound Host is rejected

- **GIVEN** a request reaches the server with a `Host` header naming an unrelated public domain
- **WHEN** it targets a mutation endpoint
- **THEN** the server rejects it without executing the action

#### Scenario: Bundled UI request succeeds

- **GIVEN** the browser UI is served from the same server and write access is enabled
- **WHEN** it sends a JSON mutation request with the required custom header and a matching local `Host`
- **THEN** the server processes the action normally
