export class MultipartError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'MultipartError';
    this.status = status;
    this.code = code;
  }
}

export interface MultipartPart {
  name: string;
  filename?: string;
  contentType?: string;
}

export interface MultipartHandlers {
  onPartStart?(part: MultipartPart): void | Promise<void>;
  onPartData?(part: MultipartPart, chunk: Uint8Array): void | Promise<void>;
  onPartEnd?(part: MultipartPart): void | Promise<void>;
}

interface ParsedHeaderValue {
  main: string;
  params: Map<string, string>;
}

const MAX_HEADER_BYTES = 16 * 1024;
const MAX_BOUNDARY_LENGTH = 1024;
const HEADER_END = new Uint8Array([13, 10, 13, 10]);
const CRLF = new Uint8Array([13, 10]);
const CLOSE = new Uint8Array([45, 45]);
const textDecoder = new TextDecoder('utf-8');

function malformed(message: string): MultipartError {
  return new MultipartError('malformed-multipart', message);
}

function truncated(message: string): MultipartError {
  return new MultipartError('truncated-upload', message);
}

function parseHeaderValue(input: string): ParsedHeaderValue {
  let index = 0;
  const length = input.length;

  const mainStart = index;
  while (index < length && input[index] !== ';') {
    index += 1;
  }
  const main = input.slice(mainStart, index).trim().toLowerCase();
  const params = new Map<string, string>();

  while (index < length) {
    while (index < length) {
      const character = input[index];
      if (character !== ';' && character !== ' ' && character !== '\t') {
        break;
      }
      index += 1;
    }
    if (index >= length) {
      break;
    }

    const keyStart = index;
    while (index < length) {
      const character = input[index];
      if (character === '=' || character === ';') {
        break;
      }
      index += 1;
    }
    const key = input.slice(keyStart, index).trim().toLowerCase();

    if (input[index] !== '=') {
      if (key.length > 0) {
        params.set(key, '');
      }
      while (index < length && input[index] !== ';') {
        index += 1;
      }
      continue;
    }

    index += 1;
    while (index < length && (input[index] === ' ' || input[index] === '\t')) {
      index += 1;
    }

    let value = '';
    if (input[index] === '"') {
      index += 1;
      while (index < length) {
        const character = input[index];
        index += 1;
        if (character === undefined) {
          break;
        }
        if (character === '\\' && index < length) {
          const escaped = input[index];
          if (escaped === '"' || escaped === '\\') {
            index += 1;
            value += escaped;
          } else {
            value += '\\';
          }
          continue;
        }
        if (character === '"') {
          break;
        }
        value += character;
      }
    } else {
      const valueStart = index;
      while (index < length && input[index] !== ';') {
        index += 1;
      }
      value = input.slice(valueStart, index).trim();
    }

    if (key.length > 0) {
      params.set(key, value);
    }
  }

  return { main, params };
}

export function isMultipartFormData(contentType: string | null): boolean {
  if (contentType === null || contentType.trim().length === 0) {
    return false;
  }
  return parseHeaderValue(contentType).main === 'multipart/form-data';
}

export function parseMultipartBoundary(contentType: string | null): string {
  if (contentType === null || contentType.trim().length === 0) {
    throw new MultipartError('invalid-content-type', 'Missing Content-Type header.');
  }

  const parsed = parseHeaderValue(contentType);
  if (parsed.main !== 'multipart/form-data') {
    throw new MultipartError('invalid-content-type', 'Content-Type must be multipart/form-data.');
  }

  const boundary = parsed.params.get('boundary');
  if (boundary === undefined || boundary.length === 0) {
    throw new MultipartError(
      'invalid-content-type',
      'multipart/form-data requires a non-empty boundary parameter.',
    );
  }
  if (boundary.length > MAX_BOUNDARY_LENGTH) {
    throw new MultipartError('invalid-content-type', 'Multipart boundary is too long.');
  }
  if (/[\r\n\0]/.test(boundary)) {
    throw new MultipartError(
      'invalid-content-type',
      'Multipart boundary contains invalid characters.',
    );
  }
  return boundary;
}

function decodeExtendedParameter(value: string): string {
  const firstQuote = value.indexOf("'");
  const secondQuote = firstQuote === -1 ? -1 : value.indexOf("'", firstQuote + 1);
  if (firstQuote === -1 || secondQuote === -1) {
    throw malformed('Malformed extended filename parameter.');
  }

  const charset = value.slice(0, firstQuote).toLowerCase();
  if (charset !== 'utf-8' && charset !== 'utf8') {
    throw malformed(`Unsupported filename charset '${charset}'.`);
  }

  try {
    return decodeURIComponent(value.slice(secondQuote + 1));
  } catch {
    throw malformed('Malformed percent-encoding in filename parameter.');
  }
}

function parsePartHeaders(headerBytes: Uint8Array): MultipartPart {
  const text = textDecoder.decode(headerBytes);
  if (text.length === 0) {
    throw malformed('Part is missing headers.');
  }

  const headers = new Map<string, string>();
  for (const line of text.split('\r\n')) {
    if (line.length === 0) {
      throw malformed('Malformed part headers.');
    }
    const colonIndex = line.indexOf(':');
    if (colonIndex <= 0) {
      throw malformed('Malformed part header line.');
    }
    const headerName = line.slice(0, colonIndex).trim().toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(headerName)) {
      throw malformed('Malformed part header name.');
    }
    const value = line.slice(colonIndex + 1).trim();
    const existing = headers.get(headerName);
    headers.set(headerName, existing === undefined ? value : `${existing}, ${value}`);
  }

  const disposition = headers.get('content-disposition');
  if (disposition === undefined) {
    throw malformed('Part is missing a Content-Disposition header.');
  }

  const parsed = parseHeaderValue(disposition);
  if (parsed.main !== 'form-data') {
    throw malformed('Unsupported part Content-Disposition.');
  }

  const name = parsed.params.get('name');
  if (name === undefined || name.length === 0) {
    throw malformed('Part is missing a field name.');
  }

  let filename: string | undefined;
  const extendedFilename = parsed.params.get('filename*');
  if (extendedFilename !== undefined) {
    filename = decodeExtendedParameter(extendedFilename);
  } else if (parsed.params.has('filename')) {
    filename = parsed.params.get('filename') ?? '';
  }

  const part: MultipartPart = { name };
  if (filename !== undefined) {
    part.filename = filename;
  }
  const contentType = headers.get('content-type');
  if (contentType !== undefined) {
    part.contentType = contentType;
  }
  return part;
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.length === 0) {
    return right;
  }
  if (right.length === 0) {
    return left;
  }
  const combined = new Uint8Array(left.length + right.length);
  combined.set(left);
  combined.set(right, left.length);
  return combined;
}

function bytesEqualAt(haystack: Uint8Array, haystackOffset: number, needle: Uint8Array): boolean {
  if (haystackOffset < 0 || haystackOffset + needle.length > haystack.length) {
    return false;
  }
  for (let index = 0; index < needle.length; index += 1) {
    if (haystack[haystackOffset + index] !== needle[index]) {
      return false;
    }
  }
  return true;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) {
    return from <= haystack.length ? from : -1;
  }
  const first = needle[0];
  if (first === undefined) {
    return -1;
  }
  const limit = haystack.length - needle.length;
  for (let offset = from; offset <= limit; offset += 1) {
    if (haystack[offset] !== first) {
      continue;
    }
    let matched = true;
    for (let index = 1; index < needle.length; index += 1) {
      if (haystack[offset + index] !== needle[index]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return offset;
    }
  }
  return -1;
}

function findPartBoundary(buffer: Uint8Array, delimiter: Uint8Array): number {
  let searchFrom = 0;
  for (;;) {
    const index = indexOfBytes(buffer, delimiter, searchFrom);
    if (index === -1) {
      return -1;
    }

    const suffixOffset = index + delimiter.length;
    if (suffixOffset + 2 > buffer.length) {
      return -1;
    }

    if (bytesEqualAt(buffer, suffixOffset, CRLF) || bytesEqualAt(buffer, suffixOffset, CLOSE)) {
      return index;
    }
    searchFrom = index + 1;
  }
}

export async function parseMultipartStream(
  body: ReadableStream<Uint8Array>,
  boundary: string,
  handlers: MultipartHandlers = {},
  signal?: AbortSignal,
): Promise<void> {
  if (boundary.length === 0 || boundary.length > MAX_BOUNDARY_LENGTH || /[\r\n\0]/.test(boundary)) {
    throw new MultipartError('invalid-content-type', 'Invalid multipart boundary.');
  }

  const encoder = new TextEncoder();
  const delimiter = encoder.encode(`--${boundary}`);
  const partDelimiter = encoder.encode(`\r\n--${boundary}`);
  const reader = body.getReader();

  let buffer: Uint8Array = new Uint8Array(0);
  let state: 'start' | 'headers' | 'data' = 'start';
  let currentPart: MultipartPart | undefined;
  let closed = false;
  let completed = false;

  const abort = (): void => {
    void reader
      .cancel(new MultipartError('upload-aborted', 'Upload was aborted.', 400))
      .catch(() => {});
  };
  const onAbort = (): void => {
    abort();
  };

  if (signal?.aborted) {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    throw new MultipartError('upload-aborted', 'Upload was aborted.', 400);
  }
  signal?.addEventListener('abort', onAbort, { once: true });

  const processBuffer = async (endOfStream: boolean): Promise<void> => {
    while (!closed) {
      if (state === 'start') {
        const required = delimiter.length + 2;
        if (buffer.length < required) {
          const commonLength = Math.min(buffer.length, delimiter.length);
          for (let index = 0; index < commonLength; index += 1) {
            if (buffer[index] !== delimiter[index]) {
              throw malformed('Multipart body does not start with the declared boundary.');
            }
          }
          if (endOfStream) {
            throw truncated('Unexpected end of upload before the first boundary.');
          }
          return;
        }

        if (!bytesEqualAt(buffer, 0, delimiter)) {
          throw malformed('Multipart body does not start with the declared boundary.');
        }
        const suffixOffset = delimiter.length;
        if (bytesEqualAt(buffer, suffixOffset, CLOSE)) {
          buffer = buffer.slice(suffixOffset + CLOSE.length);
          closed = true;
          return;
        }
        if (!bytesEqualAt(buffer, suffixOffset, CRLF)) {
          throw malformed('Malformed opening multipart boundary.');
        }
        buffer = buffer.slice(suffixOffset + CRLF.length);
        state = 'headers';
        continue;
      }

      if (state === 'headers') {
        const separatorIndex = indexOfBytes(buffer, HEADER_END);
        if (separatorIndex === -1) {
          if (buffer.length > MAX_HEADER_BYTES) {
            throw malformed('Multipart part headers are too large.');
          }
          if (endOfStream) {
            throw truncated('Unexpected end of upload while reading part headers.');
          }
          return;
        }
        if (separatorIndex > MAX_HEADER_BYTES) {
          throw malformed('Multipart part headers are too large.');
        }

        const headerBytes = buffer.subarray(0, separatorIndex);
        buffer = buffer.slice(separatorIndex + HEADER_END.length);
        const part = parsePartHeaders(headerBytes);
        currentPart = part;
        await handlers.onPartStart?.(part);
        state = 'data';
        continue;
      }

      const part = currentPart;
      if (part === undefined) {
        throw malformed('Multipart parser lost track of the current part.');
      }

      const boundaryIndex = findPartBoundary(buffer, partDelimiter);
      if (boundaryIndex !== -1) {
        if (boundaryIndex > 0) {
          const dataChunk = buffer.subarray(0, boundaryIndex);
          await handlers.onPartData?.(part, dataChunk);
        }

        const suffixOffset = boundaryIndex + partDelimiter.length;
        const suffixIsClose = bytesEqualAt(buffer, suffixOffset, CLOSE);
        buffer = buffer.slice(suffixOffset + 2);
        currentPart = undefined;
        await handlers.onPartEnd?.(part);
        if (suffixIsClose) {
          closed = true;
          return;
        }
        state = 'headers';
        continue;
      }

      if (endOfStream) {
        throw truncated('Unexpected end of upload before the closing boundary.');
      }

      const keepLength = partDelimiter.length + 1;
      if (buffer.length > keepLength) {
        const emitLength = buffer.length - keepLength;
        const dataChunk = buffer.subarray(0, emitLength);
        buffer = buffer.slice(emitLength);
        await handlers.onPartData?.(part, dataChunk);
      }
      return;
    }
  };

  try {
    for (;;) {
      if (signal?.aborted) {
        throw new MultipartError('upload-aborted', 'Upload was aborted.', 400);
      }

      let result: Awaited<ReturnType<typeof reader.read>>;
      try {
        result = await reader.read();
      } catch (error) {
        if (signal?.aborted) {
          throw new MultipartError('upload-aborted', 'Upload was aborted.', 400);
        }
        if (error instanceof MultipartError) {
          throw error;
        }
        throw new MultipartError('upload-stream-error', 'Failed to read the upload body.', 400);
      }

      if (signal?.aborted) {
        throw new MultipartError('upload-aborted', 'Upload was aborted.', 400);
      }
      if (result.done) {
        await processBuffer(true);
        break;
      }
      if (result.value.length > 0) {
        buffer = concatBytes(buffer, result.value);
        await processBuffer(false);
      }
      if (closed) {
        break;
      }
    }

    if (!closed) {
      throw truncated('Unexpected end of upload before the closing boundary.');
    }
    completed = true;

    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) {
          break;
        }
      }
    } catch {
      // The multipart payload is already complete; only the epilogue was unread.
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!completed) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors after an aborted read.
    }
  }
}

export async function parseMultipartRequest(
  request: Request,
  handlers: MultipartHandlers = {},
): Promise<void> {
  const boundary = parseMultipartBoundary(request.headers.get('content-type'));
  if (request.body === null) {
    throw new MultipartError('missing-body', 'Upload request has no body.');
  }
  await parseMultipartStream(request.body, boundary, handlers, request.signal);
}
