import GLib from 'gi://GLib';

import { selectPrimaryUrl } from '../../src/network.js';
import { parsePort, QuickFileServerWindow, validateSharedFolder } from '../../src/window.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

test('parsePort validates the port range and whole numbers', () => {
  assertDeepEqual(parsePort('8080'), { valid: true, port: 8080 });
  assertDeepEqual(parsePort(' 9000 '), { valid: true, port: 9000 });
  assertDeepEqual(parsePort('1'), { valid: true, port: 1 });
  assertDeepEqual(parsePort('65535'), { valid: true, port: 65535 });

  for (const invalid of ['', 'abc', '0', '65536', '-1', '12.5', '8080x', null]) {
    const result = parsePort(invalid);
    assertEqual(result.valid, false);
    assert(typeof result.error === 'string' && result.error.length > 0);
  }
});

test('validateSharedFolder checks for an existing readable folder', () => {
  const currentDir = GLib.get_current_dir();
  assertDeepEqual(validateSharedFolder(currentDir), { valid: true });

  const packageJson = GLib.build_filenamev([currentDir, 'package.json']);
  const fileResult = validateSharedFolder(packageJson);
  assertEqual(fileResult.valid, false);
  assert(fileResult.error.includes('not a folder'));

  const missing = GLib.build_filenamev([
    GLib.get_tmp_dir(),
    'quick-file-server-missing-shared-folder',
  ]);
  const missingResult = validateSharedFolder(missing);
  assertEqual(missingResult.valid, false);
  assert(missingResult.error.includes('does not exist'));

  const emptyResult = validateSharedFolder('');
  assertEqual(emptyResult.valid, false);
  const nullResult = validateSharedFolder(null);
  assertEqual(nullResult.valid, false);
});

test('window requests helper addresses after helper readiness', async () => {
  const requested = [];
  const addresses = await QuickFileServerWindow.prototype._enumerateAddresses.call({
    _helperClient: {
      listAddresses: () => {
        requested.push('list');
        return Promise.resolve([
          { address: '10.0.0.20', family: 'IPv4', interfaceName: 'wlan0', isDefaultRoute: false },
          {
            address: '192.168.1.20',
            family: 'IPv4',
            interfaceName: 'enp1s0',
            isDefaultRoute: true,
          },
        ]);
      },
    },
  });

  assertDeepEqual(requested, ['list']);
  assertDeepEqual(
    addresses.map((entry) => entry.address),
    ['192.168.1.20', '10.0.0.20'],
  );

  let watcherStarts = 0;
  const appliedStates = [];
  const fakeWindow = {
    _state: 'starting',
    _runningPort: null,
    _addresses: [{ address: '10.0.0.1', family: 'IPv4', interfaceName: 'eth0' }],
    _networkWatcher: {
      start() {
        watcherStarts += 1;
      },
    },
    _applyState(state, options) {
      this._state = state;
      appliedStates.push({ state, ...options });
    },
  };

  QuickFileServerWindow.prototype._onHelperReady.call(fakeWindow, 9090);
  assertEqual(fakeWindow._state, 'running');
  assertEqual(fakeWindow._runningPort, 9090);
  assertEqual(watcherStarts, 1);
  assertDeepEqual(fakeWindow._addresses, []);
  assertDeepEqual(appliedStates, [{ state: 'running', status: 'Server running on port 9090' }]);
});

test('window address refresh keeps alias and primary URL state in sync', () => {
  const aliasUpdates = [];
  let urlRenders = 0;
  const fakeWindow = {
    _state: 'running',
    _addresses: [],
    _updateAliasAdvertisement() {
      aliasUpdates.push('advertise');
    },
    _renderUrls() {
      urlRenders += 1;
    },
  };

  QuickFileServerWindow.prototype._onAddressesChanged.call(fakeWindow, [
    { address: '192.168.1.20', family: 'IPv4', interfaceName: 'enp1s0' },
    { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' },
  ]);

  assertEqual(fakeWindow._addresses.length, 2);
  assertDeepEqual(aliasUpdates, ['advertise']);
  assertEqual(urlRenders, 1);
  assertEqual(
    selectPrimaryUrl({ addresses: fakeWindow._addresses, port: 8080 }),
    'http://192.168.1.20:8080/',
  );

  const aliasRequests = [];
  const aliasWindow = {
    _state: 'running',
    _addresses: [{ address: '10.0.0.9', family: 'IPv4', interfaceName: 'wlan0' }],
    _aliasSnapshot: null,
    aliasConfiguration: { enabled: true, alias: 'quickfiles' },
    _aliasManager: {
      update(input) {
        aliasRequests.push(input);
        return {
          status: 'active',
          active: true,
          alias: 'quickfiles',
          hostname: 'quickfiles.local',
          address: input.address,
          error: null,
        };
      },
    },
  };

  QuickFileServerWindow.prototype._updateAliasAdvertisement.call(aliasWindow);
  assertEqual(aliasRequests.length, 1);
  assertEqual(aliasRequests[0].address, '10.0.0.9');
  assertEqual(aliasRequests[0].interfaceName, 'wlan0');
  assertEqual(aliasRequests[0].running, true);
  assertEqual(aliasWindow._aliasSnapshot.address, '10.0.0.9');
  assertEqual(
    selectPrimaryUrl({
      addresses: aliasWindow._addresses,
      port: 8080,
      aliasHostname: aliasWindow._aliasSnapshot.hostname,
      aliasActive: aliasWindow._aliasSnapshot.active,
    }),
    'http://quickfiles.local:8080/',
  );
});
