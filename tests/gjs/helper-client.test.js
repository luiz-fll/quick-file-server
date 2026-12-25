import {
  buildHelperArgs,
  describeExitFailure,
  HelperClient,
  parseHelperLine,
} from '../../src/helper-client.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

function createFakeProcess(args, handlers) {
  return {
    args,
    handlers,
    calls: {
      closeStdin: 0,
      terminate: 0,
      forceExit: 0,
      dispose: 0,
    },
    closeStdin() {
      this.calls.closeStdin += 1;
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

function createTestClient({ spawnOverride = null, ...options } = {}) {
  const events = {
    ready: [],
    errors: [],
    stderr: [],
    stopped: 0,
    states: [],
  };
  const processes = [];
  const timers = new Map();
  let nextTimerId = 1;

  const spawn =
    spawnOverride ??
    ((args, handlers) => {
      const process = createFakeProcess(args, handlers);
      processes.push(process);
      return process;
    });

  const client = new HelperClient({
    helperPath: '/app/build/quick-file-server-helper',
    webDir: '/app/helper/web/dist',
    spawn,
    stopTimeoutMs: 1500,
    scheduleTimeout: (milliseconds, callback) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { milliseconds, callback });
      return id;
    },
    cancelTimeout: (id) => {
      timers.delete(id);
    },
    onReady: (port) => events.ready.push(port),
    onError: (error) => events.errors.push(error),
    onStderr: (line) => events.stderr.push(line),
    onStopped: () => {
      events.stopped += 1;
    },
    onStateChanged: (state) => events.states.push(state),
    ...options,
  });

  return { client, events, processes, timers };
}

test('parseHelperLine parses readiness and error messages', () => {
  assertDeepEqual(parseHelperLine('{"type":"ready","port":8080}'), {
    type: 'ready',
    port: 8080,
  });
  assertDeepEqual(parseHelperLine('  {"type":"ready","port":9000}  '), {
    type: 'ready',
    port: 9000,
  });
  assertDeepEqual(
    parseHelperLine('{"type":"error","code":"port-in-use","message":"Port 8080 is busy."}'),
    {
      type: 'error',
      code: 'port-in-use',
      message: 'Port 8080 is busy.',
    },
  );
  assertDeepEqual(parseHelperLine('{"type":"error"}'), {
    type: 'error',
    code: 'helper-error',
    message: 'The helper process reported an error.',
  });
});

test('parseHelperLine rejects malformed and invalid protocol lines', () => {
  assertEqual(parseHelperLine(''), null);
  assertEqual(parseHelperLine('   '), null);
  assertEqual(parseHelperLine(null), null);

  const malformed = parseHelperLine('not json');
  assertEqual(malformed.type, 'invalid');
  assert(malformed.message.includes('Malformed helper message'));

  const arrayValue = parseHelperLine('[]');
  assertEqual(arrayValue.type, 'invalid');

  const unknown = parseHelperLine('{"type":"other"}');
  assertEqual(unknown.type, 'invalid');
  assert(unknown.message.includes('Unknown helper message'));

  for (const invalidPort of [0, 65536, -1, 80.5, '8080']) {
    const parsed = parseHelperLine(`{"type":"ready","port":${JSON.stringify(invalidPort)}}`);
    assertEqual(parsed.type, 'invalid');
  }
});

test('buildHelperArgs produces the helper command line', () => {
  assertDeepEqual(
    buildHelperArgs({
      helperPath: '/app/build/quick-file-server-helper',
      rootDir: '/home/user/Shared',
      port: 9000,
      webDir: '/app/helper/web/dist',
    }),
    [
      '/app/build/quick-file-server-helper',
      '--root',
      '/home/user/Shared',
      '--port',
      '9000',
      '--web-dir',
      '/app/helper/web/dist',
    ],
  );
});

test('describeExitFailure reports exit status, signals, and stderr', () => {
  const withStderr = describeExitFailure(
    { exited: true, exitStatus: 2, signaled: false },
    'bind failed\n',
  );
  assert(withStderr.includes('exit status 2'));
  assert(withStderr.includes('bind failed'));

  const signaled = describeExitFailure({
    exited: false,
    signaled: true,
    termSignal: 15,
  });
  assert(signaled.includes('signal 15'));
});

test('HelperClient starts, becomes ready, stops, and cleans up', () => {
  const { client, events, processes, timers } = createTestClient();

  assertEqual(client.start({ rootDir: '/srv/share', port: 9000 }), true);
  assertEqual(client.state, 'starting');
  assertDeepEqual(events.states, ['starting']);
  assertEqual(processes.length, 1);
  assertDeepEqual(processes[0].args, [
    '/app/build/quick-file-server-helper',
    '--root',
    '/srv/share',
    '--port',
    '9000',
    '--web-dir',
    '/app/helper/web/dist',
  ]);

  processes[0].handlers.onStdoutLine('{"type":"ready","port":9000}');
  assertEqual(client.state, 'running');
  assertDeepEqual(events.ready, [9000]);
  assertDeepEqual(events.states, ['starting', 'running']);

  client.stop();
  assertEqual(client.state, 'stopping');
  assertEqual(processes[0].calls.closeStdin, 1);
  assertEqual(processes[0].calls.terminate, 1);
  assertEqual(timers.size, 1);
  const [timerId] = timers.keys();
  assertEqual(timers.get(timerId).milliseconds, 1500);

  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 0,
    signaled: false,
    termSignal: null,
  });
  assertEqual(client.state, 'idle');
  assertEqual(events.stopped, 1);
  assertEqual(events.errors.length, 0);
  assertEqual(processes[0].calls.dispose, 1);
  assertEqual(timers.size, 0);
  assertDeepEqual(events.states, ['starting', 'running', 'stopping', 'idle']);
});

test('HelperClient forces exit when a stopped helper does not terminate', () => {
  const { client, events, processes, timers } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  client.stop();

  assertEqual(timers.size, 1);
  const [timerId] = timers.keys();
  const timer = timers.get(timerId);
  timers.delete(timerId);
  timer.callback();

  assertEqual(processes[0].calls.forceExit, 1);
  assertEqual(client.state, 'stopping');
  assertEqual(events.stopped, 0);

  processes[0].handlers.onExit({
    exited: false,
    exitStatus: null,
    signaled: true,
    termSignal: 9,
  });
  assertEqual(client.state, 'idle');
  assertEqual(events.stopped, 1);
});

test('HelperClient surfaces helper error messages and does not report a duplicate failure', () => {
  const { client, events, processes, timers } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });

  processes[0].handlers.onStdoutLine(
    '{"type":"error","code":"port-in-use","message":"Port 8080 is already in use."}',
  );

  assertEqual(client.state, 'error');
  assertDeepEqual(events.errors, [
    { code: 'port-in-use', message: 'Port 8080 is already in use.' },
  ]);
  assertEqual(processes[0].calls.closeStdin, 1);
  assertEqual(processes[0].calls.terminate, 1);
  assertEqual(timers.size, 1);

  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 1,
    signaled: false,
    termSignal: null,
  });
  assertEqual(client.state, 'error');
  assertEqual(events.errors.length, 1);
  assertEqual(events.stopped, 0);
  assertEqual(timers.size, 0);
});

test('HelperClient reports unexpected exits with captured stderr', () => {
  const { client, events, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  processes[0].handlers.onStderrLine('helper crashed while serving');
  processes[0].handlers.onStderrLine('second detail');

  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 3,
    signaled: false,
    termSignal: null,
  });

  assertEqual(client.state, 'error');
  assertDeepEqual(events.stderr, ['helper crashed while serving', 'second detail']);
  assertEqual(events.errors.length, 1);
  assertEqual(events.errors[0].code, 'helper-exited');
  assert(events.errors[0].message.includes('exit status 3'));
  assert(events.errors[0].message.includes('helper crashed while serving'));
  assert(events.errors[0].message.includes('second detail'));
  assertEqual(events.stopped, 0);
});

test('HelperClient handles spawn failures and invalid protocol output', () => {
  const spawnFailure = createTestClient({
    spawnOverride: () => {
      throw new Error('helper binary missing');
    },
  });

  assertEqual(spawnFailure.client.start({ rootDir: '/srv/share', port: 8080 }), false);
  assertEqual(spawnFailure.client.state, 'error');
  assertEqual(spawnFailure.events.errors.length, 1);
  assertEqual(spawnFailure.events.errors[0].code, 'spawn-failed');
  assert(spawnFailure.events.errors[0].message.includes('helper binary missing'));

  const invalidProtocol = createTestClient();
  invalidProtocol.client.start({ rootDir: '/srv/share', port: 8080 });
  invalidProtocol.processes[0].handlers.onStdoutLine('garbage output');
  assertEqual(invalidProtocol.client.state, 'error');
  assertEqual(invalidProtocol.events.errors.length, 1);
  assertEqual(invalidProtocol.events.errors[0].code, 'invalid-protocol');
  assertEqual(invalidProtocol.processes[0].calls.terminate, 1);
});

test('HelperClient ignores duplicate start requests while active', () => {
  const { client, processes } = createTestClient();
  assertEqual(client.start({ rootDir: '/srv/share', port: 8080 }), true);
  assertEqual(client.start({ rootDir: '/srv/share', port: 8081 }), false);
  assertEqual(processes.length, 1);
  assertEqual(client.state, 'starting');
});

test('HelperClient can restart after an error and report stream read failures', () => {
  const { client, events, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  processes[0].handlers.onStreamError('stdout', new Error('read failed'));

  assertEqual(client.state, 'error');
  assertEqual(events.errors.length, 1);
  assertEqual(events.errors[0].code, 'helper-io-error');
  assert(events.errors[0].message.includes('read failed'));

  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 1,
    signaled: false,
    termSignal: null,
  });

  assertEqual(client.start({ rootDir: '/srv/share', port: 8081 }), true);
  assertEqual(client.state, 'starting');
  assertEqual(processes.length, 2);
});

test('HelperClient destroy terminates the helper and suppresses late callbacks', () => {
  const { client, events, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  client.destroy();

  assertEqual(client.state, 'idle');
  assertEqual(processes[0].calls.closeStdin, 1);
  assertEqual(processes[0].calls.terminate, 1);
  assertEqual(processes[0].calls.dispose, 1);

  const stateCount = events.states.length;
  processes[0].handlers.onExit({
    exited: true,
    exitStatus: 0,
    signaled: false,
    termSignal: null,
  });
  assertEqual(events.states.length, stateCount);
  assertEqual(events.stopped, 0);
  assertEqual(events.errors.length, 0);
  assertEqual(client.start({ rootDir: '/srv/share', port: 8080 }), false);
});
