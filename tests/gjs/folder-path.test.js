import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  createFolderPathFallback,
  DOCUMENTS_PORTAL_BUS_NAME,
  DOCUMENTS_PORTAL_INTERFACE,
  DOCUMENTS_PORTAL_OBJECT_PATH,
  DocumentPortalDbusClient,
  joinHostPath,
  normalizeHostPaths,
  parseDocumentPortalPath,
  resolvePortalFolderPath,
} from '../../src/folder-path.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

function pathBytes(path) {
  const bytes = new Uint8Array(path.length + 1);
  for (let index = 0; index < path.length; index += 1) {
    bytes[index] = path.charCodeAt(index);
  }
  return bytes;
}

function createFakeDbusConnection({ reply = null, error = null } = {}) {
  const calls = [];
  const connection = {
    calls,
    call_finish(result) {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
    call(
      busName,
      objectPath,
      interfaceName,
      methodName,
      parameters,
      replyType,
      flags,
      timeoutMs,
      cancellable,
      callback,
    ) {
      calls.push({
        busName,
        objectPath,
        interfaceName,
        methodName,
        parameters,
        replyType,
        flags,
        timeoutMs,
        cancellable,
      });
      callback(connection, error ?? reply);
    },
  };
  return connection;
}

async function assertRejects(fn, message = 'Expected function to reject') {
  let rejected = false;
  try {
    await fn();
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(message);
  }
}

test('parses document-portal paths and relative suffixes', () => {
  assertDeepEqual(parseDocumentPortalPath('/run/user/1000/doc/doc123'), {
    uid: '1000',
    documentId: 'doc123',
    relativePath: '',
  });
  assertDeepEqual(parseDocumentPortalPath('/run/user/1000/doc/doc123/'), {
    uid: '1000',
    documentId: 'doc123',
    relativePath: '',
  });
  assertDeepEqual(parseDocumentPortalPath('/run/user/1000/doc/doc123/Shared/nested'), {
    uid: '1000',
    documentId: 'doc123',
    relativePath: 'Shared/nested',
  });

  for (const path of [
    '/home/user/Shared',
    '/run/user/1000/doc',
    '/run/user/1000/doc/',
    '/run/user/abc/doc/doc123',
    '/run/user/1000/docs/doc123',
    'run/user/1000/doc/doc123',
    '',
    null,
    undefined,
  ]) {
    assertEqual(parseDocumentPortalPath(path), null, `${String(path)} should not be a portal path`);
  }
});

test('joins host paths with portal-relative suffixes', () => {
  assertEqual(joinHostPath('/mnt/data/Shared', 'nested/dir'), '/mnt/data/Shared/nested/dir');
  assertEqual(joinHostPath('/mnt/data/Shared/', '/nested'), '/mnt/data/Shared/nested');
  assertEqual(joinHostPath('/mnt/data/Shared/', ''), '/mnt/data/Shared');
  assertEqual(joinHostPath('/', 'nested'), '/nested');
  assertEqual(joinHostPath('', 'nested'), '');
});

test('DocumentPortalDbusClient requests and decodes host paths through GetHostPaths', async () => {
  const connection = createFakeDbusConnection({
    reply: new GLib.Variant('(a{say})', [
      {
        doc123: pathBytes('/mnt/data/Shared'),
        empty: pathBytes(''),
      },
    ]),
  });
  const client = new DocumentPortalDbusClient({ connection });

  const hostPaths = await client.getHostPaths(['doc123', 'missing']);
  assertDeepEqual(hostPaths, { doc123: '/mnt/data/Shared' });
  assertEqual(connection.calls.length, 1);

  const call = connection.calls[0];
  assertEqual(call.busName, DOCUMENTS_PORTAL_BUS_NAME);
  assertEqual(call.objectPath, DOCUMENTS_PORTAL_OBJECT_PATH);
  assertEqual(call.interfaceName, DOCUMENTS_PORTAL_INTERFACE);
  assertEqual(call.methodName, 'GetHostPaths');
  assertEqual(call.parameters.get_type_string(), '(as)');
  assertDeepEqual(call.parameters.deepUnpack(), [['doc123', 'missing']]);
  assertEqual(call.replyType.dup_string(), '(a{say})');
  assertEqual(call.flags, Gio.DBusCallFlags.NONE);
  assertEqual(call.timeoutMs, -1);

  assertDeepEqual(await client.getHostPaths([]), {});
  assertEqual(connection.calls.length, 1);
});

test('DocumentPortalDbusClient propagates D-Bus failures', async () => {
  const connection = createFakeDbusConnection({ error: new Error('AccessDenied') });
  const client = new DocumentPortalDbusClient({ connection });
  await assertRejects(() => client.getHostPaths(['doc123']));
});

test('normalizeHostPaths accepts strings, byte arrays, and maps', () => {
  assertDeepEqual(
    normalizeHostPaths(
      new Map([
        ['doc123', pathBytes('/home/user/Shared')],
        ['empty', pathBytes('')],
        ['named', '/mnt/from-string\0ignored'],
      ]),
    ),
    {
      doc123: '/home/user/Shared',
      named: '/mnt/from-string',
    },
  );
});

test('resolvePortalFolderPath resolves document ids and joins relative suffixes', async () => {
  const requests = [];
  const portalPath = '/run/user/1000/doc/doc123/nested/dir';
  const result = await resolvePortalFolderPath(portalPath, {
    getHostPaths: async (documentIds, options) => {
      requests.push({ documentIds, options });
      return { doc123: pathBytes('/mnt/data/Shared') };
    },
  });

  assertDeepEqual(
    requests.map((request) => request.documentIds),
    [['doc123']],
  );
  assertDeepEqual(result, {
    portalPath,
    hostPath: '/mnt/data/Shared/nested/dir',
    displayPath: '/mnt/data/Shared/nested/dir',
    tooltip: '/mnt/data/Shared/nested/dir',
    isPortalPath: true,
    resolved: true,
    error: null,
  });
});

test('resolvePortalFolderPath leaves non-portal paths unchanged', async () => {
  let called = false;
  const path = '/home/user/Shared';
  const result = await resolvePortalFolderPath(path, {
    getHostPaths: async () => {
      called = true;
      return {};
    },
  });

  assertEqual(called, false);
  assertDeepEqual(result, {
    portalPath: path,
    hostPath: path,
    displayPath: path,
    tooltip: path,
    isPortalPath: false,
    resolved: true,
    error: null,
  });
});

test('resolvePortalFolderPath falls back when the portal has no host path', async () => {
  const portalPath = '/run/user/1000/doc/missing/Shared';
  const result = await resolvePortalFolderPath(portalPath, {
    getHostPaths: async () => ({}),
  });

  assertEqual(result.portalPath, portalPath);
  assertEqual(result.hostPath, null);
  assertEqual(result.isPortalPath, true);
  assertEqual(result.resolved, false);
  assertEqual(result.displayPath, `${portalPath} (host path unavailable)`);
  assert(result.tooltip.includes(portalPath));
  assert(result.tooltip.includes('Host path unavailable'));
  assert(result.error.includes('did not return a host path'));
});

test('resolvePortalFolderPath falls back when the portal call fails', async () => {
  const portalPath = '/run/user/1000/doc/doc123/Shared';
  const result = await resolvePortalFolderPath(portalPath, {
    getHostPaths: async () => {
      throw new Error('Service org.freedesktop.portal.Documents is unavailable');
    },
  });

  assertEqual(result.portalPath, portalPath);
  assertEqual(result.hostPath, null);
  assertEqual(result.resolved, false);
  assertEqual(result.displayPath, `${portalPath} (host path unavailable)`);
  assert(result.tooltip.includes('Service org.freedesktop.portal.Documents is unavailable'));
  assert(result.error.includes('unavailable'));
});

test('createFolderPathFallback keeps non-portal and unresolved portal displays clear', () => {
  assertDeepEqual(createFolderPathFallback('/home/user/Shared'), {
    portalPath: '/home/user/Shared',
    hostPath: '/home/user/Shared',
    displayPath: '/home/user/Shared',
    tooltip: '/home/user/Shared',
    isPortalPath: false,
    resolved: true,
    error: null,
  });

  const fallback = createFolderPathFallback('/run/user/1000/doc/doc123');
  assertEqual(fallback.displayPath, '/run/user/1000/doc/doc123 (host path unavailable)');
  assert(fallback.tooltip.includes('/run/user/1000/doc/doc123'));
  assert(fallback.tooltip.includes('Host path unavailable'));
});
