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

async function settle() {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

function createFakeFolderLabel() {
  const classes = new Set(['dim-label']);
  return {
    text: 'No folder selected',
    tooltip: null,
    classes,
    set_text(text) {
      this.text = text;
    },
    set_tooltip_text(text) {
      this.tooltip = text;
    },
    add_css_class(name) {
      classes.add(name);
    },
    remove_css_class(name) {
      classes.delete(name);
    },
  };
}

function createFolderWindow({ resolveFolderPath }) {
  return {
    _state: 'idle',
    _folderPath: null,
    _folderDisplayPath: null,
    _folderHostPath: null,
    _folderTooltipText: null,
    _folderPathRequest: 0,
    _folderPathLabel: createFakeFolderLabel(),
    _resolveFolderPath: resolveFolderPath,
    _isCurrentFolderRequest: QuickFileServerWindow.prototype._isCurrentFolderRequest,
    _applyFolderResolution: QuickFileServerWindow.prototype._applyFolderResolution,
    _renderFolderPathLabel: QuickFileServerWindow.prototype._renderFolderPathLabel,
  };
}

test('window hides the portal path while resolving and shows the host path when resolved', async () => {
  const portalPath = '/run/flatpak/doc/doc123/Shared';
  const hostPath = '/mnt/data/Shared';
  let resolvePath;
  const pending = new Promise((resolve) => {
    resolvePath = resolve;
  });
  const folderWindow = createFolderWindow({
    resolveFolderPath: () => pending,
  });

  QuickFileServerWindow.prototype._selectFolderPath.call(folderWindow, portalPath);
  assertEqual(folderWindow._folderPath, portalPath);
  assertEqual(folderWindow._folderDisplayPath, 'Resolving folder path…');
  assertEqual(folderWindow._folderPathLabel.text, 'Resolving folder path…');
  assertEqual(folderWindow._folderPathLabel.text.includes(portalPath), false);
  assertEqual(folderWindow._folderPathLabel.tooltip, 'Resolving folder path…');
  assertEqual(folderWindow._folderPathLabel.tooltip.includes(portalPath), false);
  await settle();

  assertEqual(folderWindow._folderPathLabel.text, 'Resolving folder path…');

  resolvePath({
    portalPath,
    hostPath,
    displayPath: hostPath,
    tooltip: hostPath,
    isPortalPath: true,
    resolved: true,
    error: null,
  });
  await settle();

  assertEqual(folderWindow._folderPath, portalPath);
  assertEqual(folderWindow._folderDisplayPath, hostPath);
  assertEqual(folderWindow._folderHostPath, hostPath);
  assertEqual(folderWindow._folderPathLabel.text, hostPath);
  assertEqual(folderWindow._folderPathLabel.tooltip, hostPath);
  assertEqual(folderWindow._folderPathLabel.classes.has('dim-label'), false);
});

test('window exposes the selected path unchanged when resolution fails', async () => {
  const portalPath = '/run/flatpak/doc/doc123/Shared';
  const folderWindow = createFolderWindow({
    resolveFolderPath: async () => {
      throw new Error('xattr unavailable');
    },
  });

  QuickFileServerWindow.prototype._selectFolderPath.call(folderWindow, portalPath);
  assertEqual(folderWindow._folderPathLabel.text, 'Resolving folder path…');
  assertEqual(folderWindow._folderPathLabel.text.includes(portalPath), false);
  assertEqual(folderWindow._folderPathLabel.tooltip.includes(portalPath), false);

  await settle();

  assertEqual(folderWindow._folderPath, portalPath);
  assertEqual(folderWindow._folderDisplayPath, portalPath);
  assertEqual(folderWindow._folderHostPath, portalPath);
  assertEqual(folderWindow._folderPathLabel.text, portalPath);
  assertEqual(folderWindow._folderPathLabel.tooltip, portalPath);
});

test('window ignores stale folder resolution results', async () => {
  let resolveFirst;
  const firstResolution = new Promise((resolve) => {
    resolveFirst = resolve;
  });
  const firstPath = '/run/user/1000/doc/first';
  const secondPath = '/run/user/1000/doc/second';
  const secondHostPath = '/home/user/Second';
  const folderWindow = createFolderWindow({
    resolveFolderPath: (path) => {
      if (path === firstPath) {
        return firstResolution;
      }
      return Promise.resolve({
        portalPath: path,
        hostPath: secondHostPath,
        displayPath: secondHostPath,
        tooltip: secondHostPath,
        isPortalPath: true,
        resolved: true,
        error: null,
      });
    },
  });

  QuickFileServerWindow.prototype._selectFolderPath.call(folderWindow, firstPath);
  QuickFileServerWindow.prototype._selectFolderPath.call(folderWindow, secondPath);
  await settle();

  resolveFirst({
    portalPath: firstPath,
    hostPath: '/home/user/First',
    displayPath: '/home/user/First',
    tooltip: '/home/user/First',
    isPortalPath: true,
    resolved: true,
    error: null,
  });
  await settle();

  assertEqual(folderWindow._folderPath, secondPath);
  assertEqual(folderWindow._folderDisplayPath, secondHostPath);
  assertEqual(folderWindow._folderPathLabel.text, secondHostPath);
});

test('window starts the helper with the resolved host path when available', () => {
  const currentDir = GLib.get_current_dir();
  const starts = [];
  const appliedStates = [];
  const fakeWindow = {
    _state: 'idle',
    _folderPath: currentDir,
    _folderDisplayPath: '/mnt/data/Shared',
    _folderHostPath: '/mnt/data/Shared',
    _portEntry: { get_text: () => '9000' },
    _helperClient: {
      start(input) {
        starts.push(input);
        return true;
      },
    },
    _runningPort: null,
    _addresses: [{ address: '192.168.1.20', family: 'IPv4' }],
    _applyState(state, options) {
      this._state = state;
      appliedStates.push({ state, ...options });
    },
    _setError(code, message) {
      throw new Error(`Unexpected error ${code}: ${message}`);
    },
  };

  QuickFileServerWindow.prototype._startServer.call(fakeWindow);

  assertDeepEqual(starts, [{ rootDir: currentDir, port: 9000, displayRoot: '/mnt/data/Shared' }]);
  assertDeepEqual(appliedStates, [{ state: 'starting', status: 'Starting server…' }]);
  assertEqual(fakeWindow._folderPath, currentDir);
});

test('window starts the helper without displayRoot when host path is not resolved', () => {
  const currentDir = GLib.get_current_dir();
  const starts = [];
  const appliedStates = [];
  const fakeWindow = {
    _state: 'idle',
    _folderPath: currentDir,
    _folderDisplayPath: 'Resolving folder path…',
    _folderHostPath: null,
    _portEntry: { get_text: () => '9000' },
    _helperClient: {
      start(input) {
        starts.push(input);
        return true;
      },
    },
    _runningPort: null,
    _addresses: [{ address: '192.168.1.20', family: 'IPv4' }],
    _applyState(state, options) {
      this._state = state;
      appliedStates.push({ state, ...options });
    },
    _setError(code, message) {
      throw new Error(`Unexpected error ${code}: ${message}`);
    },
  };

  QuickFileServerWindow.prototype._startServer.call(fakeWindow);

  assertDeepEqual(starts, [{ rootDir: currentDir, port: 9000, displayRoot: null }]);
  assertDeepEqual(appliedStates, [{ state: 'starting', status: 'Starting server…' }]);
});

test('window sends configure update when host path resolves while server is running', async () => {
  const currentDir = GLib.get_current_dir();
  const configureCalls = [];
  const fakeWindow = {
    _state: 'running',
    _folderPath: currentDir,
    _folderHostPath: null,
    _folderDisplayPath: 'Resolving folder path…',
    _folderPathLabel: createFakeFolderLabel(),
    _isCurrentFolderRequest: QuickFileServerWindow.prototype._isCurrentFolderRequest,
    _renderFolderPathLabel: QuickFileServerWindow.prototype._renderFolderPathLabel,
    _helperClient: {
      configure(input) {
        configureCalls.push(input);
        return Promise.resolve();
      },
    },
  };

  // Apply a resolution with a host path
  QuickFileServerWindow.prototype._applyFolderResolution.call(fakeWindow, {
    portalPath: currentDir,
    hostPath: '/mnt/data/Shared',
    displayPath: '/mnt/data/Shared',
    tooltip: '/mnt/data/Shared',
    isPortalPath: true,
    resolved: true,
    error: null,
  });

  await settle();

  assertDeepEqual(configureCalls, [{ displayRoot: '/mnt/data/Shared' }]);
  assertEqual(fakeWindow._folderHostPath, '/mnt/data/Shared');
});

test('window does not send configure update when resolution fails (no host path)', async () => {
  const currentDir = GLib.get_current_dir();
  const configureCalls = [];
  const fakeWindow = {
    _state: 'running',
    _folderPath: currentDir,
    _folderHostPath: null,
    _folderDisplayPath: 'Resolving folder path…',
    _folderPathLabel: createFakeFolderLabel(),
    _isCurrentFolderRequest: QuickFileServerWindow.prototype._isCurrentFolderRequest,
    _renderFolderPathLabel: QuickFileServerWindow.prototype._renderFolderPathLabel,
    _helperClient: {
      configure(input) {
        configureCalls.push(input);
        return Promise.resolve();
      },
    },
  };

  // Apply a resolution that fails (no host path)
  QuickFileServerWindow.prototype._applyFolderResolution.call(fakeWindow, {
    portalPath: currentDir,
    hostPath: null,
    displayPath: currentDir,
    tooltip: currentDir,
    isPortalPath: false,
    resolved: true,
    error: null,
  });

  await settle();

  assertDeepEqual(configureCalls, []);
  assertEqual(fakeWindow._folderHostPath, null);
});

test('window does not send configure update when helper is not running', async () => {
  const currentDir = GLib.get_current_dir();
  const configureCalls = [];
  const fakeWindow = {
    _state: 'idle',
    _folderPath: currentDir,
    _folderHostPath: null,
    _folderDisplayPath: 'Resolving folder path…',
    _folderPathLabel: createFakeFolderLabel(),
    _isCurrentFolderRequest: QuickFileServerWindow.prototype._isCurrentFolderRequest,
    _renderFolderPathLabel: QuickFileServerWindow.prototype._renderFolderPathLabel,
    _helperClient: {
      configure(input) {
        configureCalls.push(input);
        return Promise.resolve();
      },
    },
  };

  // Apply a resolution with a host path
  QuickFileServerWindow.prototype._applyFolderResolution.call(fakeWindow, {
    portalPath: currentDir,
    hostPath: '/mnt/data/Shared',
    displayPath: '/mnt/data/Shared',
    tooltip: '/mnt/data/Shared',
    isPortalPath: true,
    resolved: true,
    error: null,
  });

  await settle();

  assertDeepEqual(configureCalls, []);
  assertEqual(fakeWindow._folderHostPath, '/mnt/data/Shared');
});

test('window does not send duplicate configure for same host path', async () => {
  const currentDir = GLib.get_current_dir();
  const configureCalls = [];
  const fakeWindow = {
    _state: 'running',
    _folderPath: currentDir,
    _folderHostPath: '/mnt/data/Shared',
    _folderDisplayPath: '/mnt/data/Shared',
    _folderPathLabel: createFakeFolderLabel(),
    _isCurrentFolderRequest: QuickFileServerWindow.prototype._isCurrentFolderRequest,
    _renderFolderPathLabel: QuickFileServerWindow.prototype._renderFolderPathLabel,
    _helperClient: {
      configure(input) {
        configureCalls.push(input);
        return Promise.resolve();
      },
    },
  };

  // Apply the same resolution again
  QuickFileServerWindow.prototype._applyFolderResolution.call(fakeWindow, {
    portalPath: currentDir,
    hostPath: '/mnt/data/Shared',
    displayPath: '/mnt/data/Shared',
    tooltip: '/mnt/data/Shared',
    isPortalPath: true,
    resolved: true,
    error: null,
  });

  await settle();

  assertDeepEqual(configureCalls, []);
  assertEqual(fakeWindow._folderHostPath, '/mnt/data/Shared');
});
