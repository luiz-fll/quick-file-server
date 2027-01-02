import { afterEach, describe, expect, test } from 'bun:test';
import {
  watch as fsWatch,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  type DirectoryEvent,
  DirectoryWatcherRegistry,
  type WatchFactory,
} from '../../helper/src/events.ts';

const tempDirs: string[] = [];
const registries: DirectoryWatcherRegistry[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRegistry(options: ConstructorParameters<typeof DirectoryWatcherRegistry>[0] = {}) {
  const registry = new DirectoryWatcherRegistry(options);
  registries.push(registry);
  return registry;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`Condition not met within ${timeoutMs} ms`);
    }
    await Bun.sleep(20);
  }
}

afterEach(() => {
  while (registries.length > 0) {
    registries.pop()?.closeAll();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('DirectoryWatcherRegistry', () => {
  test('notifies subscribers about created, removed, and renamed files with debounce', async () => {
    const dir = makeTempDir('quick-file-server-events-');
    const registry = makeRegistry({ debounceMs: 40 });
    const events: DirectoryEvent[] = [];
    const subscription = registry.subscribe(dir, (event) => events.push(event));

    expect(registry.watchedDirectoryCount).toBe(1);
    expect(registry.subscriberCount(dir)).toBe(1);

    writeFileSync(path.join(dir, 'created.txt'), 'hello');
    await waitUntil(() => events.length === 1);
    expect(events[0]).toEqual({ type: 'change' });
    await Bun.sleep(120);
    expect(events.length).toBe(1);

    renameSync(path.join(dir, 'created.txt'), path.join(dir, 'renamed.txt'));
    await waitUntil(() => events.length === 2);
    expect(events[1]).toEqual({ type: 'change' });

    unlinkSync(path.join(dir, 'renamed.txt'));
    await waitUntil(() => events.length === 3);
    expect(events[2]).toEqual({ type: 'change' });

    // A burst of operations inside the debounce window produces one notification.
    writeFileSync(path.join(dir, 'burst-1.txt'), '1');
    renameSync(path.join(dir, 'burst-1.txt'), path.join(dir, 'burst-2.txt'));
    writeFileSync(path.join(dir, 'burst-3.txt'), '3');
    await waitUntil(() => events.length === 4);
    await Bun.sleep(120);
    expect(events.length).toBe(4);

    subscription.close();
    expect(registry.watchedDirectoryCount).toBe(0);
    expect(registry.subscriberCount()).toBe(0);

    writeFileSync(path.join(dir, 'after-close.txt'), 'ignored');
    await Bun.sleep(120);
    expect(events.length).toBe(4);
  });

  test('shares one non-recursive watcher per canonical directory and closes at zero subscribers', async () => {
    const baseDir = makeTempDir('quick-file-server-events-refcount-');
    const dir = path.join(baseDir, 'shared');
    const alias = path.join(baseDir, 'alias');
    mkdirSync(dir);
    symlinkSync('shared', alias);

    const watchCalls: string[] = [];
    const watch: WatchFactory = (watchedPath, listener) => {
      watchCalls.push(watchedPath);
      return fsWatch(watchedPath, { recursive: false }, listener);
    };
    const registry = makeRegistry({ debounceMs: 40, watch });
    const firstEvents: DirectoryEvent[] = [];
    const secondEvents: DirectoryEvent[] = [];

    const first = registry.subscribe(dir, (event) => firstEvents.push(event));
    const second = registry.subscribe(alias, (event) => secondEvents.push(event));

    expect(watchCalls).toEqual([dir]);
    expect(registry.watchedDirectoryCount).toBe(1);
    expect(registry.subscriberCount(dir)).toBe(2);
    expect(registry.subscriberCount(alias)).toBe(2);

    first.close();
    first.close(); // idempotent
    expect(registry.watchedDirectoryCount).toBe(1);
    expect(registry.subscriberCount()).toBe(1);

    writeFileSync(path.join(dir, 'one.txt'), 'one');
    await waitUntil(() => secondEvents.length === 1);
    expect(firstEvents.length).toBe(0);

    second.close();
    expect(registry.watchedDirectoryCount).toBe(0);
    expect(registry.subscriberCount()).toBe(0);
  });

  test('emits unavailable and removes the watcher on a watcher error', async () => {
    const dir = makeTempDir('quick-file-server-events-error-');
    let errorListener: ((error: Error) => void) | undefined;
    let closeCalls = 0;

    const registry = makeRegistry({
      debounceMs: 20,
      watch: () => ({
        close() {
          closeCalls += 1;
        },
        on(_event, listener) {
          errorListener = listener;
        },
      }),
    });

    const events: DirectoryEvent[] = [];
    const subscription = registry.subscribe(dir, (event) => events.push(event));
    expect(registry.watchedDirectoryCount).toBe(1);
    expect(errorListener).toBeDefined();

    errorListener?.(new Error('inotify watch limit reached'));

    expect(events).toEqual([{ type: 'unavailable' }]);
    expect(registry.watchedDirectoryCount).toBe(0);
    expect(closeCalls).toBe(1);

    subscription.close();
    writeFileSync(path.join(dir, 'after-error.txt'), 'ignored');
    await Bun.sleep(80);
    expect(events).toEqual([{ type: 'unavailable' }]);
  });

  test('rejects missing and non-directory targets', () => {
    const baseDir = makeTempDir('quick-file-server-events-invalid-');
    const file = path.join(baseDir, 'file.txt');
    writeFileSync(file, 'not a directory');
    const registry = makeRegistry();

    expect(() => registry.subscribe(path.join(baseDir, 'missing'), () => {})).toThrow();
    expect(() => registry.subscribe(file, () => {})).toThrow();
    expect(registry.watchedDirectoryCount).toBe(0);
  });
});
