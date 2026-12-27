import { resolveApplicationPaths } from '../../src/application-paths.js';
import { assertDeepEqual, test } from './harness.js';

function environment(values) {
  return (name) => values[name] ?? null;
}

test('resolveApplicationPaths resolves source checkout paths', () => {
  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///home/user/quick-file-server/src/main.js',
      getenv: environment({}),
    }),
    {
      helperPath: '/home/user/quick-file-server/build/quick-file-server-helper',
      webDir: '/home/user/quick-file-server/helper/web/dist',
    },
  );
});

test('resolveApplicationPaths resolves the planned Flatpak layout', () => {
  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///app/share/quick-file-server/src/main.js',
      getenv: environment({}),
    }),
    {
      helperPath: '/app/share/quick-file-server/build/quick-file-server-helper',
      webDir: '/app/share/quick-file-server/helper/web/dist',
    },
  );
});

test('resolveApplicationPaths honors helper and web directory overrides', () => {
  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///app/share/quick-file-server/src/main.js',
      getenv: environment({
        QUICK_FILE_SERVER_HELPER: '/opt/quick-file-server/helper',
        QUICK_FILE_SERVER_WEB_DIR: '/opt/quick-file-server/web',
      }),
    }),
    {
      helperPath: '/opt/quick-file-server/helper',
      webDir: '/opt/quick-file-server/web',
    },
  );

  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///home/user/quick-file-server/src/main.js',
      getenv: environment({ QUICK_FILE_SERVER_HELPER: '/tmp/custom-helper' }),
    }),
    {
      helperPath: '/tmp/custom-helper',
      webDir: '/home/user/quick-file-server/helper/web/dist',
    },
  );

  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///home/user/quick-file-server/src/main.js',
      getenv: environment({ QUICK_FILE_SERVER_WEB_DIR: '/tmp/custom-web' }),
    }),
    {
      helperPath: '/home/user/quick-file-server/build/quick-file-server-helper',
      webDir: '/tmp/custom-web',
    },
  );

  assertDeepEqual(
    resolveApplicationPaths({
      moduleUrl: 'file:///home/user/quick-file-server/src/main.js',
      getenv: environment({
        QUICK_FILE_SERVER_HELPER: '',
        QUICK_FILE_SERVER_WEB_DIR: '',
      }),
    }),
    {
      helperPath: '/home/user/quick-file-server/build/quick-file-server-helper',
      webDir: '/home/user/quick-file-server/helper/web/dist',
    },
  );
});
