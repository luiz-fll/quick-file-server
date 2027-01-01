/**
 * Mutable runtime configuration shared by the stdin protocol and the HTTP API.
 *
 * `displayRoot` is an opaque, host-visible display label supplied by the desktop
 * shell. The helper MUST NOT stat, resolve, or validate it: inside the Flatpak
 * mount namespace the host path may not exist at the same location. It is
 * returned verbatim by `GET /_api/config` and must never be confused with the
 * confined `--root` (which may be a document-portal path).
 *
 * The snapshot/patch split is structured so later changes can add settings such
 * as `writeEnabled` and `maxUploadBytes` without changing the holder shape.
 */
export interface RuntimeConfigSnapshot {
  displayRoot: string | null;
}

export interface RuntimeConfigPatch {
  displayRoot?: string | null;
}

export interface RuntimeConfig {
  getSnapshot(): RuntimeConfigSnapshot;
  configure(patch: RuntimeConfigPatch): RuntimeConfigSnapshot;
}

export function createRuntimeConfig(
  initial: RuntimeConfigSnapshot = { displayRoot: null },
): RuntimeConfig {
  const state: RuntimeConfigSnapshot = { displayRoot: initial.displayRoot };
  const snapshot = (): RuntimeConfigSnapshot => ({ ...state });

  return {
    getSnapshot: snapshot,
    configure(patch) {
      // `undefined` means "field omitted" and leaves the current value;
      // an explicit `null` clears it.
      if (patch.displayRoot !== undefined) {
        state.displayRoot = patch.displayRoot;
      }
      return snapshot();
    },
  };
}
