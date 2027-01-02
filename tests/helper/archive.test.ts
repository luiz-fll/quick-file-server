import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, createZipStream, updateCrc32 } from '../../helper/src/archive.ts';
import { readZip } from './zip-reader.ts';

const encoder = new TextEncoder();

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

describe('CRC32', () => {
  test('matches standard check values and supports incremental updates', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);

    const full = encoder.encode('The quick brown fox jumps over the lazy dog');
    let state = 0xffffffff;
    for (const chunk of [full.subarray(0, 9), full.subarray(9, 27), full.subarray(27)]) {
      state = updateCrc32(state, chunk);
    }
    expect((state ^ 0xffffffff) >>> 0).toBe(crc32(full));
  });
});

describe('streaming ZIP writer', () => {
  test('writes store-method entries with bit-3 descriptors and UTF-8 flag for non-ASCII names', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-zip-'));
    try {
      const asciiPath = path.join(dir, 'a.txt');
      const unicodePath = path.join(dir, 'relatório.bin');
      const asciiBytes = new Uint8Array([0, 1, 2, 255, 10, 13]);
      const unicodeBytes = encoder.encode('conteúdo com acentuação');
      writeFileSync(asciiPath, asciiBytes);
      writeFileSync(unicodePath, unicodeBytes);

      const stream = createZipStream([
        {
          archiveName: 'Photos/a.txt',
          absolutePath: asciiPath,
          size: asciiBytes.byteLength,
          modifiedMs: Date.UTC(2026, 0, 2, 12, 30, 0),
        },
        {
          archiveName: 'Photos/relatório.bin',
          absolutePath: unicodePath,
          size: unicodeBytes.byteLength,
          modifiedMs: Date.UTC(2026, 0, 2, 12, 30, 0),
        },
      ]);

      const archive = readZip(await collectStream(stream));
      expect(archive.entries.map((entry) => entry.name)).toEqual([
        'Photos/a.txt',
        'Photos/relatório.bin',
      ]);
      expect(archive.byName.get('Photos/a.txt')?.data).toEqual(asciiBytes);
      expect(archive.byName.get('Photos/relatório.bin')?.data).toEqual(unicodeBytes);
      expect(archive.byName.get('Photos/a.txt')?.flags).toBe(0x0008);
      expect(archive.byName.get('Photos/relatório.bin')?.flags).toBe(0x0808);
      for (const entry of archive.entries) {
        expect(entry.method).toBe(0);
        expect(entry.descriptorCrc32).toBe(entry.crc32);
        expect(entry.size).toBe(entry.data.byteLength);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('produces a valid empty archive when there are no files', async () => {
    const bytes = await collectStream(createZipStream([]));
    expect(bytes.byteLength).toBe(22);
    expect(readZip(bytes).entries).toEqual([]);
  });

  test('surfaces file read failures as a stream error', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-zip-'));
    try {
      const missingPath = path.join(dir, 'gone.txt');
      const stream = createZipStream([
        {
          archiveName: 'gone.txt',
          absolutePath: missingPath,
          size: 10,
          modifiedMs: 0,
        },
      ]);
      await expect(collectStream(stream)).rejects.toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('supports consumer cancellation', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-zip-'));
    try {
      const filePath = path.join(dir, 'large.bin');
      writeFileSync(filePath, new Uint8Array(256 * 1024));
      const stream = createZipStream([
        { archiveName: 'large.bin', absolutePath: filePath, size: 256 * 1024, modifiedMs: 0 },
      ]);
      const reader = stream.getReader();
      expect((await reader.read()).done).toBe(false);
      await reader.cancel();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
