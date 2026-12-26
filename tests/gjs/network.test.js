import Gio from 'gi://Gio';

import {
  buildHttpUrl,
  buildServerUrls,
  enumerateLocalAddresses,
  formatHostForUrl,
  isUsableAddress,
  NetworkWatcher,
  parseIpAddressJson,
  parseIpRouteJson,
  resolveHostnameAddresses,
  selectPrimaryUrl,
  selectReachableAddresses,
} from '../../src/network.js';
import { assert, assertDeepEqual, assertEqual, assertThrows, test } from './harness.js';

test('formats IPv4 and IPv6 hosts and builds HTTP URLs', () => {
  assertEqual(formatHostForUrl('192.168.1.20'), '192.168.1.20');
  assertEqual(formatHostForUrl('2001:db8::1'), '[2001:db8::1]');
  assertEqual(formatHostForUrl('[2001:db8::1]'), '[2001:db8::1]');

  assertEqual(buildHttpUrl('192.168.1.20', 8080), 'http://192.168.1.20:8080/');
  assertEqual(buildHttpUrl('2001:db8::1', 9000), 'http://[2001:db8::1]:9000/');
  assertEqual(buildHttpUrl('192.168.1.20', 8080, '/Shared'), 'http://192.168.1.20:8080/Shared');

  assertThrows(() => buildHttpUrl('192.168.1.20', 0));
  assertThrows(() => buildHttpUrl('192.168.1.20', 65536));
  assertThrows(() => buildHttpUrl('192.168.1.20', 80.5));
  assertEqual(
    buildServerUrls([{ address: '192.168.1.20' }, { address: '2001:db8::1' }], 8080)[1],
    'http://[2001:db8::1]:8080/',
  );
});

test('filters out loopback, link-local, and multicast addresses', () => {
  assertEqual(isUsableAddress('192.168.1.20', 'IPv4'), true);
  assertEqual(isUsableAddress('10.0.0.5', 'IPv4'), true);
  assertEqual(isUsableAddress('127.0.0.1', 'IPv4'), false);
  assertEqual(isUsableAddress('169.254.10.2', 'IPv4'), false);
  assertEqual(isUsableAddress('224.0.0.1', 'IPv4'), false);
  assertEqual(isUsableAddress('0.0.0.0', 'IPv4'), false);

  assertEqual(isUsableAddress('2001:db8::1', 'IPv6'), true);
  assertEqual(isUsableAddress('fd00::5', 'IPv6'), true);
  assertEqual(isUsableAddress('fe80::1', 'IPv6'), false);
  assertEqual(isUsableAddress('fe80::1%eth0', 'IPv6'), false);
  assertEqual(isUsableAddress('::1', 'IPv6'), false);
  assertEqual(isUsableAddress('ff02::1', 'IPv6'), false);
});

test('parseIpAddressJson keeps usable non-loopback addresses on active interfaces', () => {
  const interfaces = [
    {
      ifindex: 1,
      ifname: 'lo',
      flags: ['LOOPBACK', 'UP', 'LOWER_UP'],
      addr_info: [
        { family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' },
        { family: 'inet6', local: '::1', prefixlen: 128, scope: 'host' },
      ],
    },
    {
      ifindex: 2,
      ifname: 'enp1s0',
      flags: ['BROADCAST', 'MULTICAST', 'UP', 'LOWER_UP'],
      operstate: 'UP',
      addr_info: [
        { family: 'inet', local: '192.168.3.46', prefixlen: 24, scope: 'global' },
        {
          family: 'inet6',
          local: 'fe80::2078:cd03:1c9:98c6',
          prefixlen: 64,
          scope: 'link',
        },
        { family: 'inet6', local: '2001:db8::46', prefixlen: 64, scope: 'global' },
      ],
    },
    {
      ifindex: 3,
      ifname: 'docker0',
      flags: ['NO-CARRIER', 'BROADCAST', 'MULTICAST', 'UP'],
      operstate: 'DOWN',
      addr_info: [{ family: 'inet', local: '172.17.0.1', scope: 'global' }],
    },
    {
      ifindex: 4,
      ifname: 'wlan0',
      flags: ['BROADCAST', 'MULTICAST', 'UP', 'LOWER_UP'],
      operstate: 'UP',
      addr_info: [
        { family: 'inet6', local: 'fd00::5', prefixlen: 64, scope: 'global' },
        { family: 'inet', local: '10.0.0.8', prefixlen: 24, deprecated: true },
      ],
    },
  ];

  assertDeepEqual(parseIpAddressJson(JSON.stringify(interfaces)), [
    { address: '192.168.3.46', family: 'IPv4', interfaceName: 'enp1s0' },
    { address: '2001:db8::46', family: 'IPv6', interfaceName: 'enp1s0' },
    { address: 'fd00::5', family: 'IPv6', interfaceName: 'wlan0' },
  ]);

  assertThrows(() => parseIpAddressJson(''));
  assertThrows(() => parseIpAddressJson('not json'));
  assertThrows(() => parseIpAddressJson('{}'));
});

test('selectPrimaryUrl prefers an active alias over the IP-based URL', () => {
  const addresses = [
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
    { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' },
  ];

  assertEqual(
    selectPrimaryUrl({
      addresses,
      port: 8080,
      aliasHostname: 'quickfiles.local',
      aliasActive: false,
    }),
    'http://192.168.1.20:8080/',
  );
  assertEqual(
    selectPrimaryUrl({
      addresses,
      port: 8080,
      aliasHostname: 'quickfiles.local',
      aliasActive: true,
    }),
    'http://quickfiles.local:8080/',
  );
  assertEqual(
    selectPrimaryUrl({
      addresses,
      port: 9000,
      aliasHostname: 'quickfiles.local',
      aliasActive: true,
    }),
    'http://quickfiles.local:9000/',
  );
  assertEqual(selectPrimaryUrl({ addresses: [], port: 8080 }), null);
  assertEqual(
    selectPrimaryUrl({
      addresses,
      port: 8080,
      aliasHostname: 'quickfiles.local',
      aliasActive: true,
    }),
    'http://quickfiles.local:8080/',
  );
  assertEqual(
    selectPrimaryUrl({
      addresses: [{ address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' }],
      port: 8080,
      aliasActive: true,
      aliasHostname: '',
    }),
    'http://[2001:db8::1]:8080/',
  );
  assertEqual(selectPrimaryUrl({ addresses, port: 70000 }), null);
});

test('parseIpRouteJson reads IPv4 and IPv6 default routes', () => {
  const routes = [
    {
      dst: 'default',
      gateway: '192.168.3.1',
      dev: 'enp1s0',
      prefsrc: '192.168.3.46',
      metric: 100,
    },
    {
      dst: 'default',
      gateway: 'fe80::1',
      dev: 'wlan0',
      metric: 1024,
    },
  ];

  assertDeepEqual(parseIpRouteJson(JSON.stringify(routes)), [
    {
      interfaceName: 'enp1s0',
      preferredSource: '192.168.3.46',
      gateway: '192.168.3.1',
      family: 'IPv4',
    },
    {
      interfaceName: 'wlan0',
      preferredSource: '',
      gateway: 'fe80::1',
      family: 'IPv6',
    },
  ]);
  assertDeepEqual(parseIpRouteJson(''), []);
  assertThrows(() => parseIpRouteJson('not json'));
});

test('selectReachableAddresses prefers default-route IPv4 and sorts usable addresses', () => {
  const addresses = [
    { address: '2001:db8::1', family: 'IPv6', interfaceName: 'wlan0' },
    { address: '10.0.0.20', family: 'IPv4', interfaceName: 'wlan0' },
    { address: 'fd00::5', family: 'IPv6', interfaceName: 'wlan0' },
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
    { address: '172.17.0.1', family: 'IPv4', interfaceName: 'docker0' },
    { address: '127.0.0.1', family: 'IPv4', interfaceName: 'lo' },
  ];
  const routes = [
    {
      interfaceName: 'enp1s0',
      preferredSource: '192.168.1.20',
      gateway: '192.168.1.1',
      family: 'IPv4',
    },
    {
      interfaceName: 'wlan0',
      preferredSource: '',
      gateway: 'fe80::1',
      family: 'IPv6',
    },
  ];

  const selected = selectReachableAddresses(addresses, routes);
  assertDeepEqual(
    selected.map((entry) => entry.address),
    ['192.168.1.20', '172.17.0.1', '10.0.0.20', '2001:db8::1', 'fd00::5'],
  );
  assertDeepEqual(selected[0], {
    address: '192.168.1.20',
    family: 'IPv4',
    interfaceName: 'enp1s0',
  });
});

test('enumerateLocalAddresses prefers ip JSON output and uses the default route', () => {
  const interfaces = [
    {
      ifname: 'enp1s0',
      flags: ['UP', 'LOWER_UP'],
      operstate: 'UP',
      addr_info: [{ family: 'inet', local: '192.168.1.20', scope: 'global' }],
    },
    {
      ifname: 'wlan0',
      flags: ['UP', 'LOWER_UP'],
      operstate: 'UP',
      addr_info: [{ family: 'inet', local: '10.0.0.20', scope: 'global' }],
    },
  ];
  const routes = [
    {
      dst: 'default',
      gateway: '10.0.0.1',
      dev: 'wlan0',
      prefsrc: '10.0.0.20',
    },
  ];
  const calls = [];
  const runCommand = (argv) => {
    calls.push(argv.join(' '));
    if (argv[2] === 'address') {
      return { ok: true, stdout: JSON.stringify(interfaces), stderr: '' };
    }
    if (argv[2] === 'route') {
      return { ok: true, stdout: JSON.stringify(routes), stderr: '' };
    }
    return { ok: false, stdout: '', stderr: 'unexpected command' };
  };

  const result = enumerateLocalAddresses({
    runCommand,
    resolveHostname: () => {
      throw new Error('fallback should not run');
    },
  });

  assertDeepEqual(calls, ['ip -j address show up', 'ip -j route show default']);
  assertDeepEqual(
    result.map((entry) => entry.address),
    ['10.0.0.20', '192.168.1.20'],
  );
});

test('enumerateLocalAddresses falls back to hostname resolution', () => {
  const calls = [];
  const result = enumerateLocalAddresses({
    runCommand: (argv) => {
      calls.push(argv.join(' '));
      return { ok: false, stdout: '', stderr: 'ip not found' };
    },
    resolveHostname: () => [
      { address: '192.168.50.5', family: 'IPv4', interfaceName: '' },
      { address: 'fe80::1', family: 'IPv6', interfaceName: '' },
      { address: '::1', family: 'IPv6', interfaceName: '' },
    ],
  });

  assertDeepEqual(calls, ['ip -j address show up']);
  assertDeepEqual(result, [{ address: '192.168.50.5', family: 'IPv4', interfaceName: '' }]);

  const malformed = enumerateLocalAddresses({
    runCommand: () => ({ ok: true, stdout: 'not json', stderr: '' }),
    resolveHostname: () => [{ address: '10.1.2.3', family: 'IPv4', interfaceName: '' }],
  });
  assertEqual(malformed[0].address, '10.1.2.3');
});

test('resolveHostnameAddresses maps resolver results through usability filters', () => {
  const resolver = {
    lookup_by_name: (name) => {
      assertEqual(name, 'host.local');
      return [
        {
          to_string: () => '192.168.70.10',
          get_family: () => Gio.SocketFamily.IPV4,
        },
        {
          to_string: () => 'fe80::10',
          get_family: () => Gio.SocketFamily.IPV6,
        },
        {
          to_string: () => '2001:db8::10',
          get_family: () => Gio.SocketFamily.IPV6,
        },
      ];
    },
  };

  assertDeepEqual(
    resolveHostnameAddresses({ resolver, hostname: 'host.local' }).map((entry) => entry.address),
    ['192.168.70.10', '2001:db8::10'],
  );
});

function createFakeMonitor() {
  const handlers = new Map();
  let nextId = 1;
  return {
    connectedSignals: [],
    disconnectedIds: [],
    connect(signal, handler) {
      const id = nextId;
      nextId += 1;
      handlers.set(id, { signal, handler });
      this.connectedSignals.push(signal);
      return id;
    },
    disconnect(id) {
      this.disconnectedIds.push(id);
      handlers.delete(id);
    },
    emit(signal, ...args) {
      for (const entry of handlers.values()) {
        if (entry.signal === signal) {
          entry.handler(this, ...args);
        }
      }
    },
  };
}

test('NetworkWatcher refreshes on network changes and disconnects on stop', () => {
  const monitor = createFakeMonitor();
  let enumerationCount = 0;
  const changes = [];
  const errors = [];
  const watcher = new NetworkWatcher({
    monitor,
    onChanged: (addresses) => changes.push(addresses),
    onError: (error) => errors.push(error),
    enumerate: () => {
      enumerationCount += 1;
      return [
        {
          address: `192.168.1.${enumerationCount}`,
          family: 'IPv4',
          interfaceName: 'enp1s0',
        },
      ];
    },
  });

  watcher.start();
  assertDeepEqual(monitor.connectedSignals, ['network-changed']);
  assertEqual(enumerationCount, 1);
  assertDeepEqual(changes[0], [
    { address: '192.168.1.1', family: 'IPv4', interfaceName: 'enp1s0' },
  ]);

  monitor.emit('network-changed', true);
  assertEqual(enumerationCount, 2);
  assertEqual(changes.length, 2);
  assertEqual(changes[1][0].address, '192.168.1.2');

  watcher.stop();
  assertDeepEqual(monitor.disconnectedIds, [1]);
  monitor.emit('network-changed', false);
  assertEqual(enumerationCount, 2);
  assertEqual(changes.length, 2);
  assertEqual(errors.length, 0);
});

test('NetworkWatcher reports enumeration failures without crashing', () => {
  const monitor = createFakeMonitor();
  const changes = [];
  const errors = [];
  const watcher = new NetworkWatcher({
    monitor,
    onChanged: (addresses) => changes.push(addresses),
    onError: (error) => errors.push(error),
    enumerate: () => {
      throw new Error('network lookup failed');
    },
  });

  watcher.start();
  assertEqual(errors.length, 1);
  assert(String(errors[0]).includes('network lookup failed'));
  assertDeepEqual(changes, [[]]);
  watcher.stop();
});
