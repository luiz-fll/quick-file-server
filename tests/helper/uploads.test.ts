import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  cleanupTestResources,
  fetchDirectoryListing,
  makeTestWorkspace,
  startTestServer,
} from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

interface UploadFileInput {
  filename: string;
  data: Uint8Array | string;
  contentType?: string;
  fieldName?: string;
}

function bytes(value: Uint8Array | string): Uint8Array {
  return typeof value === 'string' ? new TextEncoder().encode(value) : value;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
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

function buildRawMultipart(
  boundary: string,
  parts: readonly {
    data: Uint8Array | string;
    filename?: string;
    fieldName?: string;
    contentType?: string;
  }[],
  dispositionOverride?: (index: number) => string,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  parts.forEach((part, index) => {
    const disposition =
      dispositionOverride?.(index) ??
      `form-data; name="${part.fieldName ?? 'files'}"${
        part.filename !== undefined ? `; filename="${part.filename}"` : ''
      }`;
    chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n`));
    if (part.contentType !== undefined) {
      chunks.push(encoder.encode(`Content-Type: ${part.contentType}\r\n`));
    }
    chunks.push(encoder.encode('\r\n'));
    chunks.push(bytes(part.data));
    chunks.push(encoder.encode('\r\n'));
  });
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  return concatBytes(chunks);
}

async function uploadForm(
  baseUrl: string,
  target: string,
  files: readonly UploadFileInput[],
): Promise<{ response: Response; saved: string[] }> {
  const form = new FormData();
  for (const file of files) {
    const data = typeof file.data === 'string' ? file.data : Buffer.from(file.data);
    form.append(
      file.fieldName ?? 'files',
      new File([data], file.filename, { type: file.contentType ?? 'application/octet-stream' }),
    );
  }

  const response = await fetch(`${baseUrl}${target}`, { method: 'POST', body: form });
  const payload = (await response.json()) as { saved?: unknown };
  const saved = Array.isArray(payload.saved)
    ? payload.saved.filter((item): item is string => typeof item === 'string')
    : [];
  return { response, saved };
}

async function uploadRaw(
  baseUrl: string,
  target: string,
  parts: readonly {
    data: Uint8Array | string;
    filename?: string;
    fieldName?: string;
    contentType?: string;
  }[],
  dispositionOverride?: (index: number) => string,
): Promise<{ response: Response; saved: string[] }> {
  const boundary = `RawBoundary${Math.random().toString(16).slice(2)}`;
  const body = buildRawMultipart(boundary, parts, dispositionOverride);
  const response = await fetch(`${baseUrl}${target}`, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body,
  });
  let saved: string[] = [];
  if (response.headers.get('content-type')?.includes('application/json') === true) {
    const payload = (await response.json()) as { saved?: unknown };
    if (Array.isArray(payload.saved)) {
      saved = payload.saved.filter((item): item is string => typeof item === 'string');
    }
  }
  return { response, saved };
}

describe('HTTP uploads', () => {
  test('uploads a single file and downloads the exact bytes back', async () => {
    const workspace = makeTestWorkspace();
    const content = new Uint8Array([0, 1, 2, 13, 10, 45, 45, 254, 255, 65, 66]);
    const { baseUrl } = startTestServer(workspace);

    const { response, saved } = await uploadForm(baseUrl, '/', [
      { filename: 'report.pdf', data: content, contentType: 'application/pdf' },
    ]);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(saved).toEqual(['report.pdf']);
    expect(readdirSync(workspace.rootDir)).toEqual(['report.pdf']);

    const savedOnDisk = readFileSync(path.join(workspace.rootDir, 'report.pdf'));
    expect(new Uint8Array(savedOnDisk)).toEqual(content);

    const download = await fetch(`${baseUrl}/report.pdf`);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(content);
    expect(download.headers.get('content-disposition')).toContain('filename="report.pdf"');

    const listing = await fetchDirectoryListing(baseUrl, '/');
    expect(listing.entries.map((entry) => entry.name)).toContain('report.pdf');
  });

  test('uploads multiple files at once and reports all saved names', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const { response, saved } = await uploadForm(baseUrl, '/', [
      { filename: 'a.txt', data: 'alpha' },
      { filename: 'b.txt', data: new Uint8Array([98, 105, 110, 97, 114, 121]) },
    ]);

    expect(response.status).toBe(200);
    expect(saved).toEqual(['a.txt', 'b.txt']);
    expect(readFileSync(path.join(workspace.rootDir, 'a.txt'), 'utf8')).toBe('alpha');
    expect(readFileSync(path.join(workspace.rootDir, 'b.txt'), 'utf8')).toBe('binary');

    const listing = await fetchDirectoryListing(baseUrl, '/');
    expect(listing.entries.map((entry) => entry.name)).toEqual(['a.txt', 'b.txt']);
  });

  test('uploads into a subfolder without writing to the root', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    const { baseUrl } = startTestServer(workspace);

    const { response, saved } = await uploadForm(baseUrl, '/Documents/', [
      { filename: 'notes.txt', data: 'subfolder notes' },
    ]);

    expect(response.status).toBe(200);
    expect(saved).toEqual(['notes.txt']);
    expect(readFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'utf8')).toBe(
      'subfolder notes',
    );
    expect(readdirSync(workspace.rootDir)).toEqual(['Documents']);

    const subfolderListing = await fetchDirectoryListing(baseUrl, '/Documents/');
    expect(subfolderListing.entries.map((entry) => entry.name)).toContain('notes.txt');
    const rootListing = await fetchDirectoryListing(baseUrl, '/');
    expect(rootListing.entries.map((entry) => entry.name)).not.toContain('notes.txt');
  });

  test('auto-renames conflicting file names instead of overwriting', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'report.pdf'), 'original-report');
    const { baseUrl } = startTestServer(workspace);

    const first = await uploadForm(baseUrl, '/', [
      { filename: 'report.pdf', data: 'first-upload' },
    ]);
    expect(first.response.status).toBe(200);
    expect(first.saved).toEqual(['report (1).pdf']);
    expect(readFileSync(path.join(workspace.rootDir, 'report.pdf'), 'utf8')).toBe(
      'original-report',
    );
    expect(readFileSync(path.join(workspace.rootDir, 'report (1).pdf'), 'utf8')).toBe(
      'first-upload',
    );

    const second = await uploadForm(baseUrl, '/', [
      { filename: 'report.pdf', data: 'second-upload' },
    ]);
    expect(second.response.status).toBe(200);
    expect(second.saved).toEqual(['report (2).pdf']);
    expect(readFileSync(path.join(workspace.rootDir, 'report.pdf'), 'utf8')).toBe(
      'original-report',
    );
    expect(readFileSync(path.join(workspace.rootDir, 'report (1).pdf'), 'utf8')).toBe(
      'first-upload',
    );
    expect(readFileSync(path.join(workspace.rootDir, 'report (2).pdf'), 'utf8')).toBe(
      'second-upload',
    );
  });

  test('auto-renames conflicts for extensionless names and existing directories', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'notes'), 'original-notes');
    mkdirSync(path.join(workspace.rootDir, 'photos'));
    writeFileSync(path.join(workspace.rootDir, 'photos', 'keep.txt'), 'keep');
    const { baseUrl } = startTestServer(workspace);

    const extensionless = await uploadForm(baseUrl, '/', [
      { filename: 'notes', data: 'new-notes' },
    ]);
    expect(extensionless.response.status).toBe(200);
    expect(extensionless.saved).toEqual(['notes (1)']);
    expect(readFileSync(path.join(workspace.rootDir, 'notes'), 'utf8')).toBe('original-notes');
    expect(readFileSync(path.join(workspace.rootDir, 'notes (1)'), 'utf8')).toBe('new-notes');

    const directoryConflict = await uploadForm(baseUrl, '/', [
      { filename: 'photos', data: 'new-photos-file' },
    ]);
    expect(directoryConflict.response.status).toBe(200);
    expect(directoryConflict.saved).toEqual(['photos (1)']);
    expect(readFileSync(path.join(workspace.rootDir, 'photos', 'keep.txt'), 'utf8')).toBe('keep');
    expect(readFileSync(path.join(workspace.rootDir, 'photos (1)'), 'utf8')).toBe(
      'new-photos-file',
    );
  });

  test('keeps both concurrent uploads with the same name under distinct names', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);
    const firstData = `first-${'A'.repeat(256 * 1024)}`;
    const secondData = `second-${'B'.repeat(256 * 1024)}`;

    const [first, second] = await Promise.all([
      uploadForm(baseUrl, '/', [{ filename: 'data.csv', data: firstData }]),
      uploadForm(baseUrl, '/', [{ filename: 'data.csv', data: secondData }]),
    ]);

    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(200);
    expect([...first.saved, ...second.saved].sort()).toEqual(['data (1).csv', 'data.csv']);

    const names = new Set([...first.saved, ...second.saved]);
    expect(names.size).toBe(2);
    const contents = new Set(
      [...names].map((name) => readFileSync(path.join(workspace.rootDir, name), 'utf8')),
    );
    expect(contents).toEqual(new Set([firstData, secondData]));

    const directoryEntries = readdirSync(workspace.rootDir).sort();
    expect(directoryEntries).toEqual(['data (1).csv', 'data.csv']);
  });

  test('confines filenames containing path components to a basename in the viewed directory', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    const { baseUrl } = startTestServer(workspace);

    const unixStyle = await uploadRaw(baseUrl, '/Documents/', [
      { filename: '../../etc/cron.d/evil', data: 'unix-evil' },
    ]);
    expect(unixStyle.response.status).toBe(200);
    expect(unixStyle.saved).toEqual(['evil']);
    expect(readFileSync(path.join(workspace.rootDir, 'Documents', 'evil'), 'utf8')).toBe(
      'unix-evil',
    );

    const windowsStyle = await uploadRaw(baseUrl, '/Documents/', [
      { filename: '..\\..\\outside\\win.txt', data: 'windows-evil' },
    ]);
    expect(windowsStyle.response.status).toBe(200);
    expect(windowsStyle.saved).toEqual(['win.txt']);
    expect(readFileSync(path.join(workspace.rootDir, 'Documents', 'win.txt'), 'utf8')).toBe(
      'windows-evil',
    );

    expect(readdirSync(path.join(workspace.rootDir, 'Documents')).sort()).toEqual([
      'evil',
      'win.txt',
    ]);
    expect(readdirSync(workspace.rootDir)).toEqual(['Documents']);

    const listing = await fetchDirectoryListing(baseUrl, '/Documents/');
    const names = listing.entries.map((entry) => entry.name);
    expect(names).toContain('evil');
    expect(names).toContain('win.txt');
    expect(names).not.toContain('cron.d');
  });

  test('rejects empty and dot filenames without creating entries', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    for (const filename of ['', '.', '..']) {
      const { response } = await uploadRaw(baseUrl, '/', [{ filename, data: 'payload' }]);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('invalid-filename');
      expect(readdirSync(workspace.rootDir)).toEqual([]);
    }
  });

  test('preserves non-ASCII uploaded filenames and downloads them intact', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);
    const content = 'relatório contents';

    const { response, saved } = await uploadRaw(baseUrl, '/', [
      { filename: 'relatório final 2026.pdf', data: content, contentType: 'application/pdf' },
    ]);

    expect(response.status).toBe(200);
    expect(saved).toEqual(['relatório final 2026.pdf']);
    expect(readFileSync(path.join(workspace.rootDir, 'relatório final 2026.pdf'), 'utf8')).toBe(
      content,
    );

    const download = await fetch(`${baseUrl}/${encodeURIComponent('relatório final 2026.pdf')}`);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe(content);
  });
});
