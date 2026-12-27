import { readFileSync } from 'node:fs';
import os from 'node:os';

export type AddressFamily = 'IPv4' | 'IPv6';

export interface NetworkInterfaceAddress {
  address?: string;
  family?: string | number;
  internal?: boolean;
}

export type NetworkInterfaceMap = Record<string, NetworkInterfaceAddress[] | undefined>;

export interface DefaultRoute {
  interfaceName: string;
  family: AddressFamily;
  metric: number;
}

export interface LocalAddressEntry {
  address: string;
  family: AddressFamily;
  interfaceName: string;
  isDefaultRoute: boolean;
}

export interface EnumerateLocalAddressesOptions {
  interfaces?: NetworkInterfaceMap;
  ipv4RouteData?: string;
  ipv6RouteData?: string;
}

function parseHex(text: string, expectedLength?: number): number | null {
  if (expectedLength !== undefined && text.length !== expectedLength) {
    return null;
  }
  if (!/^[0-9a-fA-F]+$/.test(text)) {
    return null;
  }
  return Number.parseInt(text, 16);
}

export function parseProcNetRoute(text: string): DefaultRoute[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }

  const routes: DefaultRoute[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }

    const fields = line.split(/\s+/);
    if (fields.length < 8) {
      continue;
    }

    const [interfaceName, destination, , flagsText, , , metricText, mask] = fields;
    if (
      interfaceName === undefined ||
      destination === undefined ||
      flagsText === undefined ||
      metricText === undefined ||
      mask === undefined
    ) {
      continue;
    }

    if (destination !== '00000000' || mask !== '00000000') {
      continue;
    }

    const flags = parseHex(flagsText);
    const metric = parseHex(metricText);
    if (flags === null || metric === null || (flags & 0x1) === 0) {
      continue;
    }

    routes.push({ interfaceName, family: 'IPv4', metric });
  }

  return routes;
}

export function parseProcNetIpv6Route(text: string): DefaultRoute[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }

  const routes: DefaultRoute[] = [];
  const zeroDestination = '0'.repeat(32);

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }

    const fields = line.split(/\s+/);
    if (fields.length < 10) {
      continue;
    }

    const [destination, prefixText, , , , metricText, , , flagsText, interfaceName] = fields;
    if (
      destination === undefined ||
      prefixText === undefined ||
      metricText === undefined ||
      flagsText === undefined ||
      interfaceName === undefined
    ) {
      continue;
    }

    if (destination !== zeroDestination) {
      continue;
    }

    const prefix = parseHex(prefixText, 2);
    const metric = parseHex(metricText);
    const flags = parseHex(flagsText);
    if (prefix !== 0 || metric === null || flags === null || (flags & 0x1) === 0) {
      continue;
    }

    routes.push({ interfaceName, family: 'IPv6', metric });
  }

  return routes;
}

function selectDefaultRouteInterfaces(routes: DefaultRoute[]): Map<AddressFamily, string> {
  const bestRoutes = new Map<AddressFamily, DefaultRoute>();
  for (const route of routes) {
    if (route.interfaceName.length === 0) {
      continue;
    }
    const current = bestRoutes.get(route.family);
    if (current === undefined || route.metric < current.metric) {
      bestRoutes.set(route.family, route);
    }
  }

  return new Map(
    Array.from(bestRoutes.entries(), ([family, route]) => [family, route.interfaceName]),
  );
}

function normalizeFamily(entry: NetworkInterfaceAddress, address: string): AddressFamily | null {
  if (entry.family === 'IPv4' || entry.family === 4) {
    return 'IPv4';
  }
  if (entry.family === 'IPv6' || entry.family === 6) {
    return 'IPv6';
  }
  if (address.includes(':')) {
    return 'IPv6';
  }
  if (address.includes('.')) {
    return 'IPv4';
  }
  return null;
}

function safeNetworkInterfaces(): NetworkInterfaceMap {
  try {
    return os.networkInterfaces();
  } catch {
    return {};
  }
}

function readProcFile(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

export function enumerateLocalAddresses({
  interfaces = safeNetworkInterfaces(),
  ipv4RouteData = readProcFile('/proc/net/route'),
  ipv6RouteData = readProcFile('/proc/net/ipv6_route'),
}: EnumerateLocalAddressesOptions = {}): LocalAddressEntry[] {
  const defaultRoutes = [
    ...parseProcNetRoute(ipv4RouteData),
    ...parseProcNetIpv6Route(ipv6RouteData),
  ];
  const defaultInterfaceByFamily = selectDefaultRouteInterfaces(defaultRoutes);
  const entries: LocalAddressEntry[] = [];

  for (const [interfaceName, addresses] of Object.entries(interfaces)) {
    if (interfaceName === 'lo' || !Array.isArray(addresses)) {
      continue;
    }

    for (const info of addresses) {
      if (!info || info.internal === true || typeof info.address !== 'string') {
        continue;
      }
      const address = info.address.trim();
      if (address.length === 0) {
        continue;
      }

      const family = normalizeFamily(info, address);
      if (family === null) {
        continue;
      }

      entries.push({
        address,
        family,
        interfaceName,
        isDefaultRoute: defaultInterfaceByFamily.get(family) === interfaceName,
      });
    }
  }

  return entries;
}
