import Gtk from 'gi://Gtk?version=4.0';

export const STOPPED_PLACEHOLDER = 'Start the server to show a QR code.';
export const NO_URL_PLACEHOLDER = 'No network address is available for a QR code.';
export const LOADING_PLACEHOLDER = 'Preparing QR code…';

let cachedNativeModules = null;

export async function loadQrNativeModules() {
  if (cachedNativeModules) {
    return cachedNativeModules;
  }

  try {
    const gi = globalThis.imports?.gi;
    if (!gi) {
      throw new Error('GObject Introspection is unavailable.');
    }
    gi.versions.GnomeQR = '4.0';
    gi.versions.GnomeQRGtk = '4.0';
    cachedNativeModules = {
      GnomeQR: gi.GnomeQR,
      GnomeQRGtk: gi.GnomeQRGtk,
    };
    return cachedNativeModules;
  } catch (error) {
    cachedNativeModules = null;
    throw error;
  }
}

export function generateQrCodeData(GnomeQR, text, requestedSize = 0) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('QR code text must not be empty.');
  }

  const result = GnomeQR.generate_qr_code_sync(
    text,
    requestedSize,
    null,
    null,
    GnomeQR.PixelFormat.G_8,
    GnomeQR.EccLevel.MEDIUM,
    null,
  );

  const bytes = Array.isArray(result) ? result[0] : result;
  const pixelSize = Array.isArray(result) ? result[1] : 0;
  if (!bytes || typeof bytes.get_data !== 'function') {
    throw new Error('QR code generation did not return image data.');
  }
  if (!Number.isInteger(pixelSize) || pixelSize <= 0) {
    throw new Error('QR code generation returned an invalid size.');
  }

  const data = bytes.get_data();
  if (!data || typeof data.length !== 'number' || data.length === 0) {
    throw new Error('QR code generation returned empty image data.');
  }
  if (data.length !== pixelSize * pixelSize) {
    throw new Error('QR code image data does not match its reported size.');
  }

  return { bytes, data, pixelSize };
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function createDefaultQrUi() {
  const container = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    spacing: 8,
    halign: Gtk.Align.CENTER,
  });

  const qrHolder = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    halign: Gtk.Align.CENTER,
    margin_top: 12,
    margin_bottom: 12,
    margin_start: 12,
    margin_end: 12,
    visible: false,
  });

  const placeholderLabel = new Gtk.Label({
    label: STOPPED_PLACEHOLDER,
    xalign: 0.5,
    wrap: true,
    justify: Gtk.Justification.CENTER,
  });
  placeholderLabel.add_css_class('dim-label');

  const errorLabel = new Gtk.Label({
    label: '',
    xalign: 0.5,
    wrap: true,
    justify: Gtk.Justification.CENTER,
    visible: false,
  });
  errorLabel.add_css_class('error');

  container.append(qrHolder);
  container.append(placeholderLabel);
  container.append(errorLabel);

  return { container, qrHolder, placeholderLabel, errorLabel };
}

export class QrDisplay {
  constructor({ size = 220, loadNative = loadQrNativeModules, createUi = createDefaultQrUi } = {}) {
    this._size = size;
    this._loadNative = loadNative;
    this._ui = createUi();
    this._native = null;
    this._qrWidget = null;
    this._desired = { running: false, url: null };
    this._generation = 0;
    this._shownUrl = null;
    this._error = null;
    this._destroyed = false;
    this._showPlaceholder(STOPPED_PLACEHOLDER);
  }

  get widget() {
    return this._ui.container;
  }

  get qrWidget() {
    return this._qrWidget;
  }

  get displayedUrl() {
    return this._shownUrl;
  }

  get error() {
    return this._error;
  }

  update({ running = false, url = null } = {}) {
    if (this._destroyed) {
      return;
    }

    const nextUrl = running && typeof url === 'string' && url.length > 0 ? url : null;
    const nextRunning = Boolean(running);
    if (this._desired.running === nextRunning && this._desired.url === nextUrl) {
      return;
    }

    this._desired = { running: nextRunning, url: nextUrl };

    if (nextUrl === null) {
      this._generation += 1;
      this._hideQr();
      this._error = null;
      this._shownUrl = null;
      this._ui.errorLabel.set_text('');
      this._ui.errorLabel.set_visible(false);
      this._showPlaceholder(nextRunning ? NO_URL_PLACEHOLDER : STOPPED_PLACEHOLDER);
      return;
    }

    if (this._shownUrl === nextUrl && this._qrWidget && !this._error) {
      return;
    }

    this._showUrl(nextUrl);
  }

  destroy() {
    if (this._destroyed) {
      return;
    }
    this._destroyed = true;
    this._generation += 1;
    this._hideQr();
  }

  async _showUrl(url) {
    const generation = ++this._generation;
    this._shownUrl = null;
    this._error = null;
    this._ui.errorLabel.set_text('');
    this._ui.errorLabel.set_visible(false);
    this._ui.qrHolder.set_visible(false);
    this._ui.placeholderLabel.set_text(LOADING_PLACEHOLDER);
    this._ui.placeholderLabel.set_visible(true);

    let native = this._native;
    if (!native) {
      try {
        native = await this._loadNative();
      } catch (error) {
        if (generation !== this._generation || this._destroyed) {
          return;
        }
        this._showError(`QR code support is unavailable: ${describeError(error)}`);
        return;
      }
      if (generation !== this._generation || this._destroyed) {
        return;
      }
      this._native = native;
    }

    if (!this._desired.running || this._desired.url !== url) {
      return;
    }

    try {
      const payload = generateQrCodeData(native.GnomeQR, url, 0);
      if (!payload || payload.pixelSize <= 0) {
        throw new Error('QR code generation returned an empty image.');
      }

      let widget = this._qrWidget;
      if (!widget) {
        const WidgetClass = native.GnomeQRGtk?.Widget;
        if (typeof WidgetClass !== 'function') {
          throw new Error('GnomeQRGtk.Widget is unavailable.');
        }
        widget = new WidgetClass({ text: url, size: this._size });
        if (
          typeof widget.set_ecc_level === 'function' &&
          native.GnomeQR?.EccLevel?.MEDIUM !== undefined
        ) {
          widget.set_ecc_level(native.GnomeQR.EccLevel.MEDIUM);
        }
        if (typeof widget.set_alternative_text === 'function') {
          widget.set_alternative_text(`QR code for ${url}`);
        }
        this._qrWidget = widget;
        this._ui.qrHolder.append(widget);
      } else {
        if (typeof widget.set_alternative_text === 'function') {
          widget.set_alternative_text(`QR code for ${url}`);
        }
        if (typeof widget.set_text === 'function') {
          widget.set_text(url);
        }
      }

      this._shownUrl = url;
      this._error = null;
      this._ui.placeholderLabel.set_text('');
      this._ui.placeholderLabel.set_visible(false);
      this._ui.errorLabel.set_text('');
      this._ui.errorLabel.set_visible(false);
      this._ui.qrHolder.set_visible(true);
    } catch (error) {
      if (generation !== this._generation || this._destroyed) {
        return;
      }
      this._showError(`Could not generate a QR code: ${describeError(error)}`);
    }
  }

  _showError(message) {
    this._shownUrl = null;
    this._error = message;
    this._hideQr();
    this._ui.placeholderLabel.set_text('');
    this._ui.placeholderLabel.set_visible(false);
    this._ui.errorLabel.set_text(message);
    this._ui.errorLabel.set_visible(true);
  }

  _showPlaceholder(text) {
    this._ui.qrHolder.set_visible(false);
    this._ui.placeholderLabel.set_text(text);
    this._ui.placeholderLabel.set_visible(true);
  }

  _hideQr() {
    if (this._qrWidget) {
      try {
        if (typeof this._qrWidget.set_text === 'function') {
          this._qrWidget.set_text(null);
        }
      } catch {
        // The widget may already be disposed.
      }
    }
    this._ui.qrHolder.set_visible(false);
  }
}
