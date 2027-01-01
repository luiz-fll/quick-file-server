import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  AliasManager,
  AVAHI_ENTRY_GROUP_STATE,
  AVAHI_IF_UNSPEC,
  AVAHI_PROTO_INET,
  AVAHI_PROTO_INET6,
  AVAHI_PUBLISH_NO_REVERSE,
  AvahiDbusClient,
  classifyAvahiError,
  classifyAvahiFailure,
  formatAliasError,
  normalizeAlias,
  protocolForAddress,
  validateAlias,
} from '../../src/alias.js';
import { buildAccessUrls, selectPrimaryUrl } from '../../src/network.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

async function settle() {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

async function assertRejects(fn, message = 'Expected function to reject') {
  let rejected = false;
  try {
    await fn();
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(message);
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolved, rejected) => {
    resolve = resolved;
    reject = rejected;
  });
  return { promise, resolve, reject };
}

function createFakeCancellable() {
  return {
    cancelled: false,
    cancel() {
      this.cancelled = true;
    },
    is_cancelled() {
      return this.cancelled;
    },
  };
}

function createFakeAvahiClient(options = {}) {
  const {
    interfaceIndex = 3,
    entryGroupNew = null,
    getNetworkInterfaceIndexByName = null,
    addAddress = null,
    commit = null,
    reset = null,
    free = null,
  } = options;

  const calls = [];
  const groupPaths = [];
  const subscriptions = new Map();
  let nextGroupId = 1;
  let nextSubscriptionId = 1;

  const client = {
    calls,
    groupPaths,
    subscriptions,
    async entryGroupNew(callOptions) {
      calls.push({ method: 'entryGroupNew', options: callOptions });
      let path;
      if (entryGroupNew) {
        path = await entryGroupNew(callOptions, client);
      } else {
        path = `/org/freedesktop/Avahi/EntryGroup${nextGroupId}`;
        nextGroupId += 1;
      }
      if (typeof path === 'string') {
        groupPaths.push(path);
      }
      return path;
    },
    async getNetworkInterfaceIndexByName(name, callOptions) {
      calls.push({ method: 'getNetworkInterfaceIndexByName', name, options: callOptions });
      if (getNetworkInterfaceIndexByName) {
        return getNetworkInterfaceIndexByName(name, callOptions, client);
      }
      return interfaceIndex;
    },
    subscribeStateChanged(path, handler) {
      calls.push({ method: 'subscribeStateChanged', path });
      const id = nextSubscriptionId;
      nextSubscriptionId += 1;
      subscriptions.set(id, { path, handler });
      return id;
    },
    unsubscribeStateChanged(id) {
      calls.push({ method: 'unsubscribeStateChanged', id });
      subscriptions.delete(id);
    },
    async addAddress(path, params, callOptions) {
      calls.push({ method: 'addAddress', path, params, options: callOptions });
      if (addAddress) {
        return addAddress(path, params, callOptions, client);
      }
      return undefined;
    },
    async commit(path, callOptions) {
      calls.push({ method: 'commit', path, options: callOptions });
      if (commit) {
        return commit(path, callOptions, client);
      }
      return undefined;
    },
    async reset(path, callOptions) {
      calls.push({ method: 'reset', path, options: callOptions });
      if (reset) {
        return reset(path, callOptions, client);
      }
      return undefined;
    },
    async free(path, callOptions) {
      calls.push({ method: 'free', path, options: callOptions });
      if (free) {
        return free(path, callOptions, client);
      }
      return undefined;
    },
    emitState(path, state, error = '') {
      for (const subscription of Array.from(subscriptions.values())) {
        if (subscription.path === path) {
          subscription.handler(state, error);
        }
      }
    },
    methods() {
      return calls.map((call) => call.method);
    },
    callsFor(method) {
      return calls.filter((call) => call.method === method);
    },
  };

  return client;
}

function createTestManager({ client = createFakeAvahiClient(), createCancellable } = {}) {
  const events = [];
  const cancellables = [];
  const manager = new AliasManager({
    client,
    createCancellable:
      createCancellable ??
      (() => {
        const cancellable = createFakeCancellable();
        cancellables.push(cancellable);
        return cancellable;
      }),
    onChanged: (snapshot) => events.push(snapshot),
  });

  return { manager, events, client, cancellables };
}

function createFakeDbusConnection({ replies = {} } = {}) {
  const calls = [];
  const subscriptions = new Map();
  let nextSubscriptionId = 1;

  const connection = {
    calls,
    subscriptions,
    replyFor: (methodName) => replies[methodName] ?? null,
    call_finish(result) {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
    call(
      busName,
      objectPath,
      interfaceName,
      methodName,
      parameters,
      replyType,
      flags,
      timeoutMs,
      cancellable,
      callback,
    ) {
      calls.push({
        busName,
        objectPath,
        interfaceName,
        methodName,
        parameters,
        replyType,
        flags,
        timeoutMs,
        cancellable,
      });
      const reply = connection.replyFor(methodName, parameters);
      callback(connection, reply);
    },
    signal_subscribe(sender, interfaceName, member, objectPath, arg0, flags, callback) {
      const id = nextSubscriptionId;
      nextSubscriptionId += 1;
      subscriptions.set(id, {
        sender,
        interfaceName,
        member,
        objectPath,
        arg0,
        flags,
        callback,
      });
      return id;
    },
    signal_unsubscribe(id) {
      subscriptions.delete(id);
    },
  };

  return connection;
}

test('normalizes and validates DNS-label aliases', () => {
  assertEqual(normalizeAlias('  QuickFiles  '), 'quickfiles');
  assertEqual(normalizeAlias(null), '');

  assertDeepEqual(validateAlias(''), {
    valid: true,
    empty: true,
    alias: '',
    hostname: '',
    error: null,
  });
  assertDeepEqual(validateAlias('  QuickFiles  '), {
    valid: true,
    empty: false,
    alias: 'quickfiles',
    hostname: 'quickfiles.local',
    error: null,
  });
  assertEqual(validateAlias('a').valid, true);
  assertEqual(validateAlias('a-b').valid, true);
  assertEqual(validateAlias('device1').valid, true);
  assertEqual(validateAlias('a'.repeat(63)).valid, true);
  assertEqual(validateAlias('a'.repeat(63)).hostname, `${'a'.repeat(63)}.local`);

  for (const invalid of ['my_files', '-server', 'server-', 'foo.bar', 'foo bar', 'é']) {
    const result = validateAlias(invalid);
    assertEqual(result.valid, false, `${invalid} should be rejected`);
    assert(typeof result.error === 'string' && result.error.length > 0);
    assertEqual(result.hostname, '');
  }
  assertEqual(validateAlias('a'.repeat(64)).valid, false);
  assert(validateAlias('my_files').error.includes('lowercase letters'));
  assert(validateAlias('-server').error.includes('hyphen'));
});

test('maps address families to Avahi protocols', () => {
  assertEqual(protocolForAddress('192.168.1.20'), AVAHI_PROTO_INET);
  assertEqual(protocolForAddress(' 2001:db8::1 '), AVAHI_PROTO_INET6);
  assertEqual(protocolForAddress('not-an-address'), null);
  assertEqual(protocolForAddress(''), null);
});

test('uses the Avahi no-reverse publish flag to coexist with the host .local record', () => {
  assertEqual(AVAHI_PUBLISH_NO_REVERSE, 16);
});

test('classifies and formats Avahi failures', () => {
  assertEqual(
    classifyAvahiFailure('Failed to add address: Local name collision'),
    'alias-collision',
  );
  assertEqual(classifyAvahiFailure('Name already in use'), 'alias-collision');
  assertEqual(
    classifyAvahiFailure('Failed to create client: Daemon not running'),
    'avahi-unavailable',
  );
  assertEqual(classifyAvahiFailure('spawn avahi-publish-address ENOENT'), 'avahi-unavailable');
  assertEqual(
    classifyAvahiFailure(
      'GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.Avahi was not provided by any .service files',
    ),
    'avahi-unavailable',
  );
  assertEqual(
    classifyAvahiFailure('GDBus.Error:org.freedesktop.DBus.Error.AccessDenied: Not allowed'),
    'avahi-unavailable',
  );
  assertEqual(
    classifyAvahiError(new GLib.Error(Gio.DBusError, Gio.DBusError.AUTH_FAILED, 'denied')),
    'avahi-unavailable',
  );
  assertEqual(classifyAvahiFailure('some other failure'), 'alias-publish-failed');

  const collision = formatAliasError('alias-collision', 'quickfiles.local', 'Local name collision');
  assert(collision.includes('quickfiles.local'));
  assert(collision.includes('already in use'));
  assert(collision.includes('IP-based URL is still available'));
  assert(collision.includes('Local name collision'));

  const unavailable = formatAliasError('avahi-unavailable', 'quickfiles.local');
  assert(unavailable.includes('Avahi is not available'));
  assert(unavailable.includes('IP-based URL is still available'));
});

test('AvahiDbusClient speaks to the Avahi system D-Bus API', async () => {
  const connection = createFakeDbusConnection({
    replies: {
      EntryGroupNew: new GLib.Variant('(o)', ['/org/freedesktop/Avahi/EntryGroup1']),
      GetNetworkInterfaceIndexByName: new GLib.Variant('(i)', [4]),
    },
  });
  const client = new AvahiDbusClient({ connection });

  const path = await client.entryGroupNew();
  assertEqual(path, '/org/freedesktop/Avahi/EntryGroup1');
  assertEqual(await client.getNetworkInterfaceIndexByName('wlan0'), 4);
  assertEqual(await client.getNetworkInterfaceIndexByName(''), AVAHI_IF_UNSPEC);

  await client.addAddress(path, {
    interfaceIndex: 4,
    protocol: AVAHI_PROTO_INET6,
    hostname: 'quickfiles.local',
    address: '2001:db8::1',
  });
  await client.commit(path);
  await client.reset(path);
  await client.free(path);

  const methods = connection.calls.map((call) => call.methodName);
  assertDeepEqual(methods, [
    'EntryGroupNew',
    'GetNetworkInterfaceIndexByName',
    'AddAddress',
    'Commit',
    'Reset',
    'Free',
  ]);
  for (const call of connection.calls) {
    assertEqual(call.busName, 'org.freedesktop.Avahi');
    assertEqual(call.flags, Gio.DBusCallFlags.NONE);
    assertEqual(call.timeoutMs, -1);
  }
  assertEqual(connection.calls[0].objectPath, '/');
  assertEqual(connection.calls[0].interfaceName, 'org.freedesktop.Avahi.Server');
  const interfaceCall = connection.calls[1];
  assertEqual(interfaceCall.interfaceName, 'org.freedesktop.Avahi.Server');
  assertEqual(interfaceCall.parameters.get_type_string(), '(s)');
  assertDeepEqual(interfaceCall.parameters.deepUnpack(), ['wlan0']);

  const addCall = connection.calls[2];
  assertEqual(addCall.objectPath, path);
  assertEqual(addCall.interfaceName, 'org.freedesktop.Avahi.EntryGroup');
  assertEqual(addCall.parameters.get_type_string(), '(iiuss)');
  assertDeepEqual(addCall.parameters.deepUnpack(), [
    4,
    AVAHI_PROTO_INET6,
    AVAHI_PUBLISH_NO_REVERSE,
    'quickfiles.local',
    '2001:db8::1',
  ]);
  await assertRejects(() => client.addAddress(path, { hostname: '', address: '192.168.1.20' }));
  await assertRejects(() => client.addAddress(path, { hostname: 'quickfiles.local', address: '' }));

  const states = [];
  const subscriptionId = client.subscribeStateChanged(path, (state, error) => {
    states.push({ state, error });
  });
  assertEqual(connection.subscriptions.size, 1);
  const subscription = connection.subscriptions.get(subscriptionId);
  assertEqual(subscription.sender, 'org.freedesktop.Avahi');
  assertEqual(subscription.interfaceName, 'org.freedesktop.Avahi.EntryGroup');
  assertEqual(subscription.member, 'StateChanged');
  assertEqual(subscription.objectPath, path);
  subscription.callback(
    connection,
    'org.freedesktop.Avahi',
    path,
    'org.freedesktop.Avahi.EntryGroup',
    'StateChanged',
    new GLib.Variant('(is)', [AVAHI_ENTRY_GROUP_STATE.COLLISION, 'Local name collision']),
  );
  assertDeepEqual(states, [
    { state: AVAHI_ENTRY_GROUP_STATE.COLLISION, error: 'Local name collision' },
  ]);
  client.unsubscribeStateChanged(subscriptionId);
  assertEqual(connection.subscriptions.size, 0);
});

test('AliasManager advertises only when running, enabled, valid, and addressed', async () => {
  const fake = createFakeAvahiClient({ interfaceIndex: 4 });
  const { manager, events } = createTestManager({ client: fake });

  manager.update({ running: false, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  manager.update({ running: true, enabled: false, alias: 'quickfiles', address: '192.168.1.20' });
  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: null });
  manager.update({ running: true, enabled: true, alias: '', address: '192.168.1.20' });
  await settle();
  assertEqual(fake.calls.length, 0);
  assertEqual(manager.snapshot.status, 'idle');

  const invalidSnapshot = manager.update({
    running: true,
    enabled: true,
    alias: '-bad',
    address: '192.168.1.20',
  });
  assertEqual(invalidSnapshot.active, false);
  assertEqual(invalidSnapshot.status, 'error');
  assertEqual(invalidSnapshot.error.code, 'invalid-alias');
  assert(invalidSnapshot.error.message.includes('hyphen'));
  await settle();
  assertEqual(fake.calls.length, 0);

  const snapshot = manager.update({
    running: true,
    enabled: true,
    alias: 'QuickFiles',
    address: '192.168.1.20',
    interfaceName: 'wlan0',
  });
  assertEqual(snapshot.status, 'idle');
  assertEqual(snapshot.active, false);
  await settle();

  assertDeepEqual(fake.methods(), [
    'entryGroupNew',
    'subscribeStateChanged',
    'getNetworkInterfaceIndexByName',
    'addAddress',
    'commit',
  ]);
  const addCall = fake.callsFor('addAddress')[0];
  assertDeepEqual(addCall.params, {
    interfaceIndex: 4,
    protocol: AVAHI_PROTO_INET,
    flags: AVAHI_PUBLISH_NO_REVERSE,
    hostname: 'quickfiles.local',
    address: '192.168.1.20',
  });
  assertEqual(manager.snapshot.status, 'idle');
  assertEqual(manager.snapshot.active, false);

  const entryGroupPath = fake.groupPaths[0];
  fake.emitState(entryGroupPath, AVAHI_ENTRY_GROUP_STATE.REGISTERING, '');
  assertEqual(manager.snapshot.active, false);
  fake.emitState(entryGroupPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED, '');
  assertDeepEqual(manager.snapshot, {
    status: 'active',
    active: true,
    alias: 'quickfiles',
    hostname: 'quickfiles.local',
    address: '192.168.1.20',
    error: null,
  });
  assertDeepEqual(events.at(-1), manager.snapshot);

  const eventCount = events.length;
  manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
    interfaceName: 'wlan0',
  });
  await settle();
  assertEqual(fake.callsFor('entryGroupNew').length, 1);
  assertEqual(events.length, eventCount);
});

test('AliasManager withdraws on stop, disable, change, interface change, and quit', async () => {
  const input = {
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
    interfaceName: 'wlan0',
  };
  const { manager, client } = createTestManager();

  manager.update(input);
  await settle();
  const firstPath = client.groupPaths[0];
  client.emitState(firstPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.active, true);

  manager.update({ ...input, running: false });
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'idle');
  await settle();
  assertEqual(client.callsFor('unsubscribeStateChanged').length, 1);
  assert(client.callsFor('reset').some((call) => call.path === firstPath));
  assert(client.callsFor('free').some((call) => call.path === firstPath));

  manager.update(input);
  await settle();
  const secondPath = client.groupPaths[1];
  client.emitState(secondPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.active, true);
  manager.update({ ...input, enabled: false });
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'idle');
  await settle();
  assert(client.callsFor('reset').some((call) => call.path === secondPath));
  assert(client.callsFor('free').some((call) => call.path === secondPath));
  assertEqual(client.callsFor('entryGroupNew').length, 2);

  manager.update(input);
  await settle();
  const thirdPath = client.groupPaths[2];
  client.emitState(thirdPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  manager.update({ ...input, alias: 'files' });
  await settle();
  const fourthPath = client.groupPaths[3];
  assert(client.callsFor('reset').some((call) => call.path === thirdPath));
  assert(client.callsFor('free').some((call) => call.path === thirdPath));
  const filesAdd = client.callsFor('addAddress').at(-1);
  assertEqual(filesAdd.params.hostname, 'files.local');
  assertEqual(filesAdd.params.flags, AVAHI_PUBLISH_NO_REVERSE);
  client.emitState(fourthPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.hostname, 'files.local');

  manager.update({ ...input, alias: 'files', address: '10.0.0.8' });
  await settle();
  const fifthPath = client.groupPaths[4];
  assert(client.callsFor('reset').some((call) => call.path === fourthPath));
  client.emitState(fifthPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.address, '10.0.0.8');

  manager.update({
    ...input,
    alias: 'files',
    address: '10.0.0.8',
    interfaceName: 'enp1s0',
  });
  await settle();
  const sixthPath = client.groupPaths[5];
  assert(client.callsFor('reset').some((call) => call.path === fifthPath));
  assertEqual(client.callsFor('getNetworkInterfaceIndexByName').at(-1).name, 'enp1s0');
  client.emitState(sixthPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);

  manager.destroy();
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'idle');
  await settle();
  assert(client.callsFor('reset').some((call) => call.path === sixthPath));
  assert(client.callsFor('free').some((call) => call.path === sixthPath));

  for (const call of client.callsFor('addAddress')) {
    assertEqual(call.params.flags, AVAHI_PUBLISH_NO_REVERSE);
  }

  const groupCount = client.callsFor('entryGroupNew').length;
  manager.update(input);
  await settle();
  assertEqual(client.callsFor('entryGroupNew').length, groupCount);
});

test('AliasManager falls back to the unspecified interface and supports IPv6', async () => {
  const fake = createFakeAvahiClient({
    getNetworkInterfaceIndexByName: () => {
      throw new Error('No such interface');
    },
  });
  const { manager } = createTestManager({ client: fake });
  manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '2001:db8::1',
    interfaceName: 'missing0',
  });
  await settle();
  const addCall = fake.callsFor('addAddress')[0];
  assertDeepEqual(addCall.params, {
    interfaceIndex: AVAHI_IF_UNSPEC,
    protocol: AVAHI_PROTO_INET6,
    flags: AVAHI_PUBLISH_NO_REVERSE,
    hostname: 'quickfiles.local',
    address: '2001:db8::1',
  });
  assertEqual(fake.callsFor('commit').length, 1);
  fake.emitState(fake.groupPaths[0], AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.active, true);
  assertEqual(manager.snapshot.address, '2001:db8::1');

  const noInterfaceFake = createFakeAvahiClient();
  const noInterface = createTestManager({ client: noInterfaceFake });
  noInterface.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  assertEqual(noInterfaceFake.callsFor('getNetworkInterfaceIndexByName').length, 0);
  assertEqual(noInterfaceFake.callsFor('addAddress')[0].params.interfaceIndex, AVAHI_IF_UNSPEC);

  const unsupportedFake = createFakeAvahiClient();
  const unsupported = createTestManager({ client: unsupportedFake });
  unsupported.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: 'not-an-address',
  });
  await settle();
  assertEqual(unsupported.manager.snapshot.status, 'error');
  assertEqual(unsupported.manager.snapshot.error.code, 'alias-publish-failed');
  assertEqual(unsupportedFake.callsFor('entryGroupNew').length, 0);
});

test('AliasManager reports collision and keeps IP/QR fallback', async () => {
  const fake = createFakeAvahiClient();
  const { manager, events, client } = createTestManager({ client: fake });
  const input = {
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
    interfaceName: 'wlan0',
  };
  manager.update(input);
  await settle();
  const entryGroupPath = client.groupPaths[0];
  client.emitState(entryGroupPath, AVAHI_ENTRY_GROUP_STATE.COLLISION, 'Local name collision');

  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'error');
  assertEqual(manager.snapshot.error.code, 'alias-collision');
  assert(manager.snapshot.error.message.includes('quickfiles.local'));
  assert(manager.snapshot.error.message.includes('IP-based URL is still available'));
  assertEqual(client.callsFor('unsubscribeStateChanged').length, 1);
  await settle();
  assert(client.callsFor('reset').some((call) => call.path === entryGroupPath));
  assert(client.callsFor('free').some((call) => call.path === entryGroupPath));

  const eventCount = events.length;
  manager.update(input);
  await settle();
  assertEqual(client.callsFor('entryGroupNew').length, 1);
  assertEqual(events.length, eventCount);
  assertEqual(manager.snapshot.error.code, 'alias-collision');

  const addresses = [{ address: '192.168.1.20', family: 'IPv4', interfaceName: 'wlan0' }];
  const aliasActive = manager.snapshot.active;
  const primaryUrl = selectPrimaryUrl({
    addresses,
    port: 8080,
    aliasHostname: manager.snapshot.hostname,
    aliasActive,
  });
  assertEqual(primaryUrl, 'http://192.168.1.20:8080/');
  assertDeepEqual(
    buildAccessUrls({ addresses, port: 8080, aliasHostname: 'quickfiles.local', aliasActive }),
    ['http://192.168.1.20:8080/'],
  );

  manager.update({ ...input, running: false });
  manager.update(input);
  await settle();
  assertEqual(client.callsFor('entryGroupNew').length, 2);
  const retryPath = client.groupPaths[1];
  client.emitState(retryPath, AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  const activeUrl = selectPrimaryUrl({
    addresses,
    port: 8080,
    aliasHostname: manager.snapshot.hostname,
    aliasActive: manager.snapshot.active,
  });
  assertEqual(activeUrl, 'http://quickfiles.local:8080/');
});

test('AliasManager maps unavailable, access-denied, and failed states', async () => {
  const serviceUnknown = createTestManager({
    client: createFakeAvahiClient({
      entryGroupNew: () => {
        throw new GLib.Error(
          Gio.DBusError,
          Gio.DBusError.SERVICE_UNKNOWN,
          'The name org.freedesktop.Avahi was not provided by any .service files',
        );
      },
    }),
  });
  serviceUnknown.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  assertEqual(serviceUnknown.manager.snapshot.status, 'error');
  assertEqual(serviceUnknown.manager.snapshot.error.code, 'avahi-unavailable');
  assert(serviceUnknown.manager.snapshot.error.message.includes('Avahi is not available'));
  assert(serviceUnknown.manager.snapshot.error.message.includes('IP-based URL is still available'));

  const accessDenied = createTestManager({
    client: createFakeAvahiClient({
      entryGroupNew: () => {
        throw new GLib.Error(
          Gio.DBusError,
          Gio.DBusError.ACCESS_DENIED,
          'org.freedesktop.Avahi service access denied',
        );
      },
    }),
  });
  accessDenied.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  assertEqual(accessDenied.manager.snapshot.status, 'error');
  assertEqual(accessDenied.manager.snapshot.error.code, 'avahi-unavailable');

  const failed = createTestManager();
  failed.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  const failedPath = failed.client.groupPaths[0];
  failed.client.emitState(failedPath, AVAHI_ENTRY_GROUP_STATE.FAILURE, 'Timeout reached');
  assertEqual(failed.manager.snapshot.status, 'error');
  assertEqual(failed.manager.snapshot.error.code, 'alias-publish-failed');
  assert(failed.manager.snapshot.error.message.includes('Timeout reached'));
  assert(failed.manager.snapshot.error.message.includes('IP-based URL is still available'));

  const addFailure = createTestManager({
    client: createFakeAvahiClient({
      addAddress: () => {
        throw new Error('org.freedesktop.Avahi.InvalidRecordError: Invalid address');
      },
    }),
  });
  addFailure.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  assertEqual(addFailure.manager.snapshot.status, 'error');
  assertEqual(addFailure.manager.snapshot.error.code, 'alias-publish-failed');
  assertEqual(addFailure.client.callsFor('unsubscribeStateChanged').length, 1);
  assertEqual(addFailure.client.callsFor('reset').length, 1);
  assertEqual(addFailure.client.callsFor('free').length, 1);
});

test('AliasManager ignores out-of-order and cancelled D-Bus replies', async () => {
  const firstGroup = deferred();
  const secondGroup = deferred();
  const thirdGroup = deferred();
  const firstAdd = deferred();
  const pendingGroups = [firstGroup, secondGroup, thirdGroup];

  const fake = createFakeAvahiClient({
    entryGroupNew: () => pendingGroups.shift().promise,
    addAddress: (path) => {
      if (path === '/group/old') {
        return firstAdd.promise;
      }
      return undefined;
    },
  });
  const { manager, cancellables, events } = createTestManager({ client: fake });

  manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  await settle();
  firstGroup.resolve('/group/old');
  await settle();
  assertEqual(fake.callsFor('addAddress').length, 1);
  assertEqual(fake.callsFor('commit').length, 0);

  manager.update({
    running: true,
    enabled: true,
    alias: 'files',
    address: '192.168.1.20',
  });
  await settle();
  assertEqual(cancellables[0].cancelled, true);

  secondGroup.resolve('/group/new');
  await settle();
  fake.emitState('/group/new', AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(manager.snapshot.status, 'active');
  assertEqual(manager.snapshot.hostname, 'files.local');

  firstAdd.resolve();
  await settle();
  assertEqual(Array.from(fake.subscriptions.values())[0].path, '/group/new');
  assertEqual(fake.subscriptions.size, 1);
  assert(fake.callsFor('unsubscribeStateChanged').length >= 1);
  assert(fake.callsFor('reset').some((call) => call.path === '/group/old'));
  assert(fake.callsFor('free').some((call) => call.path === '/group/old'));
  assertEqual(fake.callsFor('commit').length, 1);
  assertEqual(fake.callsFor('commit')[0].path, '/group/new');

  const eventCount = events.length;
  fake.emitState('/group/old', AVAHI_ENTRY_GROUP_STATE.ESTABLISHED);
  assertEqual(events.length, eventCount);
  assertEqual(manager.snapshot.hostname, 'files.local');

  manager.update({
    running: true,
    enabled: true,
    alias: 'more',
    address: '192.168.1.20',
  });
  await settle();
  manager.destroy();
  thirdGroup.resolve('/group/late');
  await settle();
  assert(fake.callsFor('reset').some((call) => call.path === '/group/late'));
  assert(fake.callsFor('free').some((call) => call.path === '/group/late'));
  assertEqual(manager.snapshot.status, 'idle');
  assertEqual(manager.snapshot.active, false);
});
