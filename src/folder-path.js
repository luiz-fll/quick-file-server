import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const HOST_PATH_XATTR_ATTRIBUTE = 'xattr::document-portal.host-path';

export function decodeXattrHostPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return null;
  }
  const raw = value.split('\0', 1)[0];
  if (raw.length === 0) {
    return null;
  }

  const encoder = new TextEncoder();
  const bytes = [];
  let cursor = 0;
  for (const match of raw.matchAll(/\\x([0-9a-fA-F]{2})/g)) {
    bytes.push(...encoder.encode(raw.slice(cursor, match.index)));
    bytes.push(Number.parseInt(match[1], 16));
    cursor = match.index + match[0].length;
  }
  bytes.push(...encoder.encode(raw.slice(cursor)));

  const hostPath = new TextDecoder().decode(Uint8Array.from(bytes));
  return hostPath.length > 0 ? hostPath : null;
}

export function queryHostPathXattr(path, { cancellable = null } = {}) {
  return new Promise((resolve, reject) => {
    const file = Gio.File.new_for_path(path);
    file.query_info_async(
      HOST_PATH_XATTR_ATTRIBUTE,
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (source, result) => {
        try {
          const info = source.query_info_finish(result);
          resolve(info.get_attribute_as_string(HOST_PATH_XATTR_ATTRIBUTE));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

function pathResult(path, { hostPath = path, isPortalPath = false } = {}) {
  return {
    portalPath: path,
    hostPath,
    displayPath: hostPath,
    tooltip: hostPath,
    isPortalPath,
    resolved: true,
    error: null,
  };
}

export function createFolderPathFallback(path) {
  return pathResult(typeof path === 'string' ? path : '');
}

export async function resolveFolderHostPath(
  path,
  { queryHostPath = queryHostPathXattr, cancellable = null } = {},
) {
  if (typeof path !== 'string' || path.length === 0) {
    return pathResult('');
  }
  if (typeof queryHostPath !== 'function') {
    return pathResult(path);
  }

  try {
    const rawHostPath = await queryHostPath(path, { cancellable });
    const hostPath = decodeXattrHostPath(rawHostPath);
    if (hostPath !== null) {
      return pathResult(path, { hostPath, isPortalPath: true });
    }
  } catch {
    // Older document portals do not expose the host path xattr; use the selected path.
  }

  return pathResult(path);
}
