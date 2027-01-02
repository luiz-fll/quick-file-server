import { type Dirent, readdirSync, realpathSync, type Stats, statSync } from 'node:fs';
import path from 'node:path';

export type EntryKind = 'directory' | 'file';

export class FsAccessError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FsAccessError';
    this.status = status;
    this.code = code;
  }
}

export interface ResolvedTarget {
  absolutePath: string;
  relativePath: string;
  relativeSegments: string[];
  kind: EntryKind;
  size: number;
  modifiedMs: number;
}

export interface DirectoryEntry {
  name: string;
  kind: EntryKind;
  size: number;
}

export interface ResolvedDirectoryEntry {
  name: string;
  target: ResolvedTarget;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateSegments(segments: readonly string[]): void {
  for (const segment of segments) {
    if (segment.includes('\0')) {
      throw new FsAccessError(400, 'invalid-path', 'Request path contains a NUL byte.');
    }
    if (segment.length === 0 || segment.includes('/') || segment.includes(path.sep)) {
      throw new FsAccessError(
        400,
        'invalid-path',
        'Path segments must not be empty or contain separators.',
      );
    }
    if (segment === '..') {
      throw new FsAccessError(400, 'path-traversal', 'Parent-directory segments are not allowed.');
    }
    if (segment.startsWith('.')) {
      throw new FsAccessError(404, 'not-found', 'Entry not found.');
    }
  }
}

export function parseDecodedPath(decoded: string): string[] {
  if (typeof decoded !== 'string' || !decoded.startsWith('/')) {
    throw new FsAccessError(400, 'invalid-path', 'Request path must start with "/".');
  }
  if (decoded.includes('\0')) {
    throw new FsAccessError(400, 'invalid-path', 'Request path contains a NUL byte.');
  }
  if (decoded.startsWith('//')) {
    throw new FsAccessError(400, 'absolute-path', 'Absolute paths are not allowed.');
  }

  const segments = decoded
    .split('/')
    .slice(1)
    .filter((segment) => segment.length > 0);

  validateSegments(segments);
  return segments;
}

export function parseRequestPath(rawPath: string): string[] {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw new FsAccessError(400, 'invalid-path', 'Request path contains invalid percent-encoding.');
  }
  return parseDecodedPath(decoded);
}

export function canonicalizeRoot(rootDir: string): string {
  let canonical: string;
  try {
    canonical = realpathSync(rootDir);
  } catch (error) {
    throw new FsAccessError(
      500,
      'invalid-root',
      `Cannot resolve root directory: ${describeError(error)}`,
    );
  }

  let stats: Stats;
  try {
    stats = statSync(canonical);
  } catch (error) {
    throw new FsAccessError(
      500,
      'invalid-root',
      `Cannot inspect root directory: ${describeError(error)}`,
    );
  }
  if (!stats.isDirectory()) {
    throw new FsAccessError(500, 'invalid-root', `Root path is not a directory: ${rootDir}`);
  }
  return canonical;
}

function statTarget(canonicalPath: string): Stats {
  try {
    return statSync(canonicalPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') {
      throw new FsAccessError(403, 'forbidden', 'Access to the requested path is denied.');
    }
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
      throw new FsAccessError(404, 'not-found', 'Entry not found.');
    }
    throw new FsAccessError(500, 'filesystem-error', 'Could not inspect the requested path.');
  }
}

function resolveCandidate(root: string, candidatePath: string): ResolvedTarget {
  let canonical: string;
  try {
    canonical = realpathSync(candidatePath);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') {
      throw new FsAccessError(403, 'forbidden', 'Access to the requested path is denied.');
    }
    if (
      code === 'ENOENT' ||
      code === 'ENOTDIR' ||
      code === 'ELOOP' ||
      code === 'ENAMETOOLONG' ||
      code === 'EINVAL'
    ) {
      throw new FsAccessError(404, 'not-found', 'Entry not found.');
    }
    throw new FsAccessError(500, 'filesystem-error', 'Could not resolve the requested path.');
  }

  const relative = path.relative(root, canonical);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new FsAccessError(403, 'outside-root', 'Requested path is outside the shared folder.');
  }

  const relativeSegments = relative === '' ? [] : relative.split(path.sep);
  if (relativeSegments.some((segment) => segment.startsWith('.'))) {
    throw new FsAccessError(404, 'not-found', 'Entry not found.');
  }

  const stats = statTarget(canonical);
  let kind: EntryKind;
  if (stats.isDirectory()) {
    kind = 'directory';
  } else if (stats.isFile()) {
    kind = 'file';
  } else {
    throw new FsAccessError(404, 'not-found', 'Entry not found.');
  }

  return {
    absolutePath: canonical,
    relativePath: relativeSegments.join('/'),
    relativeSegments,
    kind,
    size: stats.size,
    modifiedMs: stats.mtimeMs,
  };
}

export class RootAccess {
  readonly canonicalRoot: string;

  constructor(rootDir: string) {
    this.canonicalRoot = canonicalizeRoot(rootDir);
  }

  resolveRequestPath(rawPath: string): ResolvedTarget {
    return this.resolveSegments(parseRequestPath(rawPath));
  }

  resolveSegments(segments: readonly string[]): ResolvedTarget {
    validateSegments(segments);
    if (segments.length === 0) {
      return resolveCandidate(this.canonicalRoot, this.canonicalRoot);
    }
    return resolveCandidate(this.canonicalRoot, path.join(this.canonicalRoot, ...segments));
  }

  listDirectoryEntries(directory: ResolvedTarget): ResolvedDirectoryEntry[] {
    if (directory.kind !== 'directory') {
      throw new FsAccessError(400, 'not-a-directory', 'Requested path is not a directory.');
    }

    let dirents: Dirent[];
    try {
      dirents = readdirSync(directory.absolutePath, { withFileTypes: true });
    } catch (error) {
      const code = errorCode(error);
      if (code === 'EACCES' || code === 'EPERM') {
        throw new FsAccessError(403, 'forbidden', 'Access to the requested directory is denied.');
      }
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new FsAccessError(404, 'not-found', 'Entry not found.');
      }
      throw new FsAccessError(500, 'filesystem-error', 'Could not read the requested directory.');
    }

    const entries: ResolvedDirectoryEntry[] = [];
    for (const dirent of dirents) {
      if (dirent.name.startsWith('.')) {
        continue;
      }

      let target: ResolvedTarget;
      try {
        target = resolveCandidate(
          this.canonicalRoot,
          path.join(directory.absolutePath, dirent.name),
        );
      } catch (error) {
        if (error instanceof FsAccessError) {
          continue;
        }
        throw error;
      }

      entries.push({ name: dirent.name, target });
    }

    entries.sort((left, right) => {
      if (left.target.kind !== right.target.kind) {
        return left.target.kind === 'directory' ? -1 : 1;
      }
      if (left.name < right.name) {
        return -1;
      }
      if (left.name > right.name) {
        return 1;
      }
      return 0;
    });

    return entries;
  }

  listDirectory(directory: ResolvedTarget): DirectoryEntry[] {
    return this.listDirectoryEntries(directory).map(({ name, target }) => ({
      name,
      kind: target.kind,
      size: target.kind === 'file' ? target.size : 0,
    }));
  }
}
