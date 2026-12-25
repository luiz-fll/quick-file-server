import { describe, expect, test } from 'bun:test';
import {
  isMultipartFormData,
  MultipartError,
  type MultipartPart,
  parseMultipartBoundary,
  parseMultipartStream,
} from '../../helper/src/multipart.ts';

const encoder = new TextEncoder();

interface PartSpec {
  name: string;
  filename?: string;
  contentType?: string;
  data: Uint8Array | string;
  disposition?: string;
  extendedFilename?: string;
}

function toBytes(value: Uint8Array | string): Uint8Array {
  return typeof value === 'string' ? encoder.encode(value) : value;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) {
    length += part.length;
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function buildMultipart(boundary: string, parts: readonly PartSpec[], suffix = '\r\n'): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    const disposition =
      part.disposition ??
      `form-data; name="${part.name}"${
        part.extendedFilename !== undefined
          ? `; filename*=UTF-8''${part.extendedFilename}`
          : part.filename !== undefined
            ? `; filename="${part.filename}"`
            : ''
      }`;
    chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n`));
    if (part.contentType !== undefined) {
      chunks.push(encoder.encode(`Content-Type: ${part.contentType}\r\n`));
    }
    chunks.push(encoder.encode('\r\n'));
    chunks.push(toBytes(part.data));
    chunks.push(encoder.encode('\r\n'));
  }
  chunks.push(encoder.encode(`--${boundary}--${suffix}`));
  return concat(chunks);
}

function chunkBytes(bytes: Uint8Array, chunkSize: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(bytes.slice(offset, offset + chunkSize));
  }
  return chunks;
}

function streamFromChunks(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];
      index += 1;
      if (chunk === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
    },
  });
}

interface CollectedPart {
  part: MultipartPart;
  chunks: Uint8Array[];
  started: boolean;
  ended: boolean;
}

async function collect(
  chunks: readonly Uint8Array[],
  boundary: string,
): Promise<{ parts: CollectedPart[]; events: string[] }> {
  const parts: CollectedPart[] = [];
  const events: string[] = [];

  await parseMultipartStream(streamFromChunks(chunks), boundary, {
    onPartStart(part) {
      parts.push({ part: { ...part }, chunks: [], started: true, ended: false });
      events.push(`start:${part.filename ?? part.name}`);
    },
    onPartData(part, chunk) {
      const current = parts[parts.length - 1];
      if (
        current === undefined ||
        current.part.name !== part.name ||
        current.part.filename !== part.filename
      ) {
        throw new Error('onPartData called without a matching active part');
      }
      current.chunks.push(chunk.slice());
      events.push(`data:${chunk.length}`);
    },
    onPartEnd(part) {
      const current = parts[parts.length - 1];
      if (
        current === undefined ||
        current.part.name !== part.name ||
        current.part.filename !== part.filename
      ) {
        throw new Error('onPartEnd called without a matching active part');
      }
      current.ended = true;
      events.push(`end:${part.filename ?? part.name}`);
    },
  });

  return { parts, events };
}

function partData(part: CollectedPart): Uint8Array {
  return concat(part.chunks);
}

function expectMultipartError(
  action: () => Promise<unknown>,
  expectedCode?: string,
): Promise<void> {
  return (async () => {
    let caught: unknown;
    try {
      await action();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MultipartError);
    if (caught instanceof MultipartError && expectedCode !== undefined) {
      expect(caught.code).toBe(expectedCode);
    }
  })();
}

describe('multipart content type parsing', () => {
  test('extracts quoted and unquoted boundaries and detects multipart form data', () => {
    expect(parseMultipartBoundary('multipart/form-data; boundary=abc123')).toBe('abc123');
    expect(parseMultipartBoundary('Multipart/Form-Data; charset=utf-8; boundary="a b;c"')).toBe(
      'a b;c',
    );
    expect(isMultipartFormData('multipart/form-data; boundary=abc')).toBe(true);
    expect(isMultipartFormData('text/plain')).toBe(false);
    expect(isMultipartFormData(null)).toBe(false);
  });

  test('rejects missing or invalid boundary parameters', () => {
    for (const contentType of [
      null,
      '',
      'text/plain; boundary=abc',
      'multipart/form-data',
      'multipart/form-data; boundary=',
    ]) {
      expect(() => parseMultipartBoundary(contentType)).toThrow(MultipartError);
    }
  });
});

describe('streaming multipart parser', () => {
  test('parses a single file split into one-byte chunks without corrupting binary data', async () => {
    const boundary = '----BoundarySingle';
    const binary = new Uint8Array(512);
    for (let index = 0; index < binary.length; index += 1) {
      binary[index] = index % 256;
    }
    const payload = concat([
      binary,
      encoder.encode(
        `\r\n--${boundary}X\r\nnot the boundary\r\n--${boundary.slice(0, -1)}Z\r\n--${boundary}-`,
      ),
    ]);
    const body = buildMultipart(boundary, [
      {
        name: 'files',
        filename: 'report.bin',
        contentType: 'application/octet-stream',
        data: payload,
      },
    ]);

    const { parts, events } = await collect(chunkBytes(body, 1), boundary);

    expect(parts).toHaveLength(1);
    const only = parts[0];
    expect(only).toBeDefined();
    if (only === undefined) {
      return;
    }
    expect(only.part).toEqual({
      name: 'files',
      filename: 'report.bin',
      contentType: 'application/octet-stream',
    });
    expect(partData(only)).toEqual(payload);
    expect(only.ended).toBe(true);
    expect(events.filter((event) => event.startsWith('data:')).length).toBeGreaterThan(1);
  });

  test('parses multiple files and fields and preserves part order', async () => {
    const boundary = 'BoundaryMulti';
    const first = new Uint8Array([0, 255, 13, 10, 1, 2, 3]);
    const second = encoder.encode('second file contents\nwith newline');
    const body = buildMultipart(boundary, [
      { name: 'files', filename: 'a.bin', data: first },
      { name: 'description', data: 'field value' },
      { name: 'files', filename: 'b.txt', contentType: 'text/plain', data: second },
    ]);

    const { parts } = await collect(chunkBytes(body, 7), boundary);

    expect(parts.map((part) => part.part)).toEqual([
      { name: 'files', filename: 'a.bin' },
      { name: 'description' },
      { name: 'files', filename: 'b.txt', contentType: 'text/plain' },
    ]);
    expect(partData(parts[0] as CollectedPart)).toEqual(first);
    expect(partData(parts[1] as CollectedPart)).toEqual(encoder.encode('field value'));
    expect(partData(parts[2] as CollectedPart)).toEqual(second);
    expect(parts.every((part) => part.ended)).toBe(true);
  });

  test('decodes extended UTF-8 filenames', async () => {
    const boundary = 'BoundaryUtf8';
    const body = buildMultipart(boundary, [
      {
        name: 'files',
        extendedFilename: 'relat%C3%B3rio%20final.pdf',
        data: 'pdf-bytes',
      },
    ]);

    const { parts } = await collect([body], boundary);

    expect(parts).toHaveLength(1);
    expect(parts[0]?.part.filename).toBe('relatório final.pdf');
  });

  test('emits file data incrementally before the request body is fully consumed', async () => {
    const boundary = 'BoundaryStreaming';
    const large = new Uint8Array(64 * 1024);
    for (let index = 0; index < large.length; index += 1) {
      large[index] = index % 251;
    }
    const chunks = chunkBytes(
      buildMultipart(boundary, [{ name: 'files', filename: 'large.bin', data: large }]),
      1024,
    );
    let pulled = 0;
    let firstDataPull = -1;
    let received = 0;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[pulled];
        pulled += 1;
        if (chunk === undefined) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });

    let partRef: MultipartPart | undefined;
    await parseMultipartStream(stream, boundary, {
      onPartStart(part) {
        partRef = part;
      },
      onPartData(part, chunk) {
        if (part !== partRef) {
          throw new Error('unexpected part');
        }
        if (firstDataPull === -1) {
          firstDataPull = pulled;
        }
        received += chunk.length;
      },
    });

    expect(received).toBe(large.length);
    expect(firstDataPull).toBeGreaterThan(0);
    expect(firstDataPull).toBeLessThan(chunks.length);
  });

  test('accepts an empty multipart body and ignores the epilogue', async () => {
    const boundary = 'BoundaryEmpty';
    const body = encoder.encode(`--${boundary}--\r\nignored epilogue`);

    const { parts, events } = await collect([body], boundary);

    expect(parts).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe('malformed and truncated multipart uploads', () => {
  test('rejects malformed opening boundaries and headers', async () => {
    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([encoder.encode('not-a-boundary\r\n')]), 'b'),
      'malformed-multipart',
    );

    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([encoder.encode('--bXX\r\n')]), 'b'),
      'malformed-multipart',
    );

    await expectMultipartError(
      () =>
        parseMultipartStream(
          streamFromChunks([
            encoder.encode('--b\r\nContent-Type: text/plain\r\n\r\nvalue\r\n--b--\r\n'),
          ]),
          'b',
        ),
      'malformed-multipart',
    );

    await expectMultipartError(
      () =>
        parseMultipartStream(
          streamFromChunks([
            encoder.encode(
              '--b\r\nContent-Disposition: form-data; name="x"\r\nBroken\r\n\r\nx\r\n--b--\r\n',
            ),
          ]),
          'b',
        ),
      'malformed-multipart',
    );
  });

  test('rejects malformed extended filenames', async () => {
    await expectMultipartError(
      () =>
        parseMultipartStream(
          streamFromChunks([
            encoder.encode(
              '--b\r\nContent-Disposition: form-data; name="files"; filename*=UTF-8\'\'bad%ZZ\r\n\r\ndata\r\n--b--\r\n',
            ),
          ]),
          'b',
        ),
      'malformed-multipart',
    );
  });

  test('rejects truncated uploads before headers, data, and the closing boundary', async () => {
    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([]), 'b'),
      'truncated-upload',
    );

    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([encoder.encode('--b\r\n')]), 'b'),
      'truncated-upload',
    );

    const partialHeaders = encoder.encode('--b\r\nContent-Disposition: form-data;');
    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([partialHeaders]), 'b'),
      'truncated-upload',
    );

    const missingClosing = encoder.encode(
      '--b\r\nContent-Disposition: form-data; name="files"; filename="a.txt"\r\n\r\npartial data',
    );
    let ended = false;
    await expectMultipartError(
      () =>
        parseMultipartStream(streamFromChunks([missingClosing]), 'b', {
          onPartData() {
            // Data may be emitted incrementally before truncation is detected.
          },
          onPartEnd() {
            ended = true;
          },
        }),
      'truncated-upload',
    );
    expect(ended).toBe(false);

    const incompleteDelimiter = encoder.encode(
      '--b\r\nContent-Disposition: form-data; name="files"; filename="a.txt"\r\n\r\ndata\r\n--b',
    );
    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([incompleteDelimiter]), 'b'),
      'truncated-upload',
    );
  });

  test('rejects oversized part headers', async () => {
    const headerLine = `X-Long: ${'a'.repeat(17 * 1024)}`;
    const body = encoder.encode(
      `--b\r\nContent-Disposition: form-data; name="files"; filename="a.txt"\r\n${headerLine}\r\n\r\ndata\r\n--b--\r\n`,
    );

    await expectMultipartError(
      () => parseMultipartStream(streamFromChunks([body]), 'b'),
      'malformed-multipart',
    );
  });
});
