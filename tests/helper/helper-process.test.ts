import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs, parseHelperRequest, validateOptions } from '../../helper/src/index.ts';

const repoRoot = path.resolve(import.meta.dir, '../..');
const helperEntry = path.join(repoRoot, 'helper/src/index.ts');

const cleanupPaths: string[] = [];

afterEach(() => {
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop();
    if (target !== undefined) {
      rmSync(target, { recursive: true, force: true });
    }
  }
});

describe('helper argument parsing', () => {
  test('parses root, port, and web directory arguments', () => {
    const options = parseArgs(['--root', './shared', '--port', '9000', '--web-dir=./web']);

    expect(options.root).toBe(path.resolve('./shared'));
    expect(options.port).toBe(9000);
    expect(options.webDir).toBe(path.resolve('./web'));
  });

  test('defaults port to 8080', () => {
    const options = parseArgs(['--root', './shared', '--web-dir', './web']);

    expect(options.port).toBe(8080);
  });

  test('parses the optional display-root argument verbatim and defaults to null', () => {
    const withDisplayRoot = parseArgs([
      '--root',
      './shared',
      '--web-dir',
      './web',
      '--display-root',
      '/mnt/data/Shared/',
    ]);
    expect(withDisplayRoot.displayRoot).toBe('/mnt/data/Shared/');

    const inline = parseArgs(['--root=./shared', '--web-dir=./web', '--display-root=/host/path']);
    expect(inline.displayRoot).toBe('/host/path');

    const absent = parseArgs(['--root', './shared', '--web-dir', './web']);
    expect(absent.displayRoot).toBeNull();
  });

  test('rejects invalid ports, missing arguments, and unknown flags', () => {
    for (const invalidPort of ['0', '65536', '80.5', 'abc', '']) {
      expect(() =>
        parseArgs(['--root', './shared', '--web-dir', './web', '--port', invalidPort]),
      ).toThrow();
    }

    expect(() => parseArgs(['--web-dir', './web'])).toThrow();
    expect(() => parseArgs(['--root', './shared'])).toThrow();
    expect(() => parseArgs(['--root', './shared', '--web-dir', './web', '--extra'])).toThrow();
  });

  test('validates that root and web directories exist and are directories', () => {
    const workspace = makeWorkspace();

    expect(() =>
      validateOptions({
        root: workspace.rootDir,
        port: 8080,
        webDir: workspace.webDir,
        displayRoot: null,
      }),
    ).not.toThrow();
    expect(() =>
      validateOptions({
        root: path.join(workspace.baseDir, 'missing'),
        port: 8080,
        webDir: workspace.webDir,
        displayRoot: null,
      }),
    ).toThrow();

    const rootFile = path.join(workspace.baseDir, 'root-file');
    writeFileSync(rootFile, 'not a directory');
    expect(() =>
      validateOptions({
        root: rootFile,
        port: 8080,
        webDir: workspace.webDir,
        displayRoot: null,
      }),
    ).toThrow();
  });
});

describe('helper stdin request parsing', () => {
  test('parses list-addresses requests with string or numeric ids', () => {
    expect(parseHelperRequest(JSON.stringify({ type: 'list-addresses', id: 1 }))).toEqual({
      type: 'request',
      request: { type: 'list-addresses', id: 1 },
    });
    expect(parseHelperRequest(JSON.stringify({ type: 'list-addresses', id: 'abc' }))).toEqual({
      type: 'request',
      request: { type: 'list-addresses', id: 'abc' },
    });
  });

  test('rejects list-addresses requests without a valid id', () => {
    for (const line of [
      JSON.stringify({ type: 'list-addresses' }),
      JSON.stringify({ type: 'list-addresses', id: '' }),
      JSON.stringify({ type: 'list-addresses', id: null }),
      JSON.stringify({ type: 'list-addresses', id: Number.NaN }),
    ]) {
      const result = parseHelperRequest(line);
      expect(result.type).toBe('error');
      if (result.type === 'error') {
        expect(result.message).toContain('list-addresses');
      }
    }
  });

  test('parses configure requests with optional id and displayRoot', () => {
    expect(
      parseHelperRequest(
        JSON.stringify({ type: 'configure', id: 7, displayRoot: '/mnt/data/Shared' }),
      ),
    ).toEqual({
      type: 'request',
      request: { type: 'configure', id: 7, displayRoot: '/mnt/data/Shared' },
    });

    expect(
      parseHelperRequest(JSON.stringify({ type: 'configure', id: 'cfg-2', displayRoot: null })),
    ).toEqual({
      type: 'request',
      request: { type: 'configure', id: 'cfg-2', displayRoot: null },
    });

    expect(parseHelperRequest(JSON.stringify({ type: 'configure', displayRoot: '/host' }))).toEqual(
      {
        type: 'request',
        request: { type: 'configure', displayRoot: '/host' },
      },
    );

    expect(parseHelperRequest(JSON.stringify({ type: 'configure', id: 'only-id' }))).toEqual({
      type: 'request',
      request: { type: 'configure', id: 'only-id' },
    });

    expect(parseHelperRequest(JSON.stringify({ type: 'configure' }))).toEqual({
      type: 'request',
      request: { type: 'configure' },
    });
  });

  test('rejects configure requests with an invalid displayRoot or id', () => {
    const invalidDisplayRoot = parseHelperRequest(
      JSON.stringify({ type: 'configure', id: 'bad', displayRoot: 42 }),
    );
    expect(invalidDisplayRoot.type).toBe('error');
    if (invalidDisplayRoot.type === 'error') {
      expect(invalidDisplayRoot.id).toBe('bad');
      expect(invalidDisplayRoot.message).toContain('displayRoot');
    }

    const invalidId = parseHelperRequest(
      JSON.stringify({ type: 'configure', id: '', displayRoot: '/host' }),
    );
    expect(invalidId.type).toBe('error');
    if (invalidId.type === 'error') {
      expect(invalidId.message).toContain('configure');
    }
  });

  test('rejects malformed JSON, non-objects, and unknown request types', () => {
    expect(parseHelperRequest('not json').type).toBe('error');
    expect(parseHelperRequest('   ').type).toBe('error');
    expect(parseHelperRequest(JSON.stringify([])).type).toBe('error');
    const unknown = parseHelperRequest(JSON.stringify({ type: 'frobnicate', id: 3 }));
    expect(unknown.type).toBe('error');
    if (unknown.type === 'error') {
      expect(unknown.id).toBe(3);
      expect(unknown.message).toContain('frobnicate');
    }
  });
});

describe('helper process lifecycle', () => {
  test('reports readiness, serves a basic response, and exits when stdin closes', async () => {
    const workspace = makeWorkspace();
    const port = await findFreePort();
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      String(port),
      '--web-dir',
      workspace.webDir,
    ]);

    try {
      const ready = await readJsonLine(helper.reader);
      expect(ready.type).toBe('ready');
      expect(ready.port).toBe(port);

      const response = await fetch(`http://127.0.0.1:${port}/`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      const shell = await response.text();
      expect(shell).toContain('<!DOCTYPE html>');
      expect(shell).toContain('<div id="root"></div>');

      const listingResponse = await fetch(`http://127.0.0.1:${port}/`, {
        headers: { Accept: 'application/json' },
      });
      expect(listingResponse.status).toBe(200);
      expect(await listingResponse.json()).toEqual({ path: '/', segments: [], entries: [] });

      helper.proc.stdin.end();
      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit when stdin closed',
      );
      expect(exitCode).toBe(0);

      const rebound = Bun.serve({
        hostname: '127.0.0.1',
        port,
        fetch: () => new Response('rebound'),
      });
      await rebound.stop(true);
    } finally {
      await stopHelper(helper);
    }
  });

  test('exits cleanly when terminated', async () => {
    const workspace = makeWorkspace();
    const port = await findFreePort();
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      String(port),
      '--web-dir',
      workspace.webDir,
    ]);

    try {
      const ready = await readJsonLine(helper.reader);
      expect(ready.type).toBe('ready');

      helper.proc.kill('SIGTERM');
      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit after SIGTERM',
      );
      expect(exitCode).toBe(0);

      const rebound = Bun.serve({
        hostname: '127.0.0.1',
        port,
        fetch: () => new Response('rebound'),
      });
      await rebound.stop(true);
    } finally {
      await stopHelper(helper);
    }
  });

  test('reports invalid arguments as JSON and exits non-zero', async () => {
    const workspace = makeWorkspace();
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      '0',
      '--web-dir',
      workspace.webDir,
    ]);

    try {
      const error = await readJsonLine(helper.reader);
      expect(error.type).toBe('error');
      expect(error.code).toBe('invalid-arguments');
      expect(typeof error.message).toBe('string');

      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit after invalid arguments',
      );
      expect(exitCode).toBe(1);
    } finally {
      await stopHelper(helper);
    }
  });

  test('answers list-addresses requests and keeps handling malformed input until EOF', async () => {
    const workspace = makeWorkspace();
    const port = await findFreePort();
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      String(port),
      '--web-dir',
      workspace.webDir,
    ]);

    try {
      const ready = await readJsonLine(helper.reader);
      expect(ready.type).toBe('ready');

      await writeHelperLine(helper, JSON.stringify({ type: 'list-addresses', id: 1 }));
      const first = await readJsonLine(helper.reader);
      expect(first.type).toBe('addresses');
      expect(first.id).toBe(1);
      expect(Array.isArray(first.addresses)).toBe(true);
      for (const entry of first.addresses as Record<string, unknown>[]) {
        expect(typeof entry.address).toBe('string');
        expect(entry.family === 'IPv4' || entry.family === 'IPv6').toBe(true);
        expect(typeof entry.interfaceName).toBe('string');
        expect(typeof entry.isDefaultRoute).toBe('boolean');
      }

      await writeHelperLine(helper, 'this is not json');
      const malformed = await readJsonLine(helper.reader);
      expect(malformed.type).toBe('error');
      expect(malformed.code).toBe('invalid-request');
      expect(typeof malformed.message).toBe('string');

      await writeHelperLine(helper, JSON.stringify({ type: 'list-addresses' }));
      const missingId = await readJsonLine(helper.reader);
      expect(missingId.type).toBe('error');
      expect(missingId.code).toBe('invalid-request');

      await writeHelperLine(
        helper,
        `${JSON.stringify({ type: 'list-addresses', id: 'second' })}\n${JSON.stringify({
          type: 'list-addresses',
          id: 'third',
        })}`,
      );
      const second = await readJsonLine(helper.reader);
      const third = await readJsonLine(helper.reader);
      expect(second.type).toBe('addresses');
      expect(second.id).toBe('second');
      expect(third.type).toBe('addresses');
      expect(third.id).toBe('third');

      helper.proc.stdin.end();
      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit when stdin closed after control requests',
      );
      expect(exitCode).toBe(0);
    } finally {
      await stopHelper(helper);
    }
  });

  test('serves config seeded by --display-root and applies runtime configure updates', async () => {
    const workspace = makeWorkspace();
    const port = await findFreePort();
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      String(port),
      '--web-dir',
      workspace.webDir,
      // Intentionally non-existent in the test sandbox: it is an opaque label.
      '--display-root',
      '/mnt/data/Shared',
    ]);

    try {
      const ready = await readJsonLine(helper.reader);
      expect(ready.type).toBe('ready');

      const initialResponse = await fetch(`http://127.0.0.1:${port}/_api/config`);
      const initialBody = await initialResponse.text();
      expect(initialResponse.status).toBe(200);
      expect(initialResponse.headers.get('cache-control')).toBe('no-store');
      expect(initialBody).toBe(JSON.stringify({ hostPath: '/mnt/data/Shared' }));
      expect(initialBody).not.toContain(workspace.rootDir);

      await writeHelperLine(
        helper,
        JSON.stringify({ type: 'configure', id: 'cfg-1', displayRoot: '/media/new/Path' }),
      );
      const configured = await readJsonLine(helper.reader);
      expect(configured).toEqual({ type: 'configured', id: 'cfg-1' });

      const updatedResponse = await fetch(`http://127.0.0.1:${port}/_api/config`);
      expect(await updatedResponse.json()).toEqual({ hostPath: '/media/new/Path' });

      await writeHelperLine(helper, JSON.stringify({ type: 'configure', displayRoot: null }));
      const configuredWithoutId = await readJsonLine(helper.reader);
      expect(configuredWithoutId).toEqual({ type: 'configured' });

      const clearedResponse = await fetch(`http://127.0.0.1:${port}/_api/config`);
      expect(await clearedResponse.json()).toEqual({ hostPath: null });

      await writeHelperLine(
        helper,
        JSON.stringify({ type: 'configure', id: 'bad-cfg', displayRoot: 42 }),
      );
      const invalid = await readJsonLine(helper.reader);
      expect(invalid.type).toBe('error');
      expect(invalid.id).toBe('bad-cfg');
      expect(invalid.code).toBe('invalid-request');

      const unchangedResponse = await fetch(`http://127.0.0.1:${port}/_api/config`);
      expect(await unchangedResponse.json()).toEqual({ hostPath: null });

      helper.proc.stdin.end();
      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit when stdin closed after configure requests',
      );
      expect(exitCode).toBe(0);
    } finally {
      await stopHelper(helper);
    }
  });

  test('reports a port binding failure as JSON and exits non-zero', async () => {
    const workspace = makeWorkspace();
    const blocker = Bun.serve({
      hostname: '0.0.0.0',
      port: 0,
      fetch: () => new Response('busy'),
    });
    const helper = startHelper([
      '--root',
      workspace.rootDir,
      '--port',
      String(blocker.port),
      '--web-dir',
      workspace.webDir,
    ]);

    try {
      const error = await readJsonLine(helper.reader);
      expect(error.type).toBe('error');
      expect(error.code).toBe('port-in-use');
      expect(typeof error.message).toBe('string');
      expect(String(error.message)).toContain(String(blocker.port));

      const exitCode = await withTimeout(
        helper.proc.exited,
        3000,
        'Helper did not exit after bind failure',
      );
      expect(exitCode).toBe(1);
    } finally {
      await stopHelper(helper);
      await blocker.stop(true);
    }
  });
});

function makeWorkspace(): { baseDir: string; rootDir: string; webDir: string } {
  const baseDir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-helper-'));
  cleanupPaths.push(baseDir);
  const rootDir = path.join(baseDir, 'shared');
  const webDir = path.join(baseDir, 'web');
  mkdirSync(rootDir);
  mkdirSync(webDir);
  writeFileSync(
    path.join(webDir, 'index.html'),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Quick File Server</title></head><body class="adw-root"><div id="root"></div></body></html>',
  );
  return { baseDir, rootDir, webDir };
}

function startHelper(args: string[]) {
  const executable = process.env.HELPER_BIN?.trim();
  const command = executable ? [executable] : [process.execPath, helperEntry];
  const proc = Bun.spawn([...command, ...args], {
    cwd: repoRoot,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { proc, reader: createLineReader(proc.stdout) };
}

async function writeHelperLine(
  helper: ReturnType<typeof startHelper>,
  line: string,
): Promise<void> {
  helper.proc.stdin.write(`${line}\n`);
  await helper.proc.stdin.flush();
}

async function stopHelper(helper: ReturnType<typeof startHelper>): Promise<void> {
  if (helper.proc.exitCode === null) {
    helper.proc.kill('SIGTERM');
    await withTimeout(helper.proc.exited, 3000, 'Helper did not terminate during cleanup').catch(
      () => {
        helper.proc.kill('SIGKILL');
        return helper.proc.exited;
      },
    );
  }
}

function createLineReader(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  return {
    async nextLine(): Promise<string> {
      for (;;) {
        const newlineIndex = buffer.indexOf('\n');
        if (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          return line;
        }

        const { done, value } = await reader.read();
        if (done) {
          if (buffer.length > 0) {
            const line = buffer;
            buffer = '';
            return line;
          }
          throw new Error('Helper stdout closed before a complete line was received');
        }
        buffer += decoder.decode(value, { stream: true });
      }
    },
  };
}

async function readJsonLine(
  reader: ReturnType<typeof createLineReader>,
): Promise<Record<string, unknown>> {
  const line = await withTimeout(reader.nextLine(), 3000, 'Timed out waiting for helper output');
  const parsed: unknown = JSON.parse(line);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected JSON object from helper, got: ${line}`);
  }
  return parsed as Record<string, unknown>;
}

async function findFreePort(): Promise<number> {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('reserved'),
  });
  const port = server.port;
  if (port === undefined) {
    await server.stop(true);
    throw new Error('Test server did not bind a TCP port');
  }
  await server.stop(true);
  return port;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new Error(message));
    }, timeoutMs);

    promise.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
