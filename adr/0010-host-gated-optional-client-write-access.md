# ADR-0010: Optional host-gated client write access for rename and delete

## Status

accepted, supersedes ADR-0003 (read-only clause)

## Date

2027-01-01

## Supersedes

The absolute "clients can never modify or delete existing content" clause of ADR-0003. ADR-0003's canonical path confinement, hidden-entry policy, and conflict-safe upload decisions remain in force.

## Context and Problem Statement

ADR-0003 deliberately made existing content read-only because the LAN service has no client authentication. Real use revealed the missing cleanup/correction workflow: clients can upload but cannot rename a mistake or delete an unwanted file. The host still wants the safe default and wants enabling destructive LAN operations to require the host user's password, analogous to administrative confirmation in a file manager. The helper runs as an unprivileged user process inside a Flatpak document-portal sandbox, and the Flatpak cannot register a custom polkit action on the host.

## Considered Options

- Keep existing content permanently read-only and require deletion on the host (status quo)
- Add unauthenticated rename/delete endpoints always on
- Add optional write mode, default off, enabled only after polkit administrator authentication, enforced server-side, with hardened mutation endpoints (chosen)
- Add per-client accounts/tokens for write access
- Build a privileged root file broker for system folders and writes

## Decision Outcome

Chosen option: "Optional host-gated write mode, default off, with server-side enforcement and request hardening."

The desktop owns a write-access toggle. Turning it on calls the system polkit `CheckAuthorization` for the built-in `org.freedesktop.policykit.exec` action with user interaction; denial or an unavailable authorizer leaves the toggle off (fail closed). The resulting boolean is passed to the helper at start and updated live through the stdin `configure` channel. The helper independently rejects rename/delete actions with `403` when the flag is off, so browser visibility is not the security boundary. Rename and delete are JSON `POST` actions under `/_api`, reuse `RootAccess` confinement, protect the shared root, never overwrite on rename, and report per-entry delete results. Mutation requests require JSON plus a custom header and a local/`.local` `Host` to block CSRF and DNS rebinding. Uploads remain available regardless of the toggle; the toggle governs modification and deletion of existing entries. A separate per-file upload size limit is configured by the host and enforced while streaming.

### Consequences

- Good, because the safe read-only default is preserved while trusted-LAN workflows no longer require walking to the host.
- Good, because the host password gate, server-side flag, and request hardening keep the new destructive surface deliberate and testable.
- Good, because confinement, no-overwrite rename, and upload cleanup rules are reused rather than replaced.
- Bad, because once write mode is on, every device on the LAN can rename/delete without a client credential; the host password gates only enabling the mode.
- Bad, because direct polkit authorization from the Flatpak is not guaranteed and must be verified on the installed bundle; the generic action also has generic wording until a host-installed custom policy exists.
- Bad, because recursive delete is irreversible without a recycle bin or undo.
- Follow-up: verify the polkit path in the Flatpak spike; if it fails, add a host broker or native policy; revisit client authentication and loopback-only configuration if the threat model widens.
