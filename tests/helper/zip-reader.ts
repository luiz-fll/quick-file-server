export interface ZipEntryInfo {
  name: string;
  flags: number;
  method: number;
  crc32: number;
  size: number;
  descriptorCrc32: number;
  descriptorCompressedSize: number;
  descriptorUncompressedSize: number;
  data: Uint8Array;
}

export interface ZipArchive {
  entries: ZipEntryInfo[];
  byName: Map<string, ZipEntryInfo>;
}

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;

function independentCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP reader that verifies CRC32, store method, and bit-3 data descriptors. */
export function readZip(bytes: Uint8Array): ZipArchive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  let eocdOffset = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('EOCD signature not found');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('Central directory extends past EOCD');
  }

  const entries: ZipEntryInfo[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(cursor, true) !== CENTRAL_HEADER_SIGNATURE) {
      throw new Error(`Invalid central directory header at ${cursor}`);
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));

    if (view.getUint32(localOffset, true) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`Invalid local header for ${name}`);
    }
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    if (localFlags !== flags || localMethod !== method || localMethod !== 0) {
      throw new Error(`Header mismatch or unsupported compression for ${name}`);
    }
    if (
      decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)) !== name
    ) {
      throw new Error(`Local and central names differ for ${name}`);
    }

    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(dataStart, dataStart + compressedSize);
    if (data.byteLength !== compressedSize || uncompressedSize !== compressedSize) {
      throw new Error(`Unexpected size for ${name}`);
    }
    if (independentCrc32(data) !== crc) {
      throw new Error(`CRC32 mismatch for ${name}`);
    }

    const descriptorOffset = dataStart + compressedSize;
    const descriptorCrc32 = view.getUint32(descriptorOffset + 4, true);
    const descriptorCompressedSize = view.getUint32(descriptorOffset + 8, true);
    const descriptorUncompressedSize = view.getUint32(descriptorOffset + 12, true);
    if (
      (flags & 0x0008) !== 0 &&
      (view.getUint32(descriptorOffset, true) !== DATA_DESCRIPTOR_SIGNATURE ||
        descriptorCrc32 !== crc ||
        descriptorCompressedSize !== compressedSize ||
        descriptorUncompressedSize !== uncompressedSize)
    ) {
      throw new Error(`Invalid data descriptor for ${name}`);
    }

    entries.push({
      name,
      flags,
      method,
      crc32: crc,
      size: uncompressedSize,
      descriptorCrc32,
      descriptorCompressedSize,
      descriptorUncompressedSize,
      data,
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  if (cursor !== centralOffset + centralSize) {
    throw new Error('Central directory size does not match entry count');
  }
  return { entries, byName: new Map(entries.map((entry) => [entry.name, entry])) };
}
