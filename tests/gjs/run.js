import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import system from 'system';
import { runTests } from './harness.js';

const testsDir = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const testFiles = [];

function collectTestFiles(directoryPath) {
  const directory = Gio.File.new_for_path(directoryPath);
  const enumerator = directory.enumerate_children(
    'standard::name,standard::type',
    Gio.FileQueryInfoFlags.NONE,
    null,
  );

  try {
    let info = enumerator.next_file(null);
    while (info !== null) {
      const name = info.get_name();
      const path = GLib.build_filenamev([directoryPath, name]);
      if (info.get_file_type() === Gio.FileType.DIRECTORY) {
        collectTestFiles(path);
      } else if (name.endsWith('.test.js')) {
        testFiles.push(path);
      }
      info = enumerator.next_file(null);
    }
  } finally {
    enumerator.close(null);
  }
}

collectTestFiles(testsDir);
testFiles.sort();

for (const filePath of testFiles) {
  await import(Gio.File.new_for_path(filePath).get_uri());
}

const failures = await runTests();
if (failures > 0) {
  system.exit(1);
}
