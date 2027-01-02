import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createZipStream, resolveArchiveRequest } from './archive.ts';
import { classifyContent } from './content-types.ts';
import {
  DEFAULT_HEARTBEAT_MS,
  type DirectoryEvent,
  type DirectorySubscription,
  DirectoryWatcherRegistry,
} from './events.ts';
import {
  type DirectoryEntry,
  type EntryKind,
  FsAccessError,
  parseDecodedPath,
  parseRequestPath,
  type ResolvedTarget,
  RootAccess,
} from './fs-access.ts';
import { isMultipartFormData, MultipartError } from './multipart.ts';
import { createRuntimeConfig, type RuntimeConfig } from './runtime-config.ts';
import { handleUpload, UploadError } from './uploads.ts';

export const STATIC_PREFIX = '/_assets/';

const RESERVED_STATIC_SEGMENT = '_assets';
const RESERVED_API_SEGMENT = '_api';
const API_CONFIG_SEGMENT = 'config';
const API_EVENTS_SEGMENT = 'events';
const API_ZIP_SEGMENT = 'zip';

export interface HttpAppOptions {
  rootDir: string;
  webDir: string;
  runtimeConfig?: RuntimeConfig;
  eventRegistry?: DirectoryWatcherRegistry;
  eventHeartbeatMs?: number;
}

export interface HttpApp {
  fetch(request: Request): Promise<Response>;
}

export function extractRawPath(url: string): string {
  const schemeIndex = url.indexOf('://');
  const authorityStart = schemeIndex === -1 ? 0 : schemeIndex + 3;
  const slashIndex = url.indexOf('/', authorityStart);
  if (slashIndex === -1) {
    return '/';
  }

  let end = url.length;
  const queryIndex = url.indexOf('?', slashIndex);
  if (queryIndex !== -1 && queryIndex < end) {
    end = queryIndex;
  }
  const hashIndex = url.indexOf('#', slashIndex);
  if (hashIndex !== -1 && hashIndex < end) {
    end = hashIndex;
  }
  return url.slice(slashIndex, end);
}

export interface DirectoryListingEntry {
  name: string;
  kind: EntryKind;
  size: number;
  path: string;
}

export interface DirectoryListingPayload {
  path: string;
  segments: string[];
  entries: DirectoryListingEntry[];
}

function encodePathSegments(segments: readonly string[]): string {
  return segments.map((segment) => encodeURIComponent(segment)).join('/');
}

function directoryPath(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }
  return `/${encodePathSegments(segments)}/`;
}

function filePath(segments: readonly string[]): string {
  return `/${encodePathSegments(segments)}`;
}

export function buildDirectoryListing(
  directory: ResolvedTarget,
  entries: readonly DirectoryEntry[],
): DirectoryListingPayload {
  const segments = directory.relativeSegments;
  return {
    path: directoryPath(segments),
    segments: [...segments],
    entries: entries.map((entry) => {
      const entrySegments = [...segments, entry.name];
      return {
        name: entry.name,
        kind: entry.kind,
        size: entry.kind === 'file' ? entry.size : 0,
        path: entry.kind === 'directory' ? directoryPath(entrySegments) : filePath(entrySegments),
      };
    }),
  };
}

function acceptsJson(request: Request): boolean {
  const accept = request.headers.get('accept');
  if (accept === null) {
    return false;
  }
  return accept.split(',').some((range) => {
    const mediaType = range.split(';', 1)[0]?.trim().toLowerCase();
    return mediaType === 'application/json';
  });
}

export function contentDisposition(
  filename: string,
  mode: 'inline' | 'attachment' = 'attachment',
): string {
  const dispositionType = mode === 'inline' ? 'inline' : 'attachment';
  let fallback = '';
  for (const character of filename) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x20 || codePoint === 0x7f || codePoint >= 0x80) {
      fallback += '_';
    } else if (character === '"' || character === '\\') {
      fallback += `\\${character}`;
    } else {
      fallback += character;
    }
  }

  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  });

  return `${dispositionType}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function textResponse(
  status: number,
  body: string,
  method: string,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'text/plain; charset=utf-8');
  headers.set('x-content-type-options', 'nosniff');
  if (method === 'HEAD') {
    headers.set('content-length', String(new TextEncoder().encode(body).byteLength));
    return new Response(null, { status, headers });
  }
  return new Response(body, { status, headers });
}

function htmlResponse(status: number, body: string, method: string): Response {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') {
    headers.set('content-length', String(new TextEncoder().encode(body).byteLength));
    return new Response(null, { status, headers });
  }
  return new Response(body, { status, headers });
}

function jsonResponse(status: number, body: string, method: string): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') {
    headers.set('content-length', String(new TextEncoder().encode(body).byteLength));
    return new Response(null, { status, headers });
  }
  return new Response(body, { status, headers });
}

function loadShellHtml(webAccess: RootAccess): string {
  let target: ResolvedTarget;
  try {
    target = webAccess.resolveSegments(['index.html']);
  } catch {
    throw new FsAccessError(500, 'missing-web-ui', 'Browser UI shell is unavailable.');
  }
  if (target.kind !== 'file') {
    throw new FsAccessError(500, 'missing-web-ui', 'Browser UI shell is unavailable.');
  }
  try {
    return readFileSync(target.absolutePath, 'utf8');
  } catch {
    throw new FsAccessError(500, 'missing-web-ui', 'Browser UI shell is unavailable.');
  }
}

function methodNotAllowed(allow = 'GET, HEAD'): Response {
  const headers = new Headers({
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  headers.set('allow', allow);
  return new Response('405 Method Not Allowed\n', { status: 405, headers });
}

function createEventStreamResponse(
  request: Request,
  registry: DirectoryWatcherRegistry,
  directoryPath: string,
  heartbeatMs: number,
): Response {
  const encoder = new TextEncoder();
  let forward: ((event: DirectoryEvent) => void) | undefined;
  // Subscribe before returning the 200 response so a vanished directory
  // produces a normal error status instead of a broken stream.
  const subscription: DirectorySubscription = registry.subscribe(directoryPath, (event) => {
    forward?.(event);
  });

  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const cleanup = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
    request.signal.removeEventListener('abort', cleanup);
    subscription.close();
    forward = undefined;
    if (controllerRef !== undefined) {
      try {
        controllerRef.close();
      } catch {
        // The stream may already be closed or errored by the consumer.
      }
      controllerRef = undefined;
    }
  };

  const send = (chunk: string): void => {
    if (closed || controllerRef === undefined) {
      return;
    }
    try {
      controllerRef.enqueue(encoder.encode(chunk));
    } catch {
      cleanup();
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      request.signal.addEventListener('abort', cleanup, { once: true });
      if (request.signal.aborted) {
        cleanup();
        return;
      }
      send('event: ready\ndata: {}\n\n');
      forward = (event) => {
        send(`event: ${event.type}\ndata: {}\n\n`);
      };
      heartbeat = setInterval(() => {
        send(': heartbeat\n\n');
      }, heartbeatMs);
    },
    cancel() {
      cleanup();
    },
  });

  const headers = new Headers({
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff',
  });

  try {
    return new Response(stream, { status: 200, headers });
  } catch (error) {
    cleanup();
    throw error;
  }
}

async function handleApiRequest(
  apiSegments: readonly string[],
  request: Request,
  method: string,
  rootAccess: RootAccess,
  runtimeConfig: RuntimeConfig,
  eventRegistry: DirectoryWatcherRegistry,
  heartbeatMs: number,
): Promise<Response> {
  if (apiSegments[0] === API_CONFIG_SEGMENT && apiSegments.length === 1) {
    if (method !== 'GET' && method !== 'HEAD') {
      return methodNotAllowed();
    }
    const { displayRoot } = runtimeConfig.getSnapshot();
    return jsonResponse(200, JSON.stringify({ hostPath: displayRoot }), method);
  }

  if (apiSegments[0] === API_EVENTS_SEGMENT && apiSegments.length === 1) {
    if (method !== 'GET') {
      return methodNotAllowed('GET');
    }
    try {
      const dir = new URL(request.url).searchParams.get('dir');
      if (dir === null || dir.length === 0) {
        throw new FsAccessError(
          400,
          'invalid-events-request',
          'Event request requires a dir parameter.',
        );
      }
      const directory = rootAccess.resolveSegments(
        parseDecodedPath(dir.startsWith('/') ? dir : `/${dir}`),
      );
      if (directory.kind !== 'directory') {
        throw new FsAccessError(400, 'not-a-directory', 'Event directory must be a directory.');
      }
      return createEventStreamResponse(request, eventRegistry, directory.absolutePath, heartbeatMs);
    } catch (error) {
      return errorResponse(error, method);
    }
  }

  if (apiSegments[0] === API_ZIP_SEGMENT && apiSegments.length === 1) {
    if (method !== 'GET' && method !== 'HEAD') {
      return methodNotAllowed();
    }
    try {
      const plan = resolveArchiveRequest(rootAccess, new URL(request.url));
      const headers = new Headers({
        'content-type': 'application/zip',
        'content-disposition': contentDisposition(plan.filename, 'attachment'),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      if (method === 'HEAD') {
        return new Response(null, { status: 200, headers });
      }
      return new Response(createZipStream(plan.files), { status: 200, headers });
    } catch (error) {
      return errorResponse(error, method);
    }
  }

  return textResponse(404, '404 not-found\n', method);
}

function errorResponse(error: unknown, method: string): Response {
  if (
    error instanceof FsAccessError ||
    error instanceof MultipartError ||
    error instanceof UploadError
  ) {
    return textResponse(error.status, `${error.status} ${error.code}\n`, method);
  }
  return textResponse(500, '500 internal-error\n', method);
}

function serveFile(
  target: ResolvedTarget,
  method: string,
  filename: string,
  disposition: 'inline' | 'attachment' | false,
): Response {
  const file = Bun.file(target.absolutePath);
  const classified = classifyContent(filename);
  const contentType = classified.contentType || file.type || 'application/octet-stream';
  const headers = new Headers({
    'content-type': contentType,
    'content-length': String(target.size),
    'x-content-type-options': 'nosniff',
  });
  if (disposition === 'inline' || disposition === 'attachment') {
    headers.set('content-disposition', contentDisposition(filename, disposition));
    if (disposition === 'inline' && contentType.startsWith('text/')) {
      headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'");
    }
  }

  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  return new Response(file, { status: 200, headers });
}

export function createHttpApp(options: HttpAppOptions): HttpApp {
  const rootAccess = new RootAccess(options.rootDir);
  const webAccess = new RootAccess(options.webDir);
  const runtimeConfig = options.runtimeConfig ?? createRuntimeConfig();
  const eventRegistry = options.eventRegistry ?? new DirectoryWatcherRegistry();
  const heartbeatMs = options.eventHeartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  async function handle(request: Request): Promise<Response> {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      return methodNotAllowed();
    }

    const rawPath = extractRawPath(request.url);
    let segments: string[];
    try {
      segments = parseRequestPath(rawPath);
    } catch (error) {
      return errorResponse(error, method);
    }

    if (segments[0] === RESERVED_API_SEGMENT) {
      return await handleApiRequest(
        segments.slice(1),
        request,
        method,
        rootAccess,
        runtimeConfig,
        eventRegistry,
        heartbeatMs,
      );
    }

    if (segments[0] === RESERVED_STATIC_SEGMENT) {
      if (method === 'POST') {
        return methodNotAllowed();
      }
      const assetSegments = segments.slice(1);
      if (assetSegments.length === 0) {
        return textResponse(404, '404 not-found\n', method);
      }
      try {
        const target = webAccess.resolveSegments(assetSegments);
        if (target.kind !== 'file') {
          return textResponse(404, '404 not-found\n', method);
        }
        const filename =
          assetSegments[assetSegments.length - 1] ?? path.basename(target.absolutePath);
        return serveFile(target, method, filename, false);
      } catch (error) {
        return errorResponse(error, method);
      }
    }

    try {
      const target = rootAccess.resolveSegments(segments);
      if (method === 'POST') {
        if (
          target.kind !== 'directory' ||
          !isMultipartFormData(request.headers.get('content-type'))
        ) {
          return methodNotAllowed();
        }
        return await handleUpload(request, target);
      }
      if (target.kind === 'directory') {
        const entries = rootAccess.listDirectory(target);
        if (acceptsJson(request)) {
          return jsonResponse(200, JSON.stringify(buildDirectoryListing(target, entries)), method);
        }
        return htmlResponse(200, loadShellHtml(webAccess), method);
      }
      const filename = segments[segments.length - 1] ?? path.basename(target.absolutePath);
      const url = new URL(request.url);
      const forceDownload = url.searchParams.get('download') === '1';
      const classified = classifyContent(filename);
      const disposition = forceDownload || !classified.inlineSafe ? 'attachment' : 'inline';
      return serveFile(target, method, filename, disposition);
    } catch (error) {
      return errorResponse(error, method);
    }
  }

  return { fetch: handle };
}
