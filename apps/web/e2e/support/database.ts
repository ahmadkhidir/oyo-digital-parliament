/**
 * Direct reads and fixtures for the browser flows' harder states (`apps/web/AGENTS.md` Check: the
 * phase gate exercises every declared state, including the ones a person cannot reach through the
 * screens).
 *
 * Three states in Phase 2 depend on a fact the interface cannot produce:
 *
 * - **Overdue** is derived from `submitted_at` plus twenty-one days (`FEAT-007`, `C-074`). A browser
 *   cannot make three weeks pass, so the fixture moves the publication instant after the submission
 *   is published through the real form.
 * - **Partially suppressed** needs a ward whose figure is between one and four (`FEAT-009`,
 *   `SUPPRESSION_THRESHOLD`). The fixture narrows a fresh member to a ward of their own and seeds the
 *   two rows the summary counts.
 * - **A second response-staff account** is needed because the seeded `response` credential enrols its
 *   second factor once per run. Copying that credential's stored hash onto a fresh account gives a test
 *   its own staff session without changing the seeded fixture (`C-092`).
 *
 * Every statement runs through the data area's own `pg` dependency, exactly as `global-setup.ts`
 * clears the fixture: this area adds no driver. Values are passed as parameters, never interpolated,
 * and no value is printed.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { repoRoot, stackEnvironment } from './environment';

/** The workspace package whose `node_modules` holds the driver. */
const DB_PACKAGE_ROOT = resolve(repoRoot, 'packages/db');

/** The identifier form `C-001` fixes for a record. */
const IDENTIFIER_BODY = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A `C-001` identifier body: upper-case base32 characters, long enough to be unique in a run.
 *
 * @param length - How many characters the body carries.
 * @returns The opaque body.
 */
export function identifierBody(length = 10): string {
  let body = '';
  for (let index = 0; index < length; index += 1) {
    body += IDENTIFIER_BODY[Math.floor(Math.random() * IDENTIFIER_BODY.length)] ?? '0';
  }
  return body;
}

/**
 * Run one statement against the disposable database and return its rows.
 *
 * The script is executed with `packages/db` as its working directory so `pg` resolves there, the same
 * route `global-setup.ts` takes. The statement and its parameters travel in the environment, so a
 * value never appears in a process argument list.
 *
 * @param sql - One parameterised statement.
 * @param params - The values `$1`, `$2`, ... bind to.
 * @returns The rows PostgreSQL answered with.
 * @throws Error when the statement fails, with the driver's message and no bound value.
 */
export function queryRows<T>(sql: string, params: readonly unknown[] = []): T[] {
  const script = `
const pg = await import('pg');
const client = new pg.default.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const result = await client.query(process.env.ODP_SQL, JSON.parse(process.env.ODP_PARAMS ?? '[]'));
  process.stdout.write(JSON.stringify(result.rows));
} finally {
  await client.end();
}
`;
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: DB_PACKAGE_ROOT,
    env: {
      ...process.env,
      ...stackEnvironment(),
      ODP_SQL: sql,
      ODP_PARAMS: JSON.stringify(params),
    },
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(output) as T[];
}

/**
 * Run one statement and discard its rows.
 *
 * @param sql - One parameterised statement.
 * @param params - The values `$1`, `$2`, ... bind to.
 */
export function execute(sql: string, params: readonly unknown[] = []): void {
  queryRows(sql, params);
}

/** The member identifier behind a telephone number (`FEAT-001`). */
export function memberIdForTelephone(localTelephone: string): string {
  const normalized = `+234${localTelephone.replace(/^0/, '')}`;
  const rows = queryRows<{ id: string }>('select id from member where telephone_number = $1', [
    normalized,
  ]);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the member registered by the flow was not found');
  return id;
}

/**
 * Give one member a ward of their own, so a flow's figures cannot include another flow's rows.
 *
 * @param memberId - The member to place.
 * @param label - A run-unique suffix for the ward name.
 * @returns The ward identifier and its name.
 */
export function giveMemberOwnWard(
  memberId: string,
  label: string,
): { readonly wardId: string; readonly name: string } {
  const wardId = `wrd_${identifierBody()}`;
  const name = `E2E Ward ${label}`;
  execute(
    `insert into ward (id, name, local_government_area, aliases, source, created_at)
     values ($1, $2, 'Ibadan North', '{}', 'seeded', now())`,
    [wardId, name],
  );
  execute(
    `update member set ward_id = $1, ward_status = 'resolved' where id = $2`,
    [wardId, memberId],
  );
  return { wardId, name };
}

/** One submission row the flows seed or read. */
export interface SubmissionRow {
  readonly id: string;
  readonly reference: string;
  readonly status: string;
}

/** Read one submission by its public reference. */
export function submissionFor(reference: string): SubmissionRow {
  const rows = queryRows<SubmissionRow>(
    'select id, reference, status from submission where reference = $1',
    [reference],
  );
  const row = rows[0];
  if (row === undefined) throw new Error(`no submission has the reference ${reference}`);
  return row;
}

/**
 * Mark a member as Checked (`FEAT-001`): a residence review accepted by staff.
 *
 * The browser reaches this state through `screens/19`, which the ward-review flow already exercises.
 * A backing flow only needs the resulting identity state so the checked share has a positive case.
 *
 * @param memberId - The member to mark.
 */
export function markMemberChecked(memberId: string): void {
  execute(`update member set identity_state = 'checked' where id = $1`, [memberId]);
}

/** Set the language a member's own screens render in (`C-001` Locale). */
export function setMemberLocale(memberId: string, locale: 'en-NG' | 'yo-NG'): void {
  execute('update member set locale = $1 where id = $2', [locale, memberId]);
}

/** The ward a submission was recorded against, for a ward-filtered public read. */
export function wardOfSubmission(reference: string): string {
  const rows = queryRows<{ ward_id: string | null }>(
    'select ward_id from submission where reference = $1',
    [reference],
  );
  const wardId = rows[0]?.ward_id;
  if (wardId === null || wardId === undefined) {
    throw new Error(`submission ${reference} has no ward`);
  }
  return wardId;
}

/**
 * Move a published submission's clock back, which is what makes it overdue.
 *
 * @param reference - The public reference the form returned.
 * @param days - How many days before now the submission should read as published.
 */
export function backdateSubmission(reference: string, days: number): void {
  execute(
    `update submission set submitted_at = now() - ($2 || ' days')::interval where reference = $1`,
    [reference, String(days)],
  );
}

/**
 * Seed a decline decision for a submission, so a summary figure exists without driving the composer.
 *
 * @param reference - The submission the decision answers.
 * @param reason - The published reason.
 */
export function seedDecline(reference: string): void {
  const submission = submissionFor(reference);
  const staff = queryRows<{ id: string }>(
    `select id from staff_user where role = 'response_staff' order by created_at limit 1`,
  )[0];
  if (staff === undefined) throw new Error('the seeded response-staff account was not found');
  execute(
    `insert into decision
       (id, submission_id, version, type, reason, authority, signatory_id, supersedes_decision_id, published_at)
     values ($1, $2, 1, 'decline', $3, null, $4, null, now())`,
    [
      `dec_${identifierBody()}`,
      submission.id,
      'The campaign is not funding this in the current quarter.',
      staff.id,
    ],
  );
  execute(`update submission set status = 'decided' where id = $1`, [submission.id]);
}

/**
 * Create a fresh response-staff account whose credential copies the seeded account's stored hash.
 *
 * A second staff account is what lets two decision flows sign in during one run: the second factor is
 * enrolled once per credential (`C-092`), and the seeded account is enrolled by the first flow that
 * reaches it.
 *
 * @param label - A run-unique suffix for the username.
 * @param password - The disposable password the seeded credential was written with.
 * @returns The sign-in name and the disposable password.
 */
export function createResponseStaffAccount(
  label: string,
  password: string,
): { readonly username: string; readonly password: string; readonly staffId: string } {
  const staffId = `stf_${identifierBody()}`;
  const credentialId = `scd_${identifierBody()}`;
  const username = `e2eresp${label}`.toLowerCase().slice(0, 32);
  execute(
    `insert into staff_user
       (id, full_name, role, external, authorised_ward_ids, second_factor_enrolled, active, created_at)
     values ($1, $2, 'response_staff', false, '{}', false, true, now())`,
    [staffId, 'E2E Response Staff'],
  );
  const copied = queryRows<{ hash: string }>(
    `insert into staff_credential
       (id, staff_user_id, username, password_hash, password_changed_at, totp_secret_encrypted,
        second_factor_enrolled_at, recovery_codes, failed_attempt_count, locked_until, last_sign_in_at, created_at)
     select $1, $2, $3, password_hash, now(), null, null, '[]'::jsonb, 0, null, null, now()
     from staff_credential where staff_user_id = 'stf_01J9Z0000000000000000RESP'
     returning password_hash as hash`,
    [credentialId, staffId, username],
  );
  void copied;
  return { username, password, staffId };
}

/** Analytics rows for one staff actor, whose events carry the `usr_` form of the `stf_` body. */
export function staffAnalyticsRows(
  staffId: string,
  names: readonly string[],
): readonly AnalyticsRow[] {
  const userId = `usr_${staffId.slice('stf_'.length)}`;
  return queryRows<AnalyticsRow>(
    `select event_name, user_id, properties, occurred_at, locale, platform, app_version,
            session_id, event_id
     from analytics_event
     where user_id = $1 and event_name = any($2::text[])
     order by occurred_at asc, event_id asc`,
    [userId, names],
  );
}

/** One analytics row, in the shape the sink stores. */
export interface AnalyticsRow {
  readonly event_name: string;
  readonly user_id: string | null;
  readonly properties: Readonly<Record<string, string | number | boolean>>;
  readonly occurred_at: string;
  readonly locale: string;
  readonly platform: string;
  readonly app_version: string;
  readonly session_id: string;
  readonly event_id: string;
}

/**
 * Read the analytics rows a phase-2 flow wrote for one member, newest last.
 *
 * @param memberId - The member whose pseudonymous events are read.
 * @param names - The event names under test.
 * @returns The rows whose name is one of `names`.
 */
export function analyticsRowsFor(
  memberId: string,
  names: readonly string[],
): readonly AnalyticsRow[] {
  const userId = `usr_${memberId.slice('mbr_'.length)}`;
  return queryRows<AnalyticsRow>(
    `select event_name, user_id, properties, occurred_at, locale, platform, app_version,
            session_id, event_id
     from analytics_event
     where user_id = $1 and event_name = any($2::text[])
     order by occurred_at asc, event_id asc`,
    [userId, names],
  );
}

/** The live value of one release flag (`C-069`). */
export function featureFlagEnabled(name: string): boolean {
  const rows = queryRows<{ enabled: boolean }>(
    'select enabled from feature_flag where name = $1',
    [name],
  );
  return rows[0]?.enabled === true;
}

/**
 * Read the ledger's public legal note for one withheld submission.
 *
 * The browser assertion reads the same fact through the screen; this helper exists so a failure can
 * name the row rather than only the rendered sentence.
 *
 * @param reference - The withheld submission's reference.
 * @returns The note the ledger publishes, or `null`.
 */
export function ledgerLegalNoteFor(reference: string): string | null {
  const rows = queryRows<{ note: string | null }>(
    `select lr.public_note as note
     from legal_review lr
     join submission s on s.id = lr.submission_id
     where s.reference = $1 and lr.comment_id is null
     order by lr.requested_at desc limit 1`,
    [reference],
  );
  return rows[0]?.note ?? null;
}
