## Why

The desktop window still has rough edges that predate the web overhaul: the Start action is clickable with no folder selected and only fails after activation, the Start/Stop control does not visually communicate the running state, a redundant persistent "Stopped" line remains, the alias placeholder is just the bare example, and the access URLs are selectable text rather than links the host can open. The `v0.2.0` release also needs its disclaimer, dependency updates, and consistent version metadata. This change bundles the remaining desktop polish with release preparation; the write toggle and size-limit controls themselves are specified in `add-client-write-access`.

## What Changes

- Disable the primary Start action until a usable shared folder is selected, while retaining validation for a selected folder that later becomes invalid.
- Make the single primary action transition from a blue suggested **Start Server** button to a red destructive **Stop Server** button while running, with busy labels during starting/stopping.
- Remove the persistent visible "Stopped" status text; running state is conveyed by the button, the access-URL/QR region, and error feedback, while an accessible live status is retained for assistive technology.
- Change the alias entry placeholder from `quickfiles` to `Ex: quickfiles`.
- Render each access URL as a clickable link that opens in the host's default browser while remaining selectable/copyable and synchronized with port, address, and alias changes.
- Add the requested "heavily vibe-coded / learning agentic coding with OpenCode" disclaimer to the README and the AppStream metainfo description.
- Update the Dependabot dependency set (reconciling the overlapping open `@gjsify/*` and OpenSpec branches to the current compatible releases), run the full checks, and update lockfile.
- Prepare the `v0.2.0` release metadata consistently across `package.json`, AppStream metainfo, the Flatpak smoke-test expected version, and README install/release references, with `0.2.0` release notes describing the web overhaul, optional write access, and desktop polish.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `server-session`: The start control is disabled without a selected folder, the Start/Stop button carries the running-state label and destructive styling transition, redundant stopped status text is removed, and displayed access URLs are directly openable links.
- `flatpak-distribution`: Release/version requirements move from `0.1.1` to `0.2.0`, and AppStream metadata carries the project disclaimer and `0.2.0` release entry.

## Impact

- `src/window.js` control construction and `_applyState`/sensitivity logic, plus `tests/gjs/window-validation.test.js` and related GJS tests.
- `packaging/io.github.luiz_fll.QuickFileServer.metainfo.xml` (disclaimer and `0.2.0` release), `package.json`/`bun.lock`, `scripts/flatpak-smoke.sh` (`EXPECTED_VERSION`), and `README.md`.
- Dependency updates for `@gjsify/adwaita-web`, `@gjsify/app-settings`, `@gjsify/vite-plugin-gjsify`, `@fission-ai/openspec`, and any grouped GitHub Actions updates; the `@gjsify` minor bump requires rebuilding the web UI and checking icon/component rendering.
- No helper API or spec behavior beyond the desktop presentation and release metadata changes.
- Tagging, publishing, and merging Dependabot PRs remain subject to explicit user permission; this change prepares the tree and validation only.
