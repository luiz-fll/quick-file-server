import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanupTestResources, makeTestWorkspace, startTestServer } from './http-test-support.ts';
import { readZip, type ZipArchive } from './zip-reader.ts';

afterEach(async () => {
  await cleanupTestResources();
});

function zipUrl(baseUrl: string, dir: string, entries: readonly string[] = []): string {
  const params = new URLSearchParams({ dir });
  for (const entry of entries) {
    params.append('entry', entry);
  }
  return `${baseUrl}/_api/zip?${params.toString()}`;
}

async function fetchArchive(
  baseUrl: string,
  dir: string,
  entries: readonly string[] = [],
): Promise<{ response: Response; bytes: Uint8Array; archive: ZipArchive | undefined }> {
  const response = await fetch(zipUrl(baseUrl, dir, entries));
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    response,
    bytes,
    archive: response.ok ? readZip(bytes) : undefined,
  };
}

describe('GET /_api/zip', () => {
  test('streams a folder as Photos.zip with exact relative paths and bytes', async () => {
    const workspace = makeTestWorkspace();
    const photoBytes = new Uint8Array([0, 1, 2, 3, 254, 255, 10, 13]);
    const noteBytes = new TextEncoder().encode('nested notes\n');
    mkdirSync(path.join(workspace.rootDir, 'Photos', 'sub'), { recursive: true });
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'a.jpg'), photoBytes);
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'sub', 'b.txt'), noteBytes);

    const { baseUrl } = startTestServer(workspace);
    const { response, archive } = await fetchArchive(baseUrl, '/', ['Photos']);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('filename="Photos.zip"');
    expect(archive?.entries.map((entry) => entry.name)).toEqual([
      'Photos/a.jpg',
      'Photos/sub/b.txt',
    ]);
    expect(archive?.byName.get('Photos/a.jpg')?.data).toEqual(photoBytes);
    expect(archive?.byName.get('Photos/sub/b.txt')?.data).toEqual(noteBytes);
    expect(archive?.entries.every((entry) => (entry.flags & 0x0008) !== 0)).toBe(true);
  });

  test('derives the folder name when archiving a directory via dir alone', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos'));
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'a.jpg'), 'photo');

    const { baseUrl } = startTestServer(workspace);
    const { response, archive } = await fetchArchive(baseUrl, '/Photos');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('filename="Photos.zip"');
    expect(archive?.entries.map((entry) => entry.name)).toEqual(['Photos/a.jpg']);
    expect(archive?.byName.get('Photos/a.jpg')?.data).toEqual(new TextEncoder().encode('photo'));
  });

  test('streams a multi-selection as quick-files.zip with entries at the archive root', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos', 'sub'), { recursive: true });
    writeFileSync(path.join(workspace.rootDir, 'a.txt'), 'alpha');
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'a.jpg'), 'photo-bytes');
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'sub', 'b.txt'), 'beta');

    const { baseUrl } = startTestServer(workspace);
    const { response, archive } = await fetchArchive(baseUrl, '/', ['a.txt', 'Photos']);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('filename="quick-files.zip"');
    expect(new Set(archive?.entries.map((entry) => entry.name))).toEqual(
      new Set(['a.txt', 'Photos/a.jpg', 'Photos/sub/b.txt']),
    );
    expect(archive?.byName.get('a.txt')?.data).toEqual(new TextEncoder().encode('alpha'));
    expect(archive?.byName.get('Photos/a.jpg')?.data).toEqual(
      new TextEncoder().encode('photo-bytes'),
    );
    expect(archive?.byName.get('Photos/sub/b.txt')?.data).toEqual(new TextEncoder().encode('beta'));
  });

  test('excludes dotfiles, escaping symlinks, and symlink loops while following internal links', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos'), { recursive: true });
    mkdirSync(path.join(workspace.rootDir, 'Docs'), { recursive: true });
    mkdirSync(path.join(workspace.rootDir, 'Photos', '.hidden-dir'), { recursive: true });
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'visible.txt'), 'visible');
    writeFileSync(path.join(workspace.rootDir, 'Photos', '.secret'), 'HIDDEN SECRET');
    writeFileSync(path.join(workspace.rootDir, 'Photos', '.hidden-dir', 'nested.txt'), 'hidden');
    writeFileSync(path.join(workspace.rootDir, 'Docs', 'note.txt'), 'internal-doc');
    writeFileSync(path.join(workspace.outsideDir, 'secret.txt'), 'OUTSIDE SECRET');
    symlinkSync('../../outside', path.join(workspace.rootDir, 'Photos', 'escape'));
    symlinkSync('../Docs', path.join(workspace.rootDir, 'Photos', 'good-link'));
    symlinkSync('.', path.join(workspace.rootDir, 'Photos', 'loop'));

    const { baseUrl } = startTestServer(workspace);
    const { response, bytes, archive } = await fetchArchive(baseUrl, '/', ['Photos']);

    expect(response.status).toBe(200);
    expect(new Set(archive?.entries.map((entry) => entry.name))).toEqual(
      new Set(['Photos/visible.txt', 'Photos/good-link/note.txt']),
    );
    expect(archive?.byName.get('Photos/visible.txt')?.data).toEqual(
      new TextEncoder().encode('visible'),
    );
    expect(archive?.byName.get('Photos/good-link/note.txt')?.data).toEqual(
      new TextEncoder().encode('internal-doc'),
    );
    const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    expect(raw).not.toContain('HIDDEN SECRET');
    expect(raw).not.toContain('hidden');
    expect(raw).not.toContain('OUTSIDE SECRET');
  });

  test('rejects missing, dot-prefixed, traversal, and escaping targets before streaming', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos'));
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'visible.txt'), 'visible');
    writeFileSync(path.join(workspace.rootDir, 'Photos', '.secret'), 'HIDDEN SECRET');
    writeFileSync(path.join(workspace.rootDir, 'a.txt'), 'alpha');
    writeFileSync(path.join(workspace.outsideDir, 'secret.txt'), 'OUTSIDE SECRET');
    symlinkSync('../../outside', path.join(workspace.rootDir, 'Photos', 'escape'));

    const { baseUrl } = startTestServer(workspace);
    const cases: Array<{ dir: string; entries: string[]; status: number }> = [
      { dir: '/', entries: ['missing.txt'], status: 404 },
      { dir: '/', entries: ['Photos', 'missing.txt'], status: 404 },
      { dir: '/', entries: ['../outside/secret.txt'], status: 400 },
      { dir: '/', entries: ['Photos/../a.txt'], status: 400 },
      { dir: '/', entries: ['Photos/escape'], status: 403 },
      { dir: '/', entries: ['Photos/.secret'], status: 404 },
      { dir: '/Photos/.secret', entries: [], status: 404 },
      { dir: '/../outside', entries: [], status: 400 },
      { dir: '/a.txt', entries: [], status: 400 },
      { dir: '/', entries: [''], status: 400 },
    ];

    for (const { dir, entries, status } of cases) {
      const response = await fetch(zipUrl(baseUrl, dir, entries));
      expect(
        response.status,
        `expected ${status} for dir=${dir} entries=${entries.join(',')}`,
      ).toBe(status);
      expect(response.headers.get('content-type')).toContain('text/plain');
      expect(response.headers.get('content-disposition')).toBeNull();
      const body = new TextDecoder('utf-8', { fatal: false }).decode(await response.arrayBuffer());
      expect(body).not.toContain('OUTSIDE SECRET');
      expect(body).not.toContain('HIDDEN SECRET');
      expect(body).not.toContain('visible');
    }

    const missingDir = await fetch(`${baseUrl}/_api/zip`);
    expect(missingDir.status).toBe(400);
    expect(missingDir.headers.get('content-type')).toContain('text/plain');
  });

  test('supports HEAD and rejects POST on the zip endpoint', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos'));
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'a.jpg'), 'photo');

    const { baseUrl } = startTestServer(workspace);
    const head = await fetch(zipUrl(baseUrl, '/', ['Photos']), { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('application/zip');
    expect(head.headers.get('content-disposition')).toContain('filename="Photos.zip"');
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(await head.text()).toBe('');

    const post = await fetch(zipUrl(baseUrl, '/', ['Photos']), { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
  });

  test('serves folder archives when the shared folder is read-only', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Photos'));
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'a.jpg'), 'photo');
    chmodSync(workspace.rootDir, 0o555);

    try {
      const { baseUrl } = startTestServer(workspace);
      const { response, archive } = await fetchArchive(baseUrl, '/', ['Photos']);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/zip');
      expect(archive?.byName.get('Photos/a.jpg')?.data).toEqual(new TextEncoder().encode('photo'));
    } finally {
      chmodSync(workspace.rootDir, 0o755);
    }
  });

  test('preserves non-ASCII names in the ZIP entries and attachment filename', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, 'Fotos'));
    writeFileSync(path.join(workspace.rootDir, 'Fotos', 'relatório final.txt'), 'relatório');

    const { baseUrl } = startTestServer(workspace);
    const { response, archive } = await fetchArchive(baseUrl, '/', ['Fotos']);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('filename="Fotos.zip"');
    expect(archive?.entries.map((entry) => entry.name)).toEqual(['Fotos/relatório final.txt']);
    expect(archive?.entries[0]?.flags).toBe(0x0808);
    expect(archive?.byName.get('Fotos/relatório final.txt')?.data).toEqual(
      new TextEncoder().encode('relatório'),
    );
  });

  test('external ZIP tools read and validate the streamed archive', async () => {
    const python = Bun.which('python3');
    const unzip = Bun.which('unzip');
    if (python === null || unzip === null) {
      return;
    }

    const workspace = makeTestWorkspace();
    const bytes = new Uint8Array(32 * 1024);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = (index * 37 + 11) & 0xff;
    }
    mkdirSync(path.join(workspace.rootDir, 'Photos'));
    writeFileSync(path.join(workspace.rootDir, 'Photos', 'blob.bin'), bytes);

    const { baseUrl } = startTestServer(workspace);
    const { response, bytes: archiveBytes } = await fetchArchive(baseUrl, '/', ['Photos']);
    expect(response.status).toBe(200);

    const tempDir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-unzip-'));
    try {
      const zipPath = path.join(tempDir, 'Photos.zip');
      writeFileSync(zipPath, archiveBytes);

      const unzipCheck = Bun.spawnSync([unzip, '-t', zipPath], { stdout: 'pipe', stderr: 'pipe' });
      expect(unzipCheck.exitCode, new TextDecoder().decode(unzipCheck.stderr)).toBe(0);

      const pythonCheck = Bun.spawnSync(
        [
          python,
          '-c',
          'import sys, zipfile, pathlib; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert z.namelist() == ["Photos/blob.bin"]; assert z.read("Photos/blob.bin") == pathlib.Path(sys.argv[2]).read_bytes()',
          zipPath,
          path.join(workspace.rootDir, 'Photos', 'blob.bin'),
        ],
        { stdout: 'pipe', stderr: 'pipe' },
      );
      expect(pythonCheck.exitCode, new TextDecoder().decode(pythonCheck.stderr)).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
