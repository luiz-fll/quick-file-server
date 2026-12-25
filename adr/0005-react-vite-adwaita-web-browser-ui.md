# ADR-0005: Browser UI built with React, Vite, and @gjsify/adwaita-web

## Status

accepted

## Date

2026-12-25

## Context and Problem Statement

The browser UI must let clients on desktop and phone browsers browse directories, download files, and upload files with no client installation. It must work offline on local networks with no CDN or external asset dependency, and it should feel visually cohesive with the GNOME desktop app built in GJS/GTK4/libadwaita (ADR-0001). The original OpenSpec design assumed server-rendered HTML/CSS/vanilla JavaScript, but the user selected a React + Vite + `@gjsify/adwaita-web` front end to share Adwaita design language and structure UI state with a component library.

## Considered Options

- Server-rendered HTML, hand-written Adwaita-style CSS, and vanilla JavaScript with no build step
- `@gjsify/adwaita-web` custom elements with vanilla JavaScript and a bundler
- React 19 + Vite + TypeScript with `@gjsify/adwaita-web` (chosen)
- ADWaveCSS with a custom front end
- Other component frameworks

## Decision Outcome

Chosen option: "React 19 + Vite + TypeScript with `@gjsify/adwaita-web`", because it is the user's selected stack, provides Adwaita design tokens/classes/widgets that track libadwaita for visual cohesion with the desktop app, and gives structured state handling for navigation/upload feedback. The app lives in `helper/web/`, uses Vite with base `/_assets/` and `@gjsify/vite-plugin-gjsify`, and builds static assets into `helper/web/dist/`. The helper serves the built SPA shell for valid directory requests and returns directory JSON when `Accept: application/json` is requested; all path validation and confinement stay in the helper. Assets remain local with no CDN, and Vite/React/`@gjsify/adwaita-web` are build-time dependencies only, so the compiled Bun helper remains dependency-free and the target host needs no Node or client installation.

Theme scope for this change follows the browser's `prefers-color-scheme` with the default Adwaita blue accent. Synchronizing the GNOME desktop accent/color scheme through the helper/appearance metadata is deferred to desktop integration.

Because `@gjsify/adwaita-web` elements render in light DOM and some slotted composites move their light-DOM children, React-managed dynamic lists use plain React containers with Adwaita classes/tokens and attribute-only Adwaita elements rather than React-managed slotted children.

### Consequences

- Good, because the browser UI shares the Adwaita design vocabulary and stays visually aligned with the GNOME desktop app.
- Good, because Vite bundles all CSS/JS locally into static files served by the helper, preserving offline/LAN-only operation and zero client installation.
- Good, because React provides clear state handling for directory navigation, upload status, saved-name/conflict feedback, and error messaging.
- Good, because build tooling does not leak into the compiled helper or target runtime.
- Bad, because the browser UI now requires a Vite/React build step and additional build-time dependencies; `bun run check` and CI must run the web build.
- Bad, because the production bundle is roughly 1.5 MB minified (~350 KB gzipped), since importing `@gjsify/adwaita-web` registers its component set and injects its stylesheet; this is accepted for this local-network UI.
- Bad, because the helper's directory responses changed from server-rendered listing HTML to an SPA shell plus JSON negotiation, requiring existing helper tests and documentation to be updated.
- Bad, because `adwaita-web` light-DOM slot mutation can conflict with React reconciliation; dynamic lists must respect the attribute-only/plain-container convention.
