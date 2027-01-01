## 1. Start/Stop button state and folder gating

- [ ] 1.1 Add a pure `canStartServer({ state, folderValid })` helper in `src/window.js` (or a small state module) and use it to disable the action button when no valid folder is selected or the server is busy; re-evaluate after folder selection and state transitions.
- [ ] 1.2 Update `_applyState` so the same button uses `suggested-action` + **Start Server** when stopped/error and `destructive-action` + **Stop Server** while running, with **Starting…**/**Stopping…** busy labels and no repeat activation.
- [ ] 1.3 Remove the visible standalone `_statusLabel`/“Stopped” line from the layout while keeping an internal status value (and an accessible live announcement if needed); keep `_errorLabel` for errors.
- [ ] 1.4 Update `tests/gjs/window-validation.test.js` and related tests for disabled-without-folder, enabled-after-selection, label/style transitions, and the removed Stopped text; keep the port-entry activate validation path covered.

## 2. Clickable access URLs

- [ ] 2.1 Render each URL in `_renderUrls` as a selectable `Gtk.Label` with an `<a href>` Markup anchor and connect `activate-link` to open it via `Gtk.UriLauncher` (or the default GTK handler), preserving the existing label lifecycle and primary/secondary styling.
- [ ] 2.2 Verify links target the same `buildAccessUrls` output as the QR/primary selection and update on port/address/alias changes; add/adjust GJS tests for the generated link markup.
- [ ] 2.3 Manually verify a click opens the host default browser while text remains selectable/copyable.

## 3. Alias placeholder

- [ ] 3.1 Change the alias entry placeholder text from `quickfiles` to `Ex: quickfiles`; confirm no test asserts the old placeholder and update any that do.

## 4. Disclaimer in README and AppStream metadata

- [ ] 4.1 Add the agreed short disclaimer blockquote near the top of `README.md`, naming OpenCode with a link and the as-is/trusted-network warning.
- [ ] 4.2 Add the plain-text disclaimer paragraph to the AppStream `<description>` in `packaging/io.github.luiz_fll.QuickFileServer.metainfo.xml` without breaking AppStream formatting.

## 5. Dependency updates

- [ ] 5.1 Reconcile the two open Dependabot Bun branches and update `@gjsify/adwaita-web`, `@gjsify/app-settings`, and `@gjsify/vite-plugin-gjsify` to the current compatible `0.66.x` release and `@fission-ai/openspec` to `2.5.x` (or newer compatible), refreshing `bun.lock` with `bun install`.
- [ ] 5.2 Check grouped GitHub Actions updates and update pinned action SHAs if Dependabot has proposed them; do not merge PRs without explicit permission.
- [ ] 5.3 Rebuild the web UI after the `@gjsify` minor bump and verify icons, web components, and styles still render; pin back or fix any regression.

## 6. `v0.2.0` release metadata

- [ ] 6.1 Bump `version` to `0.2.0` in `package.json`.
- [ ] 6.2 Add a `0.2.0` release entry (date `2027-01-01`) to the metainfo summarizing live updates, open/download and ZIP/multi-select/icons/header upload/host path, optional password-gated write/rename/delete and upload limits, and desktop polish; keep the `0.1.1` and `0.1.0` entries.
- [ ] 6.3 Set `EXPECTED_VERSION="0.2.0"` in `scripts/flatpak-smoke.sh` and update current-release install/build-bundle filenames and release lists in `README.md`, leaving historical `v0.1.0`/`v0.1.1` records intact.
- [ ] 6.4 Grep the repository for stale current-version references and update them without rewriting historical release notes.

## 7. Validation and release readiness

- [ ] 7.1 Run `bun run lint`, `bun run typecheck`, `bun run build`, `bun run test`, and `bun run validate:specs`; fix all failures.
- [ ] 7.2 Run `openspec validate desktop-polish-and-v0-2-0-release --type change --strict`, then `openspec validate --all --strict`.
- [ ] 7.3 Run `./scripts/flatpak-smoke.sh` (or document the environment limitation) to confirm the `0.2.0` metainfo/version and packaged assets.
- [ ] 7.4 Complete a manual desktop checklist: disabled Start without a folder, blue→red transition, no Stopped line, `Ex: quickfiles` placeholder, clickable URLs, and disclaimer rendering.
- [ ] 7.5 After explicit user approval only, prepare the `v0.2.0` tag/release and reconcile/close the Dependabot PRs; do not commit, push, tag, or merge without permission.
