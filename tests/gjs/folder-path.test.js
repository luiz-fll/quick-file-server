import GLib from 'gi://GLib';

import {
  createFolderPathFallback,
  decodeXattrHostPath,
  HOST_PATH_XATTR_ATTRIBUTE,
  queryHostPathXattr,
  resolveFolderHostPath,
} from '../../src/folder-path.js';
import { assertDeepEqual, assertEqual, test } from './harness.js';

test('uses the document-portal host-path xattr attribute name', () => {
  assertEqual(HOST_PATH_XATTR_ATTRIBUTE, 'xattr::document-portal.host-path');
});

test('decodeXattrHostPath decodes plain and hex-escaped xattr values', () => {
  assertEqual(decodeXattrHostPath('/home/user/Shared'), '/home/user/Shared');
  assertEqual(decodeXattrHostPath('/home/user/Shared/caf\\xc3\\xa9'), '/home/user/Shared/café');
  assertEqual(decodeXattrHostPath('/home/user/café/日本'), '/home/user/café/日本');
  assertEqual(decodeXattrHostPath('/mnt/My\\x20Folder/a\\x2fb'), '/mnt/My Folder/a/b');
  assertEqual(decodeXattrHostPath('/home/user/C:\\Tools'), '/home/user/C:\\Tools');
  assertEqual(decodeXattrHostPath('/home/user/\\x5cx41'), '/home/user/\\x41');
  assertEqual(decodeXattrHostPath('/home/user/Shared\0ignored'), '/home/user/Shared');

  for (const value of ['', null, undefined, 42, {}]) {
    assertEqual(decodeXattrHostPath(value), null);
  }
});

test('queryHostPathXattr returns null for paths without the host-path attribute', async () => {
  assertEqual(await queryHostPathXattr(GLib.get_current_dir()), null);
});

test('resolveFolderHostPath uses the xattr host path directly for Flatpak portal folders', async () => {
  const portalPath = '/run/flatpak/doc/LoQeDojwJ3xe4p6rC1ptlA/screenshots';
  const hostPath = '/home/luiz/Downloads/screenshots';
  const result = await resolveFolderHostPath(portalPath, {
    queryHostPath: async (path) => {
      assertEqual(path, portalPath);
      return hostPath;
    },
  });

  assertDeepEqual(result, {
    portalPath,
    hostPath,
    displayPath: hostPath,
    tooltip: hostPath,
    isPortalPath: true,
    resolved: true,
    error: null,
  });
});

test('resolveFolderHostPath returns the full nested xattr host path without reconstruction', async () => {
  const portalPath = '/run/flatpak/doc/LoQeDojwJ3xe4p6rC1ptlA/screenshots/Reports/2026';
  const hostPath = '/home/luiz/Downloads/screenshots/Reports/2026';
  const result = await resolveFolderHostPath(portalPath, {
    queryHostPath: async () => hostPath,
  });

  assertEqual(result.hostPath, hostPath);
  assertEqual(result.displayPath, hostPath);
  assertEqual(result.tooltip, hostPath);
  assertEqual(result.isPortalPath, true);
});

test('resolveFolderHostPath decodes hex-escaped host paths from the xattr', async () => {
  const portalPath = '/run/user/1000/doc/doc123/Shared';
  const result = await resolveFolderHostPath(portalPath, {
    queryHostPath: async () => '/home/user/Shared/caf\\xc3\\xa9',
  });

  assertEqual(result.hostPath, '/home/user/Shared/café');
  assertEqual(result.displayPath, '/home/user/Shared/café');
});

test('resolveFolderHostPath returns the selected path unchanged when the xattr is missing', async () => {
  const portalPath = '/run/user/1000/doc/doc123/Shared';
  const result = await resolveFolderHostPath(portalPath, {
    queryHostPath: async () => null,
  });

  assertDeepEqual(result, {
    portalPath,
    hostPath: portalPath,
    displayPath: portalPath,
    tooltip: portalPath,
    isPortalPath: false,
    resolved: true,
    error: null,
  });

  const normalPath = '/home/user/Shared';
  const normalResult = await resolveFolderHostPath(normalPath, {
    queryHostPath: async () => null,
  });
  assertEqual(normalResult.displayPath, normalPath);
  assertEqual(normalResult.hostPath, normalPath);
});

test('resolveFolderHostPath returns the selected path unchanged when the xattr query fails', async () => {
  const portalPath = '/run/flatpak/doc/doc123/Shared';
  const result = await resolveFolderHostPath(portalPath, {
    queryHostPath: async () => {
      throw new Error('Operation not supported');
    },
  });

  assertEqual(result.portalPath, portalPath);
  assertEqual(result.hostPath, portalPath);
  assertEqual(result.displayPath, portalPath);
  assertEqual(result.tooltip, portalPath);
  assertEqual(result.isPortalPath, false);
});

test('resolveFolderHostPath handles empty and missing resolver inputs', async () => {
  assertDeepEqual(await resolveFolderHostPath(''), {
    portalPath: '',
    hostPath: '',
    displayPath: '',
    tooltip: '',
    isPortalPath: false,
    resolved: true,
    error: null,
  });

  const path = '/home/user/Shared';
  const result = await resolveFolderHostPath(path, { queryHostPath: null });
  assertEqual(result.displayPath, path);
});

test('createFolderPathFallback exposes the selected path unchanged', () => {
  for (const path of [
    '/home/user/Shared',
    '/run/user/1000/doc/doc123/Shared',
    '/run/flatpak/doc/LoQeDojwJ3xe4p6rC1ptlA/screenshots',
  ]) {
    assertDeepEqual(createFolderPathFallback(path), {
      portalPath: path,
      hostPath: path,
      displayPath: path,
      tooltip: path,
      isPortalPath: false,
      resolved: true,
      error: null,
    });
  }
  assertEqual(createFolderPathFallback(null).displayPath, '');
});
