#!/usr/bin/env node
/**
 * Report which Phase 0 capabilities the tree under test provides (F0-03).
 *
 * Two jobs in `.github/workflows/ci.yml` have a subject that a later Phase 0 task supplies:
 * `pnpm build` needs a route to build (F0-09) and `pnpm db:check` needs a drizzle configuration and
 * the migration journal it checks (F0-04). Running them against a tree that does not have their
 * subject paints `main` red for a reason no pull request can fix, and that red run hides the
 * regression the pipeline exists to catch.
 *
 * So the workflow asks this probe first and skips only the job whose subject is absent, with a
 * warning annotation naming what is missing and which task supplies it. Nothing here weakens a job
 * that has a subject: a drizzle config with a broken journal still fails `db:check`.
 *
 * The probe retires with Phase 0. Once F0-04 and F0-09 have landed every value reads `true`, every
 * job runs, and this script and the `needs: preflight` edges around it are deleted together.
 *
 * Browser flows and accessibility passes are not CI jobs. They are run by an agent through Browse
 * MCP against the built, booted application (ADR-008).
 *
 * Outputs, written to `$GITHUB_OUTPUT` and to stdout for a local run:
 *
 *   web_app=true|false        a Next.js route root exists
 *   db_schema=true|false      the data area has a drizzle configuration
 */
import { appendFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Directories Next.js will build from. `apps/web` is the single deployable; both the App Router and
 * the Pages Router layouts are accepted so the probe does not have to move when a route is added.
 */
const ROUTE_ROOTS = ['apps/web/app', 'apps/web/src/app', 'apps/web/pages', 'apps/web/src/pages'];

/** The drizzle configuration names `drizzle-kit` looks for, in the order it looks for them. */
const DRIZZLE_CONFIGS = [
  'drizzle.config.ts',
  'drizzle.config.mts',
  'drizzle.config.js',
  'drizzle.config.mjs',
  'drizzle.config.json',
].map((name) => join('packages', 'db', name));

/**
 * Record one capability, for the workflow and for a human reading the log.
 *
 * @param {string} name - The output name the workflow reads.
 * @param {boolean} value - Whether the capability's subject exists.
 * @param {string} detail - What was found, or what is missing and where it comes from.
 * @returns {void}
 */
function report(name, value, detail) {
  const line = `${name}=${value}`;
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  }
  console.log(`${line}\t${detail}`);
}

/**
 * Append a line to the run's step summary when the workflow asked for one.
 *
 * @param {string} markdown - The line to add.
 * @returns {void}
 */
function summarise(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}

// A route root, not a route file: Next.js refuses to build without one, which is the failure this
// capability describes.
const routeRoot = ROUTE_ROOTS.find((path) => existsSync(resolve(repoRoot, path)));
report(
  'web_app',
  routeRoot !== undefined,
  routeRoot === undefined
    ? 'no Next.js route root under apps/web; F0-09 adds the first route'
    : `route root ${routeRoot}`,
);

const drizzleConfig = DRIZZLE_CONFIGS.find((path) => existsSync(resolve(repoRoot, path)));
report(
  'db_schema',
  drizzleConfig !== undefined,
  drizzleConfig === undefined
    ? 'no drizzle configuration in packages/db; F0-04 adds the schema and its migration journal'
    : `configuration ${drizzleConfig}`,
);

// The summary is what the Phase 0 gate reads to tell an expected skip from a silent pass.
summarise('| Capability | Present | Detail |');
summarise('|---|---|---|');
for (const [capability, value, detail] of [
  ['web_app', routeRoot !== undefined, routeRoot ?? 'absent'],
  ['db_schema', drizzleConfig !== undefined, drizzleConfig ?? 'absent'],
]) {
  summarise(`| \`${capability}\` | ${value ? 'yes' : 'no'} | ${detail} |`);
}

for (const [capability, value, detail] of [
  ['web_app', routeRoot !== undefined, 'the Build job is skipped until F0-09 lands'],
  [
    'db_schema',
    drizzleConfig !== undefined,
    'the Migration check job is skipped until F0-04 lands',
  ],
]) {
  if (!value && process.env.GITHUB_ACTIONS) {
    console.log(`::warning title=${capability}::${detail}`);
  }
}
