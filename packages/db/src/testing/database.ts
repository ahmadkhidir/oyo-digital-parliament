/**
 * The disposable-database harness (`packages/db/AGENTS.md` Checks).
 *
 * Every suite that needs PostgreSQL gets its own database on the server `DATABASE_URL` names and drops
 * it when it finishes, so two workers in the same test run never see each other's rows and no suite
 * depends on a table another suite created.
 *
 * Migrations are still the only route from nothing to a usable database, but they are applied **once
 * per run** to one shared, fingerprinted template, and each suite clones it. Replaying eleven
 * migrations for every one of forty files dominated the suite's wall time; cloning a migrated template
 * is a file copy. A clone is truncated and reused by the next test in the same file, so a fresh
 * database is not created per test. The template is removed by the suite's global teardown
 * (`test/global-setup.ts`).
 *
 * The harness never creates a schema by hand: migrations reach the template, and a clone inherits
 * exactly what a shared environment would.
 */
import { readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';
import * as schema from '../schema/index.ts';
import type { TransactionScope } from '../client.ts';

/** The committed migrations, read by the migrator and by the round-trip test. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** The reviewed down paths, one file per migration. */
export const DOWN_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle/down', import.meta.url));

/** The typed client over a disposable database. */
export type TestDatabaseClient = NodePgDatabase<typeof schema>;

/** A live disposable database. */
export interface TestDatabase {
  /** The generated database name, unique per worker and per call. */
  readonly name: string;
  /** A connection string pointing at this database. */
  readonly connectionString: string;
  readonly db: TestDatabaseClient;
  readonly pool: Pool;
  /** Drops the public schema and re-applies every migration. */
  reset(): Promise<void>;
  /** Drops the database and closes the pool. */
  dispose(): Promise<void>;
}

let databaseCounter = 0;

/**
 * Clones that a suite has finished with and that the next test in the same file can reuse.
 *
 * Creating a database was ~1s per test. Reusing one clone and truncating it is microseconds, and the
 * isolation a test needs is an empty schema, not a new physical database. Each test file runs in its
 * own process (`vitest` isolation), so a returned clone is never visible to another file.
 */
const idleDatabases: TestDatabase[] = [];

/**
 * The migrated template one worker process clones for each suite.
 *
 * It is created lazily on first use and named after the process, so workers never contend on one
 * template and a clone cannot inherit another worker's rows.
 */
const TEMPLATE_DATABASE = 'odp_test_template';

/** One lock key for the whole suite; every process takes it before touching the template. */
const TEMPLATE_LOCK_KEY = 72_400_100;

let templateReady: Promise<void> | null = null;

/**
 * Fingerprints the committed migrations.
 *
 * The fingerprint is stored as the template database's comment, so a run after a schema change
 * rebuilds the template instead of cloning a stale schema.
 */
async function migrationsFingerprint(): Promise<string> {
  const files = (await readdir(MIGRATIONS_FOLDER)).filter((file) => file.endsWith('.sql')).sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file).update('\0');
    hash.update(await readFile(new URL(`../../drizzle/${file}`, import.meta.url)));
  }
  return hash.digest('hex').slice(0, 32);
}

/**
 * Ensures one migrated template exists for the whole run.
 *
 * A per-file template would replay every migration once per test file, which is what made this suite
 * slow. The advisory lock serializes concurrent workers, so exactly one of them migrates.
 */
async function ensureTemplate(base: string): Promise<string> {
  if (templateReady === null) {
    templateReady = (async () => {
      const fingerprint = await migrationsFingerprint();
      const admin = new Client({ connectionString: withDatabase(base, 'postgres') });
      await admin.connect();
      try {
        await admin.query('select pg_advisory_lock($1)', [TEMPLATE_LOCK_KEY]);
        const { rows } = await admin.query<{ comment: string | null }>(
          "select shobj_description(oid, 'pg_database') as comment from pg_database where datname = $1",
          [TEMPLATE_DATABASE],
        );
        if (rows.length === 0 || rows[0]?.comment !== fingerprint) {
          await admin.query(`drop database if exists "${TEMPLATE_DATABASE}" with (force)`);
          await admin.query(`create database "${TEMPLATE_DATABASE}"`);
          const templatePool = new Pool({
            connectionString: withDatabase(base, TEMPLATE_DATABASE),
            max: 1,
            application_name: 'odp-test-template',
          });
          try {
            await migrate(drizzle(templatePool, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
          } finally {
            await templatePool.end();
          }
          await admin.query(
            `comment on database "${TEMPLATE_DATABASE}" is '${fingerprint.replace(/'/g, "''")}'`,
          );
        }
      } finally {
        await admin.query('select pg_advisory_unlock($1)', [TEMPLATE_LOCK_KEY]).catch(() => {});
        await admin.end();
      }
    })();
  }
  await templateReady;
  return TEMPLATE_DATABASE;
}

function baseConnectionString(): string {
  const value = process.env.DATABASE_URL ?? localEnvironmentValue('DATABASE_URL');
  if (value === undefined || value === '') {
    throw new Error(
      'DATABASE_URL is required for the database test suites; point it at a disposable PostgreSQL 16 server (packages/db/AGENTS.md Checks).',
    );
  }
  return value;
}

/**
 * Reads one value from the repository's git-ignored `.env`, only when the process environment has not
 * supplied it. The local stack writes that file (`scripts/dev/services.mjs`), and an explicit
 * `DATABASE_URL` always wins so CI injects its own without a file.
 */
function localEnvironmentValue(name: string): string | undefined {
  const path = fileURLToPath(new URL('../../../../.env', import.meta.url));
  let contents: string;
  try {
    contents = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }

  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    if (trimmed.slice(0, separator) === name) {
      return trimmed.slice(separator + 1).trim();
    }
  }
  return undefined;
}

function withDatabase(connectionString: string, databaseName: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function sanitize(part: string): string {
  return part.replace(/[^a-zA-Z0-9_]/g, '_');
}

/**
 * Empties every table a suite may have written, so a reused clone reads as a fresh database.
 *
 * `drizzle`'s journal lives outside `public` and is deliberately untouched: the schema stays migrated
 * and only rows go away.
 */
async function truncatePublic(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public'",
  );
  if (rows.length === 0) return;
  const tables = rows
    .map((row) => `"public"."${row.tablename.replace(/"/g, '""')}"`)
    .join(', ');
  await pool.query(`truncate table ${tables} restart identity cascade`);
}

/**
 * Creates a disposable database and applies the committed migrations.
 *
 * @returns The handle the suite uses for its queries.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const reusable = idleDatabases.pop();
  if (reusable !== undefined) return reusable;

  const base = baseConnectionString();
  const worker = process.env.VITEST_POOL_ID ?? process.env.VITEST_WORKER_ID ?? '0';
  databaseCounter += 1;
  const name = sanitize(`odp_test_${process.pid}_${worker}_${databaseCounter}`).slice(0, 60);

  const template = await ensureTemplate(base);
  const admin = new Client({ connectionString: withDatabase(base, 'postgres') });
  await admin.connect();
  try {
    await admin.query(`create database "${name}" template "${template}"`);
  } finally {
    await admin.end();
  }

  const connectionString = withDatabase(base, name);
  const pool = new Pool({ connectionString, max: 4, application_name: 'odp-test' });
  const db = drizzle(pool, { schema });

  const handle: TestDatabase = {
    name,
    connectionString,
    db,
    pool,
    async reset() {
      await pool.query('drop schema if exists public cascade');
      await pool.query('drop schema if exists drizzle cascade');
      await pool.query('create schema public');
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    },
    async dispose() {
      // Empty the clone and hand it to the next test in this file. A schema-altering test that did
      // not restore itself (or a failed truncate) falls back to dropping the database outright.
      try {
        await truncatePublic(pool);
        if (idleDatabases.length === 0) {
          idleDatabases.push(handle);
          return;
        }
      } catch {
        // Fall through: a database we cannot empty is not safe to reuse.
      }

      await pool.end();
      const cleanup = new Client({ connectionString: withDatabase(base, 'postgres') });
      await cleanup.connect();
      try {
        await cleanup.query(`drop database if exists "${name}" with (force)`);
      } finally {
        await cleanup.end();
      }
    },
  };

  return handle;
}

/**
 * Runs `work` against a freshly created database and always disposes it.
 *
 * The `finally` is the point: a failing assertion must not leak a database onto the server.
 */
export async function withTestDatabase<T>(
  work: (database: TestDatabase) => Promise<T>,
): Promise<T> {
  const database = await createTestDatabase();
  try {
    return await work(database);
  } finally {
    await database.dispose();
  }
}

/**
 * Removes this run's template databases and any suite database a crashed worker left behind.
 *
 * Called by the suite's global teardown (`test/global-setup.ts`). Dropping is forced because a worker
 * that died mid-suite can still hold a connection; the names are ours and nothing else uses them.
 */
export async function disposeTestTemplates(): Promise<void> {
  let base: string;
  try {
    base = baseConnectionString();
  } catch {
    return;
  }

  const admin = new Client({ connectionString: withDatabase(base, 'postgres') });
  await admin.connect();
  try {
    const { rows } = await admin.query<{ datname: string }>(
      `select datname from pg_database where datname like 'odp_template_%' or datname like 'odp_test_%'`,
    );
    for (const row of rows) {
      await admin.query(`drop database if exists "${row.datname}" with (force)`);
    }
  } finally {
    await admin.end();
  }
}

/** Reads one reviewed down migration, for the round-trip test. */
export async function readDownMigration(name: string): Promise<string> {
  return readFile(
    fileURLToPath(new URL(`../../drizzle/down/${name}.down.sql`, import.meta.url)),
    'utf8',
  );
}

/** Reads one forward migration, for assertions about the committed SQL. */
export async function readMigration(name: string): Promise<string> {
  return readFile(fileURLToPath(new URL(`../../drizzle/${name}.sql`, import.meta.url)), 'utf8');
}

/**
 * Runs `work` inside one transaction on the test database.
 *
 * Exposed because the idempotency and audit rules are transactional: a test that claims a key outside
 * a transaction would prove nothing about the rule that the claim and the business change commit
 * together.
 */
export async function withTestTransaction<T>(
  database: TestDatabase,
  work: (scope: TransactionScope) => Promise<T>,
): Promise<T> {
  return database.db.transaction(async (tx) =>
    work({ tx: tx as TestDatabaseClient, isTransaction: true }),
  );
}
