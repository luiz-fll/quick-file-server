import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import system from 'system';

import { resolveApplicationPaths } from './application-paths.js';
import { QuickFileServerWindow } from './window.js';

const APPLICATION_ID = 'io.github.luiz_fll.QuickFileServer';

const application = new Adw.Application({
  application_id: APPLICATION_ID,
  flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
});

let window = null;

application.connect('activate', () => {
  if (!window) {
    const { helperPath, webDir } = resolveApplicationPaths({ moduleUrl: import.meta.url });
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
