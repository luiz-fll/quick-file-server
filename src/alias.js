import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { inferAddressFamily } from './network.js';

export const AVAHI_BUS_NAME = 'org.freedesktop.Avahi';
export const AVAHI_SERVER_PATH = '/';
export const AVAHI_SERVER_INTERFACE = 'org.freedesktop.Avahi.Server';
export const AVAHI_ENTRY_GROUP_INTERFACE = 'org.freedesktop.Avahi.EntryGroup';

export const AVAHI_IF_UNSPEC = -1;
export const AVAHI_PROTO_UNSPEC = -1;
export const AVAHI_PROTO_INET = 0;
export const AVAHI_PROTO_INET6 = 1;
// AVAHI_PUBLISH_NO_REVERSE: publish the address without a reverse PTR record so
// an existing host .local reverse record does not cause a name collision.
export const AVAHI_PUBLISH_NO_REVERSE = 16;

export const AVAHI_ENTRY_GROUP_STATE = Object.freeze({
  UNCOMMITTED: 0,
  REGISTERING: 1,
  ESTABLISHED: 2,
  COLLISION: 3,
  FAILURE: 4,
});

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

export function protocolForAddress(address) {
  const family = inferAddressFamily(String(address ?? '').trim());
  if (family === 'IPv4') {
    return AVAHI_PROTO_INET;
  }
  if (family === 'IPv6') {
    return AVAHI_PROTO_INET6;
  }
  return null;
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
    /daemon (?:is )?not running|daemon connection failed|failed to (?:create|connect|contact).*(?:client|daemon|avahi)|failed to create client object|connection refused|avahi.*(?:unavailable|not available|not found)|no such file|not found|enoent|failed to connect to daemon|service ?unknown|name ?has ?no ?owner|service ?not ?found|not provided by any|unknown service|no such name|access ?denied|accessdenied|not authorized|not permitted|permission denied|authentication failed|auth failed|no server|disconnected/.test(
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
  if (error instanceof Error && typeof error.message === 'string' && error.message.length > 0) {
    return error.message;
  }
  return String(error ?? '');
}

function normalizeDetail(detail) {
  return typeof detail === 'string' ? detail.trim() : String(detail ?? '').trim();
}

function isCancelled(cancellable) {
  try {
    return cancellable?.is_cancelled?.() === true;
  } catch {
    return false;
  }
}

function cancelCancellable(cancellable) {
  try {
    cancellable?.cancel?.();
  } catch {
    // Ignore cancellation races with already-finished operations.
  }
}

export function classifyAvahiError(error) {
  if (error && typeof error.matches === 'function') {
    try {
      if (
        error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ||
        error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER) ||
        error.matches(Gio.DBusError, Gio.DBusError.NO_SERVER) ||
        error.matches(Gio.DBusError, Gio.DBusError.ACCESS_DENIED) ||
        error.matches(Gio.DBusError, Gio.DBusError.AUTH_FAILED) ||
        error.matches(Gio.DBusError, Gio.DBusError.DISCONNECTED) ||
        error.matches(Gio.DBusError, Gio.DBusError.TIMEOUT) ||
        error.matches(Gio.DBusError, Gio.DBusError.TIMED_OUT)
      ) {
        return 'avahi-unavailable';
      }
    } catch {
      // Fall back to textual classification below.
    }
  }
  return classifyAvahiFailure(describeError(error));
}

export class AvahiDbusClient {
  constructor({ connection = Gio.DBus.system } = {}) {
    this._connection = connection;
  }

  _call({
    objectPath,
    interfaceName,
    methodName,
    parameters = null,
    replyType = null,
    cancellable = null,
    timeoutMs = -1,
  }) {
    return new Promise((resolve, reject) => {
      try {
        this._connection.call(
          AVAHI_BUS_NAME,
          objectPath,
          interfaceName,
          methodName,
          parameters,
          replyType,
          Gio.DBusCallFlags.NONE,
          timeoutMs,
          cancellable,
          (connection, result) => {
            try {
              resolve(connection.call_finish(result));
            } catch (error) {
              reject(error);
            }
          },
        );
      } catch (error) {
        reject(error);
      }
    });
  }

  async entryGroupNew({ cancellable = null } = {}) {
    const reply = await this._call({
      objectPath: AVAHI_SERVER_PATH,
      interfaceName: AVAHI_SERVER_INTERFACE,
      methodName: 'EntryGroupNew',
      replyType: new GLib.VariantType('(o)'),
      cancellable,
    });
    const [entryGroupPath] = reply ? reply.deepUnpack() : [];
    if (typeof entryGroupPath !== 'string' || entryGroupPath.length === 0) {
      throw new Error('Avahi did not return a valid EntryGroup object path.');
    }
    return entryGroupPath;
  }

  async getNetworkInterfaceIndexByName(interfaceName, { cancellable = null } = {}) {
    const name = typeof interfaceName === 'string' ? interfaceName.trim() : '';
    if (name.length === 0) {
      return AVAHI_IF_UNSPEC;
    }
    const reply = await this._call({
      objectPath: AVAHI_SERVER_PATH,
      interfaceName: AVAHI_SERVER_INTERFACE,
      methodName: 'GetNetworkInterfaceIndexByName',
      parameters: new GLib.Variant('(s)', [name]),
      replyType: new GLib.VariantType('(i)'),
      cancellable,
    });
    const [index] = reply ? reply.deepUnpack() : [];
    return Number.isInteger(index) ? index : AVAHI_IF_UNSPEC;
  }

  subscribeStateChanged(objectPath, callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('A callback is required to subscribe to Avahi entry group state.');
    }
    return this._connection.signal_subscribe(
      AVAHI_BUS_NAME,
      AVAHI_ENTRY_GROUP_INTERFACE,
      'StateChanged',
      objectPath,
      null,
      Gio.DBusSignalFlags.NONE,
      (_connection, _senderName, _objectPath, _interfaceName, _signalName, parameters) => {
        let state;
        let error = '';
        try {
          const unpacked = parameters.deepUnpack();
          state = Number(unpacked[0]);
          error = typeof unpacked[1] === 'string' ? unpacked[1] : '';
        } catch {
          return;
        }
        callback(state, error);
      },
    );
  }

  unsubscribeStateChanged(subscriptionId) {
    if (subscriptionId === null || subscriptionId === undefined) {
      return;
    }
    try {
      this._connection.signal_unsubscribe(subscriptionId);
    } catch {
      // Ignore unsubscribe races.
    }
  }

  async addAddress(
    entryGroupPath,
    {
      interfaceIndex = AVAHI_IF_UNSPEC,
      protocol = AVAHI_PROTO_UNSPEC,
      flags = AVAHI_PUBLISH_NO_REVERSE,
      hostname,
      address,
    },
    { cancellable = null } = {},
  ) {
    const host = normalizeDetail(hostname);
    const target = normalizeDetail(address);
    if (host.length === 0) {
      throw new RangeError('An alias hostname is required to advertise an alias.');
    }
    if (target.length === 0) {
      throw new RangeError('A network address is required to advertise an alias.');
    }
    await this._call({
      objectPath: entryGroupPath,
      interfaceName: AVAHI_ENTRY_GROUP_INTERFACE,
      methodName: 'AddAddress',
      parameters: new GLib.Variant('(iiuss)', [interfaceIndex, protocol, flags, host, target]),
      cancellable,
    });
  }

  async commit(entryGroupPath, { cancellable = null } = {}) {
    await this._call({
      objectPath: entryGroupPath,
      interfaceName: AVAHI_ENTRY_GROUP_INTERFACE,
      methodName: 'Commit',
      cancellable,
    });
  }

  async reset(entryGroupPath, { cancellable = null } = {}) {
    await this._call({
      objectPath: entryGroupPath,
      interfaceName: AVAHI_ENTRY_GROUP_INTERFACE,
      methodName: 'Reset',
      cancellable,
    });
  }

  async free(entryGroupPath, { cancellable = null } = {}) {
    await this._call({
      objectPath: entryGroupPath,
      interfaceName: AVAHI_ENTRY_GROUP_INTERFACE,
      methodName: 'Free',
      cancellable,
    });
  }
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

export class AliasManager {
  constructor({
    client = null,
    avahiClient = null,
    createCancellable = () => new Gio.Cancellable(),
    onChanged = () => {},
  } = {}) {
    this._client = client ?? avahiClient ?? new AvahiDbusClient();
    this._createCancellable = createCancellable;
    this._onChanged = onChanged;

    this._state = idleState();
    this._currentEntry = null;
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

  update({
    running = false,
    enabled = false,
    alias = '',
    address = null,
    interfaceName = null,
  } = {}) {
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
          const normalizedInterface =
            typeof interfaceName === 'string' && interfaceName.trim().length > 0
              ? interfaceName.trim()
              : '';
          target = {
            alias: validation.alias,
            hostname: validation.hostname,
            address: normalizedAddress,
            interfaceName: normalizedInterface,
            key: `${validation.hostname}|${normalizedAddress}|${normalizedInterface}`,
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

    if (this._currentTarget?.key === target.key && !this._currentEntry?.stopping) {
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
    const entry = {
      generation: 0,
      target,
      client: this._client,
      cancellable: this._createCancellable(),
      stopping: false,
      groupPath: null,
      subscriptionId: null,
      disposeStarted: false,
    };
    const generation = ++this._generation;
    entry.generation = generation;
    this._currentTarget = target;
    this._currentEntry = entry;
    this._setState(idleState());
    void this._publishEntry(entry);
  }

  _isCurrentEntry(entry) {
    return (
      !this._destroyed &&
      this._currentEntry === entry &&
      entry.generation === this._generation &&
      !entry.stopping
    );
  }

  async _publishEntry(entry) {
    const { client, target, cancellable } = entry;
    try {
      const protocol = protocolForAddress(target.address);
      if (protocol === null) {
        this._fail(entry, `Unsupported network address: ${target.address}`);
        return;
      }

      const entryGroupPath = await client.entryGroupNew({ cancellable });
      if (typeof entryGroupPath !== 'string' || entryGroupPath.length === 0) {
        throw new Error('Avahi did not return an EntryGroup object path.');
      }
      entry.groupPath = entryGroupPath;
      if (!this._isCurrentEntry(entry)) {
        this._disposeEntryGroup(entry);
        return;
      }

      entry.subscriptionId = client.subscribeStateChanged(entryGroupPath, (state, error) => {
        this._handleEntryGroupState(entry, state, error);
      });

      let interfaceIndex = AVAHI_IF_UNSPEC;
      if (target.interfaceName.length > 0) {
        try {
          const resolved = await client.getNetworkInterfaceIndexByName(target.interfaceName, {
            cancellable,
          });
          if (Number.isInteger(resolved) && resolved >= 0) {
            interfaceIndex = resolved;
          }
        } catch {
          if (!this._isCurrentEntry(entry) || isCancelled(cancellable)) {
            return;
          }
          interfaceIndex = AVAHI_IF_UNSPEC;
        }
      }
      if (!this._isCurrentEntry(entry)) {
        return;
      }

      await client.addAddress(
        entryGroupPath,
        {
          interfaceIndex,
          protocol,
          flags: AVAHI_PUBLISH_NO_REVERSE,
          hostname: target.hostname,
          address: target.address,
        },
        { cancellable },
      );
      if (!this._isCurrentEntry(entry)) {
        return;
      }

      await client.commit(entryGroupPath, { cancellable });
    } catch (error) {
      if (!this._isCurrentEntry(entry) || isCancelled(cancellable)) {
        return;
      }
      const detail = describeError(error);
      this._fail(entry, detail, classifyAvahiError(error));
    }
  }

  _handleEntryGroupState(entry, state, error) {
    if (!this._isCurrentEntry(entry)) {
      return;
    }
    const numericState = Number(state);
    if (numericState === AVAHI_ENTRY_GROUP_STATE.ESTABLISHED) {
      this._setState({
        status: 'active',
        active: true,
        alias: entry.target.alias,
        hostname: entry.target.hostname,
        address: entry.target.address,
        error: null,
      });
      return;
    }
    if (numericState === AVAHI_ENTRY_GROUP_STATE.COLLISION) {
      const detail = normalizeDetail(error) || 'Local name collision.';
      this._fail(entry, detail, 'alias-collision');
      return;
    }
    if (numericState === AVAHI_ENTRY_GROUP_STATE.FAILURE) {
      const detail = normalizeDetail(error) || 'Avahi failed to publish the alias.';
      this._fail(entry, detail, classifyAvahiFailure(detail));
    }
  }

  _fail(entry, detail, forcedCode = null) {
    if (!this._isCurrentEntry(entry)) {
      return;
    }
    const target = entry.target;
    this._currentEntry = null;
    this._currentTarget = null;
    this._generation += 1;
    this._withdrawEntry(entry);
    const code = forcedCode ?? classifyAvahiFailure(detail);
    this._setErrorState(target, detail, code);
  }

  _setErrorState(target, detail, code) {
    const detailText = normalizeDetail(detail);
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
    const entry = this._currentEntry;
    this._currentEntry = null;
    this._currentTarget = null;
    this._generation += 1;
    if (entry) {
      this._withdrawEntry(entry);
    }
  }

  _withdrawEntry(entry) {
    if (entry.stopping) {
      return;
    }
    entry.stopping = true;
    cancelCancellable(entry.cancellable);
    if (entry.subscriptionId !== null && entry.client) {
      try {
        entry.client.unsubscribeStateChanged(entry.subscriptionId);
      } catch {
        // Ignore unsubscribe races.
      }
      entry.subscriptionId = null;
    }
    this._disposeEntryGroup(entry);
  }

  _disposeEntryGroup(entry) {
    if (entry.disposeStarted || !entry.groupPath || !entry.client) {
      return;
    }
    entry.disposeStarted = true;
    const entryGroupPath = entry.groupPath;
    entry.groupPath = null;
    const cancellable = this._createCancellable();
    void (async () => {
      try {
        await entry.client.reset(entryGroupPath, { cancellable });
      } catch {
        // Ignore reset failures while withdrawing an advertisement.
      }
      try {
        await entry.client.free(entryGroupPath, { cancellable });
      } catch {
        // Ignore free failures while withdrawing an advertisement.
      }
    })();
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

export { AliasManager as AliasPublisher };
