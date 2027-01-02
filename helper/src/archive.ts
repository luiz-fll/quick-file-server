import { createReadStream } from 'node:fs';
import {
  FsAccessError,
  parseDecodedPath,
  type ResolvedTarget,
  type RootAccess,
} from './fs-access.ts';

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const VERSION_NEEDED = 20;
const VERSION_MADE_BY = 20;
const COMPRESSION_STORE = 0;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const MAX_ZIP_BYTES = 0xffffffff;
const MAX_ZIP_ENTRIES = 0xffff;

const CRC32_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  CRC32_TABLE[index] = value >>> 0;
}

/** Feeds bytes into an in-progress CRC32 (initial state 0xffffffff, no final XOR). */
export function updateCrc32(previous: number, chunk: Uint8Array): number {
  let crc = previous;
  for (let index = 0; index < chunk.length; index += 1) {
    const byte = chunk[index] ?? 0;
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return crc >>> 0;
}

export function crc32(chunk: Uint8Array): number {
  return (updateCrc32(0xffffffff, chunk) ^ 0xffffffff) >>> 0;
}

function dosDateTime(modifiedMs: number): { time: number; date: number } {
  const date = new Date(Number.isFinite(modifiedMs) ? modifiedMs : 0);
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return {
    time:
      (date.getUTCHours() << 11) |
      (date.getUTCMinutes() << 5) |
      Math.floor(date.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | (month << 5) | day,
  };
}

function entryFlags(nameBytes: Uint8Array): number {
  const utf8Flag = nameBytes.some((byte) => byte >= 0x80) ? FLAG_UTF8 : 0;
  return FLAG_DATA_DESCRIPTOR | utf8Flag;
}

function localFileHeader(
  nameBytes: Uint8Array,
  flags: number,
  time: number,
  date: number,
): Uint8Array {
  const buffer = new Uint8Array(30 + nameBytes.byteLength);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, LOCAL_HEADER_SIGNATURE, true);
  view.setUint16(4, VERSION_NEEDED, true);
  view.setUint16(6, flags, true);
  view.setUint16(8, COMPRESSION_STORE, true);
  view.setUint16(10, time, true);
  view.setUint16(12, date, true);
  view.setUint32(14, 0, true);
  view.setUint32(18, 0, true);
  view.setUint32(22, 0, true);
  view.setUint16(26, nameBytes.byteLength, true);
  view.setUint16(28, 0, true);
  buffer.set(nameBytes, 30);
  return buffer;
}

function dataDescriptor(checksum: number, size: number): Uint8Array {
  const buffer = new Uint8Array(16);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, DATA_DESCRIPTOR_SIGNATURE, true);
  view.setUint32(4, checksum, true);
  view.setUint32(8, size, true);
  view.setUint32(12, size, true);
  return buffer;
}

interface CentralRecord {
  nameBytes: Uint8Array;
  flags: number;
  time: number;
  date: number;
  checksum: number;
  size: number;
  localOffset: number;
}

function centralDirectoryHeader(record: CentralRecord): Uint8Array {
  const buffer = new Uint8Array(46 + record.nameBytes.byteLength);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, CENTRAL_HEADER_SIGNATURE, true);
  view.setUint16(4, VERSION_MADE_BY, true);
  view.setUint16(6, VERSION_NEEDED, true);
  view.setUint16(8, record.flags, true);
  view.setUint16(10, COMPRESSION_STORE, true);
  view.setUint16(12, record.time, true);
  view.setUint16(14, record.date, true);
  view.setUint32(16, record.checksum, true);
  view.setUint32(20, record.size, true);
  view.setUint32(24, record.size, true);
  view.setUint16(28, record.nameBytes.byteLength, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, record.localOffset, true);
  buffer.set(record.nameBytes, 46);
  return buffer;
}

function endOfCentralDirectory(count: number, size: number, offset: number): Uint8Array {
  const buffer = new Uint8Array(22);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, EOCD_SIGNATURE, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  view.setUint16(20, 0, true);
  return buffer;
}

export interface ArchiveFileEntry {
  archiveName: string;
  absolutePath: string;
  size: number;
  modifiedMs: number;
}

export interface ArchivePlan {
  filename: string;
  files: ArchiveFileEntry[];
}

async function* zipChunks(entries: readonly ArchiveFileEntry[]): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  const centralRecords: CentralRecord[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.archiveName);
    const { time, date } = dosDateTime(entry.modifiedMs);
    const flags = entryFlags(nameBytes);
    const localOffset = offset;
    const header = localFileHeader(nameBytes, flags, time, date);
    offset += header.byteLength;
    yield header;

    let crcState = 0xffffffff;
    let size = 0;
    for await (const chunk of createReadStream(entry.absolutePath)) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      crcState = updateCrc32(crcState, bytes);
      size += bytes.byteLength;
      offset += bytes.byteLength;
      if (offset > MAX_ZIP_BYTES) {
        throw new Error('Archive exceeds the ZIP size limit.');
      }
      yield bytes;
    }
    const checksum = (crcState ^ 0xffffffff) >>> 0;
    const descriptor = dataDescriptor(checksum, size);
    offset += descriptor.byteLength;
    yield descriptor;

    centralRecords.push({ nameBytes, flags, time, date, checksum, size, localOffset });
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const record of centralRecords) {
    const bytes = centralDirectoryHeader(record);
    centralSize += bytes.byteLength;
    yield bytes;
  }
  yield endOfCentralDirectory(centralRecords.length, centralSize, centralOffset);
}

/** Streams a store-method ZIP without buffering file contents. */
export function createZipStream(entries: readonly ArchiveFileEntry[]): ReadableStream<Uint8Array> {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error('Archive exceeds the ZIP entry limit.');
  }

  const encoder = new TextEncoder();
  let estimatedBytes = 22;
  for (const entry of entries) {
    const nameLength = encoder.encode(entry.archiveName).byteLength;
    if (nameLength === 0 || nameLength > 0xffff) {
      throw new Error('Invalid archive entry name.');
    }
    estimatedBytes += 30 + nameLength + 16 + entry.size + 46 + nameLength;
    if (estimatedBytes > MAX_ZIP_BYTES) {
      throw new Error('Archive exceeds the ZIP size limit.');
    }
  }

  const iterator = zipChunks(entries);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}

export function parseArchiveQuery(url: URL): { dir: string; entries: string[] } {
  const dir = url.searchParams.get('dir');
  if (dir === null || dir.length === 0) {
    throw new FsAccessError(
      400,
      'invalid-archive-request',
      'Archive request requires a dir parameter.',
    );
  }
  const entries = url.searchParams.getAll('entry');
  if (entries.some((entry) => entry.length === 0)) {
    throw new FsAccessError(
      400,
      'invalid-archive-request',
      'Archive entry names must not be empty.',
    );
  }
  return { dir, entries };
}

/** `entry` is interpreted relative to `dir`; a leading "/" is accepted as the same relative path. */
function resolveArchiveTarget(
  rootAccess: RootAccess,
  dirSegments: readonly string[],
  rawEntry: string,
): { target: ResolvedTarget; prefixSegments: string[] } {
  const prefixSegments = parseDecodedPath(rawEntry.startsWith('/') ? rawEntry : `/${rawEntry}`);
  return {
    target: rootAccess.resolveSegments([...dirSegments, ...prefixSegments]),
    prefixSegments,
  };
}

function collectFiles(
  rootAccess: RootAccess,
  target: ResolvedTarget,
  prefixSegments: readonly string[],
  files: ArchiveFileEntry[],
  activeDirectories: Set<string>,
): void {
  if (target.kind === 'file') {
    files.push({
      archiveName: prefixSegments.join('/'),
      absolutePath: target.absolutePath,
      size: target.size,
      modifiedMs: target.modifiedMs,
    });
    return;
  }

  if (activeDirectories.has(target.absolutePath)) {
    return;
  }
  activeDirectories.add(target.absolutePath);
  try {
    for (const { name, target: child } of rootAccess.listDirectoryEntries(target)) {
      collectFiles(rootAccess, child, [...prefixSegments, name], files, activeDirectories);
    }
  } finally {
    activeDirectories.delete(target.absolutePath);
  }
}

/** Resolves and validates all archive targets before any response bytes are produced. */
export function resolveArchiveRequest(rootAccess: RootAccess, url: URL): ArchivePlan {
  const { dir, entries } = parseArchiveQuery(url);
  const dirSegments = parseDecodedPath(dir.startsWith('/') ? dir : `/${dir}`);
  const directory = rootAccess.resolveSegments(dirSegments);
  if (directory.kind !== 'directory') {
    throw new FsAccessError(400, 'not-a-directory', 'Archive directory must be a directory.');
  }

  let targets: Array<{ target: ResolvedTarget; prefixSegments: string[] }>;
  let filename: string;

  if (entries.length === 0) {
    if (dirSegments.length === 0) {
      targets = rootAccess.listDirectoryEntries(directory).map(({ name, target }) => ({
        target,
        prefixSegments: [name],
      }));
      filename = 'quick-files.zip';
    } else {
      const folderName = dirSegments[dirSegments.length - 1] ?? '';
      targets = [{ target: directory, prefixSegments: [folderName] }];
      filename = `${folderName}.zip`;
    }
  } else {
    targets = entries.map((entry) => resolveArchiveTarget(rootAccess, dirSegments, entry));
    const singleDirectory = targets.length === 1 && targets[0]?.target.kind === 'directory';
    const singlePrefix = singleDirectory ? targets[0]?.prefixSegments : undefined;
    filename =
      singlePrefix !== undefined
        ? `${singlePrefix[singlePrefix.length - 1] ?? 'folder'}.zip`
        : 'quick-files.zip';
  }

  const files: ArchiveFileEntry[] = [];
  const activeDirectories = new Set<string>();
  for (const { target, prefixSegments } of targets) {
    collectFiles(rootAccess, target, prefixSegments, files, activeDirectories);
  }
  files.sort((left, right) => {
    if (left.archiveName < right.archiveName) return -1;
    if (left.archiveName > right.archiveName) return 1;
    return 0;
  });
  return { filename, files };
}
