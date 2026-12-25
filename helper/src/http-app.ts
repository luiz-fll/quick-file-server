import path from 'node:path';
import {
  type DirectoryEntry,
  FsAccessError,
  parseRequestPath,
  type ResolvedTarget,
  RootAccess,
} from './fs-access.ts';
import { isMultipartFormData, MultipartError } from './multipart.ts';
import { handleUpload, UploadError } from './uploads.ts';

export const STATIC_PREFIX = '/_assets/';

const RESERVED_STATIC_SEGMENT = '_assets';

export interface HttpAppOptions {
  rootDir: string;
  webDir: string;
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

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function encodePathSegments(segments: readonly string[]): string {
  return segments.map((segment) => encodeURIComponent(segment)).join('/');
}

function directoryHref(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }
  return `/${encodePathSegments(segments)}/`;
}

function fileHref(segments: readonly string[]): string {
  return `/${encodePathSegments(segments)}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const unit = units[unitIndex] ?? 'TB';
  const rounded = value >= 10 ? value.toFixed(0) : value.toFixed(1);
  return `${rounded} ${unit}`;
}

export function renderDirectoryListingHtml(
  directory: ResolvedTarget,
  entries: readonly DirectoryEntry[],
): string {
  const segments = directory.relativeSegments;
  const currentHref = directoryHref(segments);

  const breadcrumbs: string[] = [];
  if (segments.length === 0) {
    breadcrumbs.push('<li aria-current="page">Shared</li>');
  } else {
    breadcrumbs.push('<li><a href="/">Shared</a></li>');
  }
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === undefined) {
      continue;
    }
    const label = escapeHtml(segment);
    if (index === segments.length - 1) {
      breadcrumbs.push(`<li aria-current="page">${label}</li>`);
    } else {
      const href = directoryHref(segments.slice(0, index + 1));
      breadcrumbs.push(`<li><a href="${href}">${label}</a></li>`);
    }
  }

  const parentNavigation =
    segments.length === 0
      ? ''
      : `<p class="navigation"><a class="parent-link" href="${directoryHref(segments.slice(0, -1))}">Parent directory</a></p>`;

  let listing: string;
  if (entries.length === 0) {
    listing = '<p class="empty-state">This directory is empty.</p>';
  } else {
    const items = entries.map((entry) => {
      const entrySegments = [...segments, entry.name];
      const label = escapeHtml(entry.name);
      if (entry.kind === 'directory') {
        const href = directoryHref(entrySegments);
        return `<li class="entry entry-directory"><a class="entry-link" href="${href}">${label}/</a></li>`;
      }
      const href = fileHref(entrySegments);
      const downloadName = escapeHtml(entry.name);
      return `<li class="entry entry-file"><a class="entry-link" href="${href}" download="${downloadName}">${label}</a><span class="entry-size">${formatSize(entry.size)}</span></li>`;
    });
    listing = `<ul class="entries">\n${items.join('\n')}\n</ul>`;
  }

  const pathLabel = segments.length === 0 ? 'Shared' : segments.join(' / ');
  const title = `${escapeHtml(pathLabel)} — Quick File Server`;
  const uploadForm = `<section class="upload">
<h2>Upload files</h2>
<form action="${escapeHtml(currentHref)}" method="post" enctype="multipart/form-data">
<label for="upload-files">Choose files</label>
<input id="upload-files" type="file" name="files" multiple required>
<button type="submit">Upload</button>
</form>
</section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="${STATIC_PREFIX}app.css">
<script type="module" src="${STATIC_PREFIX}app.js"></script>
</head>
<body>
<main class="page">
<header>
<h1>Quick File Server</h1>
</header>
<nav aria-label="Breadcrumb">
<ol class="breadcrumbs">
${breadcrumbs.join('\n')}
</ol>
</nav>
${parentNavigation}
<section class="listing">
${listing}
</section>
${uploadForm}
</main>
</body>
</html>
`;
}

export function contentDisposition(filename: string): string {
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

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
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
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') {
    headers.set('content-length', String(new TextEncoder().encode(body).byteLength));
    return new Response(null, { status, headers });
  }
  return new Response(body, { status, headers });
}

function methodNotAllowed(): Response {
  const headers = new Headers({
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  headers.set('allow', 'GET, HEAD');
  return new Response('405 Method Not Allowed\n', { status: 405, headers });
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
  asAttachment: boolean,
): Response {
  const file = Bun.file(target.absolutePath);
  const headers = new Headers({
    'content-type': file.type || 'application/octet-stream',
    'content-length': String(target.size),
    'x-content-type-options': 'nosniff',
  });
  if (asAttachment) {
    headers.set('content-disposition', contentDisposition(filename));
  }

  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  return new Response(file, { status: 200, headers });
}

export function createHttpApp(options: HttpAppOptions): HttpApp {
  const rootAccess = new RootAccess(options.rootDir);
  const webAccess = new RootAccess(options.webDir);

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
        return htmlResponse(200, renderDirectoryListingHtml(target, entries), method);
      }
      const filename = segments[segments.length - 1] ?? path.basename(target.absolutePath);
      return serveFile(target, method, filename, true);
    } catch (error) {
      return errorResponse(error, method);
    }
  }

  return { fetch: handle };
}
