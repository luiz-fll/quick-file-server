import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { cleanupTestResources, makeTestWorkspace, startTestServer } from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

function multipartBody(
  boundary: string,
  filename: string,
  data: string,
  includeClosingBoundary = true,
): string {
  return (
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="files"; filename="${filename}"\r\n` +
    'Content-Type: application/octet-stream\r\n' +
    '\r\n' +
    data +
    (includeClosingBoundary ? `\r\n--${boundary}--\r\n` : '')
  );
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number,
  message: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error(message);
}

function uploadTempFiles(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.startsWith('.qfs-upload-'));
}

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

describe('upload cleanup and error handling', () => {
  test('removes partial temp files and returns an error for truncated uploads', async () => {
    const workspace = makeTestWorkspace();
    const boundary = 'TruncatedUploadBoundary';
    const { baseUrl } = startTestServer(workspace);

    const response = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody(boundary, 'partial.bin', 'partial bytes without an end', false),
    });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('truncated-upload');
    expect(uploadTempFiles(workspace.rootDir)).toEqual([]);
    expect(readdirSync(workspace.rootDir)).toEqual([]);
  });

  test('returns an error and creates nothing for malformed multipart input', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const malformedBoundary = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=BadBoundary' },
      body: 'this body does not start with the boundary',
    });
    expect(malformedBoundary.status).toBe(400);
    expect(await malformedBoundary.text()).toContain('malformed-multipart');

    const missingBoundary = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data' },
      body: 'ignored',
    });
    expect(missingBoundary.status).toBe(400);
    expect(await missingBoundary.text()).toContain('invalid-content-type');

    const malformedPartHeaders = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=BadPartBoundary' },
      body:
        '--BadPartBoundary\r\nContent-Type: text/plain\r\n\r\n' + 'data\r\n--BadPartBoundary--\r\n',
    });
    expect(malformedPartHeaders.status).toBe(400);
    expect(await malformedPartHeaders.text()).toContain('malformed-multipart');

    expect(readdirSync(workspace.rootDir)).toEqual([]);
  });

  test('removes partial temp files and returns an error when the target is not writable', async () => {
    if (isRoot) {
      return;
    }

    const workspace = makeTestWorkspace();
    const boundary = 'ReadOnlyDirectoryBoundary';
    mkdirSync(path.join(workspace.rootDir, 'ReadOnly'));
    const readOnlyDirectory = path.join(workspace.rootDir, 'ReadOnly');
    const { baseUrl } = startTestServer(workspace);

    chmodSync(readOnlyDirectory, 0o555);
    try {
      const response = await fetch(`${baseUrl}/ReadOnly/`, {
        method: 'POST',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        body: multipartBody(boundary, 'blocked.txt', 'cannot be written'),
      });

      expect(response.status).toBe(403);
      expect(await response.text()).toContain('upload-forbidden');
    } finally {
      chmodSync(readOnlyDirectory, 0o755);
    }

    expect(readdirSync(readOnlyDirectory)).toEqual([]);
    expect(readdirSync(workspace.rootDir)).toEqual(['ReadOnly']);
  });

  test('cleans up temporary upload artifacts when a client disconnects mid-upload', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl, port } = startTestServer(workspace);
    const boundary = 'DisconnectBoundary';

    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.on('error', () => {
      // Expected once the simulated client disconnects.
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => {
        resolve();
      });
      socket.once('error', reject);
    });

    const advertisedLength = 1024 * 1024;
    socket.write(
      'POST / HTTP/1.1\r\n' +
        'Host: 127.0.0.1\r\n' +
        `Content-Type: multipart/form-data; boundary=${boundary}\r\n` +
        `Content-Length: ${advertisedLength}\r\n` +
        'Connection: close\r\n' +
        '\r\n' +
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="files"; filename="large.bin"\r\n' +
        'Content-Type: application/octet-stream\r\n' +
        '\r\n',
    );
    socket.write(new Uint8Array(4096).fill(65));

    await waitFor(
      () => uploadTempFiles(workspace.rootDir).length > 0,
      3000,
      'Upload temp file was not created while the client was sending data',
    );
    const partialTemp = uploadTempFiles(workspace.rootDir)[0];
    expect(partialTemp).toBeDefined();
    if (partialTemp !== undefined) {
      expect(statSync(path.join(workspace.rootDir, partialTemp)).size).toBeGreaterThan(0);
    }

    socket.destroy();

    await waitFor(
      () => uploadTempFiles(workspace.rootDir).length === 0,
      3000,
      'Partial upload temp file was not removed after client disconnect',
    );
    expect(readdirSync(workspace.rootDir)).toEqual([]);

    const listing = await fetch(`${baseUrl}/`);
    expect(listing.status).toBe(200);
  });
});
