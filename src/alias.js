import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const AVAHI_PUBLISH_ADDRESS = 'avahi-publish-address';

export function normalizeAlias(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim().toLowerCase();
}

export function validateAlias(value) {
  const alias = normalizeAlias(value);
  if (alias.length === 0) {
    return {
      valid: true,
      empty: true,
      alias: '',
      hostname: '',
      error: null,
    };
  }

  if (alias.length > 63) {
    return {
      valid: false,
      empty: false,
      alias,
      hostname: '',
      error: 'Alias must be between 1 and 63 characters long.',
    };
  }

  if (!/^[a-z0-9-]+$/.test(alias)) {
    return {
      valid: false,
      empty: false,
      alias,
      hostname: '',
      error: 'Alias may contain only lowercase letters, digits, and hyphens.',
    };
  }

  if (alias.startsWith('-') || alias.endsWith('-')) {
    return {
      valid: false,
      empty: false,
      alias,
      hostname: '',
      error: 'Alias must not start or end with a hyphen.',
    };
  }

  return {
    valid: true,
    empty: false,
    alias,
    hostname: `${alias}.local`,
    error: null,
  };
}

export function buildAliasArgs({ hostname, address }) {
  if (typeof hostname !== 'string' || hostname.trim().length === 0) {
    throw new RangeError('An alias hostname is required to advertise an alias.');
  }
  if (typeof address !== 'string' || address.trim().length === 0) {
    throw new RangeError('A network address is required to advertise an alias.');
  }
  return [AVAHI_PUBLISH_ADDRESS, '-R', hostname.trim(), address.trim()];
}

export function classifyAvahiFailure(detail = '') {
  const text = String(detail ?? '').toLowerCase();
  if (
    /collision|already (?:in use|exists|registered)|name conflict|host ?name conflict|address conflict/.test(
      text,
    )
  ) {
    return 'alias-collision';
  }
  if (
    /daemon (?:is )?not running|daemon connection failed|failed to (?:create|connect|contact).*(?:client|daemon|avahi)|failed to create client object|connection refused|avahi.*(?:unavailable|not available|not found)|no such file|not found|enoent|failed to connect to daemon/.test(
      text,
    )
  ) {
    return 'avahi-unavailable';
  }
  return 'alias-publish-failed';
}

export function formatAliasError(code, hostname, detail = '') {
  let summary;
  switch (code) {
    case 'alias-collision':
      summary = `The alias ${hostname} is already in use on the local network.`;
      break;
    case 'avahi-unavailable':
      summary = `Avahi is not available, so the alias ${hostname} could not be advertised.`;
      break;
    default:
      summary = `Could not advertise the alias ${hostname}.`;
      break;
  }

  const suffix = ' The IP-based URL is still available.';
  const extra = typeof detail === 'string' ? detail.trim() : String(detail ?? '').trim();
  if (extra.length === 0) {
    return `${summary}${suffix}`;
  }
  return `${summary}${suffix}\n${extra}`;
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function isAvahiSpawnUnavailable(error) {
  if (typeof error?.matches !== 'function') {
    return false;
  }
  try {
    return (
      error.matches(GLib.SpawnError, GLib.SpawnError.NOENT) ||
      error.matches(GLib.SpawnError, GLib.SpawnError.ACCES)
    );
  } catch {
    return false;
  }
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

export function spawnAliasPublisher(
  argv,
  {
    onStdoutLine = () => {},
    onStderrLine = () => {},
    onExit = () => {},
    onStreamError = () => {},
  } = {},
) {
  const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
  const launcher = new Gio.SubprocessLauncher({ flags });
  launcher.setenv('LC_ALL', 'C', true);
  const process = launcher.spawnv(argv);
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
    onStdoutLine,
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
    onStderrLine,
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

  return {
    argv,
    terminate() {
      try {
        process.send_signal(15);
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

function defaultScheduleTimeout(milliseconds, callback) {
  return GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
    callback();
    return GLib.SOURCE_REMOVE;
  });
}

function defaultCancelTimeout(id) {
  GLib.Source.remove(id);
}

function idleState() {
  return {
    status: 'idle',
    active: false,
    alias: null,
    hostname: null,
    address: null,
    error: null,
  };
}

function describeExit(info, stderr) {
  let message = '';
  if (info?.error) {
    message = `avahi-publish-address failed: ${describeError(info.error)}`;
  } else if (info?.signaled) {
    message = `avahi-publish-address was terminated by signal ${info.termSignal ?? 'unknown'}.`;
  } else if (info?.exited && info.exitStatus !== 0) {
    message = `avahi-publish-address exited with status ${info.exitStatus ?? 'unknown'}.`;
  } else {
    message = 'avahi-publish-address exited unexpectedly.';
  }
  const detail = typeof stderr === 'string' ? stderr.trim() : '';
  return detail.length > 0 ? `${message}\n${detail}` : message;
}

export class AliasManager {
  constructor({
    spawn = (argv, handlers) => spawnAliasPublisher(argv, handlers),
    scheduleTimeout = defaultScheduleTimeout,
    cancelTimeout = defaultCancelTimeout,
    stopTimeoutMs = 1000,
    onChanged = () => {},
  } = {}) {
    this._spawn = spawn;
    this._scheduleTimeout = scheduleTimeout;
    this._cancelTimeout = cancelTimeout;
    this._stopTimeoutMs = stopTimeoutMs;
    this._onChanged = onChanged;

    this._state = idleState();
    this._process = null;
    this._currentTarget = null;
    this._generation = 0;
    this._lastAttemptKey = null;
    this._destroyed = false;
  }

  get snapshot() {
    const state = this._state;
    return {
      ...state,
      error: state.error ? { ...state.error } : null,
    };
  }

  get active() {
    return this._state.active;
  }

  update({ running = false, enabled = false, alias = '', address = null } = {}) {
    if (this._destroyed) {
      return this.snapshot;
    }

    const validation = validateAlias(alias);
    let target = null;
    let invalidError = null;

    if (running && enabled) {
      if (!validation.valid) {
        invalidError = {
          code: 'invalid-alias',
          message: `${validation.error} The alias was not advertised.`,
          alias: validation.alias || null,
          hostname: null,
          detail: validation.error,
        };
      } else if (!validation.empty) {
        const normalizedAddress =
          typeof address === 'string' && address.trim().length > 0 ? address.trim() : null;
        if (normalizedAddress) {
          target = {
            alias: validation.alias,
            hostname: validation.hostname,
            address: normalizedAddress,
            key: `${validation.hostname}|${normalizedAddress}`,
          };
        }
      }
    }

    if (invalidError !== null) {
      this._withdraw();
      this._lastAttemptKey = 'invalid';
      this._setState({
        status: 'error',
        active: false,
        alias: null,
        hostname: null,
        address: null,
        error: invalidError,
      });
      return this.snapshot;
    }

    if (target === null) {
      this._withdraw();
      this._lastAttemptKey = null;
      this._setState(idleState());
      return this.snapshot;
    }

    if (
      this._process &&
      this._currentTarget?.key === target.key &&
      this._state.status === 'active'
    ) {
      return this.snapshot;
    }

    if (this._lastAttemptKey === target.key && this._state.status === 'error') {
      return this.snapshot;
    }

    this._withdraw();
    this._lastAttemptKey = target.key;
    this._launch(target);
    return this.snapshot;
  }

  destroy() {
    if (this._destroyed) {
      return;
    }
    this._destroyed = true;
    this._withdraw();
    this._setState(idleState());
  }

  _launch(target) {
    const generation = ++this._generation;
    this._currentTarget = target;

    const entry = {
      handle: null,
      generation,
      target,
      stopping: false,
      exited: false,
      timerId: null,
      stderr: '',
    };

    const failFromDetail = (detail, forcedCode = null) => {
      if (entry.generation !== this._generation || this._process !== entry) {
        return;
      }
      this._fail(entry, detail, forcedCode);
    };

    let handle;
    try {
      handle = this._spawn(targetArgv(target), {
        onStdoutLine: () => {},
        onStderrLine: (line) => {
          if (entry.generation !== this._generation) {
            return;
          }
          entry.stderr = entry.stderr.length > 0 ? `${entry.stderr}\n${line}` : String(line ?? '');
          const classified = classifyAvahiFailure(line);
          if (classified === 'alias-collision' || classified === 'avahi-unavailable') {
            failFromDetail(entry.stderr, classified);
          }
        },
        onExit: (info) => {
          this._cleanupEntry(entry);
          if (entry.generation !== this._generation || entry.stopping || this._process !== entry) {
            return;
          }
          const detail = describeExit(info, entry.stderr);
          failFromDetail(detail);
        },
        onStreamError: (_stream, error) => {
          failFromDetail(`Could not read avahi-publish-address output: ${describeError(error)}`);
        },
      });
    } catch (error) {
      const detail = describeError(error);
      this._setErrorState(
        target,
        detail,
        isAvahiSpawnUnavailable(error) ? 'avahi-unavailable' : classifyAvahiFailure(detail),
      );
      return;
    }

    if (!handle) {
      this._setErrorState(
        target,
        'avahi-publish-address could not be started.',
        'alias-publish-failed',
      );
      return;
    }

    entry.handle = handle;
    this._process = entry;
    this._setState({
      status: 'active',
      active: true,
      alias: target.alias,
      hostname: target.hostname,
      address: target.address,
      error: null,
    });
  }

  _fail(entry, detail, forcedCode = null) {
    const target = entry.target;
    this._process = null;
    this._currentTarget = null;
    this._generation += 1;
    if (!entry.exited) {
      this._stopEntry(entry);
    }
    const code = forcedCode ?? classifyAvahiFailure(detail);
    this._setErrorState(target, detail, code);
  }

  _setErrorState(target, detail, code) {
    const detailText = typeof detail === 'string' ? detail.trim() : String(detail ?? '').trim();
    this._setState({
      status: 'error',
      active: false,
      alias: null,
      hostname: null,
      address: null,
      error: {
        code,
        message: formatAliasError(code, target.hostname, detailText),
        alias: target.alias,
        hostname: target.hostname,
        detail: detailText,
      },
    });
  }

  _withdraw() {
    const entry = this._process;
    this._process = null;
    this._currentTarget = null;
    this._generation += 1;
    if (entry && !entry.exited) {
      this._stopEntry(entry);
    }
  }

  _stopEntry(entry) {
    if (entry.stopping) {
      return;
    }
    entry.stopping = true;
    try {
      entry.handle?.terminate();
    } catch {
      // Ignore termination races with an already-exited publisher.
    }
    entry.timerId = this._scheduleTimeout(this._stopTimeoutMs, () => {
      entry.timerId = null;
      if (!entry.exited) {
        try {
          entry.handle?.forceExit();
        } catch {
          // Ignore forced termination races.
        }
      }
    });
  }

  _cleanupEntry(entry) {
    entry.exited = true;
    if (entry.timerId !== null) {
      this._cancelTimeout(entry.timerId);
      entry.timerId = null;
    }
    try {
      entry.handle?.dispose?.();
    } catch {
      // Ignore disposal races.
    }
  }

  _setState(next) {
    const current = this._state;
    const same =
      current.status === next.status &&
      current.active === next.active &&
      current.alias === next.alias &&
      current.hostname === next.hostname &&
      current.address === next.address &&
      JSON.stringify(current.error) === JSON.stringify(next.error);
    if (same) {
      return;
    }
    this._state = next;
    this._onChanged(this.snapshot);
  }
}

function targetArgv(target) {
  return buildAliasArgs({ hostname: target.hostname, address: target.address });
}

export { AliasManager as AliasPublisher };
