const tests = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

export function assert(condition, message = 'Assertion failed') {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertEqual(actual, expected, message = 'Values are not equal') {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}\n  expected: ${format(expected)}\n  actual:   ${format(actual)}`);
  }
}

export function assertDeepEqual(actual, expected, message = 'Values are not deeply equal') {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`${message}\n  expected: ${expectedJson}\n  actual:   ${actualJson}`);
  }
}

export function assertThrows(fn, message = 'Expected function to throw') {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(message);
  }
}

export async function runTests() {
  let passed = 0;
  const failures = [];

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`ok - ${name}`);
    } catch (error) {
      failures.push({ name, error });
      console.error(`not ok - ${name}`);
      console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    }
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  return failures.length;
}

function format(value) {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  return String(value);
}
