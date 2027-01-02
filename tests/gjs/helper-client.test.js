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
    writes: [],
    writeLineResult: true,
    writeLineError: null,
    calls: {
      closeStdin: 0,
      terminate: 0,
      forceExit: 0,
      dispose: 0,
      writeLine: 0,
    },
    writeLine(line) {
      this.calls.writeLine += 1;
      if (this.writeLineError) {
        throw this.writeLineError;
      }
      if (this.writeLineResult) {
        this.writes.push(line);
      }
      return this.writeLineResult;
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

test('buildHelperArgs includes --display-root when provided', () => {
  assertDeepEqual(
    buildHelperArgs({
      helperPath: '/app/build/quick-file-server-helper',
      rootDir: '/home/user/Shared',
      port: 9000,
      webDir: '/app/helper/web/dist',
      displayRoot: '/mnt/data/Shared',
    }),
    [
      '/app/build/quick-file-server-helper',
      '--root',
      '/home/user/Shared',
      '--port',
      '9000',
      '--web-dir',
      '/app/helper/web/dist',
      '--display-root',
      '/mnt/data/Shared',
    ],
  );
});

test('buildHelperArgs omits --display-root when empty or null', () => {
  assertDeepEqual(
    buildHelperArgs({
      helperPath: '/app/build/quick-file-server-helper',
      rootDir: '/home/user/Shared',
      port: 9000,
      webDir: '/app/helper/web/dist',
      displayRoot: '',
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
  assertDeepEqual(
    buildHelperArgs({
      helperPath: '/app/build/quick-file-server-helper',
      rootDir: '/home/user/Shared',
      port: 9000,
      webDir: '/app/helper/web/dist',
      displayRoot: null,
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

test('HelperClient.start passes displayRoot to the helper', () => {
  const { client, processes } = createTestClient();

  assertEqual(
    client.start({ rootDir: '/srv/share', port: 9000, displayRoot: '/mnt/data/Shared' }),
    true,
  );
  assertEqual(processes.length, 1);
  assertDeepEqual(processes[0].args, [
    '/app/build/quick-file-server-helper',
    '--root',
    '/srv/share',
    '--port',
    '9000',
    '--web-dir',
    '/app/helper/web/dist',
    '--display-root',
    '/mnt/data/Shared',
  ]);
});

test('HelperClient.configure sends a configure request and resolves on response', async () => {
  const { client, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 9000 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":9000}');

  const promise = client.configure({ displayRoot: '/mnt/data/Shared' });
  assertDeepEqual(
    processes[0].writes.map((line) => JSON.parse(line)),
    [{ type: 'configure', id: 1, displayRoot: '/mnt/data/Shared' }],
  );

  processes[0].handlers.onStdoutLine('{"type":"configured","id":1}');
  await promise;

  assertEqual(processes[0].writes.length, 1);
});

test('HelperClient.configure clears displayRoot when null is passed', async () => {
  const { client, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 9000 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":9000}');

  const promise = client.configure({ displayRoot: null });
  assertDeepEqual(
    processes[0].writes.map((line) => JSON.parse(line)),
    [{ type: 'configure', id: 1, displayRoot: null }],
  );

  processes[0].handlers.onStdoutLine('{"type":"configured","id":1}');
  await promise;
});

test('HelperClient.configure omits displayRoot when undefined', async () => {
  const { client, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 9000 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":9000}');

  const promise = client.configure({});
  assertDeepEqual(
    processes[0].writes.map((line) => JSON.parse(line)),
    [{ type: 'configure', id: 1 }],
  );

  processes[0].handlers.onStdoutLine('{"type":"configured","id":1}');
  await promise;
});

test('HelperClient.configure rejects when helper is not running', async () => {
  const { client } = createTestClient();

  let caught = null;
  try {
    await client.configure({ displayRoot: '/test' });
  } catch (error) {
    caught = error;
  }
  assert(caught !== null, 'Expected rejection');
  assertEqual(caught.code, 'helper-not-running');
});

test('HelperClient.configure rejects when destroyed', async () => {
  const { client } = createTestClient();
  client.destroy();

  let caught = null;
  try {
    await client.configure({ displayRoot: '/test' });
  } catch (error) {
    caught = error;
  }
  assert(caught !== null, 'Expected rejection');
  assertEqual(caught.code, 'helper-destroyed');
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

async function assertRejectsWithCode(promise, expectedCode) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert(caught !== null, `Expected rejection with code ${expectedCode}`);
  assertEqual(caught.code, expectedCode);
  return caught;
}

test('parseHelperLine parses address responses and targeted errors', () => {
  assertDeepEqual(
    parseHelperLine(
      JSON.stringify({
        type: 'addresses',
        id: 7,
        addresses: [
          {
            address: '192.168.1.20',
            family: 'IPv4',
            interfaceName: 'enp1s0',
            isDefaultRoute: true,
          },
          { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' },
        ],
      }),
    ),
    {
      type: 'addresses',
      id: 7,
      addresses: [
        {
          address: '192.168.1.20',
          family: 'IPv4',
          interfaceName: 'enp1s0',
          isDefaultRoute: true,
        },
        { address: '2001:db8::1', family: 'IPv6', interfaceName: 'enp1s0' },
      ],
    },
  );

  assertDeepEqual(
    parseHelperLine(
      '{"type":"error","id":"req-1","code":"invalid-request","message":"Bad request"}',
    ),
    {
      type: 'error',
      id: 'req-1',
      code: 'invalid-request',
      message: 'Bad request',
    },
  );

  for (const invalid of [
    { type: 'addresses', addresses: [] },
    { type: 'addresses', id: 1, addresses: {} },
    { type: 'addresses', id: 1, addresses: [{}] },
    { type: 'addresses', id: 1, addresses: [{ address: '10.0.0.1', family: 'bad' }] },
    {
      type: 'addresses',
      id: 1,
      addresses: [{ address: '10.0.0.1', family: 'IPv4', isDefaultRoute: 'yes' }],
    },
  ]) {
    const parsed = parseHelperLine(JSON.stringify(invalid));
    assertEqual(parsed.type, 'invalid');
  }
});

test('HelperClient listAddresses sends ids and correlates out-of-order responses', async () => {
  const { client, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');

  const firstPromise = client.listAddresses();
  const secondPromise = client.listAddresses();
  assertDeepEqual(
    processes[0].writes.map((line) => JSON.parse(line)),
    [
      { type: 'list-addresses', id: 1 },
      { type: 'list-addresses', id: 2 },
    ],
  );

  processes[0].handlers.onStdoutLine(
    JSON.stringify({
      type: 'addresses',
      id: 2,
      addresses: [{ address: '10.0.0.2', family: 'IPv4', interfaceName: 'wlan0' }],
    }),
  );
  processes[0].handlers.onStdoutLine(
    JSON.stringify({
      type: 'addresses',
      id: 1,
      addresses: [
        {
          address: '192.168.1.2',
          family: 'IPv4',
          interfaceName: 'enp1s0',
          isDefaultRoute: true,
        },
      ],
    }),
  );

  assertDeepEqual(await firstPromise, [
    {
      address: '192.168.1.2',
      family: 'IPv4',
      interfaceName: 'enp1s0',
      isDefaultRoute: true,
    },
  ]);
  assertDeepEqual(await secondPromise, [
    { address: '10.0.0.2', family: 'IPv4', interfaceName: 'wlan0' },
  ]);

  processes[0].handlers.onStdoutLine(
    JSON.stringify({
      type: 'addresses',
      id: 999,
      addresses: [{ address: '172.16.0.1', family: 'IPv4', interfaceName: 'eth9' }],
    }),
  );
  assertEqual(client.state, 'running');
});

test('HelperClient rejects targeted request errors without failing the helper', async () => {
  const { client, events, processes } = createTestClient();
  client.start({ rootDir: '/srv/share', port: 8080 });
  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');

  const requestPrompt = client.listAddresses();
  processes[0].handlers.onStdoutLine(
    JSON.stringify({
      type: 'error',
      id: 1,
      code: 'address-enumeration-failed',
      message: 'Could not enumerate addresses',
    }),
  );

  const error = await assertRejectsWithCode(requestPrompt, 'address-enumeration-failed');
  assert(error.message.includes('Could not enumerate addresses'));
  assertEqual(client.state, 'running');
  assertEqual(events.errors.length, 0);

  const nextPrompt = client.listAddresses();
  assertEqual(JSON.parse(processes[0].writes[1]).id, 2);
  processes[0].handlers.onStdoutLine('{"type":"addresses","id":2,"addresses":[]}');
  assertDeepEqual(await nextPrompt, []);
});

test('HelperClient rejects address requests on helper state and write failures', async () => {
  const { client, processes } = createTestClient();
  await assertRejectsWithCode(client.listAddresses(), 'helper-not-running');

  client.start({ rootDir: '/srv/share', port: 8080 });
  await assertRejectsWithCode(client.listAddresses(), 'helper-not-running');

  processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  processes[0].writeLineResult = false;
  await assertRejectsWithCode(client.listAddresses(), 'helper-io-error');

  processes[0].writeLineResult = true;
  processes[0].writeLineError = new Error('pipe broken');
  const thrown = await assertRejectsWithCode(client.listAddresses(), 'helper-io-error');
  assert(thrown.message.includes('pipe broken'));
  assertEqual(client.state, 'running');

  processes[0].writeLineError = null;
  const request = client.listAddresses();
  assertEqual(JSON.parse(processes[0].writes[0]).id, 3);
  processes[0].handlers.onStdoutLine('{"type":"addresses","id":3,"addresses":[]}');
  assertDeepEqual(await request, []);
});

test('HelperClient clears pending address requests on stop, exit, and destroy', async () => {
  const stopped = createTestClient();
  stopped.client.start({ rootDir: '/srv/share', port: 8080 });
  stopped.processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  const stopRequest = stopped.client.listAddresses();
  stopped.client.stop();
  await assertRejectsWithCode(stopRequest, 'helper-stopped');

  const exited = createTestClient();
  exited.client.start({ rootDir: '/srv/share', port: 8080 });
  exited.processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  const exitRequest = exited.client.listAddresses();
  exited.processes[0].handlers.onStderrLine('crashed');
  exited.processes[0].handlers.onExit({
    exited: true,
    exitStatus: 3,
    signaled: false,
    termSignal: null,
  });
  const exitError = await assertRejectsWithCode(exitRequest, 'helper-exited');
  assert(exitError.message.includes('exit status 3'));
  assert(exitError.message.includes('crashed'));

  const destroyed = createTestClient();
  destroyed.client.start({ rootDir: '/srv/share', port: 8080 });
  destroyed.processes[0].handlers.onStdoutLine('{"type":"ready","port":8080}');
  const destroyRequest = destroyed.client.listAddresses();
  destroyed.client.destroy();
  await assertRejectsWithCode(destroyRequest, 'helper-destroyed');
});
