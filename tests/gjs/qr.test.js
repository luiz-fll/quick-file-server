import {
  generateQrCodeData,
  loadQrNativeModules,
  NO_URL_PLACEHOLDER,
  QrDisplay,
  STOPPED_PLACEHOLDER,
} from '../../src/qr.js';
import { assert, assertEqual, test } from './harness.js';

function flushMicrotasks() {
  return new Promise((resolve) => {
    let remaining = 6;
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) {
        resolve();
      } else {
        Promise.resolve().then(step);
      }
    };
    Promise.resolve().then(step);
  });
}

function createFakeUi() {
  const makeLabel = () => ({
    text: '',
    visible: true,
    set_text(text) {
      this.text = text;
    },
    set_visible(visible) {
      this.visible = visible;
    },
  });
  const qrHolder = {
    visible: false,
    children: [],
    append(child) {
      this.children.push(child);
    },
    set_visible(visible) {
      this.visible = visible;
    },
  };
  return {
    container: {},
    qrHolder,
    placeholderLabel: makeLabel(),
    errorLabel: makeLabel(),
  };
}

function createFakeNative({ throwOnGenerate = false } = {}) {
  const calls = [];
  let shouldThrow = throwOnGenerate;
  const widgetInstances = [];

  const GnomeQR = {
    PixelFormat: { G_8: 1 },
    EccLevel: { MEDIUM: 1 },
    generate_qr_code_sync(text, requestedSize) {
      calls.push({ text, requestedSize });
      if (shouldThrow) {
        throw new Error('QR encoding failed');
      }
      const size = 21;
      const data = new Uint8Array(size * size);
      data.fill(255);
      return [{ get_data: () => data }, size];
    },
  };

  class FakeWidget {
    constructor(properties) {
      this.properties = { ...properties };
      this.text = properties.text ?? null;
      this.size = properties.size ?? 0;
      this.eccLevel = null;
      this.alternativeText = null;
      this.textHistory = [];
      widgetInstances.push(this);
    }

    set_text(text) {
      this.text = text;
      this.textHistory.push(text);
    }

    set_ecc_level(level) {
      this.eccLevel = level;
    }

    set_alternative_text(text) {
      this.alternativeText = text;
    }
  }

  return {
    modules: {
      GnomeQR,
      GnomeQRGtk: { Widget: FakeWidget },
    },
    calls,
    widgetInstances,
    setThrow(value) {
      shouldThrow = value;
    },
  };
}

test('generateQrCodeData validates payloads and generated image data', () => {
  const fake = createFakeNative();
  const payload = generateQrCodeData(fake.modules.GnomeQR, 'http://192.168.1.20:8080/', 42);
  assertEqual(payload.pixelSize, 21);
  assertEqual(payload.data.length, 21 * 21);
  assertEqual(fake.calls[0].text, 'http://192.168.1.20:8080/');
  assertEqual(fake.calls[0].requestedSize, 42);

  let threw = false;
  try {
    generateQrCodeData(fake.modules.GnomeQR, '');
  } catch {
    threw = true;
  }
  assertEqual(threw, true);
});

test('QrDisplay shows a non-scannable placeholder while stopped and follows URL changes', async () => {
  const ui = createFakeUi();
  const fake = createFakeNative();
  const display = new QrDisplay({
    createUi: () => ui,
    loadNative: async () => fake.modules,
  });

  assertEqual(ui.placeholderLabel.visible, true);
  assertEqual(ui.placeholderLabel.text, STOPPED_PLACEHOLDER);
  assertEqual(ui.qrHolder.visible, false);
  assertEqual(display.displayedUrl, null);

  const firstUrl = 'http://192.168.1.20:8080/';
  display.update({ running: true, url: firstUrl });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, firstUrl);
  assertEqual(fake.calls[0].text, firstUrl);
  assertEqual(fake.widgetInstances.length, 1);
  assertEqual(fake.widgetInstances[0].text, firstUrl);
  assertEqual(fake.widgetInstances[0].alternativeText, `QR code for ${firstUrl}`);
  assertEqual(ui.qrHolder.visible, true);
  assertEqual(ui.qrHolder.children.length, 1);
  assertEqual(ui.placeholderLabel.visible, false);
  assertEqual(ui.errorLabel.visible, false);

  const callCount = fake.calls.length;
  display.update({ running: true, url: firstUrl });
  await flushMicrotasks();
  assertEqual(fake.calls.length, callCount);

  const secondUrl = 'http://quickfiles.local:8080/';
  display.update({ running: true, url: secondUrl });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, secondUrl);
  assertEqual(fake.calls[fake.calls.length - 1].text, secondUrl);
  assertEqual(fake.widgetInstances.length, 1);
  assertEqual(fake.widgetInstances[0].text, secondUrl);
  assertEqual(fake.widgetInstances[0].alternativeText, `QR code for ${secondUrl}`);

  display.update({ running: true, url: null });
  await flushMicrotasks();
  assertEqual(ui.placeholderLabel.visible, true);
  assertEqual(ui.placeholderLabel.text, NO_URL_PLACEHOLDER);
  assertEqual(ui.qrHolder.visible, false);
  assertEqual(display.displayedUrl, null);

  display.update({ running: true, url: secondUrl });
  await flushMicrotasks();
  display.update({ running: false, url: secondUrl });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, null);
  assertEqual(ui.placeholderLabel.visible, true);
  assertEqual(ui.placeholderLabel.text, STOPPED_PLACEHOLDER);
  assertEqual(ui.qrHolder.visible, false);
  assertEqual(fake.widgetInstances[0].text, null);
});

test('QrDisplay reports generation failures without retaining stale QR data', async () => {
  const ui = createFakeUi();
  const fake = createFakeNative();
  const display = new QrDisplay({
    createUi: () => ui,
    loadNative: async () => fake.modules,
  });

  const firstUrl = 'http://192.168.1.20:8080/';
  display.update({ running: true, url: firstUrl });
  await flushMicrotasks();
  assertEqual(display.displayedUrl, firstUrl);

  fake.setThrow(true);
  const secondUrl = 'http://quickfiles.local:8080/';
  display.update({ running: true, url: secondUrl });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, null);
  assertEqual(ui.qrHolder.visible, false);
  assertEqual(ui.errorLabel.visible, true);
  assert(ui.errorLabel.text.includes('Could not generate a QR code'));
  assert(ui.errorLabel.text.includes('QR encoding failed'));
  assertEqual(fake.widgetInstances[0].text, null);

  fake.setThrow(false);
  const thirdUrl = 'http://192.168.1.20:9000/';
  display.update({ running: true, url: thirdUrl });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, thirdUrl);
  assertEqual(ui.qrHolder.visible, true);
  assertEqual(ui.errorLabel.visible, false);
  assertEqual(fake.widgetInstances[0].text, thirdUrl);
});

test('QrDisplay reports unavailable QR libraries in the QR area', async () => {
  const ui = createFakeUi();
  const display = new QrDisplay({
    createUi: () => ui,
    loadNative: async () => {
      throw new Error('GnomeQR typelib missing');
    },
  });

  display.update({ running: true, url: 'http://192.168.1.20:8080/' });
  await flushMicrotasks();

  assertEqual(display.displayedUrl, null);
  assertEqual(ui.qrHolder.visible, false);
  assertEqual(ui.placeholderLabel.visible, false);
  assertEqual(ui.errorLabel.visible, true);
  assert(ui.errorLabel.text.includes('QR code support is unavailable'));
  assert(ui.errorLabel.text.includes('GnomeQR typelib missing'));
});

function alignmentPatternPositions(version) {
  if (version === 1) {
    return [];
  }
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const positions = new Array(count);
  positions[0] = 6;
  let position = version * 4 + 10;
  for (let index = count - 1; index >= 1; index -= 1) {
    positions[index] = position;
    position -= step;
  }
  return positions;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      throw new Error(`Invalid QR mask: ${mask}`);
  }
}

function decodeCleanQrPayload(data, size) {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`Invalid QR matrix size: ${size}`);
  }
  const dark = (x, y) => data[y * size + x] < 128;

  let formatBits = 0;
  for (let index = 0; index <= 5; index += 1) {
    if (dark(8, index)) {
      formatBits |= 1 << index;
    }
  }
  if (dark(8, 7)) {
    formatBits |= 1 << 6;
  }
  if (dark(8, 8)) {
    formatBits |= 1 << 7;
  }
  if (dark(7, 8)) {
    formatBits |= 1 << 8;
  }
  for (let index = 9; index < 15; index += 1) {
    if (dark(14 - index, 8)) {
      formatBits |= 1 << index;
    }
  }

  let secondFormatBits = 0;
  for (let index = 0; index < 8; index += 1) {
    if (dark(size - 1 - index, 8)) {
      secondFormatBits |= 1 << index;
    }
  }
  for (let index = 8; index < 15; index += 1) {
    if (dark(8, size - 15 + index)) {
      secondFormatBits |= 1 << index;
    }
  }
  if (formatBits !== secondFormatBits) {
    throw new Error('QR format information copies do not match.');
  }

  const formatData = (formatBits ^ 0x5412) >> 10;
  const mask = formatData & 7;

  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const markRect = (left, top, width, height) => {
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) {
        if (x >= 0 && y >= 0 && x < size && y < size) {
          isFunction[y][x] = true;
        }
      }
    }
  };

  markRect(6, 0, 1, size);
  markRect(0, 6, size, 1);
  markRect(0, 0, 9, 9);
  markRect(size - 8, 0, 8, 9);
  markRect(0, size - 8, 9, 8);
  if (version >= 7) {
    markRect(size - 11, 0, 3, 6);
    markRect(0, size - 11, 6, 3);
  }

  const alignPositions = alignmentPatternPositions(version);
  for (let i = 0; i < alignPositions.length; i += 1) {
    for (let j = 0; j < alignPositions.length; j += 1) {
      const isFinderCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === alignPositions.length - 1) ||
        (i === alignPositions.length - 1 && j === 0);
      if (!isFinderCorner) {
        markRect(alignPositions[i] - 2, alignPositions[j] - 2, 5, 5);
      }
    }
  }

  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    const upward = ((right + 1) & 2) === 0;
    for (let vertical = 0; vertical < size; vertical += 1) {
      const y = upward ? size - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = right - offset;
        if (isFunction[y][x]) {
          continue;
        }
        let bit = dark(x, y) ? 1 : 0;
        if (maskBit(mask, x, y)) {
          bit ^= 1;
        }
        bits.push(bit);
      }
    }
  }

  let cursor = 0;
  const readBits = (count) => {
    let value = 0;
    for (let index = 0; index < count; index += 1) {
      if (cursor >= bits.length) {
        throw new Error('QR data ended unexpectedly.');
      }
      value = (value << 1) | bits[cursor];
      cursor += 1;
    }
    return value;
  };

  let result = '';
  while (cursor + 4 <= bits.length) {
    const mode = readBits(4);
    if (mode === 0) {
      break;
    }
    if (mode === 4) {
      const countBits = version <= 9 ? 8 : 16;
      const count = readBits(countBits);
      for (let index = 0; index < count; index += 1) {
        result += String.fromCharCode(readBits(8));
      }
      continue;
    }
    if (mode === 2) {
      const countBits = version <= 9 ? 9 : 11;
      const count = readBits(countBits);
      const charset = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
      const characters = [];
      for (let index = 0; index < count; index += 1) {
        characters.push(charset[readBits(6)]);
      }
      result += characters.join('');
      continue;
    }
    if (mode === 1) {
      const countBits = version <= 9 ? 10 : 12;
      const count = readBits(countBits);
      let index = 0;
      while (index + 3 <= count) {
        result += String(readBits(10)).padStart(3, '0');
        index += 3;
      }
      if (count - index === 2) {
        result += String(readBits(7)).padStart(2, '0');
      } else if (count - index === 1) {
        result += String(readBits(4));
      }
      continue;
    }
    throw new Error(`Unsupported QR mode: ${mode}`);
  }
  return result;
}

test('GnomeQR produces QR codes that decode to the exact primary URL', async () => {
  let native;
  try {
    native = await loadQrNativeModules();
  } catch {
    return;
  }

  for (const url of [
    'http://192.168.1.20:8080/',
    'http://quickfiles.local:8080/',
    'http://[2001:db8::1]:9000/',
  ]) {
    const payload = generateQrCodeData(native.GnomeQR, url, 0);
    assert(payload.pixelSize >= 21);
    assertEqual(payload.pixelSize % 4, 1);
    assertEqual(payload.data.length, payload.pixelSize * payload.pixelSize);
    const dark = payload.data.filter((value) => value < 128).length;
    const light = payload.data.filter((value) => value >= 128).length;
    assert(dark > 0 && light > 0);
    assertEqual(decodeCleanQrPayload(payload.data, payload.pixelSize), url);
  }
});
