import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import system from 'system';

import { QuickFileServerWindow } from './window.js';

const APPLICATION_ID = 'com.github.quickfileserver.QuickFileServer';

function resolveApplicationPaths() {
  const sourceDir = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
  const projectRoot = GLib.path_get_dirname(sourceDir);
  const helperOverride = GLib.getenv('QUICK_FILE_SERVER_HELPER');
  const webDirOverride = GLib.getenv('QUICK_FILE_SERVER_WEB_DIR');

  return {
    helperPath:
      helperOverride && helperOverride.length > 0
        ? helperOverride
        : GLib.build_filenamev([projectRoot, 'build', 'quick-file-server-helper']),
    webDir:
      webDirOverride && webDirOverride.length > 0
        ? webDirOverride
        : GLib.build_filenamev([projectRoot, 'helper', 'web', 'dist']),
  };
}

const application = new Adw.Application({
  application_id: APPLICATION_ID,
  flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
});

let window = null;

application.connect('activate', () => {
  if (!window) {
    const { helperPath, webDir } = resolveApplicationPaths();
    window = new QuickFileServerWindow({
      application,
      helperPath,
      webDir,
    });
  }
  window.present();
});

application.connect('shutdown', () => {
  window?.shutdown();
});

try {
  await application.runAsync(ARGV);
} catch (error) {
  console.error(
    `Quick File Server failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  system.exit(1);
}
