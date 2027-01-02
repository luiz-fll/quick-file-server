import { watch as fsWatch, realpathSync, statSync } from 'node:fs';
import { FsAccessError } from './fs-access.ts';

export const DEFAULT_DEBOUNCE_MS = 200;
export const DEFAULT_HEARTBEAT_MS = 25_000;

export type DirectoryEventType = 'change' | 'unavailable';

export interface DirectoryEvent {
  type: DirectoryEventType;
}

export type DirectoryEventListener = (event: DirectoryEvent) => void;

export interface DirectorySubscription {
  close(): void;
}

/** Minimal surface of `node:fs.FSWatcher` needed by the registry. */
export interface WatchHandle {
  close(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export type WatchFactory = (directoryPath: string, listener: () => void) => WatchHandle;

export interface DirectoryWatcherRegistryOptions {
  debounceMs?: number;
  /** Injectable for tests; defaults to a non-recursive `fs.watch`. */
  watch?: WatchFactory;
}

const defaultWatch: WatchFactory = (directoryPath, listener) =>
  fsWatch(directoryPath, { recursive: false }, listener);

interface WatcherEntry {
  canonicalPath: string;
  handle: WatchHandle | undefined;
  listeners: Set<DirectoryEventListener>;
  debounceTimer: ReturnType<typeof setTimeout> | undefined;
  closed: boolean;
}

function mapWatchError(error: unknown): FsAccessError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  if (code === 'EACCES' || code === 'EPERM') {
    return new FsAccessError(403, 'forbidden', 'Access to the watched directory is denied.');
  }
  if (typeof code === 'string' && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code)) {
    return new FsAccessError(404, 'not-found', 'Watched directory not found.');
  }
  return new FsAccessError(500, 'filesystem-error', 'Could not watch the requested directory.');
}

function canonicalizeDirectory(directoryPath: string): string {
  let canonical: string;
  try {
    canonical = realpathSync(directoryPath);
  } catch (error) {
    throw mapWatchError(error);
  }
  try {
    if (!statSync(canonical).isDirectory()) {
      throw new FsAccessError(400, 'not-a-directory', 'Watched path is not a directory.');
    }
  } catch (error) {
    if (error instanceof FsAccessError) {
      throw error;
    }
    throw mapWatchError(error);
  }
  return canonical;
}

/**
 * Reference-counted, non-recursive `fs.watch` registry keyed by canonical
 * directory. One watcher serves all subscribers of a directory; it is closed
 * when the last subscriber leaves or the watcher reports an error.
 */
export class DirectoryWatcherRegistry {
  private readonly watchers = new Map<string, WatcherEntry>();
  private readonly debounceMs: number;
  private readonly watch: WatchFactory;

  constructor(options: DirectoryWatcherRegistryOptions = {}) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.watch = options.watch ?? defaultWatch;
  }

  get watchedDirectoryCount(): number {
    return this.watchers.size;
  }

  subscriberCount(directoryPath?: string): number {
    if (directoryPath === undefined) {
      let total = 0;
      for (const entry of this.watchers.values()) {
        total += entry.listeners.size;
      }
      return total;
    }
    return this.watchers.get(canonicalizeDirectory(directoryPath))?.listeners.size ?? 0;
  }

  subscribe(canonicalDirectory: string, listener: DirectoryEventListener): DirectorySubscription {
    const key = canonicalizeDirectory(canonicalDirectory);
    let entry = this.watchers.get(key);
    if (entry === undefined) {
      entry = this.createEntry(key);
      this.watchers.set(key, entry);
    }
    entry.listeners.add(listener);

    let active = true;
    return {
      close: () => {
        if (!active) {
          return;
        }
        active = false;
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) {
          this.removeEntry(entry);
        }
      },
    };
  }

  closeAll(): void {
    for (const entry of [...this.watchers.values()]) {
      this.removeEntry(entry);
    }
  }

  private createEntry(canonicalPath: string): WatcherEntry {
    const entry: WatcherEntry = {
      canonicalPath,
      handle: undefined,
      listeners: new Set(),
      debounceTimer: undefined,
      closed: false,
    };
    let handle: WatchHandle;
    try {
      handle = this.watch(canonicalPath, () => {
        this.scheduleChange(entry);
      });
    } catch (error) {
      throw mapWatchError(error);
    }
    entry.handle = handle;
    handle.on('error', () => {
      this.handleWatcherError(entry);
    });
    return entry;
  }

  private scheduleChange(entry: WatcherEntry): void {
    if (entry.closed) {
      return;
    }
    if (entry.debounceTimer !== undefined) {
      clearTimeout(entry.debounceTimer);
    }
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = undefined;
      this.emit(entry, { type: 'change' });
    }, this.debounceMs);
  }

  private handleWatcherError(entry: WatcherEntry): void {
    if (entry.closed) {
      return;
    }
    this.removeEntry(entry);
    this.emit(entry, { type: 'unavailable' });
  }

  private removeEntry(entry: WatcherEntry): void {
    if (entry.closed) {
      return;
    }
    entry.closed = true;
    if (entry.debounceTimer !== undefined) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = undefined;
    }
    if (this.watchers.get(entry.canonicalPath) === entry) {
      this.watchers.delete(entry.canonicalPath);
    }
    try {
      entry.handle?.close();
    } catch {
      // The underlying watcher may already have been closed by the OS.
    }
  }

  private emit(entry: WatcherEntry, event: DirectoryEvent): void {
    for (const listener of [...entry.listeners]) {
      try {
        listener(event);
      } catch {
        // A failing subscriber must not interrupt fan-out to other subscribers.
      }
    }
  }
}
