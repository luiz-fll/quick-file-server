import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  cleanupTestResources,
  fetchDirectoryListing,
  makeTestWorkspace,
  rawHttpRequest,
  startTestServer,
} from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

const OUTSIDE_TOKEN = 'OUTSIDE_SECRET_TOKEN_2f9c';

describe('HTTP path confinement', () => {
  test('blocks traversal payloads without leaking outside content', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo');
    writeFileSync(path.join(workspace.rootDir, '.env'), 'ENV_SECRET_TOKEN');
    writeFileSync(path.join(workspace.outsideDir, 'secret.txt'), OUTSIDE_TOKEN);

    const { baseUrl, port } = startTestServer(workspace);

    const traversalPayloads = [
      '/../outside/secret.txt',
      '/../../outside/secret.txt',
      '/Documents/../../outside/secret.txt',
      '/%2e%2e/outside/secret.txt',
      '/%2e%2e%2foutside/secret.txt',
      '/..%2foutside%2fsecret.txt',
      '/%2e%2e%2f%2e%2e%2foutside%2fsecret.txt',
      '/Documents/%2e%2e/%2e%2e/outside/secret.txt',
      '/..%5coutside%5csecret.txt',
      '//etc/passwd',
      '/%2fetc/passwd',
      '/photo.jpg%00.png',
      '/bad%ZZ',
    ];

    for (const payload of traversalPayloads) {
      const response = await rawHttpRequest(port, 'GET', payload);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.body).not.toContain(OUTSIDE_TOKEN);
      expect(response.body).not.toContain('ENV_SECRET_TOKEN');
      expect(response.body).not.toContain('root:');
    }

    const listing = await fetchDirectoryListing(baseUrl, '/');
    expect(listing.entries.map((entry) => entry.name)).toContain('photo.jpg');
    expect(JSON.stringify(listing)).not.toContain('.env');
    expect(JSON.stringify(listing)).not.toContain('ENV_SECRET_TOKEN');

    for (const hiddenPath of ['/.env', '/%2eenv', '/Documents/.hidden']) {
      const response = await rawHttpRequest(port, 'GET', hiddenPath);
      expect(response.status).toBe(404);
      expect(response.body).not.toContain('ENV_SECRET_TOKEN');
    }
  });

  test('blocks symbolic links whose targets lie outside the shared folder', async () => {
    const workspace = makeTestWorkspace();
    const outsideSecret = path.join(workspace.outsideDir, 'secret.txt');
    writeFileSync(outsideSecret, OUTSIDE_TOKEN);
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    writeFileSync(path.join(workspace.rootDir, 'Documents', 'notes.txt'), 'notes');
    writeFileSync(path.join(workspace.rootDir, 'photo.jpg'), 'photo');

    symlinkSync(outsideSecret, path.join(workspace.rootDir, 'escape-file'));
    symlinkSync(workspace.outsideDir, path.join(workspace.rootDir, 'escape-dir'));
    symlinkSync(
      path.join(workspace.rootDir, 'Documents'),
      path.join(workspace.rootDir, 'inside-link'),
    );

    const hasPasswd = existsSync('/etc/passwd');
    if (hasPasswd) {
      symlinkSync('/etc/passwd', path.join(workspace.rootDir, 'passwd-link'));
    }

    const { baseUrl, port } = startTestServer(workspace);

    const escapeFile = await rawHttpRequest(port, 'GET', '/escape-file');
    expect(escapeFile.status).toBe(403);
    expect(escapeFile.body).not.toContain(OUTSIDE_TOKEN);

    const escapeDir = await rawHttpRequest(port, 'GET', '/escape-dir/secret.txt');
    expect(escapeDir.status).toBe(403);
    expect(escapeDir.body).not.toContain(OUTSIDE_TOKEN);

    if (hasPasswd) {
      const passwd = await rawHttpRequest(port, 'GET', '/passwd-link');
      expect(passwd.status).toBe(403);
      expect(passwd.body).not.toContain('root:');
    }

    const listing = await fetchDirectoryListing(baseUrl, '/');
    const listingJson = JSON.stringify(listing);
    expect(listingJson).not.toContain('escape-file');
    expect(listingJson).not.toContain('escape-dir');
    expect(listingJson).not.toContain('passwd-link');
    expect(listingJson).not.toContain(OUTSIDE_TOKEN);
    expect(listing.entries.map((entry) => entry.name)).toContain('photo.jpg');

    const inside = await fetch(`${baseUrl}/inside-link/notes.txt`);
    expect(inside.status).toBe(200);
    expect(await inside.text()).toBe('notes');
  });
});

describe('read-only HTTP behavior', () => {
  test('destructive methods leave existing files and directories unchanged', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Documents'));
    const photoPath = path.join(workspace.rootDir, 'photo.jpg');
    const notesPath = path.join(workspace.rootDir, 'Documents', 'notes.txt');
    writeFileSync(photoPath, 'original-photo-bytes');
    writeFileSync(notesPath, 'original-notes-bytes');

    const rootEntriesBefore = readdirSync(workspace.rootDir).sort();
    const documentEntriesBefore = readdirSync(path.join(workspace.rootDir, 'Documents')).sort();
    const photoBefore = readFileSync(photoPath);
    const notesBefore = readFileSync(notesPath);

    const { port } = startTestServer(workspace);

    const destructiveRequests: Array<{
      method: string;
      target: string;
      headers?: Record<string, string>;
      body?: string;
    }> = [
      { method: 'DELETE', target: '/photo.jpg' },
      { method: 'DELETE', target: '/Documents/notes.txt' },
      { method: 'DELETE', target: '/' },
      { method: 'PUT', target: '/photo.jpg', body: 'replaced' },
      { method: 'PUT', target: '/new-file.txt', body: 'created' },
      { method: 'PATCH', target: '/photo.jpg', body: 'patched' },
      { method: 'POST', target: '/photo.jpg', body: 'posted' },
      { method: 'MOVE', target: '/photo.jpg', body: 'moved' },
      { method: 'COPY', target: '/photo.jpg', body: 'copied' },
      { method: 'MKCOL', target: '/new-directory' },
      { method: 'PROPFIND', target: '/' },
    ];

    for (const request of destructiveRequests) {
      const response = await rawHttpRequest(port, request.method, request.target, {
        headers: request.headers,
        body: request.body,
      });
      expect(response.status).toBe(405);
      expect(response.body).not.toContain('original-photo-bytes');
      expect(response.body).not.toContain('original-notes-bytes');
    }

    expect(readFileSync(photoPath)).toEqual(photoBefore);
    expect(readFileSync(notesPath)).toEqual(notesBefore);
    expect(readdirSync(workspace.rootDir).sort()).toEqual(rootEntriesBefore);
    expect(readdirSync(path.join(workspace.rootDir, 'Documents')).sort()).toEqual(
      documentEntriesBefore,
    );
  });
});
