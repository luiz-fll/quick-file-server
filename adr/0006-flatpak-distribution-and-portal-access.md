# ADR-0006: Distribute as a Flatpak with GNOME runtime and portal-based folder access

## Status

accepted

## Date

2026-12-26

## Context and Problem Statement

The first `v0.1.0` release needs an installable desktop distribution rather than requiring a GNOME host to have GJS, GnomeQR typelibs, `iproute2`, and Avahi CLI tools from the source checkout. A Flatpak sandbox hides host files by default, including secondary drives under `/mnt`, and the application ID `com.github.quickfileserver.QuickFileServer` does not match the repository's GitHub ownership. The application must preserve its file-sharing, QR, local-network URL, and mDNS alias behavior without requesting broad host filesystem access.

## Considered Options

- Flatpak bundle with `org.gnome.Platform//51`, minimal sandbox permissions, XDG portal folder selection, and GitHub Releases delivery (chosen)
- Native distro packages (Fedora/RPM, Debian/DEB) or source-only installation
- AppImage or another self-contained bundle
- Flatpak with broad `--filesystem=home` or `--filesystem=/mnt` permissions
- Flathub submission immediately as the only distribution channel

## Decision Outcome

Chosen option: "Flatpak bundle with `org.gnome.Platform//51`, minimal sandbox permissions, XDG portal folder selection, and GitHub Releases delivery".

The application ID is standardized to `io.github.luiz_fll.QuickFileServer` across the desktop app, Flatpak manifest/bundle, desktop entry, and AppStream metadata. Release builds package the compiled trimmed helper (`bun build --compile --trim` with pinned Bun 1.5.0), the built browser UI, and the GJS app under `/app/share/quick-file-server/` with a launcher in `/app/bin`, built by CI and published as a signed/checksummed `.flatpak` artifact on GitHub Releases. The manifest stays Flathub-ready for later submission.

The sandbox grants only `--share=network`, display/GPU access (`--socket=wayland`, `--socket=fallback-x11`, `--share=ipc`, `--device=dri`), and `--system-talk-name=org.freedesktop.Avahi`; it does not grant home, `/mnt`, or host filesystem access. Folder selection stays on `Gtk.FileDialog` through the XDG FileChooser/document portal. The helper operates only on the portal-provided path; the desktop app resolves the host-visible path for display through the document-portal `user.document-portal.host-path` extended attribute and never reopens the host path directly. QR generation relies on runtime 51's GnomeQR typelibs (or a pinned bundled module if verification shows they are absent), not host typelibs.

### Consequences

- Good, because users install one bundle without host GJS, Bun, `ip`, or Avahi CLI dependencies and the app shares the GNOME runtime with other Flatpaks.
- Good, because sandbox permissions are minimal and user-selected folders—including `/mnt` secondary drives—are accessible without broad filesystem grants.
- Good, because the app ID and desktop/AppStream metadata are consistent before the first release and the manifest is structured for a later Flathub submission.
- Bad, because Flatpak/OSTree packaging, manifest maintenance, runtime version tracking, and release signing in CI add build/release complexity.
- Bad, because the trimmed Bun helper remains large (~89 MiB installed, ~43 MiB compressed) even though the runtime is shared; reducing the helper requires a future architectural change.
- Bad, because portal folder behavior depends on `xdg-desktop-portal` and FUSE semantics; write/temp-file/rename support on portal mounts must be verified on real desktops.
- Bad, because hosting outside Flathub means release discovery, updates, and repository metadata are manual until Flathub submission is pursued later.
