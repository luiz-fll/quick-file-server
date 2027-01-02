import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  cleanupTestResources,
  type DirectoryListingPayload,
  fetchDirectoryListing,
  makeTestWorkspace,
  rawHttpRequest,
  startTestServer,
  TEST_SHELL_HTML,
} from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

describe('directory listing data and SPA shell', () => {
  test('root listing returns folders, files, encoded paths, and omits hidden entries', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo');
    writeFileSync(path.join(workspace.rootDir, '.env'), 'SECRET=1');
    writeFileSync(path.join(workspace.rootDir, 'relatório final 2026.pdf'), 'pdf');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/`, {
      headers: { accept: 'application/json' },
    });
    const listing = (await response.json()) as DirectoryListingPayload;

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(listing).toEqual({
      path: '/',
      segments: [],
      entries: [
        { name: 'Documents', kind: 'directory', size: 0, path: '/Documents/' },
        { name: 'photo.jpg', kind: 'file', size: 5, path: '/photo.jpg' },
        {
          name: 'relatório final 2026.pdf',
          kind: 'file',
          size: 3,
          path: '/relat%C3%B3rio%20final%202026.pdf',
        },
      ],
    });
    expect(JSON.stringify(listing)).not.toContain('.env');
    expect(JSON.stringify(listing)).not.toContain('SECRET=1');
  });

  test('serves the SPA shell for directory GET and HEAD requests', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    const { baseUrl } = startTestServer(workspace);

    for (const target of ['/', '/Documents/', '/Documents']) {
      const response = await fetch(`${baseUrl}${target}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await response.text()).toBe(TEST_SHELL_HTML);

      const head = await fetch(`${baseUrl}${target}`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(head.headers.get('content-type')).toContain('text/html');
      expect(head.headers.get('content-length')).toBe(
        String(new TextEncoder().encode(TEST_SHELL_HTML).byteLength),
      );
      expect(await head.text()).toBe('');
    }
  });

  test('returns a clear 500 error when the SPA shell is missing', async () => {
    const workspace = makeTestWorkspace();
    rmSync(path.join(workspace.webDir, 'index.html'));
    const { baseUrl } = startTestServer(workspace);

    const response = await fetch(`${baseUrl}/`);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain('missing-web-ui');
  });

  test('returns subfolder listing data with segments and entry paths', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    mkdirSync(path.join(workspace.rootDir, 'Documents', 'Nested'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'Nested', 'deep.txt'), 'deep');

    const { baseUrl } = startTestServer(workspace);
    const documents = await fetchDirectoryListing(baseUrl, '/Documents/');
    expect(documents).toEqual({
      path: '/Documents/',
      segments: ['Documents'],
      entries: [
        { name: 'Nested', kind: 'directory', size: 0, path: '/Documents/Nested/' },
        { name: 'notes.txt', kind: 'file', size: 5, path: '/Documents/notes.txt' },
      ],
    });

    const withoutSlash = await fetchDirectoryListing(baseUrl, '/Documents');
    expect(withoutSlash).toEqual(documents);

    const nested = await fetchDirectoryListing(baseUrl, '/Documents/Nested/');
    expect(nested).toEqual({
      path: '/Documents/Nested/',
      segments: ['Documents', 'Nested'],
      entries: [{ name: 'deep.txt', kind: 'file', size: 4, path: '/Documents/Nested/deep.txt' }],
    });

    const root = await fetchDirectoryListing(baseUrl, '/');
    expect(root.entries.map((entry) => entry.path)).toContain('/Documents/');
  });

  test('returns an empty listing and still serves the shell for an empty directory', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Empty'));

    const { baseUrl } = startTestServer(workspace);
    const listing = await fetchDirectoryListing(baseUrl, '/Empty/');
    expect(listing).toEqual({
      path: '/Empty/',
      segments: ['Empty'],
      entries: [],
    });

    const response = await fetch(`${baseUrl}/Empty/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(TEST_SHELL_HTML);
  });

  test('encodes special-character entry names in JSON paths and downloads them', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'a&b "<tag>".txt'), 'content');

    const { baseUrl } = startTestServer(workspace);
    const listing = await fetchDirectoryListing(baseUrl, '/');
    expect(listing.entries).toEqual([
      {
        name: 'a&b "<tag>".txt',
        kind: 'file',
        size: 7,
        path: '/a%26b%20%22%3Ctag%3E%22.txt',
      },
    ]);

    const shell = await (await fetch(`${baseUrl}/`)).text();
    expect(shell).not.toContain('<tag>');

    const downloaded = await fetch(`${baseUrl}/a%26b%20%22%3Ctag%3E%22.txt`);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.text()).toBe('content');
  });
});

describe('file downloads and static assets', () => {
  test('streams exact file bytes with inline disposition for images by default', async () => {
    const workspace = makeTestWorkspace();
    const bytes = new Uint8Array([0, 1, 2, 3, 254, 255, 10, 13]);
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), bytes);

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/photo.jpg`);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('inline');
    expect(disposition).toContain('filename="photo.jpg"');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  test('forces attachment with ?download=1 for images', async () => {
    const workspace = makeTestWorkspace();
    const bytes = new Uint8Array([0, 1, 2, 3, 254, 255, 10, 13]);
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), bytes);

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/photo.jpg?download=1`);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('filename="photo.jpg"');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  test('serves HEAD file responses with headers and no body', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo-bytes');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/photo.jpg`, { method: 'HEAD' });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect(response.headers.get('content-length')).toBe('11');
    expect(response.headers.get('content-disposition')).toContain('inline');
    expect(response.headers.get('content-disposition')).toContain('filename="photo.jpg"');
  });

  test('serves PDF inline with correct filename encoding', async () => {
    const workspace = makeTestWorkspace();
    const name = 'relatório final 2026.pdf';
    writeFileSync(path.join(workspace.rootDir, name), 'pdf-bytes');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/${encodeURIComponent(name)}`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('pdf-bytes');
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('inline');
    expect(disposition).toContain("filename*=UTF-8''relat%C3%B3rio%20final%202026.pdf");
    expect(disposition).toContain('filename="relat_rio final 2026.pdf"');
    expect(response.headers.get('content-type')).toBe('application/pdf');
  });

  test('forces attachment with ?download=1 for PDF', async () => {
    const workspace = makeTestWorkspace();
    const name = 'relatório final 2026.pdf';
    writeFileSync(path.join(workspace.rootDir, name), 'pdf-bytes');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/${encodeURIComponent(name)}?download=1`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('pdf-bytes');
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('attachment');
    expect(disposition).toContain("filename*=UTF-8''relat%C3%B3rio%20final%202026.pdf");
    expect(disposition).toContain('filename="relat_rio final 2026.pdf"');
  });

  test('returns 404 for missing files and directories', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const missingFile = await fetch(`${baseUrl}/missing.txt`);
    expect(missingFile.status).toBe(404);
    expect(await missingFile.text()).not.toContain('missing.txt');

    const missingDirectory = await fetch(`${baseUrl}/missing/`);
    expect(missingDirectory.status).toBe(404);

    const headMissing = await fetch(`${baseUrl}/missing.txt`, { method: 'HEAD' });
    expect(headMissing.status).toBe(404);
    expect(await headMissing.text()).toBe('');
  });

  test('serves static web assets only under the reserved prefix', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.webDir, 'app.css'), 'body { color: red; }');
    writeFileSync(path.join(workspace.webDir, 'app.js'), 'console.log("ok");');
    writeFileSync(path.join(workspace.webDir, '.hidden'), 'hidden');
    mkdirSync(path.join(workspace.webDir, 'nested'));
    writeFileSync(path.join(workspace.webDir, 'nested', 'data.json'), '{}');
    mkdirSync(path.join(workspace.rootDir, '_assets'));
    writeFileSync(path.join(workspace.rootDir, '_assets', 'shadow.txt'), 'shadow');
    writeFileSync(path.join(workspace.outsideDir, 'secret.txt'), 'OUTSIDE SECRET');

    const { baseUrl } = startTestServer(workspace);

    const css = await fetch(`${baseUrl}/_assets/app.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(css.headers.get('content-disposition')).toBeNull();
    expect(await css.text()).toBe('body { color: red; }');

    const script = await fetch(`${baseUrl}/_assets/app.js`);
    expect(script.status).toBe(200);
    expect(await script.text()).toBe('console.log("ok");');
    expect(script.headers.get('content-type')).toContain('javascript');

    const nested = await fetch(`${baseUrl}/_assets/nested/data.json`);
    expect(nested.status).toBe(200);
    expect(await nested.text()).toBe('{}');

    const head = await fetch(`${baseUrl}/_assets/app.css`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(head.headers.get('content-length')).toBe(String('body { color: red; }'.length));

    expect((await fetch(`${baseUrl}/_assets/missing.css`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/_assets/`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/_assets`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/_assets/nested/`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/_assets/.hidden`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/_assets/shadow.txt`)).status).toBe(404);

    const traversal = await fetch(`${baseUrl}/_assets/..%2f..%2foutside%2fsecret.txt`);
    expect(traversal.status).toBeGreaterThanOrEqual(400);
    expect(await traversal.text()).not.toContain('OUTSIDE SECRET');
  });
});

describe('HTTP method routing', () => {
  test('rejects every method other than GET and HEAD with 405', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo-bytes');
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    const photoBefore = readFileSync(path.join(workspace.rootDir, 'photo.jpg'));

    const { baseUrl, port } = startTestServer(workspace);

    const fetchMethods: Array<{ method: string; body?: string }> = [
      { method: 'POST', body: 'new content' },
      { method: 'PUT', body: 'new content' },
      { method: 'PATCH', body: 'new content' },
      { method: 'DELETE' },
      { method: 'OPTIONS' },
    ];
    for (const { method, body } of fetchMethods) {
      for (const target of ['/', '/photo.jpg', '/Documents/']) {
        const response = await fetch(`${baseUrl}${target}`, { method, body });
        expect(response.status).toBe(405);
        expect(response.headers.get('allow')).toBe('GET, HEAD');
        expect(await response.text()).toContain('405');
      }
    }

    for (const method of ['MOVE', 'COPY', 'PROPFIND']) {
      const response = await rawHttpRequest(port, method, '/photo.jpg', {
        headers: { 'Content-Type': 'text/plain' },
        body: 'changed',
      });
      expect(response.status).toBe(405);
      expect(response.headersText.toLowerCase()).toContain('allow: get, head');
    }

    expect(readFileSync(path.join(workspace.rootDir, 'photo.jpg'))).toEqual(photoBefore);
    expect(readFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'utf8')).toBe(
      'notes',
    );
    expect(readdirSync(workspace.rootDir).sort()).toEqual(['Documents', 'photo.jpg']);
    expect(readdirSync(path.join(workspace.rootDir, 'Documents'))).toEqual(['notes.txt']);
  });
});
