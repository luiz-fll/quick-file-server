import { assert, assertDeepEqual, assertEqual, assertThrows, test } from './harness.js';

test('GJS test harness runs assertions', () => {
  assert(true);
  assertEqual('quick-file-server'.toUpperCase(), 'QUICK-FILE-SERVER');
  assertDeepEqual({ ok: true }, { ok: true });
  assertThrows(() => {
    assertEqual(1, 2);
  });
});
