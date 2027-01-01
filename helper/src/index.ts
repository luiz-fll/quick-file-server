import type { Stats } from 'node:fs';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { createHttpApp } from './http-app.ts';
import { enumerateLocalAddresses, type LocalAddressEntry } from './network.ts';
import { createRuntimeConfig } from './runtime-config.ts';

const USAGE =
  'Usage: quick-file-server-helper --root <shared-dir> [--port <1-65535>] --web-dir <assets-dir> [--display-root <host-path>]';

export interface HelperOptions {
  root: string;
  port: number;
  webDir: string;
  displayRoot: string | null;
}

export type RequestId = string | number;

export type HelperMessage =
  | { type: 'ready'; port: number }
  | { type: 'error'; code: string; message: string; id?: RequestId }
  | { type: 'addresses'; id: RequestId; addresses: LocalAddressEntry[] }
  | { type: 'configured'; id?: RequestId };

export type HelperRequest =
  | { type: 'list-addresses'; id: RequestId }
  | { type: 'configure'; id?: RequestId; displayRoot?: string | null };

export type HelperRequestParseResult =
  { type: 'request'; request: HelperRequest } | { type: 'error'; message: string; id?: RequestId };

function isValidRequestId(id: unknown): id is RequestId {
  return (
    (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id))
  );
}

export function parseHelperRequest(line: string): HelperRequestParseResult {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return { type: 'error', message: 'Empty helper request.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { type: 'error', message: `Malformed helper request: ${trimmed}` };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { type: 'error', message: `Unexpected helper request: ${trimmed}` };
  }

  const candidate = parsed as Record<string, unknown>;
  const requestType = candidate.type;

  if (requestType === 'list-addresses') {
    if (!isValidRequestId(candidate.id)) {
      return {
        type: 'error',
        message: `Helper request 'list-addresses' requires a valid id: ${trimmed}`,
      };
    }

    return { type: 'request', request: { type: 'list-addresses', id: candidate.id } };
  }

  if (requestType === 'configure') {
    if (candidate.id !== undefined && !isValidRequestId(candidate.id)) {
      return {
        type: 'error',
        message: `Helper request 'configure' has an invalid id: ${trimmed}`,
      };
    }

    let displayRoot: string | null | undefined;
    if (Object.hasOwn(candidate, 'displayRoot')) {
      const value = candidate.displayRoot;
      if (value !== null && typeof value !== 'string') {
        return {
          type: 'error',
          message: `Helper request 'configure' displayRoot must be a string or null: ${trimmed}`,
          ...(isValidRequestId(candidate.id) ? { id: candidate.id } : {}),
        };
      }
      displayRoot = value;
    }

    const request: Extract<HelperRequest, { type: 'configure' }> = { type: 'configure' };
    if (isValidRequestId(candidate.id)) {
      request.id = candidate.id;
    }
    if (displayRoot !== undefined) {
      request.displayRoot = displayRoot;
    }
    return { type: 'request', request };
  }

  return {
    type: 'error',
    message:
      typeof requestType === 'string'
        ? `Unknown helper request type '${requestType}'.`
        : `Unknown helper request: ${trimmed}`,
    ...(isValidRequestId(candidate.id) ? { id: candidate.id } : {}),
  };
}

export class ArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArgumentError';
  }
}

export function parseArgs(argv: string[]): HelperOptions {
  let root: string | undefined;
  let portValue: string | undefined;
  let webDir: string | undefined;
  let displayRoot: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }

    let flag = arg;
    let inlineValue: string | undefined;
    if (arg.startsWith('--') && arg.includes('=')) {
      const separatorIndex = arg.indexOf('=');
      flag = arg.slice(0, separatorIndex);
      inlineValue = arg.slice(separatorIndex + 1);
    }

    const takeValue = (): string => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      const nextValue = argv[index + 1];
      if (nextValue === undefined) {
        throw new ArgumentError(`Missing value for ${flag}. ${USAGE}`);
      }
      index += 1;
      return nextValue;
    };

    switch (flag) {
      case '--root':
        root = takeValue();
        break;
      case '--port':
        portValue = takeValue();
        break;
      case '--web-dir':
        webDir = takeValue();
        break;
      case '--display-root':
        displayRoot = takeValue();
        break;
      default:
        throw new ArgumentError(`Unknown argument '${arg}'. ${USAGE}`);
    }
  }

  if (root === undefined || root.length === 0) {
    throw new ArgumentError(`Missing required --root argument. ${USAGE}`);
  }
  if (webDir === undefined || webDir.length === 0) {
    throw new ArgumentError(`Missing required --web-dir argument. ${USAGE}`);
  }

  return {
    root: path.resolve(root),
    port: parsePort(portValue ?? '8080'),
    webDir: path.resolve(webDir),
    // Kept verbatim: it is an opaque display label, never a path to resolve.
    displayRoot: displayRoot ?? null,
  };
}

export function validateOptions(options: HelperOptions): void {
  assertReadableDirectory(options.root, 'Shared folder', '--root');
  assertReadableDirectory(options.webDir, 'Web asset directory', '--web-dir');
}

function parsePort(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new ArgumentError(
      `Invalid --port value '${value}': expected an integer from 1 to 65535.`,
    );
  }

  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new ArgumentError(
      `Invalid --port value '${value}': expected an integer from 1 to 65535.`,
    );
  }

  return port;
}

function assertReadableDirectory(directoryPath: string, label: string, flag: string): void {
  let stats: Stats;
  try {
    stats = statSync(directoryPath);
  } catch {
    throw new ArgumentError(`${label} does not exist: ${directoryPath} (${flag})`);
  }

  if (!stats.isDirectory()) {
    throw new ArgumentError(`${label} is not a directory: ${directoryPath} (${flag})`);
  }

  try {
    accessSync(directoryPath, constants.R_OK | constants.X_OK);
  } catch {
    throw new ArgumentError(`${label} is not readable: ${directoryPath} (${flag})`);
  }
}

function writeMessage(message: HelperMessage): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function startServer(
  port: number,
  fetchHandler: (request: Request) => Promise<Response>,
): Bun.Server<undefined> {
  return Bun.serve({
    hostname: '0.0.0.0',
    port,
    fetch: (request) => fetchHandler(request),
  });
}

async function run(): Promise<void> {
  let options: HelperOptions;
  try {
    options = parseArgs(process.argv.slice(2));
    validateOptions(options);
  } catch (error) {
    writeMessage({
      type: 'error',
      code: 'invalid-arguments',
      message: describeError(error),
    });
    process.exitCode = 1;
    return;
  }

  const runtimeConfig = createRuntimeConfig({ displayRoot: options.displayRoot });

  let httpApp: ReturnType<typeof createHttpApp>;
  try {
    httpApp = createHttpApp({
      rootDir: options.root,
      webDir: options.webDir,
      runtimeConfig,
    });
  } catch (error) {
    writeMessage({
      type: 'error',
      code: 'invalid-arguments',
      message: describeError(error),
    });
    process.exitCode = 1;
    return;
  }

  let server: Bun.Server<undefined>;
  try {
    server = startServer(options.port, httpApp.fetch);
  } catch (error) {
    if (hasErrorCode(error, 'EADDRINUSE')) {
      writeMessage({
        type: 'error',
        code: 'port-in-use',
        message: `Port ${options.port} is already in use or cannot be bound.`,
      });
    } else {
      writeMessage({
        type: 'error',
        code: 'bind-failed',
        message: `Could not bind port ${options.port}: ${describeError(error)}`,
      });
    }
    process.exitCode = 1;
    return;
  }

  let shuttingDown = false;
  const shutdown = async (exitCode: number): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    try {
      await server.stop(true);
    } catch (error) {
      process.stderr.write(`Failed to stop helper server: ${describeError(error)}\n`);
    }
    process.exit(exitCode);
  };

  const handleRuntimeError = (error: unknown): void => {
    if (shuttingDown) {
      return;
    }
    writeMessage({
      type: 'error',
      code: 'runtime-error',
      message: describeError(error),
    });
    void shutdown(1);
  };

  process.on('SIGTERM', () => {
    void shutdown(0);
  });
  process.on('SIGINT', () => {
    void shutdown(0);
  });
  process.on('uncaughtException', handleRuntimeError);
  process.on('unhandledRejection', handleRuntimeError);
  process.stdin.on('end', () => {
    void shutdown(0);
  });
  process.stdin.on('close', () => {
    void shutdown(0);
  });
  process.stdin.on('error', () => {
    void shutdown(0);
  });

  const boundPort = server.port;
  if (boundPort === undefined) {
    writeMessage({
      type: 'error',
      code: 'bind-failed',
      message: 'Server started without a bound TCP port.',
    });
    process.exitCode = 1;
    await server.stop(true);
    return;
  }

  const handleRequestLine = (line: string): void => {
    const result = parseHelperRequest(line);
    if (result.type === 'error') {
      writeMessage({
        type: 'error',
        code: 'invalid-request',
        message: result.message,
        ...(result.id !== undefined ? { id: result.id } : {}),
      });
      return;
    }

    const request = result.request;
    if (request.type === 'configure') {
      // An omitted displayRoot arrives as `undefined`, which configure treats
      // as "no change"; an explicit null clears it.
      runtimeConfig.configure({ displayRoot: request.displayRoot });
      const message: HelperMessage =
        request.id === undefined ? { type: 'configured' } : { type: 'configured', id: request.id };
      writeMessage(message);
      return;
    }

    try {
      const addresses = enumerateLocalAddresses();
      writeMessage({ type: 'addresses', id: request.id, addresses });
    } catch (error) {
      writeMessage({
        type: 'error',
        id: request.id,
        code: 'address-enumeration-failed',
        message: `Could not enumerate local addresses: ${describeError(error)}`,
      });
    }
  };

  let stdinBuffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string | Uint8Array) => {
    stdinBuffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    let newlineIndex = stdinBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stdinBuffer.slice(0, newlineIndex);
      stdinBuffer = stdinBuffer.slice(newlineIndex + 1);
      handleRequestLine(line);
      newlineIndex = stdinBuffer.indexOf('\n');
    }
  });

  writeMessage({ type: 'ready', port: boundPort });
  process.stdin.resume();
}

if (import.meta.main) {
  void run();
}
