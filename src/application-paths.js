import GLib from 'gi://GLib';

export function resolveApplicationPaths({
  moduleUrl = import.meta.url,
  getenv = GLib.getenv,
} = {}) {
  const [modulePath] = GLib.filename_from_uri(moduleUrl);
  const sourceDir = GLib.path_get_dirname(modulePath);
  const projectRoot = GLib.path_get_dirname(sourceDir);
  const helperOverride = getenv('QUICK_FILE_SERVER_HELPER');
  const webDirOverride = getenv('QUICK_FILE_SERVER_WEB_DIR');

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
