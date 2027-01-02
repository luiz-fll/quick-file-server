import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import { AliasManager, validateAlias } from './alias.js';
import { createFolderPathFallback, resolveFolderHostPath } from './folder-path.js';
import { HelperClient } from './helper-client.js';
import {
  buildAccessUrls,
  enumerateLocalAddresses,
  NetworkWatcher,
  selectPrimaryUrl,
} from './network.js';
import { QrDisplay } from './qr.js';

export function parsePort(text) {
  const value = String(text ?? '').trim();
  if (!/^\d+$/.test(value)) {
    return {
      valid: false,
      error: 'Port must be a whole number from 1 to 65535.',
    };
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    return {
      valid: false,
      error: 'Port must be between 1 and 65535.',
    };
  }
  return { valid: true, port };
}

export function validateSharedFolder(folderPath) {
  if (typeof folderPath !== 'string' || folderPath.length === 0) {
    return { valid: false, error: 'Choose a folder to share before starting the server.' };
  }

  const file = Gio.File.new_for_path(folderPath);
  try {
    const info = file.query_info(
      'standard::type,access::can-read,access::can-execute',
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    if (info.get_file_type() !== Gio.FileType.DIRECTORY) {
      return { valid: false, error: `The selected path is not a folder: ${folderPath}` };
    }
    if (
      !info.get_attribute_boolean('access::can-read') ||
      !info.get_attribute_boolean('access::can-execute')
    ) {
      return { valid: false, error: `The selected folder is not readable: ${folderPath}` };
    }
  } catch {
    return {
      valid: false,
      error: `The selected folder does not exist or is not readable: ${folderPath}`,
    };
  }

  return { valid: true };
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function isDialogDismissedError(error) {
  return (
    error instanceof GLib.Error &&
    (error.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
      error.matches(Gtk.DialogError, Gtk.DialogError.CANCELLED))
  );
}

const RESOLVING_FOLDER_PATH_TEXT = 'Resolving folder path…';

function makeSectionHeading(text) {
  const label = new Gtk.Label({ label: text, xalign: 0 });
  label.add_css_class('heading');
  return label;
}

export class QuickFileServerWindow {
  constructor({
    application,
    helperPath,
    webDir,
    helperClient = null,
    networkWatcher = null,
    aliasManager = null,
    qrDisplay = null,
    resolveFolderPath = resolveFolderHostPath,
  } = {}) {
    this._state = 'idle';
    this._folderPath = null;
    this._folderDisplayPath = null;
    this._folderHostPath = null;
    this._folderTooltipText = null;
    this._folderPathRequest = 0;
    this._resolveFolderPath = resolveFolderPath;
    this._runningPort = null;
    this._addresses = [];
    this._lastErrorCode = null;
    this._urlLabels = [];
    this._primaryUrl = null;
    this._aliasSnapshot = {
      status: 'idle',
      active: false,
      alias: null,
      hostname: null,
      address: null,
      error: null,
    };
    this._aliasDebounceId = 0;
    this._shutDown = false;

    this.window = new Adw.ApplicationWindow({
      application,
      title: 'Quick File Server',
    });
    this.window.set_default_size(560, 720);
    this.window.connect('close-request', () => {
      this.shutdown();
      return false;
    });

    this._aliasManager =
      aliasManager ??
      new AliasManager({
        onChanged: (snapshot) => this._onAliasChanged(snapshot),
      });
    this._aliasSnapshot = this._aliasManager.snapshot ?? this._aliasSnapshot;
    this._qrDisplay = qrDisplay ?? new QrDisplay();

    this._buildUi();

    this._helperClient =
      helperClient ??
      new HelperClient({
        helperPath,
        webDir,
        onReady: (port) => this._onHelperReady(port),
        onError: (error) => this._onHelperError(error),
        onStopped: () => this._onHelperStopped(),
      });

    this._networkWatcher =
      networkWatcher ??
      new NetworkWatcher({
        onChanged: (addresses) => this._onAddressesChanged(addresses),
        enumerate: () => this._enumerateAddresses(),
      });

    this._applyState('idle', { status: 'Stopped' });
  }

  get state() {
    return this._state;
  }

  get primaryUrl() {
    return this._primaryUrl;
  }

  get aliasConfiguration() {
    return {
      enabled: this._aliasSwitch.get_active(),
      alias: this._aliasEntry.get_text().trim(),
    };
  }

  present() {
    this.window.present();
  }

  shutdown() {
    if (this._shutDown) {
      return;
    }
    this._shutDown = true;
    this._folderPathRequest += 1;
    this._clearAliasDebounce();
    this._networkWatcher.stop();
    this._aliasManager.destroy();
    this._qrDisplay.destroy();
    this._helperClient.destroy();
  }

  _buildUi() {
    const toolbarView = new Adw.ToolbarView();
    toolbarView.add_top_bar(new Adw.HeaderBar());

    const scrolled = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
    });
    scrolled.set_vexpand(true);

    const clamp = new Adw.Clamp({
      maximum_size: 560,
      tightening_threshold: 420,
    });

    const content = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 18,
    });
    content.set_margin_top(24);
    content.set_margin_bottom(24);
    content.set_margin_start(18);
    content.set_margin_end(18);

    content.append(this._buildFolderSection());
    content.append(this._buildSettingsSection());
    content.append(this._buildActionSection());
    content.append(this._buildUrlsSection());

    const securityNote = new Gtk.Label({
      label:
        'While running, anyone on your local network can browse and upload files in the shared folder.',
      xalign: 0,
      wrap: true,
    });
    securityNote.add_css_class('dim-label');
    content.append(securityNote);

    clamp.set_child(content);
    scrolled.set_child(clamp);
    toolbarView.set_content(scrolled);
    this.window.set_content(toolbarView);
  }

  _buildFolderSection() {
    const section = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 8,
    });
    section.append(makeSectionHeading('Shared Folder'));

    const row = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 12,
    });

    this._folderPathLabel = new Gtk.Label({
      label: 'No folder selected',
      xalign: 0,
      hexpand: true,
      wrap: true,
    });
    this._folderPathLabel.add_css_class('dim-label');

    this._folderButton = new Gtk.Button({ label: 'Choose Folder…' });
    this._folderButton.connect('clicked', () => this._chooseFolder());

    row.append(this._folderPathLabel);
    row.append(this._folderButton);
    section.append(row);
    return section;
  }

  _buildSettingsSection() {
    const section = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
    });
    section.append(makeSectionHeading('Server Settings'));

    const portRow = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 12,
    });
    const portLabel = new Gtk.Label({
      label: 'Port',
      xalign: 0,
      hexpand: true,
    });
    this._portEntry = new Gtk.Entry({
      text: '8080',
      width_chars: 8,
    });
    this._portEntry.set_input_purpose(Gtk.InputPurpose.DIGITS);
    this._portEntry.set_tooltip_text('TCP port from 1 to 65535');
    this._portEntry.connect('activate', () => this._onActionClicked());
    portLabel.set_mnemonic_widget(this._portEntry);
    portRow.append(portLabel);
    portRow.append(this._portEntry);
    section.append(portRow);

    const aliasToggleRow = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 12,
    });
    const aliasLabel = new Gtk.Label({
      label: 'Advertise .local alias',
      xalign: 0,
      hexpand: true,
    });
    this._aliasSwitch = new Gtk.Switch({
      active: false,
      valign: Gtk.Align.CENTER,
    });
    aliasLabel.set_mnemonic_widget(this._aliasSwitch);
    this._aliasSwitch.connect('notify::active', () => {
      this._updateAliasEntrySensitivity();
      this._onAliasConfigChanged();
    });
    aliasToggleRow.append(aliasLabel);
    aliasToggleRow.append(this._aliasSwitch);
    section.append(aliasToggleRow);

    const aliasEntryRow = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 8,
    });
    this._aliasEntry = new Gtk.Entry({
      placeholder_text: 'quickfiles',
      hexpand: true,
      sensitive: false,
    });
    this._aliasEntry.set_tooltip_text('Alias hostname without the .local suffix');
    this._aliasEntry.connect('changed', () => this._onAliasTextChanged());
    this._aliasEntry.connect('activate', () => this._flushAliasUpdate());
    const aliasSuffix = new Gtk.Label({ label: '.local' });
    aliasSuffix.add_css_class('dim-label');
    aliasEntryRow.append(this._aliasEntry);
    aliasEntryRow.append(aliasSuffix);
    section.append(aliasEntryRow);

    this._aliasFeedbackLabel = new Gtk.Label({
      label: '',
      xalign: 0,
      wrap: true,
      visible: false,
    });
    this._aliasFeedbackLabel.add_css_class('error');
    section.append(this._aliasFeedbackLabel);

    return section;
  }

  _buildActionSection() {
    const section = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 10,
    });

    this._actionButton = new Gtk.Button({ label: 'Start Server' });
    this._actionButton.add_css_class('suggested-action');
    this._actionButton.set_hexpand(true);
    this._actionButton.connect('clicked', () => this._onActionClicked());
    section.append(this._actionButton);

    this._statusLabel = new Gtk.Label({
      label: 'Stopped',
      xalign: 0,
      wrap: true,
    });
    section.append(this._statusLabel);

    this._errorLabel = new Gtk.Label({
      xalign: 0,
      wrap: true,
      visible: false,
    });
    this._errorLabel.add_css_class('error');
    section.append(this._errorLabel);

    return section;
  }

  _buildUrlsSection() {
    const section = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 8,
    });

    this._urlsHeading = makeSectionHeading('Access URLs');
    this._urlsHeading.set_visible(false);
    section.append(this._urlsHeading);

    this._urlsBox = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      visible: false,
    });
    section.append(this._urlsBox);

    this._noAddressLabel = new Gtk.Label({
      label: 'No local network address is available.',
      xalign: 0,
      wrap: true,
      visible: false,
    });
    this._noAddressLabel.add_css_class('dim-label');
    section.append(this._noAddressLabel);

    section.append(this._qrDisplay.widget);

    return section;
  }

  _chooseFolder() {
    const dialog = new Gtk.FileDialog({
      title: 'Choose Folder to Share',
      modal: true,
    });
    if (this._folderPath) {
      try {
        dialog.set_initial_folder(Gio.File.new_for_path(this._folderPath));
      } catch {
        // Keep the chooser without an initial folder.
      }
    }

    dialog.select_folder(this.window, null, (source, result) => {
      let file;
      try {
        file = source.select_folder_finish(result);
      } catch (error) {
        if (isDialogDismissedError(error)) {
          return;
        }
        this._setError('folder-dialog-failed', `Could not choose folder: ${describeError(error)}`);
        return;
      }

      if (!file) {
        return;
      }
      const path = file.get_path();
      if (!path) {
        this._setError(
          'invalid-folder',
          'The selected folder does not have a local filesystem path.',
        );
        return;
      }

      this._selectFolderPath(path);
      if (this._state === 'error') {
        this._applyState('idle', { status: 'Stopped' });
      }
    });
  }

  _selectFolderPath(path) {
    this._folderPath = path;
    this._folderHostPath = null;
    this._folderDisplayPath = RESOLVING_FOLDER_PATH_TEXT;
    this._folderTooltipText = RESOLVING_FOLDER_PATH_TEXT;
    this._folderPathRequest = (this._folderPathRequest ?? 0) + 1;
    const request = this._folderPathRequest;
    this._renderFolderPathLabel();

    let resolution;
    try {
      resolution = this._resolveFolderPath(path);
    } catch (error) {
      resolution = Promise.reject(error);
    }
    Promise.resolve(resolution)
      .then((result) => {
        if (!this._isCurrentFolderRequest(request, path)) {
          return;
        }
        this._applyFolderResolution(result);
      })
      .catch((error) => {
        if (!this._isCurrentFolderRequest(request, path)) {
          return;
        }
        this._applyFolderResolution(createFolderPathFallback(path, error));
      });
  }

  _isCurrentFolderRequest(request, path) {
    return (
      this._shutDown !== true && request === this._folderPathRequest && this._folderPath === path
    );
  }

  _applyFolderResolution(resolution) {
    let next = resolution;
    if (
      !next ||
      typeof next !== 'object' ||
      typeof next.displayPath !== 'string' ||
      next.displayPath.length === 0
    ) {
      next = createFolderPathFallback(this._folderPath);
    }
    const previousHostPath = this._folderHostPath;
    this._folderHostPath =
      typeof next.hostPath === 'string' && next.hostPath.length > 0 ? next.hostPath : null;
    this._folderDisplayPath = next.displayPath;
    this._folderTooltipText =
      typeof next.tooltip === 'string' && next.tooltip.length > 0 ? next.tooltip : next.displayPath;
    this._renderFolderPathLabel();

    if (
      this._folderHostPath !== null &&
      this._folderHostPath !== previousHostPath &&
      this._state === 'running' &&
      this._helperClient &&
      typeof this._helperClient.configure === 'function'
    ) {
      this._helperClient.configure({ displayRoot: this._folderHostPath }).catch(() => {
        // Ignore configure failures; the helper may have stopped or the request may have been
        // superseded. The host path will be included in the next server start.
      });
    }
  }

  _renderFolderPathLabel() {
    if (!this._folderPathLabel) {
      return;
    }
    const text = this._folderDisplayPath ?? this._folderPath ?? '';
    this._folderPathLabel.set_text(text);
    if (text.length > 0) {
      this._folderPathLabel.remove_css_class('dim-label');
    } else {
      this._folderPathLabel.add_css_class('dim-label');
    }
    const fallbackTooltip = text.length > 0 ? text : null;
    this._folderPathLabel.set_tooltip_text(this._folderTooltipText ?? fallbackTooltip);
  }

  _onActionClicked() {
    if (this._state === 'running') {
      this._stopServer();
      return;
    }
    if (this._state === 'idle' || this._state === 'error') {
      this._startServer();
    }
  }

  _startServer() {
    const folderResult = validateSharedFolder(this._folderPath);
    if (!folderResult.valid) {
      this._setError('invalid-folder', folderResult.error);
      return;
    }

    const portResult = parsePort(this._portEntry.get_text());
    if (!portResult.valid) {
      this._setError('invalid-port', portResult.error);
      return;
    }

    this._runningPort = null;
    this._addresses = [];
    this._applyState('starting', { status: 'Starting server…' });

    const started = this._helperClient.start({
      rootDir: this._folderPath,
      port: portResult.port,
      displayRoot: this._folderHostPath,
    });
    if (!started && this._state === 'starting') {
      this._setError('helper-start-failed', 'Could not start the helper process.');
    }
  }

  _stopServer() {
    if (this._state !== 'running' && this._state !== 'starting') {
      return;
    }
    this._networkWatcher.stop();
    this._applyState('stopping', { status: 'Stopping server…' });
    this._helperClient.stop();
  }

  _enumerateAddresses() {
    return enumerateLocalAddresses({
      listAddresses: () => {
        if (!this._helperClient || typeof this._helperClient.listAddresses !== 'function') {
          throw new Error('Helper address discovery is unavailable.');
        }
        return this._helperClient.listAddresses();
      },
    });
  }

  _onHelperReady(port) {
    if (this._state !== 'starting') {
      return;
    }
    this._runningPort = port;
    this._addresses = [];
    this._networkWatcher.start();
    this._applyState('running', { status: `Server running on port ${port}` });
  }

  _onHelperError(error) {
    this._networkWatcher.stop();
    this._runningPort = null;
    this._addresses = [];
    const code = error?.code ?? 'helper-error';
    const message = error?.message ?? 'The helper process reported an error.';
    this._setError(code, message);
  }

  _onHelperStopped() {
    this._networkWatcher.stop();
    this._runningPort = null;
    this._addresses = [];
    this._applyState('idle', { status: 'Stopped' });
  }

  _onAddressesChanged(addresses) {
    this._addresses = Array.isArray(addresses) ? addresses : [];
    if (this._state === 'running') {
      this._updateAliasAdvertisement();
      this._renderUrls();
    }
  }

  _onAliasChanged(snapshot) {
    this._aliasSnapshot = snapshot ?? {
      status: 'idle',
      active: false,
      alias: null,
      hostname: null,
      address: null,
      error: null,
    };
    this._renderAliasFeedback();
    if (this._state === 'running') {
      this._renderUrls();
    }
  }

  _onAliasConfigChanged() {
    this._clearAliasDebounce();
    this._renderAliasFeedback();
    if (this._state === 'running') {
      this._updateAliasAdvertisement();
      this._renderUrls();
    }
  }

  _onAliasTextChanged() {
    this._renderAliasFeedback();
    if (this._state !== 'running') {
      return;
    }
    this._clearAliasDebounce();
    this._aliasDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
      this._aliasDebounceId = 0;
      this._flushAliasUpdate();
      return GLib.SOURCE_REMOVE;
    });
  }

  _flushAliasUpdate() {
    this._clearAliasDebounce();
    this._renderAliasFeedback();
    if (this._state === 'running') {
      this._updateAliasAdvertisement();
      this._renderUrls();
    }
  }

  _clearAliasDebounce() {
    if (this._aliasDebounceId !== 0) {
      GLib.Source.remove(this._aliasDebounceId);
      this._aliasDebounceId = 0;
    }
  }

  _renderAliasFeedback() {
    if (!this._aliasFeedbackLabel) {
      return;
    }
    let message = '';
    const configuration = this.aliasConfiguration;
    if (configuration.enabled) {
      const validation = validateAlias(configuration.alias);
      if (!validation.valid) {
        message = validation.error ?? '';
      } else if (
        this._state === 'running' &&
        this._aliasSnapshot?.error &&
        this._aliasSnapshot.error.code !== 'invalid-alias'
      ) {
        message = this._aliasSnapshot.error.message ?? '';
      }
    }

    this._aliasFeedbackLabel.set_text(message);
    this._aliasFeedbackLabel.set_visible(message.length > 0);
  }

  _updateAliasAdvertisement() {
    if (!this._aliasManager || typeof this._aliasManager.update !== 'function') {
      return;
    }
    const configuration = this.aliasConfiguration;
    const primaryEntry =
      this._addresses.length > 0 &&
      typeof this._addresses[0]?.address === 'string' &&
      this._addresses[0].address.trim().length > 0
        ? this._addresses[0]
        : null;
    const primaryAddress = primaryEntry ? primaryEntry.address.trim() : null;
    const interfaceName =
      primaryEntry &&
      typeof primaryEntry.interfaceName === 'string' &&
      primaryEntry.interfaceName.trim().length > 0
        ? primaryEntry.interfaceName.trim()
        : null;
    const snapshot = this._aliasManager.update({
      running: this._state === 'running',
      enabled: configuration.enabled,
      alias: configuration.alias,
      address: primaryAddress,
      interfaceName,
    });
    if (snapshot) {
      this._aliasSnapshot = snapshot;
    }
  }

  _setError(code, message) {
    this._lastErrorCode = code;
    this._applyState('error', {
      status: 'Server is not running.',
      error: message,
    });
  }

  _applyState(state, { status = '', error = null } = {}) {
    this._state = state;

    this._statusLabel.set_text(status);
    if (error !== null) {
      this._errorLabel.set_text(error);
      this._errorLabel.set_visible(true);
    } else {
      this._errorLabel.set_text('');
      this._errorLabel.set_visible(false);
    }

    const running = state === 'running';
    const busy = state === 'starting' || state === 'stopping';

    this._actionButton.set_sensitive(!busy);
    if (state === 'running') {
      this._actionButton.set_label('Stop Server');
    } else if (state === 'starting') {
      this._actionButton.set_label('Starting…');
    } else if (state === 'stopping') {
      this._actionButton.set_label('Stopping…');
    } else {
      this._actionButton.set_label('Start Server');
    }

    this._folderButton.set_sensitive(!running && !busy);
    this._portEntry.set_sensitive(!running && !busy);
    this._aliasSwitch.set_sensitive(!busy);
    this._updateAliasEntrySensitivity();

    this._urlsHeading.set_visible(running);
    this._updateAliasAdvertisement();
    this._renderAliasFeedback();
    this._renderUrls();
  }

  _updateAliasEntrySensitivity() {
    const busy = this._state === 'starting' || this._state === 'stopping';
    this._aliasEntry.set_sensitive(!busy && this._aliasSwitch.get_active());
  }

  _renderUrls() {
    for (const label of this._urlLabels) {
      this._urlsBox.remove(label);
    }
    this._urlLabels = [];

    const running = this._state === 'running' && this._runningPort !== null;
    this._urlsHeading.set_visible(running);
    this._urlsBox.set_visible(running);
    if (!running) {
      this._noAddressLabel.set_visible(false);
      this._primaryUrl = null;
      this._qrDisplay.update({ running: false, url: null });
      return;
    }

    const aliasActive =
      this._aliasSnapshot?.active === true &&
      typeof this._aliasSnapshot.hostname === 'string' &&
      this._aliasSnapshot.hostname.length > 0;
    const aliasHostname = aliasActive ? this._aliasSnapshot.hostname : null;
    const primaryUrl = selectPrimaryUrl({
      addresses: this._addresses,
      port: this._runningPort,
      aliasHostname,
      aliasActive,
    });
    this._primaryUrl = primaryUrl;

    const urls = buildAccessUrls({
      addresses: this._addresses,
      port: this._runningPort,
      aliasHostname,
      aliasActive,
    });

    this._noAddressLabel.set_visible(urls.length === 0);

    for (let index = 0; index < urls.length; index += 1) {
      const label = new Gtk.Label({
        label: urls[index],
        xalign: 0,
        wrap: true,
        selectable: true,
      });
      if (index === 0) {
        label.add_css_class('title-4');
      } else {
        label.add_css_class('body');
      }
      this._urlsBox.append(label);
      this._urlLabels.push(label);
    }

    this._qrDisplay.update({ running: true, url: primaryUrl });
  }
}
