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

function parseJsonArray(text, label, allowEmpty = false) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    if (allowEmpty) {
      return [];
    }
    throw new Error(`Empty ${label} output.`);
  }
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error(`Unexpected ${label} output.`);
  }
  return parsed;
}

export function parseIpAddressJson(jsonText) {
  const interfaces = parseJsonArray(jsonText, 'ip address');
  const entries = [];

  for (const iface of interfaces) {
    if (!iface || typeof iface !== 'object') {
      continue;
    }
    const interfaceName = typeof iface.ifname === 'string' ? iface.ifname : '';
    const flags = Array.isArray(iface.flags) ? iface.flags : [];
    if (interfaceName === 'lo' || flags.includes('LOOPBACK')) {
      continue;
    }
    if (flags.includes('NO-CARRIER') || iface.operstate === 'DOWN') {
      continue;
    }

    const addressInfos = Array.isArray(iface.addr_info)
      ? iface.addr_info
      : Array.isArray(iface.addresses)
        ? iface.addresses
        : [];

    for (const info of addressInfos) {
      if (!info || typeof info !== 'object') {
        continue;
      }
      const local =
        typeof info.local === 'string'
          ? info.local
          : typeof info.address === 'string'
            ? info.address
            : null;
      if (local === null) {
        continue;
      }

      let family;
      if (info.family === 'inet' || info.family === 4) {
        family = 'IPv4';
      } else if (info.family === 'inet6' || info.family === 6) {
        family = 'IPv6';
      } else {
        family = inferAddressFamily(local);
      }

      if (info.deprecated === true || info.tentative === true || info.dadfailed === true) {
        continue;
      }
      if (typeof info.valid_life_time === 'number' && info.valid_life_time === 0) {
        continue;
      }
      if (!isUsableAddress(local, family)) {
        continue;
      }

      entries.push({
        address: local,
        family,
        interfaceName,
      });
    }
  }

  return entries;
}

function routeFamily(route) {
  if (route.family === 'inet' || route.family === 4) {
    return 'IPv4';
  }
  if (route.family === 'inet6' || route.family === 6) {
    return 'IPv6';
  }
  for (const field of [route.gateway, route.prefsrc, route.via, route.dst]) {
    if (typeof field === 'string' && field.includes(':')) {
      return 'IPv6';
    }
  }
  return 'IPv4';
}

export function parseIpRouteJson(jsonText) {
  const routes = parseJsonArray(jsonText, 'ip route', true);
  const result = [];

  for (const route of routes) {
    if (!route || typeof route !== 'object') {
      continue;
    }
    const interfaceName = typeof route.dev === 'string' ? route.dev : '';
    const preferredSource = typeof route.prefsrc === 'string' ? route.prefsrc : '';
    if (interfaceName.length === 0 && preferredSource.length === 0) {
      continue;
    }
    result.push({
      interfaceName,
      preferredSource,
      gateway: typeof route.gateway === 'string' ? route.gateway : '',
      family: routeFamily(route),
    });
  }

  return result;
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

    selected.push({
      address: entry.address,
      family,
      interfaceName,
      preferredSource: matchingRoutes.some((route) => route.preferredSource === entry.address),
      isDefaultRoute: matchingRoutes.length > 0,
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

function runCommandSync(argv) {
  try {
    const process = Gio.Subprocess.new(
      argv,
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    const [ok, stdout, stderr] = process.communicate_utf8(null, null);
    return {
      ok: Boolean(ok),
      stdout: stdout ?? '',
      stderr: stderr ?? '',
    };
  } catch (error) {
    return {
      ok: false,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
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

function tryRunCommand(runCommand, argv) {
  try {
    const result = runCommand(argv);
    if (!result || typeof result !== 'object' || result.ok === false) {
      return null;
    }
    if (typeof result.stdout !== 'string') {
      return null;
    }
    return result.stdout;
  } catch {
    return null;
  }
}

export function enumerateLocalAddresses({
  runCommand = runCommandSync,
  resolveHostname = () => resolveHostnameAddresses(),
} = {}) {
  const addressOutput = tryRunCommand(runCommand, ['ip', '-j', 'address', 'show', 'up']);
  if (addressOutput !== null) {
    let entries;
    try {
      entries = parseIpAddressJson(addressOutput);
    } catch {
      entries = null;
    }

    if (entries !== null) {
      const routeOutput = tryRunCommand(runCommand, ['ip', '-j', 'route', 'show', 'default']);
      let routes = [];
      if (routeOutput !== null) {
        try {
          routes = parseIpRouteJson(routeOutput);
        } catch {
          routes = [];
        }
      }
      return selectReachableAddresses(entries, routes);
    }
  }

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
    try {
      const addresses = this._enumerate();
      this._addresses = Array.isArray(addresses) ? addresses : [];
      this._onChanged(this._addresses);
    } catch (error) {
      this._addresses = [];
      this._onError(error);
      this._onChanged(this._addresses);
    }
    return this._addresses;
  }
}
