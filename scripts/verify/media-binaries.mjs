#!/usr/bin/env node
/**
 * Boot gate for the native media binaries in the built bundle (`FEAT-015`, `NFR-017`).
 *
 * The deployable is the standalone output, not the workspace the developer runs from. `sharp` loads
 * a native binding beside its libvips shared libraries, and `ffmpeg-static`/`ffprobe-static` resolve
 * a platform binary from their package directory. `apps/web/next.config.ts` keeps those packages
 * external and traces their files into `.next/standalone`; this check proves, from inside the
 * bundle, that the image decoder loads and both tools run.
 *
 * It runs from `prestart` in `apps/web/package.json`, so a bundle that lost a binary refuses to
 * start and names the missing piece. A server that starts and fails at the first upload is the
 * failure this exists to prevent.
 *
 *   node scripts/verify/media-binaries.mjs
 *
 * Prerequisites: `pnpm install` and `pnpm build`. The subject is
 * `apps/web/.next/standalone`, so the bundle must exist before this runs.
 *
 * Exit codes: 0 when every binary loads and runs; 1 when one is missing or broken, naming it; 2
 * when the bundle has not been built. Nothing here prints an environment value or a personal datum.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bundleRoot = resolve(repoRoot, 'apps/web/.next/standalone');
const serverRoot = resolve(bundleRoot, 'apps/web/.next/server');
const aliasRoot = resolve(bundleRoot, 'apps/web/.next/node_modules');

/**
 * Find the content-hashed directory Next emits for an external package.
 *
 * Turbopack externalises a server package under `<name>-<hash>` and links it inside the standalone
 * output; the server resolves the same name at run time. Reading the directory, rather than
 * reconstructing the hash, keeps this check tied to the artefact that will actually run.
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
 * Run one probe inside the bundle, so module resolution happens exactly as the server does it.
 *
 * @param {Record<string, string>} aliases - The package aliases to load.
 * @param {string} source - The probe module body.
 * @returns {{ status: number | null, stderr: string }}
 */
function runProbe(aliases, source) {
  const probe = `const aliases = ${JSON.stringify(aliases)};\n${source}`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: serverRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  return { status: result.status, stderr: result.stderr ?? '' };
}

/**
 * Load every binary from inside the bundle and run it.
 *
 * @param {Record<string, string>} aliases - The resolved package aliases.
 * @returns {{ status: number | null, stderr: string }} The probe's result; its stderr names a cause.
 */
function checkBinaries(aliases) {
  return runProbe(
    aliases,
    [
      "const { spawnSync } = await import('node:child_process');",
      "const { existsSync } = await import('node:fs');",
      "const { createRequire } = await import('node:module');",
      'const require = createRequire(import.meta.url);',
      'function fail(cause) {',
      "  console.error('media-binaries: ' + cause);",
      '  process.exit(1);',
      '}',
      'function firstLine(error) {',
      '  return String(error?.message ?? error).split("\\n")[0];',
      '}',
      'try {',
      '  await import(aliases.sharp);',
      '} catch (error) {',
      '  fail("sharp could not load its native binding from the bundle: " + firstLine(error));',
      '}',
      'for (const [name, binary] of [',
      '  ["ffmpeg", require(aliases.ffmpeg)],',
      '  ["ffprobe", require(aliases.ffprobe)?.path],',
      ']) {',
      '  if (typeof binary !== "string" || binary === "") {',
      '    fail(name + " did not resolve a binary path from the bundle");',
      '  }',
      '  if (!existsSync(binary)) {',
      '    fail(name + " resolved a path that is not in the bundle");',
      '  }',
      '  const version = spawnSync(binary, ["-version"], { windowsHide: true });',
      '  if (version.error || version.status !== 0) {',
      '    fail(name + " is present but did not run");',
      '  }',
      '}',
    ].join('\n'),
  );
}

if (!existsSync(serverRoot)) {
  console.error('media-binaries: the bundle is missing; run "pnpm build" before "pnpm start"');
  process.exitCode = 2;
} else {
  const aliases = {
    sharp: findAlias('sharp'),
    ffmpeg: findAlias('ffmpeg-static'),
    ffprobe: findAlias('ffprobe-static'),
  };
  const absent = Object.entries(aliases)
    .filter(([, alias]) => alias === undefined)
    .map(([name]) => name);
  if (absent.length > 0) {
    console.error(
      `media-binaries: the built bundle does not carry ${absent.join(', ')}; ` +
        'run "pnpm install" and "pnpm build" again (apps/web/next.config.ts keeps the media stack external)',
    );
    process.exitCode = 1;
  } else {
    const probe = checkBinaries(aliases);
    if (probe.status === 0) {
      console.log('media-binaries: sharp loads and ffmpeg and ffprobe run from the built bundle');
      console.log('media-binaries: PASS');
    } else {
      if (probe.stderr.trim() !== '') console.error(probe.stderr.trim());
      console.error('media-binaries: FAIL');
      process.exitCode = 1;
    }
  }
}
