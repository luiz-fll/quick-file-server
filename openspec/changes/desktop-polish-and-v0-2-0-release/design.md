## Context

The desktop window (`src/window.js`) already has a start/stop state machine (`idle`/`starting`/`running`/`stopping`/`error`), a single `_actionButton`, a `_statusLabel`, selectable URL labels, and an alias entry. The v0.1.1 release is complete but its change is now archived. This change finishes small desktop UX inconsistencies and prepares the `v0.2.0` metadata and dependencies; the larger write-toggle and size-limit controls are designed in `add-client-write-access`.

## Goals / Non-Goals

**Goals:**

- Make the primary action's availability and color communicate state without a redundant stopped line.
- Let the host open displayed URLs in its browser directly.
- Apply the requested placeholder and disclaimer wording.
- Update dependencies and all `0.2.0` version/release metadata consistently and verify the tree.

**Non-Goals:**

- The write-access toggle, size-limit control, and their helper/protocol work (separate change).
- New desktop settings persistence, a redesigned window layout, or an About dialog.
- Creating/pushing the `v0.2.0` tag, publishing a release, or merging Dependabot PRs without explicit user approval.

## Decisions

### 1. Compute Start sensitivity from folder validity plus state

Keep `validateSharedFolder` as the authoritative check. Add a small pure helper (for example `canStartServer({ state, folderValid })`) that the window uses in `_applyState` and after folder selection: the action is enabled only when not busy and a folder is selected and currently valid. The port-entry `activate` handler still calls `_startServer`, so the existing validation/error path remains reachable even when the button is disabled. Folder chooser selection re-runs validation and updates sensitivity; a selected folder that later becomes invalid still produces the existing start error.

### 2. One button, two visual states; remove the visible stopped label

The same `_actionButton` swaps style classes and labels in `_applyState`: `suggested-action` + **Start Server** when idle/error, `destructive-action` + **Stop Server** when running, and **Starting…**/**Stopping…** while busy (disabled). Remove the standalone visible `_statusLabel` from the layout. Transient progress is carried by the button label and errors by `_errorLabel`; the URLs/QR section already confirms the running state. Keep an internal status string and, if needed, a non-visual accessible announcement so existing state-transition tests and assistive feedback have a stable hook; update `tests/gjs/window-validation.test.js` assertions that currently expect the `Stopped` status text.

### 3. URLs become links without losing selection/copy

Render each URL as a selectable `Gtk.Label` whose text is a Markdown anchor (`<a href="…">…</a>`) and connect `activate-link` to open the URI through `Gtk.UriLauncher` (falling back to the default GTK handler). This keeps the existing selectable/copyable behavior and the `_urlLabels` lifecycle while making activation open the host browser. Link targets are the same `buildAccessUrls` output already used for the QR/primary selection.

### 4. Placeholder and disclaimer wording

Set the alias entry placeholder to `Ex: quickfiles`. Add a short, honest disclaimer near the top of `README.md` and as a paragraph in the AppStream `<description>`: the project was heavily vibe-coded and is a pet project for learning an agentic coding workflow with OpenCode; it is provided as-is. Add the `0.2.0` `<release>` entry summarizing live updates/open-vs-download/ZIP/multi-select/icons/header upload/host path, optional password-gated write/rename/delete and upload limits, and the desktop polish.

### 5. Dependencies and version metadata

Update the `devDependencies` ranges to the current compatible releases (at planning time `@gjsify/*` `0.66.8` and `@fission-ai/openspec` `2.5.0`; verify with the registry during implementation), run `bun install` to refresh `bun.lock`, and reconcile the two overlapping Dependabot branches rather than merging both. The `@gjsify` minor bump can change bundled web components/CSS, so the web build and a manual UI smoke are required. Bump `version` to `0.2.0` in `package.json`, add the metainfo release, set `EXPECTED_VERSION="0.2.0"` in `scripts/flatpak-smoke.sh`, and update README install/build/release filename references. The Flatpak manifest has no hardcoded version and needs no version edit.

## Risks / Trade-offs

- [Removing the status label breaks GJS tests that assert its text] -> Update those assertions to the button/state hook and keep an internal status value.
- [Selectable labels and link clicks can conflict] -> Use GTK's native link handling on a selectable label and verify click vs drag-selection manually; fall back to a `Gtk.LinkButton` plus copy if needed.
- [The `@gjsify` 0.64→0.66 bump changes icon masks or component markup] -> Run `bun run check`, rebuild the web UI, and manually verify icons, header layout, and the file rows; pin back if a regression cannot be fixed quickly.
- [Version references drift across docs/scripts] -> Grep for `0.1.1` during the release tasks and update current-release references while leaving historical release notes intact.
- [Disclaimer wording could overstate or understate] -> Keep it factual and short; the user reviews the exact text before release.

## Migration Plan

No persisted settings or data exist. The change is presentation, metadata, and dependency updates. Rollback is reverting the commit/reinstalling the previous bundle. The `v0.2.0` tag and GitHub Release are created only after all checks and explicit user approval.

## Open Questions

- Exact disclaimer wording and whether to mention OpenCode by name/link in the metainfo (URLs in metainfo are limited; README can link freely).
- Whether to merge/close the two Dependabot PRs directly or replace them with one reconciled dependency commit; decided at implementation with the user's git-permission rule.
