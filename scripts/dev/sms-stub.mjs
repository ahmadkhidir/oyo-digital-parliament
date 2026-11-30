#!/usr/bin/env node
/**
 * The local SMS sink (Development only; the transport it stands in for is `C-076`).
 *
 * The HTTP SMS adapter posts `{ to, body, sender }` with a bearer credential and reads `{ id }` back
 * (`packages/platform/src/adapters/sms/http/client.ts`). This sink answers that shape, so a developer
 * can complete a registration or a sign-in without a gateway account and without a hand-started
 * process. The body is printed verbatim because it carries the one-time code the developer needs;
 * the destination is masked in every line.
 *
 *   node scripts/dev/sms-stub.mjs [--host <host>] [--port <port>] [--log <path>]
 *
 * The listener binds 127.0.0.1 by default, and that is the only address it accepts unless it is told
 * it is running in the Compose container. A published port cannot reach a listener bound to the
 * container's own loopback, so the stack passes `0.0.0.0`; the host mapping in `docker-compose.yml`
 * is pinned to 127.0.0.1, and that mapping is the guarantee the sink is never reachable from the
 * network. Any other host is refused. Any bearer value is accepted — the sink holds no credential and
 * never echoes the header. Each message is appended to a git-ignored log and written to stdout;
 * `services.mjs reset` removes the log with the rest of the disposable stack.
 *
 * `GET /healthz` answers while the listener is serving, which is what the Compose healthcheck probes.
 *
 * Exit codes: 0 on a clean shutdown, 1 when the port or the log cannot be used, 2 for a usage error.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The port `.env.example` points `SMS_API_URL` at. */
const DEFAULT_PORT = 9099;

/** The address the sink binds outside a container: loopback only. */
const DEFAULT_HOST = '127.0.0.1';

/**
 * The addresses the sink will bind. `0.0.0.0` is for the Compose service, where the published port
 * is pinned to the host's loopback; anywhere else it would be a listener on the network.
 */
const ALLOWED_HOSTS = new Set([DEFAULT_HOST, '0.0.0.0']);

/** The git-ignored log `services.mjs` reads; the parent directory is created on start. */
const DEFAULT_LOG = join(repoRoot, '.cache', 'dev', 'sms.messages.log');

/** A message larger than this is not an SMS; refuse it rather than buffering an unbounded body. */
const MAX_REQUEST_BYTES = 16 * 1024;

/**
 * The message counter. The id combines the sink's process id with the counter, so a restarted sink
 * does not reuse a reference the previous run already handed the adapter.
 */
let sequence = 0;

const USAGE = `Usage:
  node scripts/dev/sms-stub.mjs [--host <host>] [--port <port>] [--log <path>]

  --host <host>  Address to listen on: 127.0.0.1 (default) or 0.0.0.0 (container only).
  --port <port>  Port to listen on (default ${DEFAULT_PORT}).
  --log <path>   Append each message here (default .cache/dev/sms.messages.log).

The listener binds 127.0.0.1 unless --host 0.0.0.0 is passed for the Compose container, whose
published port is loopback only. Any bearer value is accepted; the destination is masked and the
body is printed verbatim. GET /healthz answers while the sink is listening. Exit codes: 0 clean
shutdown, 1 bind or log failure, 2 usage.`;

/**
 * Print a usage error and stop.
 *
 * @param {string} message - What went wrong.
 * @returns {number} The exit code to use.
 */
function usageError(message) {
  console.error(`sms-stub: ${message}`);
  console.error(USAGE);
  return 2;
}

/**
 * Keep the last four digits of a destination and mask every other digit.
 *
 * The sink prints the destination so a developer can tell two test numbers apart, never so it can be
 * read back as a real telephone number. A leading `+` is kept for readability.
 *
 * @param {string} destination - The `to` value the adapter sent.
 * @returns {string} The masked destination.
 */
function maskDestination(destination) {
  const digits = destination.replace(/\D/g, '');
  if (digits.length <= 4) return '*'.repeat(digits.length);
  const prefix = destination.trimStart().startsWith('+') ? '+' : '';
  return `${prefix}${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

/**
 * Whether the request carries a bearer credential. The value is never inspected or echoed.
 *
 * @param {string | undefined} header - The `authorization` header.
 * @returns {boolean} True when it is a bearer token of some kind.
 */
function hasBearer(header) {
  return typeof header === 'string' && /^Bearer\s+\S+/i.test(header);
}

/**
 * Read the request body, refusing anything above {@link MAX_REQUEST_BYTES}.
 *
 * @param {import('node:http').IncomingMessage} request - The request to drain.
 * @returns {Promise<string>} The decoded body.
 */
function readBody(request) {
  return new Promise((resolveBody, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        request.destroy();
        reject(new Error('request too large'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

/**
 * Answer with JSON and no cache, so a repeated probe never sees a stale body.
 *
 * @param {import('node:http').ServerResponse} response - The response to write.
 * @param {number} status - The HTTP status.
 * @param {Record<string, string>} payload - The JSON body.
 * @returns {void}
 */
function sendJson(response, status, payload) {
  const text = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  response.end(text);
}

/**
 * Start the sink.
 *
 * @param {{ host: string, port: number, logPath: string }} options - The listener address and port,
 *   and the append-only log.
 * @returns {void}
 */
function start({ host, port, logPath }) {
  const relativeLog = relative(repoRoot, logPath);
  const shownLog = relativeLog === '' || relativeLog.startsWith('..') ? logPath : relativeLog;

  const server = createServer((request, response) => {
    void handle(request, response, logPath);
  });

  server.on('error', (error) => {
    console.error(`sms-stub: could not listen on ${host}:${port}: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    console.log(`sms-stub: listening on http://${host}:${port}/send`);
    console.log(`sms-stub: messages append to ${shownLog} and print here; Ctrl-C stops the sink.`);
  });

  /**
   * Close the listener on the signals `services.mjs down` sends.
   *
   * @param {string} signal - The signal name, printed so a developer knows why it stopped.
   * @returns {void}
   */
  function shutdown(signal) {
    console.log(`sms-stub: ${signal}; closing the listener.`);
    server.close(() => process.exit(0));
    // A connection that never drains must not keep the process alive past a shutdown request.
    setTimeout(() => process.exit(0), 2000).unref();
  }

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

/**
 * Handle one request: accept the adapter's shape, append the message, answer with an id.
 *
 * @param {import('node:http').IncomingMessage} request - The request.
 * @param {import('node:http').ServerResponse} response - The response.
 * @param {string} logPath - The append-only log.
 * @returns {Promise<void>}
 */
async function handle(request, response, logPath) {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (path === '/healthz') {
    if (request.method !== 'GET') {
      response.setHeader('allow', 'GET');
      sendJson(response, 405, { error: 'method_not_allowed' });
      return;
    }
    // The probe's body is fixed: the healthcheck reads the status, and the sink has no state to
    // report beyond "the listener is serving".
    sendJson(response, 200, { status: 'ok' });
    return;
  }
  if (path !== '/send') {
    sendJson(response, 404, { error: 'not_found' });
    return;
  }
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    sendJson(response, 405, { error: 'method_not_allowed' });
    return;
  }
  if (!hasBearer(request.headers.authorization)) {
    sendJson(response, 401, { error: 'unauthorized' });
    return;
  }

  let raw;
  try {
    raw = await readBody(request);
  } catch {
    sendJson(response, 413, { error: 'request_too_large' });
    return;
  }

  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    sendJson(response, 400, { error: 'invalid_json' });
    return;
  }

  const candidate = /** @type {Record<string, unknown> | null} */ (message);
  const to = candidate?.to;
  const body = candidate?.body;
  const sender = candidate?.sender;
  if (
    typeof to !== 'string' ||
    to.trim() === '' ||
    typeof body !== 'string' ||
    body === '' ||
    typeof sender !== 'string' ||
    sender.trim() === ''
  ) {
    // The field names are named; the values are not, because a rejected body may carry a code.
    sendJson(response, 400, { error: 'to, body and sender must be non-empty strings' });
    return;
  }

  sequence += 1;
  const id = `sms-local-${process.pid}-${sequence}`;
  const entry = `${id} to=${maskDestination(to)} sender=${sender}\n${body}\n\n`;
  try {
    appendFileSync(logPath, entry, 'utf8');
  } catch (error) {
    console.error(
      `sms-stub: could not append to the message log: ${/** @type {Error} */ (error).message}`,
    );
    sendJson(response, 500, { error: 'log_unavailable' });
    return;
  }

  process.stdout.write(entry);
  sendJson(response, 200, { id });
}

/**
 * Parse the command line and run the sink.
 *
 * @param {string[]} argv - Arguments after the script name.
 * @returns {number} The exit code.
 */
function main(argv) {
  let host = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  let logPath = DEFAULT_LOG;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--host') {
      const raw = argv[index + 1];
      if (raw === undefined) {
        return usageError('--host needs an address');
      }
      if (!ALLOWED_HOSTS.has(raw)) {
        return usageError(
          '--host accepts 127.0.0.1 (the default) or 0.0.0.0 (the Compose container only)',
        );
      }
      host = raw;
      index += 1;
    } else if (argument === '--port') {
      const raw = argv[index + 1];
      if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) {
        return usageError('--port needs an integer between 1 and 65535');
      }
      port = Number(raw);
      index += 1;
    } else if (argument === '--log') {
      const raw = argv[index + 1];
      if (raw === undefined || raw.startsWith('-')) {
        return usageError('--log needs a path');
      }
      logPath = resolve(repoRoot, raw);
      index += 1;
    } else if (argument === '-h' || argument === '--help' || argument === 'help') {
      console.log(USAGE);
      return 0;
    } else {
      return usageError(`unknown option "${argument}"`);
    }
  }

  try {
    mkdirSync(dirname(logPath), { recursive: true });
  } catch (error) {
    console.error(
      `sms-stub: could not create the log directory: ${/** @type {Error} */ (error).message}`,
    );
    return 1;
  }

  start({ host, port, logPath });
  return 0;
}

process.exitCode = main(process.argv.slice(2));
