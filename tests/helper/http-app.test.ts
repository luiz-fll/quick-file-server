import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  cleanupTestResources,
  makeTestWorkspace,
  rawHttpRequest,
  startTestServer,
} from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

describe('directory listing rendering', () => {
  test('root lists folders and files, omits hidden entries, and has no parent link', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo');
    writeFileSync(path.join(workspace.rootDir, '.env'), 'SECRET=1');
    writeFileSync(path.join(workspace.rootDir, 'relatório final 2026.pdf'), 'pdf');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(html).toContain('<!DOCTYPE html>');

    expect(html).toContain('href="/Documents/"');
    expect(html).toContain('Documents/');
    expect(html).toContain('href="/photo.jpg"');
    expect(html).toContain('download="photo.jpg"');
    expect(html).toContain('href="/relat%C3%B3rio%20final%202026.pdf"');

    expect(html).not.toContain('.env');
    expect(html).not.toContain('SECRET=1');
    expect(html).not.toContain('parent-link');
    expect(html).not.toContain('Parent directory');
    expect(html).not.toContain('Delete');
    expect(html).not.toContain('Rename');

    expect(html).toContain('method="post"');
    expect(html).toContain('enctype="multipart/form-data"');
    expect(html).toContain('type="file"');
    expect(html).toContain('name="files"');
    expect(html).toContain('Upload');
    expect(html).toContain('/_assets/app.css');
  });

  test('renders subfolder navigation with breadcrumb and parent links', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    mkdirSync(path.join(workspace.rootDir, 'Documents', 'Nested'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'Nested', 'deep.txt'), 'deep');

    const { baseUrl } = startTestServer(workspace);
    const documents = await fetch(`${baseUrl}/Documents/`);
    const documentsHtml = await documents.text();

    expect(documents.status).toBe(200);
    expect(documentsHtml).toContain('href="/Documents/notes.txt"');
    expect(documentsHtml).toContain('href="/Documents/Nested/"');
    expect(documentsHtml).toContain('class="parent-link"');
    expect(documentsHtml).toContain('Parent directory');
    expect(documentsHtml).toContain('<a href="/">Shared</a>');
    expect(documentsHtml).toContain('<li aria-current="page">Documents</li>');

    const withoutSlash = await fetch(`${baseUrl}/Documents`);
    expect(withoutSlash.status).toBe(200);
    expect(await withoutSlash.text()).toContain('notes.txt');

    const nested = await fetch(`${baseUrl}/Documents/Nested/`);
    const nestedHtml = await nested.text();
    expect(nested.status).toBe(200);
    expect(nestedHtml).toContain('deep.txt');
    expect(nestedHtml).toContain('href="/Documents/"');
    expect(nestedHtml).toContain('<a href="/Documents/">Documents</a>');

    const root = await fetch(`${baseUrl}/`);
    expect(await root.text()).toContain('href="/Documents/"');
  });

  test('renders an empty-directory state while keeping navigation back', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Empty'));

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/Empty/`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('This directory is empty.');
    expect(html).toContain('class="parent-link"');
    expect(html).toContain('href="/"');
    expect(html).toContain('Upload');
  });

  test('escapes HTML and URL components in entry names', async () => {
    const workspace = makeTestWorkspace();
    writeFileSync(path.join(workspace.rootDir, 'a&b "<tag>".txt'), 'content');

    const { baseUrl } = startTestServer(workspace);
    const html = await (await fetch(`${baseUrl}/`)).text();

    expect(html).not.toContain('<tag>');
    expect(html).toContain('a&amp;b &quot;&lt;tag&gt;&quot;.txt');
    expect(html).toContain('href="/a%26b%20%22%3Ctag%3E%22.txt"');

    const downloaded = await fetch(`${baseUrl}/a%26b%20%22%3Ctag%3E%22.txt`);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.text()).toBe('content');
  });
});

describe('file downloads and static assets', () => {
  test('streams exact file bytes with an attachment Content-Disposition header', async () => {
    const workspace = makeTestWorkspace();
    const bytes = new Uint8Array([0, 1, 2, 3, 254, 255, 10, 13]);
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), bytes);

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/photo.jpg`);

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
    expect(response.headers.get('content-disposition')).toContain('filename="photo.jpg"');
  });

  test('downloads file names with spaces and non-ASCII characters', async () => {
    const workspace = makeTestWorkspace();
    const name = 'relatório final 2026.pdf';
    writeFileSync(path.join(workspace.rootDir, name), 'pdf-bytes');

    const { baseUrl } = startTestServer(workspace);
    const response = await fetch(`${baseUrl}/${encodeURIComponent(name)}`);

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
