import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DirectoryWatcherRegistry } from '../../helper/src/events.ts';
import { createHttpApp } from '../../helper/src/http-app.ts';
import type { RuntimeConfig } from '../../helper/src/runtime-config.ts';

export interface TestWorkspace {
  baseDir: string;
  rootDir: string;
  webDir: string;
  outsideDir: string;
}

export interface TestServer {
  server: Bun.Server<undefined>;
  port: number;
  baseUrl: string;
}

export interface RawHttpResponse {
  status: number;
  statusLine: string;
  headersText: string;
  body: string;
  raw: string;
}

export interface DirectoryListingEntry {
  name: string;
  kind: 'directory' | 'file';
  size: number;
  path: string;
}

export interface DirectoryListingPayload {
  path: string;
  segments: string[];
  entries: DirectoryListingEntry[];
}

export const TEST_SHELL_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Test UI Shell</title></head><body class="adw-root"><div id="root"></div></body></html>';

const cleanupPaths: string[] = [];
const servers: Bun.Server<undefined>[] = [];

export function makeTestWorkspace(): TestWorkspace {
  const baseDir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-http-'));
  cleanupPaths.push(baseDir);

  const rootDir = path.join(baseDir, 'shared');
  const webDir = path.join(baseDir, 'web');
  const outsideDir = path.join(baseDir, 'outside');
  mkdirSync(rootDir);
  mkdirSync(webDir);
  mkdirSync(outsideDir);
  writeFileSync(path.join(webDir, 'index.html'), TEST_SHELL_HTML);

  return { baseDir, rootDir, webDir, outsideDir };
}

export async function fetchDirectoryListing(
  baseUrl: string,
  target: string,
): Promise<DirectoryListingPayload> {
  const response = await fetch(`${baseUrl}${target}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Expected directory listing for ${target}, got HTTP ${response.status}`);
  }
  return (await response.json()) as DirectoryListingPayload;
}

export interface StartTestServerOptions {
  runtimeConfig?: RuntimeConfig;
  eventRegistry?: DirectoryWatcherRegistry;
  eventHeartbeatMs?: number;
  rootDir?: string;
  webDir?: string;
}

export function startTestServer(
  workspace: TestWorkspace,
  options: StartTestServerOptions = {},
): TestServer {
  const app = createHttpApp({
    rootDir: options.rootDir ?? workspace.rootDir,
    webDir: options.webDir ?? workspace.webDir,
    runtimeConfig: options.runtimeConfig,
    eventRegistry: options.eventRegistry,
    eventHeartbeatMs: options.eventHeartbeatMs,
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => app.fetch(request),
  });
  const port = server.port;
  if (port === undefined) {
    throw new Error('Test server did not bind a port');
  }
  servers.push(server);
  return { server, port, baseUrl: `http://127.0.0.1:${port}` };
}

export async function cleanupTestResources(): Promise<void> {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server !== undefined) {
      await server.stop(true);
    }
  }
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop();
    if (target !== undefined) {
      rmSync(target, { recursive: true, force: true });
    }
  }
}

export async function rawHttpRequest(
  port: number,
  method: string,
  target: string,
  options: { headers?: Record<string, string>; body?: string } = {},
): Promise<RawHttpResponse> {
  const headers: Record<string, string> = {
    Host: '127.0.0.1',
    Connection: 'close',
    ...options.headers,
  };

  const lines = [`${method} ${target} HTTP/1.1`];
  for (const [name, value] of Object.entries(headers)) {
    lines.push(`${name}: ${value}`);
  }
  const body = options.body ?? '';
  const hasContentLength = Object.keys(headers).some(
    (name) => name.toLowerCase() === 'content-length',
  );
  if (options.body !== undefined && !hasContentLength) {
    lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
  }

  const requestText = `${lines.join('\r\n')}\r\n\r\n${body}`;
  const raw = await new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let data = '';
    socket.setEncoding('utf8');
    socket.setTimeout(5000, () => {
      socket.destroy();
      reject(new Error(`Raw HTTP request timed out: ${method} ${target}`));
    });
    socket.on('connect', () => {
      socket.write(requestText);
    });
    socket.on('data', (chunk) => {
      data += chunk;
    });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });

  const separatorIndex = raw.indexOf('\r\n\r\n');
  const head = separatorIndex === -1 ? raw : raw.slice(0, separatorIndex);
  const bodyText = separatorIndex === -1 ? '' : raw.slice(separatorIndex + 4);
  const statusLine = head.split('\r\n')[0] ?? '';
  const statusMatch = /^HTTP\/\d\.\d (\d{3})/.exec(statusLine);
  if (statusMatch?.[1] === undefined) {
    throw new Error(`Could not parse HTTP status from response: ${statusLine}`);
  }

  return {
    status: Number(statusMatch[1]),
    statusLine,
    headersText: head,
    body: bodyText,
    raw,
  };
}
