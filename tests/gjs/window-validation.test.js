import GLib from 'gi://GLib';

import { parsePort, validateSharedFolder } from '../../src/window.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

test('parsePort validates the port range and whole numbers', () => {
  assertDeepEqual(parsePort('8080'), { valid: true, port: 8080 });
  assertDeepEqual(parsePort(' 9000 '), { valid: true, port: 9000 });
  assertDeepEqual(parsePort('1'), { valid: true, port: 1 });
  assertDeepEqual(parsePort('65535'), { valid: true, port: 65535 });

  for (const invalid of ['', 'abc', '0', '65536', '-1', '12.5', '8080x', null]) {
    const result = parsePort(invalid);
    assertEqual(result.valid, false);
    assert(typeof result.error === 'string' && result.error.length > 0);
  }
});

test('validateSharedFolder checks for an existing readable folder', () => {
  const currentDir = GLib.get_current_dir();
  assertDeepEqual(validateSharedFolder(currentDir), { valid: true });

  const packageJson = GLib.build_filenamev([currentDir, 'package.json']);
  const fileResult = validateSharedFolder(packageJson);
  assertEqual(fileResult.valid, false);
  assert(fileResult.error.includes('not a folder'));

  const missing = GLib.build_filenamev([
    GLib.get_tmp_dir(),
    'quick-file-server-missing-shared-folder',
  ]);
  const missingResult = validateSharedFolder(missing);
  assertEqual(missingResult.valid, false);
  assert(missingResult.error.includes('does not exist'));

  const emptyResult = validateSharedFolder('');
  assertEqual(emptyResult.valid, false);
  const nullResult = validateSharedFolder(null);
  assertEqual(nullResult.valid, false);
});
