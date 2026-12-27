import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export function isIPv4Address(address) {
  if (typeof address !== 'string') {
    return false;
  }
  const parts = address.split('.');
  if (parts.length !== 4) {
    return false;
  }
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) {
      return false;
    }
    if (part.length > 1 && part.startsWith('0')) {
      return false;
    }
    const value = Number(part);
    return value >= 0 && value <= 255;
  });
}

export function isIPv6Address(address) {
  if (typeof address !== 'string' || !address.includes(':') || /\s/.test(address)) {
    return false;
  }
  const core = address.split('%')[0];
  if (!core.includes(':')) {
    return false;
  }
  return /^[0-9a-fA-F:.]+$/.test(core);
}

export function inferAddressFamily(address) {
  if (isIPv4Address(address)) {
    return 'IPv4';
  }
  if (isIPv6Address(address)) {
    return 'IPv6';
  }
  return null;
}

function firstIpv6Hextet(address) {
  const normalized = address.toLowerCase();
  if (normalized.startsWith('::')) {
    return 0;
  }
  const colonIndex = normalized.indexOf(':');
  const head = colonIndex === -1 ? normalized : normalized.slice(0, colonIndex);
  if (!/^[0-9a-f]{1,4}$/.test(head)) {
    return null;
  }
  return Number.parseInt(head, 16);
}

export function isUsableAddress(address, family = inferAddressFamily(address)) {
  if (typeof address !== 'string' || family === null) {
    return false;
  }

  if (family === 'IPv4') {
    if (!isIPv4Address(address)) {
      return false;
    }
    const [first, second] = address.split('.').map(Number);
    if (first === 0 || first === 127 || first >= 224) {
      return false;
    }
    if (first === 169 && second === 254) {
      return false;
    }
    return true;
  }

  if (family === 'IPv6') {
    if (address.includes('%') || !isIPv6Address(address)) {
      return false;
    }
    const normalized = address.toLowerCase();
    if (normalized === '::' || normalized === '::1') {
      return false;
    }
    if (normalized.startsWith('::ffff:')) {
      return false;
    }
    const first = firstIpv6Hextet(normalized);
    if (first === null) {
      return false;
    }
    if (first >= 0xfe80 && first <= 0xfebf) {
      return false;
    }
    if (first >= 0xff00 && first <= 0xffff) {
      return false;
    }
    return true;
  }

  return false;
}

export function formatHostForUrl(address) {
  const host = String(address);
  if (host.includes(':') && !(host.startsWith('[') && host.endsWith(']'))) {
    return `[${host}]`;
  }
  return host;
}

export function buildHttpUrl(address, port, path = '/') {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError('Port must be an integer between 1 and 65535.');
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `http://${formatHostForUrl(address)}:${port}${normalizedPath}`;
}

function compareAddressEntries(left, right) {
  const rank = (entry) => {
    if (entry.family === 'IPv4') {
      if (entry.preferredSource) {
        return 0;
      }
      if (entry.isDefaultRoute) {
        return 1;
      }
      return 2;
    }
    if (entry.preferredSource) {
      return 3;
    }
    if (entry.isDefaultRoute) {
      return 4;
    }
    return 5;
  };

  const rankDifference = rank(left) - rank(right);
  if (rankDifference !== 0) {
    return rankDifference;
  }
  if (left.interfaceName !== right.interfaceName) {
    return left.interfaceName < right.interfaceName ? -1 : 1;
  }
  if (left.address !== right.address) {
    return left.address < right.address ? -1 : 1;
  }
  return 0;
}

export function selectReachableAddresses(addresses, routes = []) {
  const selected = [];
  const seen = new Set();

  for (const entry of addresses) {
    if (!entry || typeof entry.address !== 'string') {
      continue;
    }
    const family = entry.family ?? inferAddressFamily(entry.address);
    if (!isUsableAddress(entry.address, family) || seen.has(entry.address)) {
      continue;
    }
    seen.add(entry.address);

    const interfaceName = typeof entry.interfaceName === 'string' ? entry.interfaceName : '';
    const matchingRoutes = routes.filter(
      (route) =>
        route &&
        (route.family === undefined || route.family === family) &&
        ((route.preferredSource && route.preferredSource === entry.address) ||
          (interfaceName.length > 0 &&
            route.interfaceName === interfaceName &&
            (!route.family || route.family === family))),
    );
    const entryPreferredSource =
      entry.preferredSource === true ||
      (typeof entry.preferredSource === 'string' && entry.preferredSource === entry.address);
    const entryDefaultRoute = entry.isDefaultRoute === true;

    selected.push({
      address: entry.address,
      family,
      interfaceName,
      preferredSource:
        entryPreferredSource ||
        matchingRoutes.some((route) => route.preferredSource === entry.address),
      isDefaultRoute: entryDefaultRoute || matchingRoutes.length > 0,
    });
  }

  selected.sort(compareAddressEntries);
  return selected.map((entry) => ({
    address: entry.address,
    family: entry.family,
    interfaceName: entry.interfaceName,
  }));
}

export function buildServerUrls(addresses, port) {
  return addresses.map((entry) => buildHttpUrl(entry.address, port));
}

export function buildAccessUrls({
  addresses = [],
  port,
  aliasHostname = null,
  aliasActive = false,
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return [];
  }

  const urls = [];
  if (aliasActive && typeof aliasHostname === 'string' && aliasHostname.trim().length > 0) {
    urls.push(buildHttpUrl(aliasHostname.trim(), port));
  }

  for (const entry of Array.isArray(addresses) ? addresses : []) {
    if (!entry || typeof entry.address !== 'string' || entry.address.length === 0) {
      continue;
    }
    const url = buildHttpUrl(entry.address, port);
    if (!urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
}

export function selectPrimaryUrl({
  addresses = [],
  port,
  aliasHostname = null,
  aliasActive = false,
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  if (aliasActive && typeof aliasHostname === 'string' && aliasHostname.trim().length > 0) {
    return buildHttpUrl(aliasHostname.trim(), port);
  }
  if (!Array.isArray(addresses)) {
    return null;
  }
  const reachable = addresses.find(
    (entry) => entry && typeof entry.address === 'string' && entry.address.length > 0,
  );
  return reachable ? buildHttpUrl(reachable.address, port) : null;
}

export function resolveHostnameAddresses({ resolver = null, hostname = null } = {}) {
  const name = hostname ?? GLib.get_host_name();
  if (typeof name !== 'string' || name.length === 0) {
    return [];
  }

  let activeResolver;
  try {
    activeResolver = resolver ?? Gio.Resolver.get_default();
  } catch {
    return [];
  }
  if (!activeResolver) {
    return [];
  }

  let resolved;
  try {
    resolved = activeResolver.lookup_by_name(name, null);
  } catch {
    return [];
  }

  const entries = [];
  const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
  for (const inetAddress of list) {
    if (!inetAddress || typeof inetAddress.to_string !== 'function') {
      continue;
    }
    const address = inetAddress.to_string();
    let family;
    if (typeof inetAddress.get_family === 'function') {
      family = inetAddress.get_family() === Gio.SocketFamily.IPV6 ? 'IPv6' : 'IPv4';
    } else {
      family = inferAddressFamily(address);
    }
    if (isUsableAddress(address, family)) {
      entries.push({ address, family, interfaceName: '' });
    }
  }

  return selectReachableAddresses(entries, []);
}

function fallbackToHostname(resolveHostname) {
  try {
    const fallback = resolveHostname();
    if (!Array.isArray(fallback)) {
      return [];
    }
    return selectReachableAddresses(fallback, []);
  } catch {
    return [];
  }
}

function isPromiseLike(value) {
  return value !== null && typeof value === 'object' && typeof value.then === 'function';
}

export function enumerateLocalAddresses({
  listAddresses = null,
  resolveHostname = () => resolveHostnameAddresses(),
} = {}) {
  if (typeof listAddresses === 'function') {
    let result;
    try {
      result = listAddresses();
    } catch {
      return fallbackToHostname(resolveHostname);
    }

    if (isPromiseLike(result)) {
      return Promise.resolve(result)
        .then((entries) => {
          if (!Array.isArray(entries)) {
            return fallbackToHostname(resolveHostname);
          }
          return selectReachableAddresses(entries, []);
        })
        .catch(() => fallbackToHostname(resolveHostname));
    }

    if (Array.isArray(result)) {
      return selectReachableAddresses(result, []);
    }
  }

  return fallbackToHostname(resolveHostname);
}

export class NetworkWatcher {
  constructor({
    onChanged = () => {},
    onError = () => {},
    monitor = Gio.NetworkMonitor.get_default(),
    enumerate = () => enumerateLocalAddresses(),
  } = {}) {
    this._onChanged = onChanged;
    this._onError = onError;
    this._monitor = monitor;
    this._enumerate = enumerate;
    this._handlerId = 0;
    this._started = false;
    this._addresses = [];
    this._refreshGeneration = 0;
  }

  get addresses() {
    return this._addresses;
  }

  start() {
    if (this._started) {
      return;
    }
    this._started = true;
    if (this._monitor && typeof this._monitor.connect === 'function') {
      try {
        this._handlerId = this._monitor.connect('network-changed', () => {
          this.refresh();
        });
      } catch (error) {
        this._handlerId = 0;
        this._onError(error);
      }
    }
    this.refresh();
  }

  stop() {
    if (!this._started) {
      return;
    }
    this._started = false;
    this._refreshGeneration += 1;
    if (this._monitor && typeof this._monitor.disconnect === 'function' && this._handlerId !== 0) {
      try {
        this._monitor.disconnect(this._handlerId);
      } catch {
        // The monitor may already be disposed.
      }
    }
    this._handlerId = 0;
  }

  refresh() {
    if (!this._started) {
      return this._addresses;
    }

    const generation = this._refreshGeneration + 1;
    this._refreshGeneration = generation;
    let result;
    try {
      result = this._enumerate();
    } catch (error) {
      this._addresses = [];
      this._onError(error);
      this._onChanged(this._addresses);
      return this._addresses;
    }

    if (isPromiseLike(result)) {
      return Promise.resolve(result).then(
        (addresses) => {
          if (generation !== this._refreshGeneration) {
            return this._addresses;
          }
          this._addresses = Array.isArray(addresses) ? addresses : [];
          this._onChanged(this._addresses);
          return this._addresses;
        },
        (error) => {
          if (generation !== this._refreshGeneration) {
            return this._addresses;
          }
          this._addresses = [];
          this._onError(error);
          this._onChanged(this._addresses);
          return this._addresses;
        },
      );
    }

    this._addresses = Array.isArray(result) ? result : [];
    this._onChanged(this._addresses);
    return this._addresses;
  }
}
