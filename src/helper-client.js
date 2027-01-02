import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const STDERR_LIMIT = 4000;

function isValidRequestId(id) {
  return (
    (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id))
  );
}

function parseAddressEntry(entry) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }
  if (typeof entry.address !== 'string' || entry.address.length === 0) {
    return null;
  }
  if (entry.family !== 'IPv4' && entry.family !== 'IPv6') {
    return null;
  }
  if (entry.interfaceName !== undefined && typeof entry.interfaceName !== 'string') {
    return null;
  }
  if (entry.isDefaultRoute !== undefined && typeof entry.isDefaultRoute !== 'boolean') {
    return null;
  }

  const address = {
    address: entry.address,
    family: entry.family,
    interfaceName: typeof entry.interfaceName === 'string' ? entry.interfaceName : '',
  };
  if (typeof entry.isDefaultRoute === 'boolean') {
    address.isDefaultRoute = entry.isDefaultRoute;
  }
  return address;
}

export function buildHelperArgs({ helperPath, rootDir, port, webDir, displayRoot }) {
  const args = [helperPath, '--root', rootDir, '--port', String(port), '--web-dir', webDir];
  if (typeof displayRoot === 'string' && displayRoot.length > 0) {
    args.push('--display-root', displayRoot);
  }
  return args;
}

export function parseHelperLine(line) {
  if (typeof line !== 'string') {
    return null;
  }

  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { type: 'invalid', message: `Malformed helper message: ${trimmed}` };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { type: 'invalid', message: `Unexpected helper message: ${trimmed}` };
  }

  if (parsed.type === 'ready') {
    if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) {
      return { type: 'invalid', message: `Helper reported an invalid port: ${trimmed}` };
    }
    return { type: 'ready', port: parsed.port };
  }

  if (parsed.type === 'error') {
    if (parsed.id !== undefined && !isValidRequestId(parsed.id)) {
      return { type: 'invalid', message: `Helper sent an error with an invalid id: ${trimmed}` };
    }
    const code =
      typeof parsed.code === 'string' && parsed.code.length > 0 ? parsed.code : 'helper-error';
    const message =
      typeof parsed.message === 'string' && parsed.message.length > 0
        ? parsed.message
        : 'The helper process reported an error.';
    return {
      type: 'error',
      ...(parsed.id !== undefined ? { id: parsed.id } : {}),
      code,
      message,
    };
  }

  if (parsed.type === 'addresses') {
    if (!isValidRequestId(parsed.id)) {
      return {
        type: 'invalid',
        message: `Helper sent an address response without a valid id: ${trimmed}`,
      };
    }
    if (!Array.isArray(parsed.addresses)) {
      return {
        type: 'invalid',
        message: `Helper sent an address response without an address list: ${trimmed}`,
      };
    }

    const addresses = [];
    for (const entry of parsed.addresses) {
      const address = parseAddressEntry(entry);
      if (address === null) {
        return {
          type: 'invalid',
          message: `Helper sent an invalid address entry: ${trimmed}`,
        };
      }
      addresses.push(address);
    }
    return { type: 'addresses', id: parsed.id, addresses };
  }

  if (parsed.type === 'configured') {
    if (parsed.id !== undefined && !isValidRequestId(parsed.id)) {
      return {
        type: 'invalid',
        message: `Helper sent a configured response with an invalid id: ${trimmed}`,
      };
    }
    return {
      type: 'configured',
      ...(parsed.id !== undefined ? { id: parsed.id } : {}),
    };
  }

  return { type: 'invalid', message: `Unknown helper message: ${trimmed}` };
}

export function describeExitFailure(info, stderrText = '') {
  let message;
  if (info?.error) {
    message = `Helper process failed: ${describeError(info.error)}`;
  } else if (info?.signaled) {
    message = `Helper process was terminated by signal ${info.termSignal ?? 'unknown'}.`;
  } else if (info?.exited) {
    message = `Helper process exited unexpectedly (exit status ${info.exitStatus ?? 'unknown'}).`;
  } else {
    message = 'Helper process exited unexpectedly.';
  }

  const stderr = typeof stderrText === 'string' ? stderrText.trim() : '';
  if (stderr.length > 0) {
    return `${message}\n${stderr}`;
  }
  return message;
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function readLines(stream, cancellable, onLine, onClosed, onError) {
  const dataStream = new Gio.DataInputStream({ base_stream: stream });
  let finished = false;

  const finish = () => {
    if (finished) {
      return;
    }
    finished = true;
    onClosed();
  };

  const readNext = () => {
    dataStream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
      let line;
      try {
        [line] = source.read_line_finish_utf8(result);
      } catch (error) {
        if (cancellable.is_cancelled()) {
          return;
        }
        onError(error);
        finish();
        return;
      }

      if (line === null || line === undefined) {
        finish();
        return;
      }

      onLine(line);
      readNext();
    });
  };

  readNext();
  return dataStream;
}

export function spawnHelperProcess(
  argv,
  { onStdoutLine, onStderrLine, onExit, onStreamError = () => {} },
) {
  const flags =
    Gio.SubprocessFlags.STDIN_PIPE |
    Gio.SubprocessFlags.STDOUT_PIPE |
    Gio.SubprocessFlags.STDERR_PIPE;
  const process = Gio.Subprocess.new(argv, flags);
  const stdin = process.get_stdin_pipe();
  const cancellable = new Gio.Cancellable();
  let disposed = false;

  const state = {
    stdoutClosed: false,
    stderrClosed: false,
    exitInfo: null,
    delivered: false,
  };

  const maybeDeliverExit = () => {
    if (disposed || state.delivered) {
      return;
    }
    if (state.exitInfo === null || !state.stdoutClosed || !state.stderrClosed) {
      return;
    }
    state.delivered = true;
    onExit(state.exitInfo);
  };

  readLines(
    process.get_stdout_pipe(),
    cancellable,
    (line) => onStdoutLine(line),
    () => {
      state.stdoutClosed = true;
      maybeDeliverExit();
    },
    (error) => {
      if (!disposed) {
        onStreamError('stdout', error);
      }
    },
  );

  readLines(
    process.get_stderr_pipe(),
    cancellable,
    (line) => onStderrLine(line),
    () => {
      state.stderrClosed = true;
      maybeDeliverExit();
    },
    (error) => {
      if (!disposed) {
        onStreamError('stderr', error);
      }
    },
  );

  process.wait_async(null, (proc, result) => {
    try {
      proc.wait_finish(result);
      state.exitInfo = {
        exited: proc.get_if_exited(),
        exitStatus: proc.get_if_exited() ? proc.get_exit_status() : null,
        signaled: proc.get_if_signaled(),
        termSignal: proc.get_if_signaled() ? proc.get_term_sig() : null,
      };
    } catch (error) {
      state.exitInfo = { error };
    }
    maybeDeliverExit();
  });

  let stdinClosed = false;
  return {
    closeStdin() {
      if (!stdin || stdinClosed) {
        return;
      }
      stdinClosed = true;
      try {
        stdin.close(null);
      } catch {
        // The pipe may already be closed if the helper exited.
      }
    },
    writeLine(line) {
      if (!stdin || stdinClosed) {
        return false;
      }
      try {
        stdin.write_all(new TextEncoder().encode(`${line}\n`), null);
        return true;
      } catch {
        return false;
      }
    },
    terminate() {
      try {
        process.send_signal(GLib.SIGTERM);
      } catch {
        // Ignore termination races with an already-exited process.
      }
    },
    forceExit() {
      try {
        process.force_exit();
      } catch {
        // Ignore termination races with an already-exited process.
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      cancellable.cancel();
    },
  };
}

function createRequestError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function defaultScheduleTimeout(milliseconds, callback) {
  return GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
    callback();
    return GLib.SOURCE_REMOVE;
  });
}

function defaultCancelTimeout(id) {
  GLib.Source.remove(id);
}

export class HelperClient {
  constructor({
    helperPath,
    webDir,
    spawn = spawnHelperProcess,
    scheduleTimeout = defaultScheduleTimeout,
    cancelTimeout = defaultCancelTimeout,
    stopTimeoutMs = 1500,
    onReady = () => {},
    onError = () => {},
    onStderr = () => {},
    onStopped = () => {},
    onStateChanged = () => {},
  } = {}) {
    this._helperPath = helperPath;
    this._webDir = webDir;
    this._spawn = spawn;
    this._scheduleTimeout = scheduleTimeout;
    this._cancelTimeout = cancelTimeout;
    this._stopTimeoutMs = stopTimeoutMs;
    this._onReady = onReady;
    this._onError = onError;
    this._onStderr = onStderr;
    this._onStopped = onStopped;
    this._onStateChanged = onStateChanged;

    this._state = 'idle';
    this._process = null;
    this._generation = 0;
    this._stopTimerId = null;
    this._stderr = '';
    this._lastError = null;
    this._destroyed = false;
    this._pendingRequests = new Map();
    this._nextRequestId = 1;
  }

  get state() {
    return this._state;
  }

  get lastError() {
    return this._lastError;
  }

  get stderr() {
    return this._stderr;
  }

  start({ rootDir, port, displayRoot }) {
    if (this._destroyed) {
      return false;
    }
    if (this._state === 'starting' || this._state === 'running' || this._state === 'stopping') {
      return false;
    }

    this._abandonCurrentProcess();
    this._stderr = '';
    this._lastError = null;

    const generation = ++this._generation;
    this._setState('starting');

    const args = buildHelperArgs({
      helperPath: this._helperPath,
      rootDir,
      port,
      webDir: this._webDir,
      displayRoot,
    });

    let handle;
    try {
      handle = this._spawn(args, {
        onStdoutLine: (line) => this._handleStdoutLine(generation, line),
        onStderrLine: (line) => this._handleStderrLine(generation, line),
        onExit: (info) => this._handleExit(generation, info),
        onStreamError: (stream, error) => this._handleStreamError(generation, stream, error),
      });
    } catch (error) {
      this._fail(
        generation,
        'spawn-failed',
        `Could not start the helper process: ${describeError(error)}`,
      );
      return false;
    }

    if (!handle) {
      this._fail(generation, 'spawn-failed', 'Could not start the helper process.');
      return false;
    }

    this._process = handle;
    return true;
  }

  listAddresses() {
    if (this._destroyed) {
      return Promise.reject(
        createRequestError('helper-destroyed', 'The helper client has been destroyed.'),
      );
    }
    if (this._state !== 'running') {
      return Promise.reject(
        createRequestError('helper-not-running', 'The helper process is not ready.'),
      );
    }
    const handle = this._process;
    if (!handle || typeof handle.writeLine !== 'function') {
      return Promise.reject(
        createRequestError('helper-io-error', 'Could not send a request to the helper process.'),
      );
    }

    const id = this._nextRequestId;
    this._nextRequestId += 1;
    const line = JSON.stringify({ type: 'list-addresses', id });

    return new Promise((resolve, reject) => {
      const pending = { resolve, reject };
      this._pendingRequests.set(id, pending);

      let wrote = false;
      try {
        wrote = handle.writeLine(line);
      } catch (error) {
        wrote = false;
        if (this._pendingRequests.get(id) === pending) {
          this._pendingRequests.delete(id);
          reject(
            createRequestError(
              'helper-io-error',
              `Could not send address request to the helper: ${describeError(error)}`,
            ),
          );
        }
        return;
      }

      if (wrote === false && this._pendingRequests.get(id) === pending) {
        this._pendingRequests.delete(id);
        reject(
          createRequestError('helper-io-error', 'Could not send address request to the helper.'),
        );
      }
    });
  }

  configure({ displayRoot } = {}) {
    if (this._destroyed) {
      return Promise.reject(
        createRequestError('helper-destroyed', 'The helper client has been destroyed.'),
      );
    }
    if (this._state !== 'running') {
      return Promise.reject(
        createRequestError('helper-not-running', 'The helper process is not ready.'),
      );
    }
    const handle = this._process;
    if (!handle || typeof handle.writeLine !== 'function') {
      return Promise.reject(
        createRequestError('helper-io-error', 'Could not send a request to the helper process.'),
      );
    }

    const id = this._nextRequestId;
    this._nextRequestId += 1;
    const request = { type: 'configure', id };
    if (displayRoot !== undefined) {
      request.displayRoot = displayRoot;
    }
    const line = JSON.stringify(request);

    return new Promise((resolve, reject) => {
      const pending = { resolve, reject };
      this._pendingRequests.set(id, pending);

      let wrote = false;
      try {
        wrote = handle.writeLine(line);
      } catch (error) {
        wrote = false;
        if (this._pendingRequests.get(id) === pending) {
          this._pendingRequests.delete(id);
          reject(
            createRequestError(
              'helper-io-error',
              `Could not send configure request to the helper: ${describeError(error)}`,
            ),
          );
        }
        return;
      }

      if (wrote === false && this._pendingRequests.get(id) === pending) {
        this._pendingRequests.delete(id);
        reject(
          createRequestError('helper-io-error', 'Could not send configure request to the helper.'),
        );
      }
    });
  }

  stop() {
    if (this._state === 'stopping') {
      return;
    }
    if (this._state !== 'starting' && this._state !== 'running') {
      this._rejectPendingRequests(
        'helper-stopped',
        'The helper process was stopped before completing the request.',
      );
      if (this._process) {
        this._shutdownProcess(this._generation);
      }
      return;
    }

    this._rejectPendingRequests(
      'helper-stopped',
      'The helper process was stopped before completing the request.',
    );
    const generation = this._generation;
    this._setState('stopping');
    this._shutdownProcess(generation);
  }

  destroy() {
    if (this._destroyed) {
      return;
    }
    this._destroyed = true;
    this._generation += 1;
    this._clearStopTimer();
    this._rejectPendingRequests(
      'helper-destroyed',
      'The helper client was destroyed before completing the request.',
    );

    const handle = this._process;
    this._process = null;
    if (handle) {
      try {
        handle.closeStdin();
      } catch {
        // Ignore cleanup failures during application quit.
      }
      try {
        handle.terminate();
      } catch {
        // Ignore cleanup failures during application quit.
      }
      try {
        handle.dispose();
      } catch {
        // Ignore cleanup failures during application quit.
      }
    }
    this._state = 'idle';
  }

  _setState(state) {
    if (this._state === state) {
      return;
    }
    this._state = state;
    this._onStateChanged(state);
  }

  _handleStdoutLine(generation, line) {
    if (generation !== this._generation) {
      return;
    }

    const message = parseHelperLine(line);
    if (message === null) {
      return;
    }

    if (message.type === 'invalid') {
      this._fail(generation, 'invalid-protocol', message.message);
      return;
    }

    if (message.type === 'ready') {
      if (this._state !== 'starting') {
        return;
      }
      this._setState('running');
      this._onReady(message.port);
      return;
    }

    if (message.type === 'addresses') {
      const pending = this._pendingRequests.get(message.id);
      if (!pending) {
        return;
      }
      this._pendingRequests.delete(message.id);
      pending.resolve(message.addresses);
      return;
    }

    if (message.type === 'configured') {
      const pending = this._pendingRequests.get(message.id);
      if (!pending) {
        return;
      }
      this._pendingRequests.delete(message.id);
      pending.resolve(undefined);
      return;
    }

    if (message.type === 'error') {
      if (message.id !== undefined) {
        const pending = this._pendingRequests.get(message.id);
        if (!pending) {
          return;
        }
        this._pendingRequests.delete(message.id);
        pending.reject(createRequestError(message.code, message.message));
        return;
      }
      if (this._state === 'error') {
        return;
      }
      this._fail(generation, message.code, message.message);
    }
  }

  _handleStderrLine(generation, line) {
    if (generation !== this._generation) {
      return;
    }
    const next = this._stderr.length > 0 ? `${this._stderr}\n${line}` : line;
    this._stderr = next.length > STDERR_LIMIT ? next.slice(-STDERR_LIMIT) : next;
    this._onStderr(line);
  }

  _handleStreamError(generation, stream, error) {
    if (generation !== this._generation) {
      return;
    }
    if (this._state !== 'starting' && this._state !== 'running') {
      return;
    }
    this._fail(
      generation,
      'helper-io-error',
      `Could not read the helper ${stream}: ${describeError(error)}`,
    );
  }

  _handleExit(generation, info) {
    if (generation !== this._generation) {
      return;
    }

    if (this._state === 'stopping') {
      this._rejectPendingRequests(
        'helper-stopped',
        'The helper process stopped before completing the request.',
      );
    } else if (this._state === 'starting' || this._state === 'running') {
      const message = describeExitFailure(info, this._stderr);
      this._lastError = { code: 'helper-exited', message };
      this._rejectPendingRequests('helper-exited', message);
    }

    const handle = this._process;
    this._process = null;
    this._clearStopTimer();
    if (handle) {
      try {
        handle.dispose();
      } catch {
        // Ignore disposal races.
      }
    }

    if (this._state === 'stopping') {
      this._setState('idle');
      this._onStopped();
      return;
    }

    if (this._state === 'starting' || this._state === 'running') {
      const message = describeExitFailure(info, this._stderr);
      this._lastError = { code: 'helper-exited', message };
      this._setState('error');
      this._onError(this._lastError);
    }
  }

  _fail(generation, code, message) {
    if (generation !== this._generation || this._state === 'error') {
      return;
    }
    this._lastError = { code, message };
    this._rejectPendingRequests(code, message);
    this._setState('error');
    this._shutdownProcess(generation);
    this._onError(this._lastError);
  }

  _shutdownProcess(generation) {
    const handle = this._process;
    if (!handle) {
      return;
    }

    this._clearStopTimer();

    try {
      handle.closeStdin();
    } catch {
      // Ignore pipe close failures.
    }
    try {
      handle.terminate();
    } catch {
      // Ignore termination failures.
    }

    if (this._process !== handle) {
      return;
    }

    this._stopTimerId = this._scheduleTimeout(this._stopTimeoutMs, () => {
      this._stopTimerId = null;
      if (generation === this._generation && this._process === handle) {
        try {
          handle.forceExit();
        } catch {
          // Ignore forced termination failures.
        }
      }
    });
  }

  _abandonCurrentProcess() {
    this._clearStopTimer();
    this._rejectPendingRequests(
      'helper-restarted',
      'The helper process was restarted before completing the request.',
    );
    const handle = this._process;
    this._process = null;
    this._generation += 1;
    if (!handle) {
      return;
    }
    try {
      handle.closeStdin();
    } catch {
      // Ignore stale process cleanup failures.
    }
    try {
      handle.terminate();
    } catch {
      // Ignore stale process cleanup failures.
    }
    try {
      handle.dispose();
    } catch {
      // Ignore stale process cleanup failures.
    }
  }

  _rejectPendingRequests(code, message) {
    if (this._pendingRequests.size === 0) {
      return;
    }
    const pending = Array.from(this._pendingRequests.values());
    this._pendingRequests.clear();
    for (const request of pending) {
      request.reject(createRequestError(code, message));
    }
  }

  _clearStopTimer() {
    if (this._stopTimerId !== null) {
      this._cancelTimeout(this._stopTimerId);
      this._stopTimerId = null;
    }
  }
}
