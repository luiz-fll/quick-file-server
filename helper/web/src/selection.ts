/**
 * Pure selection logic for the web file browser.
 * No DOM, no environment dependencies - pure TypeScript functions.
 */

export interface SelectionState {
  selectedPaths: Set<string>;
  anchorPath: string | null;
}

/**
 * Creates an initial empty selection state.
 */
export function createSelectionState(): SelectionState {
  return {
    selectedPaths: new Set(),
    anchorPath: null,
  };
}

/**
 * Checks if a path is currently selected.
 */
export function isSelected(state: SelectionState, path: string): boolean {
  return state.selectedPaths.has(path);
}

/**
 * Gets all currently selected paths as a sorted array.
 */
export function getSelectedPaths(state: SelectionState): readonly string[] {
  return Array.from(state.selectedPaths).sort();
}

/**
 * Gets the count of selected items.
 */
export function getSelectionCount(state: SelectionState): number {
  return state.selectedPaths.size;
}

/**
 * Clears all selections and the anchor.
 */
export function clearSelection(state: SelectionState): void {
  state.selectedPaths.clear();
  state.anchorPath = null;
}

/**
 * Toggles the selection of a single path.
 * If modifierKey is true, toggles without clearing other selections.
 * If modifierKey is false, clears other selections first (single selection mode).
 */
export function toggleSelection(state: SelectionState, path: string, modifierKey: boolean): void {
  if (modifierKey) {
    if (state.selectedPaths.has(path)) {
      state.selectedPaths.delete(path);
      // If we're removing the anchor, clear it
      if (state.anchorPath === path) {
        state.anchorPath =
          state.selectedPaths.size > 0 ? (state.selectedPaths.values().next().value ?? null) : null;
      }
    } else {
      state.selectedPaths.add(path);
      // Set anchor to the newly added path if no anchor exists
      if (state.anchorPath === null) {
        state.anchorPath = path;
      }
    }
  } else {
    // Single selection mode - clear others and select only this one
    state.selectedPaths.clear();
    state.selectedPaths.add(path);
    state.anchorPath = path;
  }
}

/**
 * Selects a range of paths from the anchor to the target path (inclusive).
 * Used for Shift+click range selection.
 * The `allPaths` array must be the complete ordered list of paths in the current view.
 */
export function selectRange(
  state: SelectionState,
  targetPath: string,
  allPaths: readonly string[],
): void {
  if (state.anchorPath === null) {
    // No anchor - treat as single selection
    state.selectedPaths.clear();
    state.selectedPaths.add(targetPath);
    state.anchorPath = targetPath;
    return;
  }

  const anchorIndex = allPaths.indexOf(state.anchorPath);
  const targetIndex = allPaths.indexOf(targetPath);

  if (anchorIndex === -1 || targetIndex === -1) {
    // Anchor or target not in current view - treat as single selection
    state.selectedPaths.clear();
    state.selectedPaths.add(targetPath);
    state.anchorPath = targetPath;
    return;
  }

  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);

  // Clear current selection and select the range
  state.selectedPaths.clear();
  for (let i = start; i <= end; i++) {
    const path = allPaths[i];
    if (path !== undefined) {
      state.selectedPaths.add(path);
    }
  }
  // Keep the original anchor
}

/**
 * Handles a click on an entry, implementing the standard selection behavior:
 * - Plain click: single selection (clears others, sets anchor)
 * - Ctrl/Cmd+click: toggle selection (adds/removes, preserves anchor if possible)
 * - Shift+click: range selection from anchor to target
 */
export function handleClick(
  state: SelectionState,
  path: string,
  allPaths: readonly string[],
  event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
): void {
  const modifierKey = event.ctrlKey || event.metaKey;

  if (event.shiftKey && state.anchorPath !== null) {
    selectRange(state, path, allPaths);
  } else if (modifierKey) {
    toggleSelection(state, path, true);
  } else {
    toggleSelection(state, path, false);
  }
}

/**
 * Resets the selection state for navigation (e.g., when changing directories).
 * Clears all selections and the anchor.
 */
export function resetSelectionForNavigation(state: SelectionState): void {
  clearSelection(state);
}

/**
 * Builds the ZIP archive URL for the current selection.
 * Pure function - no side effects.
 */
export function buildSelectionArchiveUrl(
  baseDir: string,
  selectedPaths: readonly string[],
): string {
  if (selectedPaths.length === 0) {
    return '';
  }

  const params = new URLSearchParams({ dir: baseDir });
  for (const entry of selectedPaths) {
    params.append('entry', entry);
  }
  return `/_api/zip?${params.toString()}`;
}
