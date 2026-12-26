import GLib from 'gi://GLib';
import {
  AliasManager,
  buildAliasArgs,
  classifyAvahiFailure,
  formatAliasError,
  normalizeAlias,
  validateAlias,
} from '../../src/alias.js';
import { assert, assertDeepEqual, assertEqual, assertThrows, test } from './harness.js';

function createFakeProcess(argv, handlers) {
  return {
    argv,
    handlers,
    calls: {
      terminate: 0,
      forceExit: 0,
      dispose: 0,
    },
    terminate() {
      this.calls.terminate += 1;
    },
    forceExit() {
      this.calls.forceExit += 1;
    },
    dispose() {
      this.calls.dispose += 1;
    },
  };
}

function createTestManager({ spawnOverride = null } = {}) {
  const events = [];
  const processes = [];
  const timers = new Map();
  let nextTimerId = 1;

  const spawn =
    spawnOverride ??
    ((argv, handlers) => {
      const process = createFakeProcess(argv, handlers);
      processes.push(process);
      return process;
    });

  const manager = new AliasManager({
    spawn,
    stopTimeoutMs: 1000,
    scheduleTimeout: (milliseconds, callback) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { milliseconds, callback });
      return id;
    },
    cancelTimeout: (id) => {
      timers.delete(id);
    },
    onChanged: (snapshot) => events.push(snapshot),
  });

  return { manager, events, processes, timers };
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

test('builds exact avahi-publish-address arguments', () => {
  assertDeepEqual(buildAliasArgs({ hostname: 'quickfiles.local', address: '192.168.1.20' }), [
    'avahi-publish-address',
    '-R',
    'quickfiles.local',
    '192.168.1.20',
  ]);
  assertDeepEqual(buildAliasArgs({ hostname: ' quickfiles.local ', address: ' 10.0.0.5 ' }), [
    'avahi-publish-address',
    '-R',
    'quickfiles.local',
    '10.0.0.5',
  ]);
  assertThrows(() => buildAliasArgs({ hostname: '', address: '192.168.1.20' }));
  assertThrows(() => buildAliasArgs({ hostname: 'quickfiles.local', address: '' }));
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

test('AliasManager advertises only when running, enabled, valid, and addressed', () => {
  const { manager, events, processes } = createTestManager();

  manager.update({ running: false, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes.length, 0);
  assertEqual(manager.snapshot.status, 'idle');

  manager.update({ running: true, enabled: false, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes.length, 0);

  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: null });
  assertEqual(processes.length, 0);

  manager.update({ running: true, enabled: true, alias: '', address: '192.168.1.20' });
  assertEqual(processes.length, 0);

  manager.update({ running: true, enabled: true, alias: '-bad', address: '192.168.1.20' });
  assertEqual(processes.length, 0);
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'error');
  assertEqual(manager.snapshot.error.code, 'invalid-alias');
  assert(manager.snapshot.error.message.includes('hyphen'));

  const snapshot = manager.update({
    running: true,
    enabled: true,
    alias: 'QuickFiles',
    address: '192.168.1.20',
  });
  assertEqual(processes.length, 1);
  assertDeepEqual(processes[0].argv, [
    'avahi-publish-address',
    '-R',
    'quickfiles.local',
    '192.168.1.20',
  ]);
  assertDeepEqual(snapshot, {
    status: 'active',
    active: true,
    alias: 'quickfiles',
    hostname: 'quickfiles.local',
    address: '192.168.1.20',
    error: null,
  });

  const eventCount = events.length;
  manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  assertEqual(processes.length, 1);
  assertEqual(events.length, eventCount);
});

test('AliasManager withdraws on stop, disable, change, and quit', () => {
  const { manager, processes, timers } = createTestManager();
  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes.length, 1);
  assertEqual(manager.snapshot.active, true);

  manager.update({ running: false, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes[0].calls.terminate, 1);
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'idle');
  assertEqual(timers.size, 1);
  manager.update({ running: true, enabled: false, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes.length, 1);

  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(processes.length, 2);
  manager.update({ running: true, enabled: true, alias: 'files', address: '192.168.1.20' });
  assertEqual(processes.length, 3);
  assertEqual(processes[1].calls.terminate, 1);
  assertDeepEqual(processes[2].argv, [
    'avahi-publish-address',
    '-R',
    'files.local',
    '192.168.1.20',
  ]);
  assertEqual(manager.snapshot.hostname, 'files.local');

  manager.update({ running: true, enabled: true, alias: 'files', address: '10.0.0.8' });
  assertEqual(processes.length, 4);
  assertEqual(processes[2].calls.terminate, 1);
  assertEqual(processes[3].argv[3], '10.0.0.8');
  assertEqual(manager.snapshot.address, '10.0.0.8');

  manager.destroy();
  assertEqual(processes[3].calls.terminate, 1);
  assertEqual(manager.snapshot.active, false);
  assertEqual(manager.snapshot.status, 'idle');
  manager.update({ running: true, enabled: true, alias: 'files', address: '10.0.0.8' });
  assertEqual(processes.length, 4);
});

test('AliasManager forces a stuck publisher to exit after withdrawal', () => {
  const { manager, processes, timers } = createTestManager();
  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  manager.update({ running: false, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  assertEqual(timers.size, 1);
  const [timerId] = timers.keys();
  const timer = timers.get(timerId);
  timers.delete(timerId);
  assertEqual(timer.milliseconds, 1000);
  timer.callback();
  assertEqual(processes[0].calls.forceExit, 1);

  processes[0].handlers.onExit({ exited: true, exitStatus: 0, signaled: false, termSignal: null });
  assertEqual(processes[0].calls.dispose, 1);
  assertEqual(manager.snapshot.status, 'idle');
});

test('AliasManager reports collision and missing Avahi errors and falls back cleanly', () => {
  const collision = createTestManager();
  collision.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  collision.processes[0].handlers.onStderrLine(
    'Failed to add address: Local name collision (quickfiles.local)',
  );
  assertEqual(collision.manager.snapshot.active, false);
  assertEqual(collision.manager.snapshot.status, 'error');
  assertEqual(collision.manager.snapshot.error.code, 'alias-collision');
  assert(collision.manager.snapshot.error.message.includes('quickfiles.local'));
  assert(collision.manager.snapshot.error.message.includes('IP-based URL is still available'));
  assertEqual(collision.processes[0].calls.terminate, 1);
  const eventCount = collision.events.length;
  collision.processes[0].handlers.onExit({
    exited: true,
    exitStatus: 1,
    signaled: false,
    termSignal: null,
  });
  assertEqual(collision.events.length, eventCount);
  assertEqual(collision.manager.snapshot.error.code, 'alias-collision');

  collision.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  assertEqual(collision.processes.length, 1);
  collision.manager.update({ running: false, enabled: true, alias: 'quickfiles', address: null });
  collision.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  assertEqual(collision.processes.length, 2);

  const missingSpawn = createTestManager({
    spawnOverride: () => {
      throw new Error(
        'Failed to execute child process avahi-publish-address: No such file or directory',
      );
    },
  });
  missingSpawn.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  assertEqual(missingSpawn.manager.snapshot.status, 'error');
  assertEqual(missingSpawn.manager.snapshot.error.code, 'avahi-unavailable');
  assert(missingSpawn.manager.snapshot.error.message.includes('Avahi is not available'));

  const localizedMissingSpawn = createTestManager({
    spawnOverride: () => {
      throw new GLib.Error(
        GLib.SpawnError,
        GLib.SpawnError.NOENT,
        'Falha ao executar processo filho “avahi-publish-address” (Arquivo ou diretório inexistente)',
      );
    },
  });
  localizedMissingSpawn.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  assertEqual(localizedMissingSpawn.manager.snapshot.status, 'error');
  assertEqual(localizedMissingSpawn.manager.snapshot.error.code, 'avahi-unavailable');

  const missingDaemon = createTestManager();
  missingDaemon.manager.update({
    running: true,
    enabled: true,
    alias: 'quickfiles',
    address: '192.168.1.20',
  });
  missingDaemon.processes[0].handlers.onStderrLine('Failed to create client: Daemon not running');
  assertEqual(missingDaemon.manager.snapshot.error.code, 'avahi-unavailable');
});

test('AliasManager reports unexpected publisher exits', () => {
  const { manager, processes, events } = createTestManager();
  manager.update({ running: true, enabled: true, alias: 'quickfiles', address: '192.168.1.20' });
  processes[0].handlers.onStderrLine('unexpected avahi detail');
  const previousEvents = events.length;
  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 2,
    signaled: false,
    termSignal: null,
  });
  assertEqual(manager.snapshot.status, 'error');
  assertEqual(manager.snapshot.error.code, 'alias-publish-failed');
  assert(manager.snapshot.error.message.includes('exited with status 2'));
  assert(manager.snapshot.error.message.includes('unexpected avahi detail'));
  assertEqual(events.length, previousEvents + 1);
});
