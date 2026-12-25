import { randomUUID } from 'node:crypto';
import { type FileHandle, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { ResolvedTarget } from './fs-access.ts';
import { MultipartError, type MultipartPart, parseMultipartRequest } from './multipart.ts';

export class UploadError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'UploadError';
    this.status = status;
    this.code = code;
  }
}

interface ActiveUpload {
  filename: string;
  handle: FileHandle | undefined;
  tempPath: string | undefined;
  fileOffset: number;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function normalizeUploadError(error: unknown): Error {
  if (error instanceof UploadError || error instanceof MultipartError) {
    return error;
  }

  const code = errorCode(error);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return new UploadError(403, 'upload-forbidden', 'The target directory is not writable.');
  }
  return new UploadError(500, 'upload-failed', 'Could not save the uploaded file.');
}

export function sanitizeUploadFilename(rawName: string): string {
  if (rawName.length === 0 || rawName.includes('\0')) {
    throw new UploadError(400, 'invalid-filename', 'Uploaded filename is not allowed.');
  }

  const separatorIndex = Math.max(rawName.lastIndexOf('/'), rawName.lastIndexOf('\\'));
  const baseName = separatorIndex === -1 ? rawName : rawName.slice(separatorIndex + 1);
  if (baseName.length === 0 || baseName === '.' || baseName === '..') {
    throw new UploadError(400, 'invalid-filename', 'Uploaded filename is not allowed.');
  }
  return baseName;
}

export function uploadCandidateName(filename: string, index: number): string {
  if (index === 0) {
    return filename;
  }

  const extension = path.extname(filename);
  if (extension.length === 0) {
    return `${filename} (${index})`;
  }
  const stem = filename.slice(0, filename.length - extension.length);
  return `${stem} (${index})${extension}`;
}

async function createTempFile(
  directoryPath: string,
): Promise<{ handle: FileHandle; tempPath: string }> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const tempPath = path.join(directoryPath, `.qfs-upload-${randomUUID()}.tmp`);
    try {
      const handle = await open(tempPath, 'wx');
      return { handle, tempPath };
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        continue;
      }
      throw error;
    }
  }
  throw new Error('Could not allocate a unique temporary upload name.');
}

async function writeChunk(upload: ActiveUpload, chunk: Uint8Array): Promise<void> {
  const handle = upload.handle;
  if (handle === undefined) {
    throw new Error('Upload temp file is not open.');
  }

  let offset = 0;
  while (offset < chunk.length) {
    const { bytesWritten } = await handle.write(
      chunk,
      offset,
      chunk.length - offset,
      upload.fileOffset,
    );
    if (bytesWritten <= 0) {
      throw new Error('Upload write made no progress.');
    }
    offset += bytesWritten;
    upload.fileOffset += bytesWritten;
  }
}

async function cleanupUpload(upload: ActiveUpload): Promise<void> {
  const handle = upload.handle;
  upload.handle = undefined;
  if (handle !== undefined) {
    try {
      await handle.close();
    } catch {
      // Best-effort cleanup.
    }
  }

  const tempPath = upload.tempPath;
  upload.tempPath = undefined;
  if (tempPath !== undefined) {
    try {
      await unlink(tempPath);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        // Best-effort cleanup; the upload error is reported separately.
      }
    }
  }
}

async function reservePath(
  directoryPath: string,
  filename: string,
): Promise<{ finalName: string; finalPath: string; placeholder: FileHandle }> {
  for (let index = 0; ; index += 1) {
    const finalName = uploadCandidateName(filename, index);
    const finalPath = path.join(directoryPath, finalName);
    try {
      const placeholder = await open(finalPath, 'wx');
      return { finalName, finalPath, placeholder };
    } catch (error) {
      const code = errorCode(error);
      if (code === 'EEXIST' || code === 'EISDIR') {
        continue;
      }
      throw error;
    }
  }
}

async function finalizeUpload(directoryPath: string, upload: ActiveUpload): Promise<string> {
  const tempPath = upload.tempPath;
  if (tempPath === undefined) {
    throw new Error('Upload temp path is missing.');
  }

  if (upload.handle !== undefined) {
    const handle = upload.handle;
    await handle.close();
    upload.handle = undefined;
  }

  let reservation: { finalName: string; finalPath: string; placeholder: FileHandle } | undefined;
  try {
    reservation = await reservePath(directoryPath, upload.filename);
    await reservation.placeholder.close();
    await rename(tempPath, reservation.finalPath);
    upload.tempPath = undefined;
    return reservation.finalName;
  } catch (error) {
    if (reservation !== undefined) {
      try {
        await reservation.placeholder.close();
      } catch {
        // Best-effort cleanup.
      }
      try {
        await unlink(reservation.finalPath);
      } catch (cleanupError) {
        if (errorCode(cleanupError) !== 'ENOENT') {
          // Best-effort cleanup.
        }
      }
    }
    throw error;
  }
}

export async function saveUploads(directoryPath: string, request: Request): Promise<string[]> {
  const saved: string[] = [];
  let activeUpload: ActiveUpload | undefined;

  try {
    await parseMultipartRequest(request, {
      async onPartStart(part: MultipartPart) {
        if (part.filename === undefined) {
          activeUpload = undefined;
          return;
        }

        const filename = sanitizeUploadFilename(part.filename);
        const { handle, tempPath } = await createTempFile(directoryPath);
        activeUpload = { filename, handle, tempPath, fileOffset: 0 };
      },

      async onPartData(part: MultipartPart, chunk: Uint8Array) {
        if (part.filename === undefined) {
          return;
        }

        const upload = activeUpload;
        if (upload === undefined) {
          return;
        }
        try {
          await writeChunk(upload, chunk);
        } catch (error) {
          activeUpload = undefined;
          await cleanupUpload(upload);
          throw normalizeUploadError(error);
        }
      },

      async onPartEnd(part: MultipartPart) {
        if (part.filename === undefined) {
          return;
        }

        const upload = activeUpload;
        activeUpload = undefined;
        if (upload === undefined) {
          return;
        }
        try {
          const savedName = await finalizeUpload(directoryPath, upload);
          saved.push(savedName);
        } catch (error) {
          await cleanupUpload(upload);
          throw normalizeUploadError(error);
        }
      },
    });
    return saved;
  } catch (error) {
    if (activeUpload !== undefined) {
      const upload = activeUpload;
      activeUpload = undefined;
      await cleanupUpload(upload);
    }
    throw normalizeUploadError(error);
  }
}

export async function handleUpload(request: Request, directory: ResolvedTarget): Promise<Response> {
  if (directory.kind !== 'directory') {
    throw new UploadError(400, 'not-a-directory', 'Upload target must be a directory.');
  }

  const saved = await saveUploads(directory.absolutePath, request);
  return new Response(JSON.stringify({ saved }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
