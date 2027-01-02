import { describe, expect, test } from 'bun:test';
import {
  buildSelectionArchiveUrl,
  clearSelection,
  createSelectionState,
  getSelectedPaths,
  getSelectionCount,
  handleClick,
  isSelected,
  resetSelectionForNavigation,
  selectRange,
  toggleSelection,
} from '../../helper/web/src/selection.ts';

const createTestPaths = (): readonly string[] => [
  'a.txt',
  'b.txt',
  'c.txt',
  'Documents/',
  'Photos/',
];

describe('createSelectionState', () => {
  test('creates empty selection state', () => {
    const state = createSelectionState();
    expect(state.selectedPaths.size).toBe(0);
    expect(state.anchorPath).toBeNull();
  });
});

describe('isSelected', () => {
  test('returns false for empty state', () => {
    const state = createSelectionState();
    expect(isSelected(state, 'a.txt')).toBe(false);
  });

  test('returns true for selected path', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    expect(isSelected(state, 'a.txt')).toBe(true);
  });

  test('returns false for non-selected path', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    expect(isSelected(state, 'b.txt')).toBe(false);
  });
});

describe('getSelectedPaths', () => {
  test('returns empty array for empty state', () => {
    const state = createSelectionState();
    expect(getSelectedPaths(state)).toEqual([]);
  });

  test('returns sorted selected paths', () => {
    const state = createSelectionState();
    state.selectedPaths.add('c.txt');
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });
});

describe('getSelectionCount', () => {
  test('returns 0 for empty state', () => {
    const state = createSelectionState();
    expect(getSelectionCount(state)).toBe(0);
  });

  test('returns correct count', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    expect(getSelectionCount(state)).toBe(2);
  });
});

describe('clearSelection', () => {
  test('clears all selections and anchor', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    clearSelection(state);

    expect(state.selectedPaths.size).toBe(0);
    expect(state.anchorPath).toBeNull();
  });
});

describe('toggleSelection', () => {
  test('adds path when modifierKey is true and path not selected', () => {
    const state = createSelectionState();
    toggleSelection(state, 'a.txt', true);
    expect(state.selectedPaths.has('a.txt')).toBe(true);
    expect(state.anchorPath).toBe('a.txt');
  });

  test('removes path when modifierKey is true and path already selected', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    toggleSelection(state, 'a.txt', true);

    expect(state.selectedPaths.has('a.txt')).toBe(false);
    expect(state.selectedPaths.has('b.txt')).toBe(true);
    // Anchor should move to remaining selection
    expect(state.anchorPath).toBe('b.txt');
  });

  test('clears anchor when last item removed with modifierKey', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.anchorPath = 'a.txt';

    toggleSelection(state, 'a.txt', true);

    expect(state.selectedPaths.size).toBe(0);
    expect(state.anchorPath).toBeNull();
  });

  test('single selection mode (modifierKey false) clears others and selects only target', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    toggleSelection(state, 'c.txt', false);

    expect(state.selectedPaths.size).toBe(1);
    expect(state.selectedPaths.has('c.txt')).toBe(true);
    expect(state.anchorPath).toBe('c.txt');
  });

  test('single selection mode with already selected item keeps only that item', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    toggleSelection(state, 'a.txt', false);

    expect(state.selectedPaths.size).toBe(1);
    expect(state.selectedPaths.has('a.txt')).toBe(true);
    expect(state.anchorPath).toBe('a.txt');
  });
});

describe('selectRange', () => {
  const allPaths = createTestPaths();

  test('selects range from anchor to target inclusive', () => {
    const state = createSelectionState();
    state.anchorPath = 'a.txt';
    state.selectedPaths.add('a.txt');

    selectRange(state, 'c.txt', allPaths);

    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(state.anchorPath).toBe('a.txt'); // Anchor preserved
  });

  test('selects range in reverse order (target before anchor)', () => {
    const state = createSelectionState();
    state.anchorPath = 'c.txt';
    state.selectedPaths.add('c.txt');

    selectRange(state, 'a.txt', allPaths);

    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(state.anchorPath).toBe('c.txt'); // Anchor preserved
  });

  test('selects range including directories', () => {
    const state = createSelectionState();
    state.anchorPath = 'b.txt';
    state.selectedPaths.add('b.txt');

    selectRange(state, 'Photos/', allPaths);

    // getSelectedPaths returns sorted paths
    expect(getSelectedPaths(state)).toEqual(['Documents/', 'Photos/', 'b.txt', 'c.txt']);
  });

  test('falls back to single selection when anchor not in allPaths', () => {
    const state = createSelectionState();
    state.anchorPath = 'missing.txt';
    state.selectedPaths.add('missing.txt');

    selectRange(state, 'c.txt', allPaths);

    expect(getSelectedPaths(state)).toEqual(['c.txt']);
    expect(state.anchorPath).toBe('c.txt');
  });

  test('falls back to single selection when target not in allPaths', () => {
    const state = createSelectionState();
    state.anchorPath = 'a.txt';
    state.selectedPaths.add('a.txt');

    selectRange(state, 'missing.txt', allPaths);

    expect(getSelectedPaths(state)).toEqual(['missing.txt']);
    expect(state.anchorPath).toBe('missing.txt');
  });

  test('falls back to single selection when no anchor', () => {
    const state = createSelectionState();
    state.anchorPath = null;

    selectRange(state, 'c.txt', allPaths);

    expect(getSelectedPaths(state)).toEqual(['c.txt']);
    // TypeScript narrows anchorPath to null after assignment, but selectRange updates it
    expect(state.anchorPath as string | null).toBe('c.txt');
  });
});

describe('handleClick', () => {
  const allPaths = createTestPaths();

  test('plain click selects only that item', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.anchorPath = 'a.txt';

    handleClick(state, 'b.txt', allPaths, { ctrlKey: false, metaKey: false, shiftKey: false });

    expect(getSelectedPaths(state)).toEqual(['b.txt']);
    expect(state.anchorPath).toBe('b.txt');
  });

  test('Ctrl+click toggles selection', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.anchorPath = 'a.txt';

    handleClick(state, 'b.txt', allPaths, { ctrlKey: true, metaKey: false, shiftKey: false });

    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt']);
    expect(state.anchorPath).toBe('a.txt');
  });

  test('Ctrl+click removes already selected item', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    handleClick(state, 'a.txt', allPaths, { ctrlKey: true, metaKey: false, shiftKey: false });

    expect(getSelectedPaths(state)).toEqual(['b.txt']);
    expect(state.anchorPath).toBe('b.txt');
  });

  test('Meta+click (Mac) toggles selection', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.anchorPath = 'a.txt';

    handleClick(state, 'b.txt', allPaths, { ctrlKey: false, metaKey: true, shiftKey: false });

    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt']);
  });

  test('Shift+click selects range from anchor', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.anchorPath = 'a.txt';

    handleClick(state, 'c.txt', allPaths, { ctrlKey: false, metaKey: false, shiftKey: true });

    expect(getSelectedPaths(state)).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(state.anchorPath).toBe('a.txt');
  });

  test('Shift+click with no anchor falls back to single selection', () => {
    const state = createSelectionState();
    // Explicitly set anchor to null (createSelectionState already does this, but being explicit)
    state.anchorPath = null;

    handleClick(state, 'c.txt', allPaths, { ctrlKey: false, metaKey: false, shiftKey: true });

    expect(getSelectedPaths(state)).toEqual(['c.txt']);
    // TypeScript narrows anchorPath to null after assignment, but handleClick updates it
    expect(state.anchorPath as string | null).toBe('c.txt');
  });

  test('Shift+click preserves anchor', () => {
    const state = createSelectionState();
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'b.txt';

    handleClick(state, 'Photos/', allPaths, { ctrlKey: false, metaKey: false, shiftKey: true });

    // getSelectedPaths returns sorted paths
    expect(getSelectedPaths(state)).toEqual(['Documents/', 'Photos/', 'b.txt', 'c.txt']);
    expect(state.anchorPath).toBe('b.txt');
  });
});

describe('resetSelectionForNavigation', () => {
  test('clears all selections and anchor', () => {
    const state = createSelectionState();
    state.selectedPaths.add('a.txt');
    state.selectedPaths.add('b.txt');
    state.anchorPath = 'a.txt';

    resetSelectionForNavigation(state);

    expect(getSelectionCount(state)).toBe(0);
    expect(state.anchorPath).toBeNull();
  });
});

describe('buildSelectionArchiveUrl', () => {
  test('returns empty string for empty selection', () => {
    expect(buildSelectionArchiveUrl('/', [])).toBe('');
  });

  test('builds URL with dir and entries for single file', () => {
    const url = buildSelectionArchiveUrl('/', ['a.txt']);
    expect(url).toBe('/_api/zip?dir=%2F&entry=a.txt');
  });

  test('builds URL with dir and entries for multiple files', () => {
    const url = buildSelectionArchiveUrl('/', ['a.txt', 'b.txt', 'Photos/']);
    expect(url).toBe('/_api/zip?dir=%2F&entry=a.txt&entry=b.txt&entry=Photos%2F');
  });

  test('builds URL with subdirectory as base', () => {
    const url = buildSelectionArchiveUrl('/Documents/', ['report.pdf']);
    expect(url).toBe('/_api/zip?dir=%2FDocuments%2F&entry=report.pdf');
  });

  test('properly encodes special characters in paths', () => {
    const url = buildSelectionArchiveUrl('/My Files/', ['file with spaces.txt', 'café.pdf']);
    // URLSearchParams encodes spaces as + in query strings
    expect(url).toBe('/_api/zip?dir=%2FMy+Files%2F&entry=file+with+spaces.txt&entry=caf%C3%A9.pdf');
  });
});
