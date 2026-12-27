import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const DOCUMENTS_PORTAL_BUS_NAME = 'org.freedesktop.portal.Documents';
export const DOCUMENTS_PORTAL_OBJECT_PATH = '/org/freedesktop/portal/documents';
export const DOCUMENTS_PORTAL_INTERFACE = 'org.freedesktop.portal.Documents';

const PORTAL_PATH_PATTERN = /^\/run\/user\/(\d+)\/doc\/([^/]+)(?:\/(.*))?$/;

export function parseDocumentPortalPath(path) {
  if (typeof path !== 'string') {
    return null;
  }
  const match = PORTAL_PATH_PATTERN.exec(path);
  if (match === null) {
    return null;
  }
  return {
    uid: match[1],
    documentId: match[2],
    relativePath: match[3] ?? '',
  };
}

export function joinHostPath(hostPath, relativePath = '') {
  if (typeof hostPath !== 'string' || hostPath.length === 0) {
    return '';
  }
  let base = hostPath;
  while (base.length > 1 && base.endsWith('/')) {
    base = base.slice(0, -1);
  }
  let suffix = typeof relativePath === 'string' ? relativePath : '';
  while (suffix.startsWith('/')) {
    suffix = suffix.slice(1);
  }
  if (suffix.length === 0) {
    return base;
  }
  if (base === '/') {
    return `/${suffix}`;
  }
  return `${base}/${suffix}`;
}

function decodeBytesUntilNul(bytes) {
  let end = bytes.length;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0) {
      end = index;
      break;
    }
  }
  if (end === 0) {
    return '';
  }
  if (typeof TextDecoder === 'function') {
    return new TextDecoder('utf-8').decode(bytes.subarray(0, end));
  }
  let result = '';
  for (let index = 0; index < end; index += 1) {
    result += String.fromCharCode(bytes[index]);
  }
  return result;
}

function toByteArray(value) {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function decodeHostPathValue(value) {
  if (typeof value === 'string') {
    const nulIndex = value.indexOf('\0');
    return nulIndex === -1 ? value : value.slice(0, nulIndex);
  }
  const bytes = toByteArray(value);
  if (bytes === null) {
    return null;
  }
  return decodeBytesUntilNul(bytes);
}

export function normalizeHostPaths(rawPaths) {
  const normalized = {};
  if (rawPaths === null || typeof rawPaths !== 'object') {
    return normalized;
  }
  const entries = rawPaths instanceof Map ? rawPaths.entries() : Object.entries(rawPaths);
  for (const [documentId, rawValue] of entries) {
    if (typeof documentId !== 'string' || documentId.length === 0) {
      continue;
    }
    const hostPath = decodeHostPathValue(rawValue);
    if (typeof hostPath === 'string' && hostPath.length > 0) {
      normalized[documentId] = hostPath;
    }
  }
  return normalized;
}

function hostPathForDocument(hostPaths, documentId) {
  if (hostPaths === null || typeof hostPaths !== 'object') {
    return null;
  }
  let rawValue;
  if (hostPaths instanceof Map) {
    rawValue = hostPaths.get(documentId);
  } else if (Object.hasOwn(hostPaths, documentId)) {
    rawValue = hostPaths[documentId];
  } else {
    return null;
  }
  const hostPath = decodeHostPathValue(rawValue);
  return typeof hostPath === 'string' && hostPath.length > 0 ? hostPath : null;
}

export class DocumentPortalDbusClient {
  constructor({ connection = null } = {}) {
    this._connection = connection;
  }

  getHostPaths(documentIds, { cancellable = null, timeoutMs = -1 } = {}) {
    const ids = Array.isArray(documentIds)
      ? documentIds.filter((id) => typeof id === 'string' && id.length > 0)
      : [];
    if (ids.length === 0) {
      return Promise.resolve({});
    }

    return new Promise((resolve, reject) => {
      const connection = this._connection ?? Gio.DBus.session;
      if (!connection || typeof connection.call !== 'function') {
        reject(new Error('The session D-Bus connection is unavailable.'));
        return;
      }
      try {
        connection.call(
          DOCUMENTS_PORTAL_BUS_NAME,
          DOCUMENTS_PORTAL_OBJECT_PATH,
          DOCUMENTS_PORTAL_INTERFACE,
          'GetHostPaths',
          new GLib.Variant('(as)', [ids]),
          new GLib.VariantType('(a{say})'),
          Gio.DBusCallFlags.NONE,
          timeoutMs,
          cancellable,
          (source, result) => {
            try {
              const reply = source.call_finish(result);
              const unpacked = reply ? reply.deepUnpack() : [];
              resolve(normalizeHostPaths(unpacked[0]));
            } catch (error) {
              reject(error);
            }
          },
        );
      } catch (error) {
        reject(error);
      }
    });
  }
}

async function getHostPathsFromPortal(documentIds, options = {}) {
  return new DocumentPortalDbusClient().getHostPaths(documentIds, options);
}

function describeError(error) {
  if (error instanceof Error && typeof error.message === 'string' && error.message.length > 0) {
    return error.message.trim();
  }
  const text = String(error ?? '').trim();
  return text.length > 0 ? text : 'The host path could not be resolved.';
}

function nonPortalResult(path) {
  return {
    portalPath: path,
    hostPath: path,
    displayPath: path,
    tooltip: path,
    isPortalPath: false,
    resolved: true,
    error: null,
  };
}

export function createUnresolvedPortalResult(portalPath, error = null) {
  const detail = describeError(error);
  return {
    portalPath,
    hostPath: null,
    displayPath: `${portalPath} (host path unavailable)`,
    tooltip: `${portalPath}\nHost path unavailable: ${detail}`,
    isPortalPath: true,
    resolved: false,
    error: detail,
  };
}

export function createFolderPathFallback(path, error = null) {
  if (typeof path !== 'string' || path.length === 0) {
    return nonPortalResult('');
  }
  if (parseDocumentPortalPath(path) === null) {
    return nonPortalResult(path);
  }
  return createUnresolvedPortalResult(path, error);
}

export async function resolvePortalFolderPath(
  portalPath,
  { getHostPaths = getHostPathsFromPortal, cancellable = null } = {},
) {
  if (typeof portalPath !== 'string' || portalPath.length === 0) {
    return nonPortalResult('');
  }
  const parsed = parseDocumentPortalPath(portalPath);
  if (parsed === null) {
    return nonPortalResult(portalPath);
  }
  if (typeof getHostPaths !== 'function') {
    return createUnresolvedPortalResult(portalPath, 'The host path resolver is unavailable.');
  }

  try {
    const hostPaths = await getHostPaths([parsed.documentId], { cancellable });
    const hostPath = hostPathForDocument(hostPaths, parsed.documentId);
    if (hostPath === null) {
      return createUnresolvedPortalResult(
        portalPath,
        'The document portal did not return a host path for this folder.',
      );
    }
    const resolvedHostPath = joinHostPath(hostPath, parsed.relativePath);
    return {
      portalPath,
      hostPath: resolvedHostPath,
      displayPath: resolvedHostPath,
      tooltip: resolvedHostPath,
      isPortalPath: true,
      resolved: true,
      error: null,
    };
  } catch (error) {
    return createUnresolvedPortalResult(portalPath, error);
  }
}
