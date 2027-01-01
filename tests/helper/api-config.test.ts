import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRuntimeConfig } from '../../helper/src/runtime-config.ts';
import { cleanupTestResources, makeTestWorkspace, startTestServer } from './http-test-support.ts';

afterEach(async () => {
  await cleanupTestResources();
});

describe('GET /_api/config', () => {
  test('returns a null hostPath by default with no-store and no internal paths', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const response = await fetch(`${baseUrl}/_api/config`, {
      headers: { Accept: 'application/json' },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(body).toBe(JSON.stringify({ hostPath: null }));
    expect(JSON.parse(body)).toEqual({ hostPath: null });
    expect(body).not.toContain(workspace.rootDir);
    expect(body).not.toContain(workspace.webDir);
  });

  test('returns the seeded display root without exposing the internal or portal root', async () => {
    const workspace = makeTestWorkspace();
    // Shape the confined root like a document-portal mount inside the cleaned
    // workspace so the assertion mirrors the Flatpak production layout.
    const portalRoot = path.join(
      workspace.baseDir,
      'run',
      'user',
      '1000',
      'doc',
      'doc123abc',
      'Shared',
    );
    mkdirSync(portalRoot, { recursive: true });
    writeFileSync(path.join(portalRoot, 'photo.jpg'), 'photo');

    const runtimeConfig = createRuntimeConfig({ displayRoot: '/mnt/data/Shared' });
    const { baseUrl } = startTestServer(workspace, {
      rootDir: portalRoot,
      runtimeConfig,
    });

    const response = await fetch(`${baseUrl}/_api/config`, {
      headers: { Accept: 'application/json' },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toBe(JSON.stringify({ hostPath: '/mnt/data/Shared' }));
    expect(JSON.parse(body)).toEqual({ hostPath: '/mnt/data/Shared' });
    // The internal/portal root must never be serialized into the config.
    expect(body).not.toContain(portalRoot);
    expect(body).not.toContain(workspace.rootDir);
    expect(body).not.toContain('/run/user/1000/doc');
    expect(body).not.toContain('doc123abc');
  });

  test('reflects runtime configure updates without restarting the server', async () => {
    const workspace = makeTestWorkspace();
    const runtimeConfig = createRuntimeConfig();
    const { baseUrl } = startTestServer(workspace, { runtimeConfig });

    const before = await (await fetch(`${baseUrl}/_api/config`)).json();
    expect(before).toEqual({ hostPath: null });

    runtimeConfig.configure({ displayRoot: '/media/usb/Photos' });
    const updated = await (await fetch(`${baseUrl}/_api/config`)).json();
    expect(updated).toEqual({ hostPath: '/media/usb/Photos' });

    runtimeConfig.configure({ displayRoot: null });
    const cleared = await (await fetch(`${baseUrl}/_api/config`)).json();
    expect(cleared).toEqual({ hostPath: null });
  });

  test('supports HEAD requests without a body and keeps no-store', async () => {
    const workspace = makeTestWorkspace();
    const runtimeConfig = createRuntimeConfig({ displayRoot: '/srv/share' });
    const { baseUrl } = startTestServer(workspace, { runtimeConfig });

    const response = await fetch(`${baseUrl}/_api/config`, { method: 'HEAD' });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
  });

  test('does not negotiate to HTML even without an Accept header', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const response = await fetch(`${baseUrl}/_api/config`);

    expect(response.headers.get('content-type')).toContain('application/json');
  });
});

describe('the reserved /_api namespace', () => {
  test('returns a clear 404 for unknown API routes', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    for (const target of [
      '/_api',
      '/_api/',
      '/_api/unknown',
      '/_api/config/extra',
      '/_api/v1/config',
    ]) {
      const response = await fetch(`${baseUrl}${target}`);
      expect(response.status, `expected 404 for ${target}`).toBe(404);
      expect(await response.text()).toContain('404');
    }
  });

  test('returns 405 with an Allow header for unsupported methods on config', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const post = await fetch(`${baseUrl}/_api/config`, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
    expect(await post.text()).toContain('405');

    const put = await fetch(`${baseUrl}/_api/config`, { method: 'PUT' });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, HEAD');

    const del = await fetch(`${baseUrl}/_api/config`, { method: 'DELETE' });
    expect(del.status).toBe(405);
  });

  test('keeps unknown API paths as 404 for POST instead of invoking uploads', async () => {
    const workspace = makeTestWorkspace();
    const { baseUrl } = startTestServer(workspace);

    const response = await fetch(`${baseUrl}/_api/unknown`, {
      method: 'POST',
      body: 'not an upload',
    });

    expect(response.status).toBe(404);
    expect(await response.text()).toContain('404');
  });

  test('shadows a shared folder literally named _api before RootAccess resolution', async () => {
    const workspace = makeTestWorkspace();
    mkdirSync(path.join(workspace.rootDir, '_api'));
    writeFileSync(path.join(workspace.rootDir, '_api', 'config'), 'not json');
    writeFileSync(path.join(workspace.rootDir, '_api', 'secret.txt'), 'api-folder-secret');

    const runtimeConfig = createRuntimeConfig({ displayRoot: '/host/Share' });
    const { baseUrl } = startTestServer(workspace, { runtimeConfig });

    const configResponse = await fetch(`${baseUrl}/_api/config`);
    expect(configResponse.status).toBe(200);
    expect(await configResponse.json()).toEqual({ hostPath: '/host/Share' });

    const secretResponse = await fetch(`${baseUrl}/_api/secret.txt`);
    expect(secretResponse.status).toBe(404);
    expect(await secretResponse.text()).not.toContain('api-folder-secret');
  });
});
