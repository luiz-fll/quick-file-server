import Gio from 'gi://Gio';

import {
  buildAccessUrls,
  buildHttpUrl,
  buildServerUrls,
  enumerateLocalAddresses,
  formatHostForUrl,
  isUsableAddress,
  NetworkWatcher,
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

test('selectReachableAddresses prefers default-route IPv4 and sorts usable addresses', () => {
  const addresses = [
    { address: '2001:db8::1', family: 'IPv6', interfaceName: 'wlan0', isDefaultRoute: false },
    { address: '10.0.0.20', family: 'IPv4', interfaceName: 'wlan0', isDefaultRoute: false },
    { address: 'fd00::5', family: 'IPv6', interfaceName: 'wlan0', isDefaultRoute: false },
    {
      address: '192.168.1.20',
      family: 'IPv4',
      interfaceName: 'enp1s0',
      isDefaultRoute: true,
    },
    { address: '172.17.0.1', family: 'IPv4', interfaceName: 'docker0', isDefaultRoute: false },
    { address: '127.0.0.1', family: 'IPv4', interfaceName: 'lo', isDefaultRoute: false },
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0', isDefaultRoute: true },
    { address: 'fe80::1', family: 'IPv6', interfaceName: 'enp1s0', isDefaultRoute: true },
  ];

  const selected = selectReachableAddresses(addresses);
  assertDeepEqual(
    selected.map((entry) => entry.address),
    ['192.168.1.20', '172.17.0.1', '10.0.0.20', '2001:db8::1', 'fd00::5'],
  );
  assertDeepEqual(selected[0], {
    address: '192.168.1.20',
    family: 'IPv4',
    interfaceName: 'enp1s0',
  });
  assertEqual(
    selected.some((entry) => entry.address === 'fe80::1'),
    false,
  );
});

test('selectReachableAddresses still supports explicit route metadata', () => {
  const addresses = [
    { address: '10.0.0.20', family: 'IPv4', interfaceName: 'wlan0' },
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
  ];
  const routes = [
    {
      interfaceName: 'enp1s0',
      preferredSource: '192.168.1.20',
      family: 'IPv4',
    },
  ];

  const selected = selectReachableAddresses(addresses, routes);
  assertDeepEqual(
    selected.map((entry) => entry.address),
    ['192.168.1.20', '10.0.0.20'],
  );
});

test('enumerateLocalAddresses ranks helper-reported address entries', () => {
  let calls = 0;
  const result = enumerateLocalAddresses({
    listAddresses: () => {
      calls += 1;
      return [
        { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0', isDefaultRoute: false },
        { address: '10.0.0.20', family: 'IPv4', interfaceName: 'wlan0', isDefaultRoute: true },
        {
          address: '192.168.1.20',
          family: 'IPv4',
          interfaceName: 'enp1s0',
          isDefaultRoute: false,
        },
        { address: '127.0.0.1', family: 'IPv4', interfaceName: 'lo', isDefaultRoute: false },
      ];
    },
    resolveHostname: () => {
      throw new Error('fallback should not run');
    },
  });

  assertEqual(calls, 1);
  assertDeepEqual(
    result.map((entry) => entry.address),
    ['10.0.0.20', '192.168.1.20', '2001:db8::1'],
  );
});

test('enumerateLocalAddresses supports async helper address providers', async () => {
  const result = await enumerateLocalAddresses({
    listAddresses: () =>
      Promise.resolve([
        { address: '2001:db8::2', family: 'IPv6', interfaceName: 'wlan0', isDefaultRoute: true },
        { address: '192.168.10.2', family: 'IPv4', interfaceName: 'enp1s0', isDefaultRoute: true },
      ]),
    resolveHostname: () => {
      throw new Error('fallback should not run');
    },
  });

  assertDeepEqual(
    result.map((entry) => entry.address),
    ['192.168.10.2', '2001:db8::2'],
  );
});

test('enumerateLocalAddresses falls back to hostname resolution', () => {
  let calls = 0;
  const fallback = () => [
    { address: '192.168.50.5', family: 'IPv4', interfaceName: '' },
    { address: 'fe80::1', family: 'IPv6', interfaceName: '' },
    { address: '::1', family: 'IPv6', interfaceName: '' },
  ];
  const result = enumerateLocalAddresses({
    listAddresses: () => {
      calls += 1;
      throw new Error('helper unavailable');
    },
    resolveHostname: fallback,
  });

  assertEqual(calls, 1);
  assertDeepEqual(result, [{ address: '192.168.50.5', family: 'IPv4', interfaceName: '' }]);

  const malformed = enumerateLocalAddresses({
    listAddresses: () => ({ not: 'an array' }),
    resolveHostname: () => [{ address: '10.1.2.3', family: 'IPv4', interfaceName: '' }],
  });
  assertEqual(malformed[0].address, '10.1.2.3');
});

test('enumerateLocalAddresses falls back when an async provider rejects', async () => {
  const result = await enumerateLocalAddresses({
    listAddresses: () => Promise.reject(new Error('helper exited')),
    resolveHostname: () => [{ address: '192.168.60.4', family: 'IPv4', interfaceName: '' }],
  });

  assertDeepEqual(result, [{ address: '192.168.60.4', family: 'IPv4', interfaceName: '' }]);
});

test('buildAccessUrls puts active alias first and formats all usable URLs', () => {
  const addresses = [
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
    { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' },
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
  ];

  assertDeepEqual(
    buildAccessUrls({
      addresses,
      port: 8080,
      aliasHostname: 'quickfiles.local',
      aliasActive: true,
    }),
    ['http://quickfiles.local:8080/', 'http://192.168.1.20:8080/', 'http://[2001:db8::1]:8080/'],
  );
  assertDeepEqual(
    buildAccessUrls({
      addresses,
      port: 8080,
      aliasHostname: 'quickfiles.local',
      aliasActive: false,
    }),
    ['http://192.168.1.20:8080/', 'http://[2001:db8::1]:8080/'],
  );
  assertDeepEqual(buildAccessUrls({ addresses, port: 0 }), []);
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

test('NetworkWatcher ignores stale asynchronous address refreshes', async () => {
  const monitor = createFakeMonitor();
  const changes = [];
  const resolvers = [];
  let refreshes = 0;
  const watcher = new NetworkWatcher({
    monitor,
    onChanged: (addresses) => changes.push(addresses),
    enumerate: () => {
      refreshes += 1;
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    },
  });

  watcher.start();
  assertEqual(refreshes, 1);
  monitor.emit('network-changed', true);
  assertEqual(refreshes, 2);

  resolvers[1]([{ address: '10.0.0.2', family: 'IPv4', interfaceName: 'wlan0' }]);
  await Promise.resolve();
  resolvers[0]([{ address: '10.0.0.1', family: 'IPv4', interfaceName: 'wlan0' }]);
  await Promise.resolve();

  assertDeepEqual(changes, [[{ address: '10.0.0.2', family: 'IPv4', interfaceName: 'wlan0' }]]);

  watcher.refresh();
  assertEqual(refreshes, 3);
  watcher.stop();
  resolvers[2]([{ address: '10.0.0.3', family: 'IPv4', interfaceName: 'wlan0' }]);
  await Promise.resolve();
  assertEqual(changes.length, 1);
});
