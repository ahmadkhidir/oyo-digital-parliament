#!/usr/bin/env node
/**
 * Control the disposable local services the whole workspace develops against.
 *
 *   node scripts/dev/services.mjs up       create `.env` if missing, validate it, start the stack
 *   node scripts/dev/services.mjs down     stop the stack and keep its data
 *   node scripts/dev/services.mjs reset    destroy the stack's containers and volumes, start it empty
 *   node scripts/dev/services.mjs status   show each service and its health
 *   node scripts/dev/services.mjs logs [service...]   follow the stack's logs
 *
 * `up` starts PostgreSQL 16, Redis 7 and an S3-compatible object store from `docker-compose.yml`,
 * waits for every health check, and creates the private bucket. It also starts the loopback SMS sink
 * (`scripts/dev/sms-stub.mjs`) that `.env.example` points `SMS_API_URL` at, so a one-time code is
 * readable without a gateway account or a hand-started process. The Development environment holds
 * synthetic data and resets freely (`architecture.md` Environments); `reset` exists so that promise
 * is one command and cannot touch anything else.
 *
 * The Compose project name is fixed in `infra/local/environment.mjs` and passed explicitly to every
 * Docker call. `reset` therefore removes only the `odp-local` project's containers and its named
 * volumes, never another project on the machine, never a file outside Docker, and never a remote
 * environment. The database, cache and bucket are reached through the one `.env`, which both the app
 * and the worker are configured from.
 *
 * The SMS sink is a host process, not a Compose service: it needs no image and no volume, and it is
 * the only part of the stack that must be reachable from the app by a loopback URL. Its pid and its
 * two logs live in the git-ignored `.cache/dev/` directory, which `reset` removes whole, so a reset
 * keeps no message. `down` stops it and keeps the logs.
 *
 * Every command except `logs` validates the environment first and refuses to call Docker when it is
 * invalid, so a missing variable is reported by name before anything starts.
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { connect, createServer } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COMPOSE_PROJECT_NAME,
  ENV_FILE_NAME,
  EXAMPLE_FILE_NAME,
  loadEnvironment,
  renderExample,
  SMS_STUB_PORT_DEFAULT,
} from '../../infra/local/environment.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const composeFile = join(repoRoot, 'docker-compose.yml');
const envPath = join(repoRoot, ENV_FILE_NAME);
const examplePath = join(repoRoot, EXAMPLE_FILE_NAME);

/** The sink's entry point, started detached by `up` and stopped by `down` and `reset`. */
const smsStubScript = join(repoRoot, 'scripts', 'dev', 'sms-stub.mjs');

/** Run state for the sink. Git-ignored, removed whole by `reset`. */
const runtimeDir = join(repoRoot, '.cache', 'dev');
const smsPidPath = join(runtimeDir, 'sms-stub.pid');
const smsOutPath = join(runtimeDir, 'sms-stub.out.log');
const smsMessageLogPath = join(runtimeDir, 'sms.messages.log');

/** How long the sink may take to accept a connection after `up` starts it. */
const SMS_START_TIMEOUT_MS = 10_000;

/** How long a stopped sink may take to exit before the command escalates. */
const SMS_STOP_TIMEOUT_MS = 5_000;

const USAGE = `Usage:
  node scripts/dev/services.mjs up       Start PostgreSQL 16, Redis 7, object storage and the SMS sink.
  node scripts/dev/services.mjs down     Stop the stack; named volumes and the SMS log are kept.
  node scripts/dev/services.mjs reset --yes
                                        Destroy the odp-local containers and volumes and the SMS
                                        log, then recreate the stack empty. Without --yes it only
                                        explains.
  node scripts/dev/services.mjs status   Show each service and its health.
  node scripts/dev/services.mjs logs [service...]
                                        Follow the logs (Ctrl-C stops following, not the stack).
                                        "sms" (or "sms-stub") follows the SMS sink.

The stack is disposable local data only. Both the app and the worker read ${ENV_FILE_NAME}.`;

/**
 * Stop the command with a message, after Docker has printed its own output.
 *
 * @param {string} message - What happened and what to do about it.
 * @returns {never} Never returns.
 */
function fail(message) {
  console.error(`services: ${message}`);
  process.exit(1);
}

/**
 * Run `docker compose` against this repository's file and project.
 *
 * The project name is passed on every call rather than read from the environment; a stray
 * `COMPOSE_PROJECT_NAME` must not be able to redirect a reset onto somebody else's stack.
 *
 * @param {string[]} args - Arguments after `docker compose`.
 * @param {{ capture?: boolean }} [options] - Capture stdout and stderr instead of inheriting them.
 * @returns {import("node:child_process").SpawnSyncReturns<string>} The finished process.
 */
function compose(args, { capture = false } = {}) {
  const result = spawnSync(
    'docker',
    [
      'compose',
      '--project-name',
      COMPOSE_PROJECT_NAME,
      '--file',
      composeFile,
      '--env-file',
      envPath,
      ...args,
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      windowsHide: true,
    },
  );

  if (result.error) {
    if (/** @type {NodeJS.ErrnoException} */ (result.error).code === 'ENOENT') {
      fail(
        'docker was not found on PATH; install Docker Desktop, or the Docker Engine with the Compose v2 plugin',
      );
    }
    fail(`could not run docker: ${result.error.message}`);
  }

  return result;
}

/**
 * Create `.env` from `.env.example` when it is missing, so the first run of `up` is one command.
 *
 * The created file holds disposable placeholders only; it is git-ignored, and the notice says so.
 *
 * @returns {void}
 */
function ensureEnvFile() {
  if (existsSync(envPath)) {
    return;
  }
  const example = existsSync(examplePath) ? readFileSync(examplePath, 'utf8') : renderExample();
  writeFileSync(envPath, example);
  console.log(
    `services: ${ENV_FILE_NAME} did not exist; wrote it from ${EXAMPLE_FILE_NAME}. Local placeholders only.`,
  );
}

/**
 * Validate the environment, or stop before anything touches Docker.
 *
 * @returns {Record<string, string>} The validated values, used only for the endpoint summary.
 */
function requireEnvironment() {
  const result = loadEnvironment({ filePath: envPath });
  if (result.fileMissing) {
    fail(`${ENV_FILE_NAME} is missing and could not be created; run "up" first`);
  }
  if (result.problems.length > 0) {
    for (const problem of result.problems) {
      console.error(`services: ${problem}`);
    }
    fail(`the environment is not valid; fix ${ENV_FILE_NAME} and try again (nothing was started)`);
  }
  return result.values;
}

/**
 * Print the endpoints, never a credential.
 *
 * @param {Record<string, string>} values - The validated environment.
 * @returns {void}
 */
function printEndpoints(values) {
  console.log('');
  console.log('Local services are up (disposable, synthetic data only):');
  console.log(
    `  PostgreSQL 16   127.0.0.1:${values.POSTGRES_PORT}   database ${values.POSTGRES_DB}`,
  );
  console.log(`  Redis 7         127.0.0.1:${values.REDIS_PORT}`);
  console.log(
    `  Object storage  127.0.0.1:${values.S3_PORT}   bucket ${values.S3_BUCKET} (S3-compatible, private)`,
  );
  console.log(
    `  SMS sink        127.0.0.1:${smsPort(values)}   messages: ${relative(repoRoot, smsMessageLogPath)}`,
  );
  console.log('');
  console.log(
    `  ${ENV_FILE_NAME} is the one environment the app and the worker are configured from.`,
  );
  console.log('  Read a one-time code: node scripts/dev/services.mjs logs sms');
  console.log('  Stop: node scripts/dev/services.mjs down');
  console.log('  Reset: node scripts/dev/services.mjs reset --yes');
  console.log('');
}

/**
 * Parse `docker compose ps --format json`.
 *
 * Compose emits one JSON object per line (NDJSON); older builds emit a single array. Accept both so
 * a Compose upgrade cannot break the status table or the "already running" guard.
 *
 * @param {string} stdout - The captured output.
 * @returns {Array<Record<string, unknown>>} The rows.
 */
function parseComposeRows(stdout) {
  const text = (stdout ?? '').trim();
  if (text === '') {
    return [];
  }
  if (text.startsWith('[')) {
    return JSON.parse(text);
  }
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

/**
 * Whether a host port can be bound. The probe binds only the loopback address, exactly as the
 * Compose stack does, so it reports the same conflict Docker would.
 *
 * @param {string} port - The port to probe.
 * @returns {Promise<boolean>} True when nothing holds the port.
 */
function isPortFree(port) {
  return new Promise((resolveProbe) => {
    const server = createServer();
    server.once('error', () => {
      resolveProbe(false);
    });
    server.once('listening', () => {
      server.close(() => {
        resolveProbe(true);
      });
    });
    server.listen({ host: '127.0.0.1', port: Number(port), exclusive: true });
  });
}

/**
 * The port the SMS sink binds: the local contract's value, or the documented default for a `.env`
 * written before `SMS_STUB_PORT` existed.
 *
 * @param {Record<string, string>} values - The validated environment.
 * @returns {string} The port.
 */
function smsPort(values) {
  return values.SMS_STUB_PORT ?? SMS_STUB_PORT_DEFAULT;
}

/**
 * The sink pid `up` recorded, if any.
 *
 * @returns {number | null} The pid, or null when there is no readable pid file.
 */
function readSmsPid() {
  try {
    const pid = Number(readFileSync(smsPidPath, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Whether a process exists. A permission error still means it exists.
 *
 * @param {number} pid - The process id.
 * @returns {boolean} True when the process is alive.
 */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM';
  }
}

/**
 * Whether something accepts a connection on a loopback port.
 *
 * @param {string} port - The port to probe.
 * @param {number} [timeoutMs] - How long to wait for the connection.
 * @returns {Promise<boolean>} True when the port answered.
 */
function portAccepts(port, timeoutMs = 500) {
  return new Promise((resolveProbe) => {
    const socket = connect({ host: '127.0.0.1', port: Number(port) });
    /** @param {boolean} value */
    const finish = (value) => {
      socket.destroy();
      resolveProbe(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Wait between probes without pulling in a dependency.
 *
 * @param {number} ms - The delay.
 * @returns {Promise<void>} Resolves after the delay.
 */
function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

/**
 * Start the SMS sink detached, or report that the one this project started is already healthy.
 *
 * The sink binds loopback only, so its port is probed exactly as the other services' ports are. A pid
 * file is written after the spawn and read back by `down`, `reset` and `status`; the pid alone is
 * never trusted to identify the sink, because a stale file can name a recycled process.
 *
 * @param {Record<string, string>} values - The validated environment.
 * @returns {Promise<void>}
 */
async function startSmsSink(values) {
  const port = smsPort(values);
  const pid = readSmsPid();

  if (pid !== null && isProcessAlive(pid) && (await portAccepts(port))) {
    console.log(`services: the SMS sink is already running on 127.0.0.1:${port}.`);
    return;
  }

  if (pid !== null) {
    rmSync(smsPidPath, { force: true });
  }
  if (await portAccepts(port)) {
    fail(
      `127.0.0.1:${port} is already in use by a process this stack did not start; stop it, or change SMS_STUB_PORT and SMS_API_URL together`,
    );
  }

  mkdirSync(runtimeDir, { recursive: true });
  const output = openSync(smsOutPath, 'a');
  const child = spawn(
    process.execPath,
    [smsStubScript, '--port', String(port), '--log', smsMessageLogPath],
    {
      cwd: repoRoot,
      detached: true,
      stdio: ['ignore', output, output],
      windowsHide: true,
    },
  );
  closeSync(output);

  if (child.pid === undefined) {
    fail('the SMS sink could not be started');
  }
  child.unref();
  writeFileSync(smsPidPath, `${child.pid}\n`, 'utf8');

  const deadline = Date.now() + SMS_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await portAccepts(port)) {
      console.log(`services: SMS sink listening on 127.0.0.1:${port}.`);
      return;
    }
    await sleep(100);
  }

  fail(`the SMS sink did not start on 127.0.0.1:${port}; see ${relative(repoRoot, smsOutPath)}`);
}

/**
 * Stop the sink this project started, and nothing else.
 *
 * A pid file that names a dead process, or a process that does not hold the sink's port, is removed
 * without a signal: the stack never kills a process it cannot prove it started.
 *
 * @param {Record<string, string>} values - The validated environment.
 * @returns {Promise<void>}
 */
async function stopSmsSink(values) {
  const pid = readSmsPid();
  if (pid === null) {
    return;
  }

  const port = smsPort(values);
  const listening = await portAccepts(port);
  if (!isProcessAlive(pid) || !listening) {
    rmSync(smsPidPath, { force: true });
    if (listening) {
      console.log(
        `services: 127.0.0.1:${port} is held by a process this stack did not start; leaving it alone.`,
      );
    }
    return;
  }

  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // The process may have exited between the liveness check and the signal.
    }
    const deadline = Date.now() + SMS_STOP_TIMEOUT_MS;
    while (Date.now() < deadline && isProcessAlive(pid)) {
      await sleep(100);
    }
    if (isProcessAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
  }

  rmSync(smsPidPath, { force: true });
  console.log('services: SMS sink stopped.');
}

/**
 * Report a host port that another process already holds, naming the variable rather than only the
 * port, before Docker starts and fails with a message about "port is already allocated".
 *
 * The Compose ports are skipped when the stack is already up: those ports belong to this project. The
 * sink's port is skipped only when this project's sink owns it.
 *
 * @param {Record<string, string>} values - The validated environment.
 * @returns {Promise<void>} Rejects the command on a conflict.
 */
async function assertPortsAvailable(values) {
  const status = compose(['ps', '--status', 'running', '--format', 'json'], { capture: true });
  let stackRunning = false;
  try {
    stackRunning = parseComposeRows(status.stdout).length > 0;
  } catch {
    // An unreadable status is not a reason to block the start; Docker reports a real conflict below.
  }

  /** @type {Array<[string, string]>} */
  const probes = [];
  if (!stackRunning) {
    probes.push(
      ['POSTGRES_PORT', values.POSTGRES_PORT],
      ['REDIS_PORT', values.REDIS_PORT],
      ['S3_PORT', values.S3_PORT],
    );
  }

  const pid = readSmsPid();
  if (pid === null || !isProcessAlive(pid)) {
    probes.push(['SMS_STUB_PORT', smsPort(values)]);
  }

  /** @type {string[]} */
  const busy = [];
  for (const [variable, port] of probes) {
    if (!(await isPortFree(port))) {
      busy.push(`${variable} (${port})`);
    }
  }

  if (busy.length > 0) {
    fail(
      `these host ports are already in use: ${busy.join(', ')}. Change the port in ${ENV_FILE_NAME}, change the matching URL with it, and run up again`,
    );
  }
}

/**
 * Print a file and follow it, so `logs sms` behaves like `docker compose logs --follow`.
 *
 * Node has no portable `tail -f`; polling the file's size and reading the new bytes is the same
 * behaviour without a shell. A truncation rewinds to the start, which is what `reset` produces.
 *
 * @param {string} path - The file to follow.
 * @returns {() => void} Stops the follower.
 */
function followFile(path) {
  let position = 0;

  const pump = () => {
    let stats;
    try {
      stats = statSync(path);
    } catch {
      return;
    }
    if (stats.size < position) position = 0;
    if (stats.size === position) return;

    const length = stats.size - position;
    const buffer = Buffer.alloc(length);
    const descriptor = openSync(path, 'r');
    try {
      readSync(descriptor, buffer, 0, length, position);
    } finally {
      closeSync(descriptor);
    }
    process.stdout.write(buffer);
    position = stats.size;
  };

  pump();
  const timer = setInterval(pump, 300);
  return () => clearInterval(timer);
}

/**
 * Run `docker compose logs --follow` asynchronously, so a sink follower can run alongside it.
 *
 * @param {string[]} services - Compose service names to narrow the output, possibly empty.
 * @returns {Promise<number | null>} The exit code.
 */
function composeFollow(services) {
  return new Promise((resolveExit) => {
    const child = spawn(
      'docker',
      [
        'compose',
        '--project-name',
        COMPOSE_PROJECT_NAME,
        '--file',
        composeFile,
        '--env-file',
        envPath,
        'logs',
        '--follow',
        '--tail',
        '100',
        ...services,
      ],
      { cwd: repoRoot, stdio: 'inherit', windowsHide: true },
    );

    child.on('error', (error) => {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        fail(
          'docker was not found on PATH; install Docker Desktop, or the Docker Engine with the Compose v2 plugin',
        );
      }
      fail(`could not run docker: ${error.message}`);
    });
    child.on('close', (code) => resolveExit(code));
  });
}

/**
 * `up`: validate, check the host ports, start, wait for health, create the bucket, report.
 *
 * @returns {Promise<void>}
 */
async function up() {
  ensureEnvFile();
  const values = requireEnvironment();

  await assertPortsAvailable(values);

  console.log('services: starting the local stack...');
  const started = compose(['up', '--detach', '--wait', '--wait-timeout', '180']);
  if (started.status !== 0) {
    console.error('services: the stack did not become healthy; recent logs:');
    compose(['logs', '--tail', '40']);
    fail('fix the service above, then run "up" again');
  }

  // The bucket bootstrap is a one-shot container behind the `init` profile, so `up --wait` does not
  // wait on a process that exits by design. It is idempotent: a second run finds the bucket.
  const bootstrapped = compose([
    '--profile',
    'init',
    'run',
    '--rm',
    '--no-deps',
    '--no-TTY',
    'object-storage-init',
  ]);
  if (bootstrapped.status !== 0) {
    fail('the private object-storage bucket could not be created; see the output above');
  }

  await startSmsSink(values);

  printEndpoints(values);
}

/**
 * `down`: stop the stack and keep its data.
 *
 * @returns {Promise<void>}
 */
async function down() {
  ensureEnvFile();
  const values = requireEnvironment();
  await stopSmsSink(values);
  if (compose(['down']).status !== 0) {
    fail('the stack could not be stopped cleanly; see the output above');
  }
  console.log('services: stopped; named volumes and the SMS message log were kept.');
}

/**
 * `reset`: destroy this project's containers and named volumes, then recreate the stack empty.
 *
 * @param {boolean} confirmed - Whether `--yes` was passed.
 * @returns {Promise<number>} The exit code.
 */
async function reset(confirmed) {
  if (!confirmed) {
    console.log(
      'services: reset destroys the odp-local Compose project: its containers, the named',
    );
    console.log('services: volumes postgres-data, redis-data and object-storage-data, and the SMS');
    console.log('services: sink log in .cache/dev/.');
    console.log(
      'services: Nothing outside that project is touched. Re-run with --yes to continue;',
    );
    console.log('services: `down` stops the stack without deleting anything.');
    return 1;
  }

  ensureEnvFile();
  const values = requireEnvironment();
  await stopSmsSink(values);

  const destroyed = compose(['down', '--volumes', '--remove-orphans']);
  if (destroyed.status !== 0) {
    fail('the stack could not be destroyed; see the output above');
  }
  // The sink's pid and both logs live here; removing the directory is what makes a reset forget
  // every message the previous run delivered.
  rmSync(runtimeDir, { recursive: true, force: true });
  console.log(
    'services: local data destroyed, including the SMS message log; recreating the stack.',
  );
  await up();
  return 0;
}

/**
 * `status`: show each service and its health, including the sink, or say that nothing is running.
 *
 * @returns {Promise<void>}
 */
async function status() {
  ensureEnvFile();
  const values = requireEnvironment();

  const result = compose(['ps', '--all', '--format', 'json'], { capture: true });
  if (result.status !== 0) {
    fail('the stack state could not be read; see the output above');
  }

  /** @type {Array<{ Service?: string, State?: string, Health?: string }>} */
  let rows;
  try {
    rows = parseComposeRows(result.stdout);
  } catch {
    process.stdout.write(result.stdout);
    return;
  }

  console.log('Service            State');
  for (const row of rows) {
    const service = (row.Service ?? 'unknown').padEnd(18);
    const health = row.Health === undefined || row.Health === '' ? '' : ` (${row.Health})`;
    console.log(`${service} ${row.State ?? 'unknown'}${health}`);
  }

  const pid = readSmsPid();
  const sinkAlive = pid !== null && isProcessAlive(pid);
  const sinkHealthy = sinkAlive && (await portAccepts(smsPort(values)));
  let sinkState = 'stopped';
  if (sinkHealthy) {
    sinkState = 'running (healthy)';
  } else if (sinkAlive) {
    sinkState = 'running (unreachable)';
  }
  console.log(`${'sms-stub'.padEnd(18)} ${sinkState}`);

  if (rows.length === 0) {
    console.log('');
    console.log('services: the stack has no containers; run "node scripts/dev/services.mjs up"');
    return;
  }

  console.log('');
  console.log(
    `Endpoints: PostgreSQL 127.0.0.1:${values.POSTGRES_PORT}, Redis 127.0.0.1:${values.REDIS_PORT}, object storage 127.0.0.1:${values.S3_PORT}, SMS sink 127.0.0.1:${smsPort(values)}`,
  );
}

/**
 * `logs`: follow the stack's logs, including the sink's stdout.
 *
 * The sink is not a Compose service, so "sms" and "sms-stub" are taken out of the service list and
 * followed from `.cache/dev/sms-stub.out.log` while Docker follows the rest.
 *
 * @param {string[]} requested - Optional service names to narrow the output.
 * @returns {Promise<void>}
 */
async function logs(requested) {
  ensureEnvFile();

  const sinkNames = new Set(['sms', 'sms-stub']);
  const wantsSink = requested.length === 0 || requested.some((name) => sinkNames.has(name));
  const composeServices = requested.filter((name) => !sinkNames.has(name));
  const stopFollowing = wantsSink ? followFile(smsOutPath) : null;

  if (requested.length === 0 || composeServices.length > 0) {
    const code = await composeFollow(composeServices);
    stopFollowing?.();
    if (code !== 0 && code !== null) {
      process.exitCode = code;
    }
    return;
  }

  if (!existsSync(smsOutPath)) {
    stopFollowing?.();
    console.log(
      `services: the SMS sink has not written any output yet; run "up" first (${relative(repoRoot, smsOutPath)})`,
    );
    return;
  }

  // Only the sink was requested; follow it until Ctrl-C. Taking the signal lets the follower be
  // cleared before the process exits, instead of leaving the interval to keep it alive.
  await new Promise((resolveStop) => {
    process.once('SIGINT', resolveStop);
    process.once('SIGTERM', resolveStop);
  });
  stopFollowing?.();
}

/**
 * Entry point.
 *
 * @param {string[]} argv - The arguments after the script name.
 * @returns {Promise<number>} The exit code.
 */
async function main(argv) {
  const [command, ...rest] = argv;

  switch (command) {
    case 'up':
      await up();
      return 0;
    case 'down':
      await down();
      return 0;
    case 'reset':
      return reset(rest.includes('--yes') || rest.includes('-y'));
    case 'status':
      await status();
      return 0;
    case 'logs':
      await logs(rest.filter((argument) => !argument.startsWith('-')));
      return 0;
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      console.log(USAGE);
      return 0;
    default:
      console.error(`services: unknown command "${command}"`);
      console.error(USAGE);
      return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
