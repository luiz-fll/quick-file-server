export interface DirectoryEntry {
  name: string;
  kind: 'directory' | 'file';
  size: number;
  path: string;
}

export interface DirectoryListing {
  path: string;
  segments: string[];
  entries: DirectoryEntry[];
}

export interface UploadResult {
  saved: string[];
}

export class RequestError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'RequestError';
    this.status = status;
    this.detail = detail;
  }
}

function isDirectoryEntry(value: unknown): value is DirectoryEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.name === 'string' &&
    (entry.kind === 'directory' || entry.kind === 'file') &&
    typeof entry.size === 'number' &&
    typeof entry.path === 'string'
  );
}

function isDirectoryListing(value: unknown): value is DirectoryListing {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const listing = value as Record<string, unknown>;
  return (
    typeof listing.path === 'string' &&
    Array.isArray(listing.segments) &&
    listing.segments.every((segment) => typeof segment === 'string') &&
    Array.isArray(listing.entries) &&
    listing.entries.every(isDirectoryEntry)
  );
}

async function responseDetail(response: Response): Promise<string> {
  try {
    return (await response.text()).trim();
  } catch {
    return '';
  }
}

export async function fetchDirectory(path: string): Promise<DirectoryListing> {
  const response = await fetch(path, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new RequestError(response.status, await responseDetail(response));
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RequestError(response.status, 'invalid-json');
  }
  if (!isDirectoryListing(payload)) {
    throw new RequestError(response.status, 'unexpected-listing-shape');
  }
  return payload;
}

export async function uploadFiles(
  directoryPath: string,
  files: readonly File[],
): Promise<UploadResult> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file, file.name);
  }

  const response = await fetch(directoryPath, {
    method: 'POST',
    body: form,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new RequestError(response.status, await responseDetail(response));
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RequestError(response.status, 'invalid-json');
  }
  if (typeof payload !== 'object' || payload === null) {
    throw new RequestError(response.status, 'unexpected-upload-shape');
  }
  const savedValue = (payload as { saved?: unknown }).saved;
  if (!Array.isArray(savedValue)) {
    throw new RequestError(response.status, 'unexpected-upload-shape');
  }
  return {
    saved: savedValue.filter((name): name is string => typeof name === 'string'),
  };
}

export function describeLoadError(error: unknown): string {
  if (error instanceof RequestError) {
    if (error.status === 404) {
      return 'This folder or file could not be found.';
    }
    if (error.status === 403) {
      return 'Access to this folder is not allowed.';
    }
    return `The server returned HTTP ${error.status}.`;
  }
  return 'Could not reach the server. Check the connection and try again.';
}

export function describeUploadError(error: unknown): string {
  if (error instanceof RequestError) {
    if (error.status === 400) {
      return 'Upload failed: the upload was invalid or incomplete.';
    }
    if (error.status === 403) {
      return 'Upload failed: this folder is not writable.';
    }
    if (error.status === 404) {
      return 'Upload failed: this folder no longer exists.';
    }
    if (error.status === 405) {
      return 'Upload failed: uploads are not allowed in this location.';
    }
    return `Upload failed: the server returned HTTP ${error.status}.`;
  }
  return 'Upload failed: could not reach the server.';
}
