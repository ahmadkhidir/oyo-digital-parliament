#!/usr/bin/env node
/**
 * Media end-to-end check against the built standalone bundle (`FEAT-015`, `NFR-017`, `NFR-047`).
 *
 * A green build and a booting process are not proof that the deployable can process media. This
 * check starts the server the container image runs (`apps/web/.next/standalone/apps/web/server.js`),
 * waits for the `C-091` probes, then processes one image and one short video from inside that
 * bundle: the image is decoded, reduced and re-encoded with a thumbnail through the bundled `sharp`
 * binding, and a one-second H.264/AAC clip is generated, probed, transcoded to 1280 pixels wide and
 * given a poster through the bundled `ffmpeg` and `ffprobe` binaries.
 *
 * It is the CI evidence for the packaging in `apps/web/next.config.ts`, and the failure mode it
 * rules out is a deployment that starts and then fails at the first upload.
 *
 *   node scripts/verify/media-check.mjs
 *
 * Prerequisites, in order:
 *
 *   1. `node scripts/dev/services.mjs up`   disposable PostgreSQL and Redis, for `/readyz`
 *   2. `pnpm build`                         the standalone bundle this check boots
 *   3. this script
 *
 * The fixtures are generated in memory and nothing is written to disk or to storage. The output
 * names only measurements: dimensions, durations and byte counts.
 *
 * Exit codes: 0 when the bundle boots and processes both media; 1 on the first failed check, naming
 * it; 2 when the environment or the built bundle is missing. No environment value is echoed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENV_FILE_NAME, loadEnvironment } from '../../infra/local/environment.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bundleServer = resolve(repoRoot, 'apps/web/.next/standalone/apps/web/server.js');
const serverRoot = resolve(repoRoot, 'apps/web/.next/standalone/apps/web/.next/server');
const aliasRoot = resolve(repoRoot, 'apps/web/.next/standalone/apps/web/.next/node_modules');

/** How long the bundle may take to answer its first probe. */
const BOOT_TIMEOUT_MS = 120_000;

/** How long the media probe may take; a transcode on the smallest deployable is bounded well inside. */
const PROBE_TIMEOUT_MS = 300_000;

/** Grace period between `SIGTERM` and a forced kill. */
const SHUTDOWN_GRACE_MS = 10_000;

/** The exact probe bodies `C-091` freezes. */
const PROBE_BODIES = { alive: '{"status":"alive"}', ready: '{"status":"ready"}' };

/** A check failure that ends the run with exit code 1. */
class CheckFailure extends Error {}

/**
 * The probe module, evaluated with `node --input-type=module -e` and `serverRoot` as its working
 * directory, so every package resolves exactly as the running server resolves it.
 *
 * `__MEDIA_ALIASES__` is replaced with the content-hashed package names Next emitted.
 */
const MEDIA_PROBE = `
const { spawnSync } = await import('node:child_process');
const { createRequire } = await import('node:module');

const require = createRequire(import.meta.url);
const aliases = __MEDIA_ALIASES__;

function fail(cause) {
  console.error(cause);
  process.exit(1);
}
function firstLine(error) {
  return String(error?.message ?? error).split('\\n')[0];
}
function tool(name, binary, args, input) {
  const result = spawnSync(binary, args, {
    input,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) fail(name + ' could not run: ' + firstLine(result.error));
  if (result.status !== 0) {
    const detail = (result.stderr ?? Buffer.alloc(0)).toString('utf8').trim().split('\\n')[0];
    fail(name + ' failed' + (detail === '' ? '' : ': ' + detail));
  }
  return result.stdout;
}

let sharp;
try {
  sharp = (await import(aliases.sharp)).default;
} catch (error) {
  fail('the bundled image decoder could not load: ' + firstLine(error));
}

// 1. Image: decode, auto-orient, reduce inside the edge and re-encode with a thumbnail.
const source = await sharp({
  create: { width: 2000, height: 1500, channels: 3, background: { r: 24, g: 48, b: 72 } },
})
  .jpeg()
  .toBuffer();
const reduced = await sharp(source, { failOn: 'error', limitInputPixels: 50000000 })
  .rotate()
  .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality: 82, mozjpeg: true })
  .toBuffer({ resolveWithObject: true });
const thumbnail = await sharp(source, { failOn: 'error', limitInputPixels: 50000000 })
  .rotate()
  .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality: 82, mozjpeg: true })
  .toBuffer({ resolveWithObject: true });
if (reduced.info.width < 1 || reduced.info.height < 1) {
  fail('the image reduction reported no dimensions');
}
if (reduced.info.width >= 2000) fail('the image was not reduced');
if (thumbnail.info.width > 640) fail('the thumbnail is above its edge');
if (thumbnail.info.width < 1 || thumbnail.info.height < 1) {
  fail('the thumbnail reported no dimensions');
}

const ffmpeg = require(aliases.ffmpeg);
const ffprobe = require(aliases.ffprobe)?.path;
if (typeof ffmpeg !== 'string' || typeof ffprobe !== 'string') {
  fail('the video tools did not resolve a binary path from the bundle');
}

// 2. Video: one second of H.264 video and AAC audio in an MP4, generated in memory.
const clip = tool('ffmpeg', ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-f',
  'lavfi',
  '-i',
  'testsrc=size=320x240:rate=25:duration=1',
  '-f',
  'lavfi',
  '-i',
  'anullsrc=channel_layout=stereo:sample_rate=44100',
  '-t',
  '1',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  '-movflags',
  'frag_keyframe+empty_moov',
  '-f',
  'mp4',
  'pipe:1',
]);
if (clip.byteLength === 0) fail('the video fixture could not be generated');

const probed = JSON.parse(
  tool(
    'ffprobe',
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', 'pipe:0'],
    clip,
  ).toString('utf8'),
);
const videoStream = (probed.streams ?? []).find((stream) => stream.codec_type === 'video');
const audioStream = (probed.streams ?? []).find((stream) => stream.codec_type === 'audio');
if (videoStream?.codec_name !== 'h264') fail('the video fixture did not probe as H.264');
if (audioStream?.codec_name !== 'aac') fail('the video fixture did not probe as AAC');
const duration = Number(probed.format?.duration ?? videoStream?.duration);
if (!(duration > 0)) fail('the video fixture did not report a duration');

// 3. Transcode to the 1280-pixel output with a poster frame, with the metadata dropped.
const transcoded = tool(
  'ffmpeg',
  ffmpeg,
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-i',
    'pipe:0',
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    'scale=1280:-2',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'high',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-map_metadata',
    '-1',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    '-f',
    'mp4',
    'pipe:1',
  ],
  clip,
);
if (transcoded.byteLength === 0) fail('the transcode produced no output');
if (transcoded.subarray(4, 8).toString('latin1') !== 'ftyp') {
  fail('the transcode did not produce an MP4');
}
const outProbe = JSON.parse(
  tool(
    'ffprobe',
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', 'pipe:0'],
    transcoded,
  ).toString('utf8'),
);
const outStream = (outProbe.streams ?? []).find((stream) => stream.codec_type === 'video');
if (outStream?.width !== 1280) fail('the transcode did not produce a 1280-pixel-wide stream');

const poster = tool(
  'ffmpeg',
  ffmpeg,
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-i',
    'pipe:0',
    '-ss',
    (duration / 2).toFixed(3),
    '-frames:v',
    '1',
    '-vf',
    'scale=1280:-2',
    '-q:v',
    '3',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ],
  clip,
);
if (poster.byteLength < 2 || poster[0] !== 0xff || poster[1] !== 0xd8) {
  fail('the poster frame is not a JPEG');
}

console.log(
  JSON.stringify({
    image: {
      width: reduced.info.width,
      height: reduced.info.height,
      bytes: reduced.data.byteLength,
    },
    thumbnail: {
      width: thumbnail.info.width,
      height: thumbnail.info.height,
      bytes: thumbnail.data.byteLength,
    },
    video: {
      seconds: duration,
      sourceBytes: clip.byteLength,
      transcodedBytes: transcoded.byteLength,
      posterBytes: poster.byteLength,
      width: outStream.width,
      height: outStream.height,
    },
  }),
);
`;

/**
 * Find the content-hashed directory Next emits for an external package.
 *
 * @param {string} name - The package name, e.g. `sharp`.
 * @returns {string | undefined} The alias directory name, when it exists.
 */
function findAlias(name) {
  if (!existsSync(aliasRoot)) return undefined;
  const pattern = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[0-9a-f]+$`);
  return readdirSync(aliasRoot).find((entry) => pattern.test(entry));
}

/**
 * Reserve a free TCP port on loopback and release it for the child to bind.
 *
 * @returns {Promise<number>} The port number.
 */
async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('could not reserve a loopback port'));
        return;
      }
      const { port } = address;
      server.close(() => resolvePort(port));
    });
  });
}

/**
 * Read the validated environment the application boots with.
 *
 * @returns {Record<string, string>} The validated values.
 */
function loadVerifiedEnvironment() {
  const result = loadEnvironment({ filePath: resolve(repoRoot, ENV_FILE_NAME) });
  if (result.problems.length > 0) {
    for (const problem of result.problems) console.error(`media-check: ${problem}`);
    console.error(
      'media-check: run "node scripts/dev/env.mjs check" and fix the environment before booting',
    );
    process.exitCode = 2;
    throw new CheckFailure('environment invalid');
  }
  return result.values;
}

/**
 * Start the standalone server with a captured log ring.
 *
 * @param {number} port - The loopback port.
 * @param {Record<string, string>} values - The validated environment.
 * @returns {{ child: import('node:child_process').ChildProcess, log: () => string }}
 */
function startBundle(port, values) {
  const child = spawn(process.execPath, [bundleServer], {
    cwd: dirname(bundleServer),
    env: { ...process.env, ...values, PORT: String(port), HOSTNAME: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const lines = [];
  const record = (chunk) => {
    lines.push(chunk.toString('utf8'));
    if (lines.length > 80) lines.shift();
  };
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  child.once('error', (error) => record(`media-check spawn error: ${error.message}\n`));
  return { child, log: () => lines.join('') };
}

/**
 * Poll one URL until it answers, or the boot window closes.
 *
 * @param {string} url - The URL to poll.
 * @param {import('node:child_process').ChildProcess} child - The process that must stay alive.
 * @param {() => string} log - The captured output, printed on failure only.
 * @returns {Promise<Response>}
 */
async function waitForAnswer(url, child, log) {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new CheckFailure(
        `the bundle exited with code ${child.exitCode} before answering ${url}\n${log()}`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2_000);
    try {
      return await fetch(url, { signal: controller.signal });
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new CheckFailure(`the bundle did not answer ${url} within ${BOOT_TIMEOUT_MS}ms\n${log()}`);
}

/**
 * Assert one probe response against `C-091`.
 *
 * @param {Response} response - The response the server returned.
 * @param {string} label - The path, for the failure message.
 * @param {{ status: number, body: string }} expected - The contract's answer.
 * @returns {Promise<void>}
 */
async function assertProbe(response, label, expected) {
  const body = await response.text();
  if (response.status !== expected.status || body !== expected.body) {
    throw new CheckFailure(`${label} answered ${response.status} ${JSON.stringify(body)}`);
  }
}

/**
 * Stop the child, with a bounded grace period and a forced kill for its tree.
 *
 * @param {import('node:child_process').ChildProcess} child - The process to stop.
 * @returns {Promise<void>}
 */
async function stopProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const exited = await Promise.race([
    new Promise((resolveExit) => child.once('exit', () => resolveExit(true))),
    new Promise((resolveWait) => setTimeout(() => resolveWait(false), SHUTDOWN_GRACE_MS)),
  ]);
  if (exited) return;
  if (process.platform === 'win32' && child.pid !== undefined) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child.kill('SIGKILL');
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 500));
}

/**
 * Run the check.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const values = loadVerifiedEnvironment();

  if (!existsSync(bundleServer)) {
    console.error(
      'media-check: the standalone bundle is missing; run "pnpm build" before the media check',
    );
    process.exitCode = 2;
    return;
  }

  const aliases = {
    sharp: findAlias('sharp'),
    ffmpeg: findAlias('ffmpeg-static'),
    ffprobe: findAlias('ffprobe-static'),
  };
  const absent = Object.entries(aliases)
    .filter(([, alias]) => alias === undefined)
    .map(([name]) => name);
  if (absent.length > 0) {
    throw new CheckFailure(
      `the built bundle does not carry ${absent.join(', ')}; run "pnpm build" again`,
    );
  }

  const port = await freePort();
  const web = startBundle(port, values);
  try {
    const base = `http://127.0.0.1:${port}`;
    await assertProbe(await waitForAnswer(`${base}/healthz`, web.child, web.log), '/healthz', {
      status: 200,
      body: PROBE_BODIES.alive,
    });
    await assertProbe(await waitForAnswer(`${base}/readyz`, web.child, web.log), '/readyz', {
      status: 200,
      body: PROBE_BODIES.ready,
    });

    const probe = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        MEDIA_PROBE.replace('__MEDIA_ALIASES__', JSON.stringify(aliases)),
      ],
      {
        cwd: serverRoot,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: PROBE_TIMEOUT_MS,
        windowsHide: true,
      },
    );
    if (probe.status !== 0) {
      const detail = (probe.stderr ?? '').trim();
      throw new CheckFailure(
        detail === '' ? 'the media probe did not complete' : `the media probe failed: ${detail}`,
      );
    }

    const summary = JSON.parse(probe.stdout);
    console.log(`media-check: the bundle booted and answered /healthz and /readyz (port ${port})`);
    console.log(
      `media-check: image ${summary.image.width}x${summary.image.height}, ` +
        `${summary.image.bytes} bytes, thumbnail ${summary.thumbnail.width}x${summary.thumbnail.height}`,
    );
    console.log(
      `media-check: video ${summary.video.seconds.toFixed(2)}s probed H.264/AAC, transcoded to ` +
        `${summary.video.width}x${summary.video.height} (${summary.video.transcodedBytes} bytes), ` +
        `poster ${summary.video.posterBytes} bytes`,
    );
    console.log('media-check: PASS');
  } finally {
    await stopProcess(web.child);
  }
}

try {
  await main();
} catch (error) {
  if (!(error instanceof CheckFailure)) throw error;
  console.error(`media-check: FAIL - ${error.message}`);
  if (process.exitCode === undefined) process.exitCode = 1;
}
