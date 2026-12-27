import { describe, expect, test } from 'bun:test';
import {
  enumerateLocalAddresses,
  type NetworkInterfaceMap,
  parseProcNetIpv6Route,
  parseProcNetRoute,
} from '../../helper/src/network.ts';

const ipv4Routes = [
  'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
  'enp1s0\t00000000\t0101A8C0\t0003\t0\t0\t0064\t00000000\t0\t0\t0',
  'enp1s0\t0001A8C0\t00000000\t0001\t0\t0\t0000\t00FFFFFF\t0\t0\t0',
  'wlan0\t00000000\t0100A8C0\t0003\t0\t0\t0258\t00000000\t0\t0\t0',
  'docker0\t00000000\t00000000\t0002\t0\t0\t0000\t00000000\t0\t0\t0',
].join('\n');

const ipv6Routes = [
  '00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000000 00000000 00000003     wlan0',
  '20010DB8000000000000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000100 00000000 00000000 00000003     wlan0',
].join('\n');

describe('proc route parsing', () => {
  test('reads flagged default IPv4 routes with metrics and ignores non-default routes', () => {
    expect(parseProcNetRoute(ipv4Routes)).toEqual([
      { interfaceName: 'enp1s0', family: 'IPv4', metric: 100 },
      { interfaceName: 'wlan0', family: 'IPv4', metric: 600 },
    ]);
    expect(parseProcNetRoute('')).toEqual([]);
    expect(parseProcNetRoute('not a route table')).toEqual([]);
  });

  test('reads default IPv6 routes from proc net ipv6_route lines', () => {
    expect(parseProcNetIpv6Route(ipv6Routes)).toEqual([
      { interfaceName: 'wlan0', family: 'IPv6', metric: 1024 },
    ]);
    expect(parseProcNetIpv6Route('')).toEqual([]);
    expect(parseProcNetIpv6Route('short line')).toEqual([]);
  });
});

describe('local address enumeration', () => {
  test('returns non-internal interface addresses with default-route ranking metadata', () => {
    const interfaces: NetworkInterfaceMap = {
      lo: [
        { address: '127.0.0.1', family: 'IPv4', internal: true },
        { address: '::1', family: 'IPv6', internal: true },
      ],
      enp1s0: [
        { address: '192.168.1.20', family: 'IPv4', internal: false },
        { address: 'fe80::1', family: 'IPv6', internal: false },
        { address: '2001:db8::20', family: 6, internal: false },
      ],
      wlan0: [
        { address: '10.0.0.20', family: 'IPv4', internal: false },
        { address: '2001:db8::30', family: 'IPv6', internal: false },
      ],
      docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: true }],
    };

    const entries = enumerateLocalAddresses({
      interfaces,
      ipv4RouteData: ipv4Routes,
      ipv6RouteData: ipv6Routes,
    });

    expect(entries).toEqual([
      {
        address: '192.168.1.20',
        family: 'IPv4',
        interfaceName: 'enp1s0',
        isDefaultRoute: true,
      },
      {
        address: 'fe80::1',
        family: 'IPv6',
        interfaceName: 'enp1s0',
        isDefaultRoute: false,
      },
      {
        address: '2001:db8::20',
        family: 'IPv6',
        interfaceName: 'enp1s0',
        isDefaultRoute: false,
      },
      {
        address: '10.0.0.20',
        family: 'IPv4',
        interfaceName: 'wlan0',
        isDefaultRoute: false,
      },
      {
        address: '2001:db8::30',
        family: 'IPv6',
        interfaceName: 'wlan0',
        isDefaultRoute: true,
      },
    ]);
  });

  test('handles missing route data and skips malformed interface entries', () => {
    const entries = enumerateLocalAddresses({
      interfaces: {
        eth0: [
          { address: '', family: 'IPv4' },
          { address: '  ', family: 'IPv4' },
          { address: '192.168.5.2', family: 'IPv4' },
        ],
        broken: undefined,
      },
      ipv4RouteData: '',
      ipv6RouteData: '',
    });

    expect(entries).toEqual([
      {
        address: '192.168.5.2',
        family: 'IPv4',
        interfaceName: 'eth0',
        isDefaultRoute: false,
      },
    ]);
  });
});
