import { describe, expect, test } from 'bun:test';
import { createRuntimeConfig } from '../../helper/src/runtime-config.ts';

describe('runtime config holder', () => {
  test('defaults displayRoot to null', () => {
    const config = createRuntimeConfig();

    expect(config.getSnapshot()).toEqual({ displayRoot: null });
    expect(config.getSnapshot().displayRoot).toBeNull();
  });

  test('seeds displayRoot from the initial snapshot', () => {
    const config = createRuntimeConfig({ displayRoot: '/mnt/data/Shared' });

    expect(config.getSnapshot().displayRoot).toBe('/mnt/data/Shared');
  });

  test('updates displayRoot through configure and returns the new snapshot', () => {
    const config = createRuntimeConfig();

    const snapshot = config.configure({ displayRoot: '/media/usb/Photos' });

    expect(snapshot).toEqual({ displayRoot: '/media/usb/Photos' });
    expect(config.getSnapshot().displayRoot).toBe('/media/usb/Photos');
  });

  test('keeps the current value when the patch omits displayRoot', () => {
    const config = createRuntimeConfig({ displayRoot: '/host/path' });

    const snapshot = config.configure({});

    expect(snapshot.displayRoot).toBe('/host/path');
    expect(config.getSnapshot().displayRoot).toBe('/host/path');
  });

  test('accepts an explicit null to clear displayRoot', () => {
    const config = createRuntimeConfig({ displayRoot: '/host/path' });

    const snapshot = config.configure({ displayRoot: null });

    expect(snapshot.displayRoot).toBeNull();
    expect(config.getSnapshot().displayRoot).toBeNull();
  });

  test('returns an isolated snapshot that cannot mutate internal state', () => {
    const config = createRuntimeConfig();

    const snapshot = config.getSnapshot();
    snapshot.displayRoot = '/mutated/outside';

    expect(config.getSnapshot().displayRoot).toBeNull();
  });

  test('keeps later configure updates independent from returned snapshots', () => {
    const config = createRuntimeConfig();
    const first = config.configure({ displayRoot: '/first' });
    config.configure({ displayRoot: '/second' });

    expect(first.displayRoot).toBe('/first');
    expect(config.getSnapshot().displayRoot).toBe('/second');
  });
});
