import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DirectoryWatcherRegistry } from '../../helper/src/events.ts';
import { cleanupTestResources, makeTestWorkspace, startTestServer } from './http-test-support.ts';

interface SseFrame {
  event: string | undefined;
  data: string | undefined;
  comment: string | undefined;
  raw: string;
}

function parseFrame(raw: string): SseFrame {
  let event: string | undefined;
  let data: string | undefined;
  let comment: string | undefined;
  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) {
      comment = line.slice(1).trim();
    } else if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      data = line.slice('data:'.length).trim();
    }
  }
  return { event, data, comment, raw };
}

/** Minimal reader shape, avoiding conflicts between DOM and Bun stream types. */
interface BodyReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}

class SseCollector {
  readonly frames: SseFrame[] = [];
  readonly done: Promise<void>;
  private readonly reader: BodyReader;
  private readonly decoder = new TextDecoder();
  private buffer = '';
  private closed = false;

  constructor(response: Response) {
    if (response.body === null) {
      throw new Error('Expected an SSE response body');
    }
    this.reader = response.body.getReader() as unknown as BodyReader;
    this.done = this.pump();
  }

  private async pump(): Promise<void> {
    try {
      while (true) {
        const { done, value } = await this.reader.read();
        if (done || value === undefined) {
          break;
        }
        this.buffer += this.decoder.decode(value, { stream: true });
        let separator = this.buffer.indexOf('\n\n');
        while (separator !== -1) {
          this.frames.push(parseFrame(this.buffer.slice(0, separator)));
          this.buffer = this.buffer.slice(separator + 2);
          separator = this.buffer.indexOf('\n\n');
        }
      }
    } finally {
      this.closed = true;
    }
  }

  async waitFor(predicate: (frame: SseFrame) => boolean, timeoutMs = 3000): Promise<SseFrame> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const index = this.frames.findIndex(predicate);
      if (index !== -1) {
        return this.frames.splice(index, 1)[0] as SseFrame;
      }
      await Bun.sleep(20);
    }
    throw new Error(`Timed out waiting for SSE frame; buffered: ${JSON.stringify(this.frames)}`);
  }

  async close(): Promise<void> {
    if (!this.closed) {
      await this.reader.cancel().catch(() => {});
    }
    await this.done.catch(() => {});
  }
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

function eventsUrl(baseUrl: string, dir: string): string {
  return `${baseUrl}/_api/events?${new URLSearchParams({ dir }).toString()}`;
}

afterEach(async () => {
  await cleanupTestResources();
});

describe('GET /_api/events', () => {
  test('sends a ready event, forwards create/rename/remove changes, and cleans up on abort', async () => {
    const workspace = makeTestWorkspace();
    const registry = new DirectoryWatcherRegistry({ debounceMs: 40 });
    const { baseUrl } = startTestServer(workspace, { eventRegistry: registry });
    const controller = new AbortController();
    let collector: SseCollector | undefined;

    try {
      const response = await fetch(eventsUrl(baseUrl, '/'), { signal: controller.signal });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');

      collector = new SseCollector(response);
      const ready = await collector.waitFor((frame) => frame.event === 'ready');
      expect(ready.data).toBe('{}');
      expect(registry.watchedDirectoryCount).toBe(1);
      expect(registry.subscriberCount(workspace.rootDir)).toBe(1);

      writeFileSync(path.join(workspace.rootDir, 'created.txt'), 'created');
      const created = await collector.waitFor((frame) => frame.event === 'change');
      expect(created.data).toBe('{}');

      renameSync(
        path.join(workspace.rootDir, 'created.txt'),
        path.join(workspace.rootDir, 'renamed.txt'),
      );
      await collector.waitFor((frame) => frame.event === 'change');

      unlinkSync(path.join(workspace.rootDir, 'renamed.txt'));
      await collector.waitFor((frame) => frame.event === 'change');

      controller.abort();
      await collector.close();
      await waitUntil(() => registry.watchedDirectoryCount === 0);
      expect(registry.subscriberCount()).toBe(0);

      // The helper remains healthy after the SSE connection closes.
      const configResponse = await fetch(`${baseUrl}/_api/config`);
      expect(configResponse.status).toBe(200);
    } finally {
      await collector?.close();
      controller.abort();
      registry.closeAll();
    }
  }, 10_000);

  test('cleans up the watcher when the response stream is cancelled', async () => {
    const workspace = makeTestWorkspace();
    const registry = new DirectoryWatcherRegistry({ debounceMs: 40 });
    const { baseUrl } = startTestServer(workspace, { eventRegistry: registry });
    const collector = new SseCollector(await fetch(eventsUrl(baseUrl, '/')));

    try {
      await collector.waitFor((frame) => frame.event === 'ready');
      expect(registry.watchedDirectoryCount).toBe(1);

      await collector.close();
      await waitUntil(() => registry.watchedDirectoryCount === 0);
      expect(registry.subscriberCount()).toBe(0);
    } finally {
      await collector.close();
      registry.closeAll();
    }
  }, 10_000);

  test('shares one watcher across subscribers of the same directory', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Fotos'));
    const registry = new DirectoryWatcherRegistry({ debounceMs: 40 });
    const { baseUrl } = startTestServer(workspace, { eventRegistry: registry });

    const first = new SseCollector(await fetch(eventsUrl(baseUrl, '/Fotos')));
    const second = new SseCollector(await fetch(eventsUrl(baseUrl, '/Fotos/')));
    try {
      await first.waitFor((frame) => frame.event === 'ready');
      await second.waitFor((frame) => frame.event === 'ready');
      expect(registry.watchedDirectoryCount).toBe(1);
      expect(registry.subscriberCount(path.join(workspace.rootDir, 'Fotos'))).toBe(2);

      writeFileSync(path.join(workspace.rootDir, 'Fotos', 'foto.jpg'), 'bytes');
      await first.waitFor((frame) => frame.event === 'change');
      await second.waitFor((frame) => frame.event === 'change');

      await first.close();
      await waitUntil(() => registry.subscriberCount() === 1);
      expect(registry.watchedDirectoryCount).toBe(1);

      await second.close();
      await waitUntil(() => registry.watchedDirectoryCount === 0);
    } finally {
      await first.close();
      await second.close();
      registry.closeAll();
    }
  }, 10_000);

  test('sends periodic heartbeat comments', async () => {
    const workspace = makeTestWorkspace();
    const registry = new DirectoryWatcherRegistry({ debounceMs: 40 });
    const { baseUrl } = startTestServer(workspace, {
      eventRegistry: registry,
      eventHeartbeatMs: 60,
    });
    const collector = new SseCollector(await fetch(eventsUrl(baseUrl, '/')));

    try {
      await collector.waitFor((frame) => frame.event === 'ready');
      const heartbeat = await collector.waitFor((frame) => frame.comment === 'heartbeat', 1000);
      expect(heartbeat.raw).toContain(': heartbeat');
    } finally {
      await collector.close();
      registry.closeAll();
    }
  }, 10_000);

  test('forwards an unavailable event when the watcher fails', async () => {
    const workspace = makeTestWorkspace();
    let triggerError: ((error: Error) => void) | undefined;
    const registry = new DirectoryWatcherRegistry({
      debounceMs: 40,
      watch: () => ({
        close() {},
        on(_event, listener) {
          triggerError = listener;
        },
      }),
    });
    const { baseUrl } = startTestServer(workspace, { eventRegistry: registry });
    const collector = new SseCollector(await fetch(eventsUrl(baseUrl, '/')));

    try {
      await collector.waitFor((frame) => frame.event === 'ready');
      expect(triggerError).toBeDefined();
      triggerError?.(new Error('watch limit reached'));
      await collector.waitFor((frame) => frame.event === 'unavailable');
      expect(registry.watchedDirectoryCount).toBe(0);
    } finally {
      await collector.close();
      registry.closeAll();
    }
  }, 10_000);

  test('rejects missing, invalid, escaping, and non-directory targets and unsupported methods', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'file.txt'), 'visible');
    writeFileSync(path.join(workspace.rootDir, '.secret'), 'hidden');
    writeFileSync(path.join(workspace.outsideDir, 'secret.txt'), 'OUTSIDE SECRET');
    symlinkSync('../outside', path.join(workspace.rootDir, 'escape'));

    const registry = new DirectoryWatcherRegistry({ debounceMs: 40 });
    const { baseUrl } = startTestServer(workspace, { eventRegistry: registry });

    const invalidCases: Array<{ target: string; status: number }> = [
      { target: '/_api/events', status: 400 },
      { target: '/_api/events?dir=', status: 400 },
      { target: eventsUrl(baseUrl, '/../outside').slice(baseUrl.length), status: 400 },
      { target: eventsUrl(baseUrl, '/file.txt').slice(baseUrl.length), status: 400 },
      { target: eventsUrl(baseUrl, '/.secret').slice(baseUrl.length), status: 404 },
      { target: eventsUrl(baseUrl, '/escape').slice(baseUrl.length), status: 403 },
      { target: eventsUrl(baseUrl, '/missing').slice(baseUrl.length), status: 404 },
    ];
    for (const { target, status } of invalidCases) {
      const response = await fetch(`${baseUrl}${target}`);
      expect(response.status, `expected ${status} for ${target}`).toBe(status);
      expect(response.headers.get('content-type')).toContain('text/plain');
      expect(await response.text()).not.toContain('OUTSIDE SECRET');
    }

    const head = await fetch(eventsUrl(baseUrl, '/'), { method: 'HEAD' });
    expect(head.status).toBe(405);
    expect(head.headers.get('allow')).toBe('GET');
    const post = await fetch(eventsUrl(baseUrl, '/'), { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');

    expect(registry.watchedDirectoryCount).toBe(0);
    expect(registry.subscriberCount()).toBe(0);
  }, 10_000);
});
