import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FsAccessError, RootAccess } from '../../helper/src/fs-access.ts';

const cleanupPaths: string[] = [];

afterEach(() => {
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop();
    if (target !== undefined) {
      rmSync(target, { recursive: true, force: true });
    }
  }
});

interface Workspace {
  baseDir: string;
  rootDir: string;
  rootAlias: string;
  outsideDir: string;
  outsideSecret: string;
}

function makeWorkspace(): Workspace {
  const baseDir = mkdtempSync(path.join(tmpdir(), 'quick-file-server-fs-'));
  cleanupPaths.push(baseDir);

  const rootDir = path.join(baseDir, 'shared');
  const outsideDir = path.join(baseDir, 'outside');
  mkdirSync(rootDir);
  mkdirSync(outsideDir);

  mkdirSync(path.join(rootDir, 'Documents'));
  writeFileSync(path.join(rootDir, 'Documents', 'notes.txt'), 'notes');
  mkdirSync(path.join(rootDir, 'Empty'));
  writeFileSync(path.join(rootDir, 'photo.jpg'), 'photo-bytes');
  writeFileSync(path.join(rootDir, '.env'), 'SECRET=1');
  writeFileSync(path.join(rootDir, 'relatório final 2026.pdf'), 'relatorio-bytes');
  mkdirSync(path.join(rootDir, 'sub'));
  writeFileSync(path.join(rootDir, 'sub', '.secret'), 'hidden');

  const outsideSecret = path.join(outsideDir, 'secret.txt');
  writeFileSync(outsideSecret, 'OUTSIDE SECRET TOKEN');

  symlinkSync(outsideSecret, path.join(rootDir, 'escape-file'));
  symlinkSync(outsideDir, path.join(rootDir, 'escape-dir'));
  symlinkSync(path.join(rootDir, 'Documents'), path.join(rootDir, 'inside-link'));
  symlinkSync(path.join(rootDir, '.env'), path.join(rootDir, 'hidden-link'));
  symlinkSync(path.join(baseDir, 'missing-target'), path.join(rootDir, 'broken-link'));

  const rootAlias = path.join(baseDir, 'shared-alias');
  symlinkSync(rootDir, rootAlias);

  return { baseDir, rootDir, rootAlias, outsideDir, outsideSecret };
}

function expectFsError(action: () => unknown, expectedStatus: number, expectedCode?: string): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(FsAccessError);
  if (!(caught instanceof FsAccessError)) {
    return;
  }
  expect(caught.status).toBe(expectedStatus);
  if (expectedCode !== undefined) {
    expect(caught.code).toBe(expectedCode);
  }
}

describe('RootAccess canonical root resolution', () => {
  test('canonicalizes root directories, including symlinked root paths', () => {
    const workspace = makeWorkspace();
    const direct = new RootAccess(workspace.rootDir);
    const viaAlias = new RootAccess(workspace.rootAlias);

    expect(direct.canonicalRoot).toBe(realpathSync(workspace.rootDir));
    expect(viaAlias.canonicalRoot).toBe(realpathSync(workspace.rootDir));
  });

  test('resolves the root, directories, files, and decoded special names', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    const rootTarget = root.resolveRequestPath('/');
    expect(rootTarget.kind).toBe('directory');
    expect(rootTarget.relativePath).toBe('');
    expect(rootTarget.absolutePath).toBe(root.canonicalRoot);

    const directory = root.resolveRequestPath('/Documents/');
    expect(directory.kind).toBe('directory');
    expect(directory.relativePath).toBe('Documents');
    expect(directory.relativeSegments).toEqual(['Documents']);

    const file = root.resolveRequestPath('/Documents/notes.txt');
    expect(file.kind).toBe('file');
    expect(file.relativePath).toBe('Documents/notes.txt');
    expect(file.size).toBe(5);

    const special = root.resolveRequestPath('/relat%C3%B3rio%20final%202026.pdf');
    expect(special.kind).toBe('file');
    expect(special.relativePath).toBe('relatório final 2026.pdf');

    const linked = root.resolveRequestPath('/inside-link/notes.txt');
    expect(linked.kind).toBe('file');
    expect(linked.relativePath).toBe('Documents/notes.txt');
  });
});

describe('RootAccess request path confinement', () => {
  test('rejects parent-directory traversal and encoded traversal variants', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    const payloads = [
      '/../outside/secret.txt',
      '/Documents/../photo.jpg',
      '/%2e%2e/outside/secret.txt',
      '/%2e%2e%2foutside/secret.txt',
      '/..%2foutside%2fsecret.txt',
      '/%2E%2E/photo.jpg',
      '/Documents/%2e%2e/photo.jpg',
    ];

    for (const payload of payloads) {
      expectFsError(() => root.resolveRequestPath(payload), 400, 'path-traversal');
    }
  });

  test('rejects absolute path inputs', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    for (const payload of ['//etc/passwd', '/%2fetc/passwd', '/%2F%2Fetc/passwd']) {
      expectFsError(() => root.resolveRequestPath(payload), 400, 'absolute-path');
    }
  });

  test('rejects NUL bytes, raw and percent-encoded', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    for (const payload of ['/photo.jpg%00.png', '/%00', '/photo\0.jpg']) {
      expectFsError(() => root.resolveRequestPath(payload), 400, 'invalid-path');
    }
  });

  test('rejects malformed percent encoding', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    expectFsError(() => root.resolveRequestPath('/bad%2'), 400, 'invalid-path');
  });

  test('rejects dot-prefixed entries and direct hidden access as 404', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    for (const payload of ['/.env', '/%2eenv', '/sub/.secret', '/Documents/.hidden', '/.']) {
      expectFsError(() => root.resolveRequestPath(payload), 404, 'not-found');
    }
  });

  test('rejects symbolic links escaping the root and links to hidden targets', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    expectFsError(() => root.resolveRequestPath('/escape-file'), 403, 'outside-root');
    expectFsError(() => root.resolveRequestPath('/escape-dir/secret.txt'), 403, 'outside-root');
    expectFsError(() => root.resolveRequestPath('/hidden-link'), 404, 'not-found');
    expectFsError(() => root.resolveRequestPath('/broken-link'), 404, 'not-found');
  });

  test('returns 404 for missing entries', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    expectFsError(() => root.resolveRequestPath('/missing.txt'), 404, 'not-found');
    expectFsError(() => root.resolveRequestPath('/missing/'), 404, 'not-found');
  });

  test('rejects segments passed directly to resolveSegments', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);

    expectFsError(() => root.resolveSegments(['..', 'outside']), 400, 'path-traversal');
    expectFsError(() => root.resolveSegments(['.env']), 404, 'not-found');
    expectFsError(() => root.resolveSegments(['a/b']), 400, 'invalid-path');
  });
});

describe('RootAccess directory listings', () => {
  test('lists folders before files and omits hidden or escaping entries', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);
    const entries = root.listDirectory(root.resolveRequestPath('/'));
    const names = entries.map((entry) => entry.name);

    expect(names).toContain('Documents');
    expect(names).toContain('Empty');
    expect(names).toContain('photo.jpg');
    expect(names).toContain('relatório final 2026.pdf');
    expect(names).toContain('inside-link');

    expect(names).not.toContain('.env');
    expect(names).not.toContain('sub/.secret');
    expect(names).not.toContain('escape-file');
    expect(names).not.toContain('escape-dir');
    expect(names).not.toContain('hidden-link');
    expect(names).not.toContain('broken-link');

    const firstFileIndex = entries.findIndex((entry) => entry.kind === 'file');
    const lastDirectoryIndex = entries.map((entry) => entry.kind).lastIndexOf('directory');
    expect(firstFileIndex).toBeGreaterThan(-1);
    expect(lastDirectoryIndex).toBeLessThan(firstFileIndex);
  });

  test('filters hidden entries inside subdirectories', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);
    const entries = root.listDirectory(root.resolveRequestPath('/sub'));

    expect(entries).toEqual([]);

    const documentsEntries = root.listDirectory(root.resolveRequestPath('/Documents'));
    expect(documentsEntries.map((entry) => entry.name)).toEqual(['notes.txt']);
  });

  test('rejects listing a file as a directory', () => {
    const workspace = makeWorkspace();
    const root = new RootAccess(workspace.rootDir);
    const file = root.resolveRequestPath('/photo.jpg');

    expectFsError(() => root.listDirectory(file), 400, 'not-a-directory');
  });
});
