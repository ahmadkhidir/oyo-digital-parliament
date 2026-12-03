/**
 * Migration round trip (`packages/db/AGENTS.md` Definition of Done).
 *
 * The committed forward migration must build the whole schema from nothing, and the reviewed down
 * path must remove exactly what it built, leaving the database ready for the same migration again.
 * The test also proves the two constraints the issue names — the audit log refuses mutation and the
 * decision chain indexes exist — against a real PostgreSQL 16 server rather than by reading SQL.
 */
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import {
  createAuditEvent,
  createDecision,
  createMember,
  createStaffUser,
  createSubmission,
  createWard,
} from '../../src/testing/factories.ts';
import {
  MIGRATIONS_FOLDER,
  createTestDatabase,
  readDownMigration,
  readMigration,
  testId,
} from '../../src/testing/index.ts';
import { featureFlag } from '../../src/schema/feature-flag.ts';

/** The second migration: the staff credential and the nullable member identifiers. */
const CREDENTIAL_MIGRATION = '0001_staff_credential_and_nullable_member_identifiers';

/** The third migration: the durable outbound notification queue (`C-076`). */
const QUEUE_MIGRATION = '0002_outbound_notification_queue';

/** The fourth migration: the durable analytics sink (`C-089`). */
const ANALYTICS_MIGRATION = '0003_analytics_event_sink';

/** The fifth migration: one live account per number (`FEAT-001`). */
const ONE_ACCOUNT_MIGRATION = '0004_one_account_per_number';

/** The sixth migration: the durable `FeatureFlag` state (`C-069`). */
const FEATURE_FLAG_MIGRATION = '0006_feature_flag';

/** The attachment table, its enums and its parent-immutability trigger (`FEAT-015`, `C-094`). */
const ATTACHMENT_MIGRATION = '0008_evidence_attachment';

/** The reason category, the reported media and the legal-duty marker (`C-022`, `C-054`, `#415`). */
const MEDIA_MIGRATION = '0009_legal_review_reason_category_and_media';

/** The eighth release flag: the evidence-attachment gate (`release.md`, `#446`). */
const ATTACHMENT_FLAG_MIGRATION = '0011_big_miracleman';

describe('initial migration', () => {
  it('builds every table, then drops them all through the down path and builds again', async () => {
    const database = await createTestDatabase();
    try {
      const tablesBefore = await database.pool.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public' order by tablename",
      );
      expect(tablesBefore.rows.map((row) => row.tablename)).toContain('ward');
      expect(tablesBefore.rows).toHaveLength(37);

      // Each down path must run before the one it built on: the legal-review fields are removed with
      // their enum, the attachment table is dropped next, then the flag state, the one-account rule,
      // the analytics sink, the outbound queue, the credential and the initial schema.
      const downMedia = await readDownMigration(MEDIA_MIGRATION);
      await database.pool.query(downMedia);

      const downAttachments = await readDownMigration(ATTACHMENT_MIGRATION);
      await database.pool.query(downAttachments);

      const downFeatureFlags = await readDownMigration(FEATURE_FLAG_MIGRATION);
      await database.pool.query(downFeatureFlags);

      const downOneAccount = await readDownMigration(ONE_ACCOUNT_MIGRATION);
      await database.pool.query(downOneAccount);

      const downAnalytics = await readDownMigration(ANALYTICS_MIGRATION);
      await database.pool.query(downAnalytics);

      const downQueue = await readDownMigration(QUEUE_MIGRATION);
      await database.pool.query(downQueue);

      const downCredential = await readDownMigration(CREDENTIAL_MIGRATION);
      await database.pool.query(downCredential);

      const down = await readDownMigration('0000_initial');
      await database.pool.query(down);

      const tablesAfter = await database.pool.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public'",
      );
      expect(tablesAfter.rows).toHaveLength(0);

      const remainingTypes = await database.pool.query<{ typname: string }>(
        `select typname from pg_type t
           join pg_namespace n on n.oid = t.typnamespace
          where n.nspname = 'public' and t.typtype = 'e'`,
      );
      expect(remainingTypes.rows).toHaveLength(0);

      await migrate(database.db, { migrationsFolder: MIGRATIONS_FOLDER });

      const tablesRebuilt = await database.pool.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public'",
      );
      expect(tablesRebuilt.rows).toHaveLength(37);
    } finally {
      await database.dispose();
    }
  });

  it('declares the indexes each named read path depends on', async () => {
    const database = await createTestDatabase();
    try {
      const indexes = await database.pool.query<{ indexname: string }>(
        "select indexname from pg_indexes where schemaname = 'public'",
      );
      const names = new Set(indexes.rows.map((row) => row.indexname));

      for (const name of [
        // FEAT-007 / C-083: the twenty-one-day overdue sweep and the decision queue.
        'submission_queue_idx',
        // C-038 / NFR-009: the full-text query.
        'search_document_document_idx',
        // C-024: the commitment register filtered by status and target date.
        'commitment_target_idx',
        // C-026: a ward's figures for a quarter.
        'ward_report_snapshot_card_ward_key',
        // ADR-002: the two partial unique indexes of the decision chain.
        'decision_root_key',
        'decision_successor_key',
        // C-017: one active backing per member and submission.
        'backing_active_member_key',
        // FEAT-001 / C-005: a number belongs to at most one live account.
        'member_telephone_live_key',
        // C-089: the funnel count, the deletion-propagation rewrite and the retention sweep.
        'analytics_event_name_occurred_idx',
        'analytics_event_user_idx',
        'analytics_event_expiry_idx',
        // C-069: one row per flag, read by name on every draft and by the operator panel.
        'feature_flag_name_idx',
        // FEAT-015 / C-094: the position-per-parent rule that caps a parent at five images and one
        // video, and the queue's read path.
        'attachment_draft_position_key',
        'attachment_submission_position_key',
        'attachment_processing_idx',
      ]) {
        expect(names, `missing index ${name}`).toContain(name);
      }
    } finally {
      await database.dispose();
    }
  });

  it('refuses an update or a delete against the audit log in the database', async () => {
    const database = await createTestDatabase();
    try {
      const staffId = await createStaffUser(database.db);
      const auditId = await createAuditEvent(database.db, { actorId: staffId });

      await expect(
        database.pool.query('update audit_event set reason = $1 where id = $2', [
          'rewritten',
          auditId,
        ]),
      ).rejects.toMatchObject({ code: '23001' });

      await expect(
        database.pool.query('delete from audit_event where id = $1', [auditId]),
      ).rejects.toMatchObject({ code: '23001' });

      const stillThere = await database.pool.query('select 1 from audit_event where id = $1', [
        auditId,
      ]);
      expect(stillThere.rowCount).toBe(1);
    } finally {
      await database.dispose();
    }
  });

  it('enforces the decision chain constraints from ADR-002', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db);
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });

      const root = await createDecision(database.db, { submissionId, signatoryId: staffId });

      // A second root for the same submission is refused.
      await expect(
        createDecision(database.db, { submissionId, signatoryId: staffId }),
      ).rejects.toMatchObject({ cause: { code: '23505' } });

      const revision = await createDecision(database.db, {
        submissionId,
        signatoryId: staffId,
        version: 2,
        supersedesDecisionId: root,
      });

      // A branch from the same superseded decision is refused: the chain is linear.
      await expect(
        createDecision(database.db, {
          submissionId,
          signatoryId: staffId,
          version: 2,
          supersedesDecisionId: root,
        }),
      ).rejects.toMatchObject({ cause: { code: '23505' } });

      // Superseding the new tip is the one allowed next revision.
      await expect(
        createDecision(database.db, {
          submissionId,
          signatoryId: staffId,
          version: 3,
          supersedesDecisionId: revision,
        }),
      ).resolves.toBeTypeOf('string');
    } finally {
      await database.dispose();
    }
  });
});

describe('staff credential migration', () => {
  it('adds the credential table and nullable identifiers, and reverses both', async () => {
    const database = await createTestDatabase();
    try {
      const staffId = await createStaffUser(database.db);
      const memberId = await createMember(database.db, { telephoneNumber: '+2348031234567' });

      // A deleted account, in the state the forward migration makes possible: identifiers nulled, row
      // and public author reference kept.
      await database.pool.query(
        `update member set telephone_number = null, full_name = null, declared_age = null,
                          deleted_at = '2026-03-01T09:00:00Z'
          where id = $1`,
        [memberId],
      );

      await database.pool.query(
        `insert into staff_credential
           (id, staff_user_id, username, password_hash, recovery_codes, failed_attempt_count, created_at)
         values ($1, $2, 'a.balogun', '$argon2id$v=19$m=19456,t=12,p=1$c2FsdA$aGFzaA', '[]'::jsonb, 0, now())`,
        ['scd_01J9Z4C8D1E2F3G4H5J6K7M8NP', staffId],
      );

      const down = await readDownMigration(CREDENTIAL_MIGRATION);
      await database.pool.query(down);

      const afterDown = await database.pool.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public' and tablename = 'staff_credential'",
      );
      expect(afterDown.rows).toHaveLength(0);

      // The rollback restores the pre-migration representation rather than failing on the nulled row,
      // and the row itself survives.
      const restored = await database.pool.query<{
        telephone_number: string;
        full_name: string;
        declared_age: number;
      }>('select telephone_number, full_name, declared_age from member where id = $1', [memberId]);
      expect(restored.rows[0]).toEqual({
        telephone_number: '+2340000000000',
        full_name: 'Deleted member',
        declared_age: 18,
      });

      const forward = await readMigration(CREDENTIAL_MIGRATION);
      await database.pool.query(forward);

      const rebuilt = await database.pool.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public' and tablename = 'staff_credential'",
      );
      expect(rebuilt.rows).toHaveLength(1);

      const nullable = await database.pool.query<{ column_name: string; is_nullable: string }>(
        `select column_name, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'member'
            and column_name in ('telephone_number', 'full_name', 'declared_age')
          order by column_name`,
      );
      expect(nullable.rows.map((row) => row.is_nullable)).toEqual(['YES', 'YES', 'YES']);
    } finally {
      await database.dispose();
    }
  });
});

describe('one account per number migration', () => {
  it('drops the shared-number flag, enforces the live-number rule, and reverses both', async () => {
    const database = await createTestDatabase();
    try {
      const number = '+2348031234567';
      const first = await createMember(database.db, { telephoneNumber: number });

      // `FEAT-001`: a second live account on the same number is refused by the database itself.
      await expect(
        createMember(database.db, { telephoneNumber: number, displayName: 'Bisi A.' }),
      ).rejects.toMatchObject({ cause: { code: '23505' } });

      const flag = await database.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'member'
            and column_name = 'shared_number'`,
      );
      expect(flag.rows).toHaveLength(0);

      const unique = await database.pool.query<{ indexdef: string }>(
        `select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'member_telephone_live_key'`,
      );
      expect(unique.rows[0]?.indexdef).toMatch(/unique index/i);
      expect(unique.rows[0]?.indexdef).toMatch(/deleted_at is null/i);

      // The rollback restores the flag for every row and the plain lookup index.
      await database.pool.query(await readDownMigration(ONE_ACCOUNT_MIGRATION));
      const restored = await database.pool.query<{ shared_number: boolean }>(
        'select shared_number from member where id = $1',
        [first],
      );
      expect(restored.rows[0]?.shared_number).toBe(false);
      const plain = await database.pool.query<{ indexdef: string }>(
        `select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'member_telephone_idx'`,
      );
      expect(plain.rows[0]?.indexdef).not.toMatch(/unique/i);

      // The forward migration applies again over the rolled-back shape.
      await database.pool.query(await readMigration(ONE_ACCOUNT_MIGRATION));
      const enforced = await database.pool.query<{ indexdef: string }>(
        `select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'member_telephone_live_key'`,
      );
      expect(enforced.rows[0]?.indexdef).toMatch(/unique index/i);
    } finally {
      await database.dispose();
    }
  });
});

describe('evidence attachments flag migration', () => {
  it('adds the flag to the name enum and reverses it', async () => {
    const database = await createTestDatabase();
    try {
      const labels = async (): Promise<readonly string[]> => {
        const result = await database.pool.query<{ enumlabel: string }>(
          `select e.enumlabel from pg_enum e
             join pg_type t on t.oid = e.enumtypid
            where t.typname = 'feature_flag_name'
            order by e.enumsortorder`,
        );
        return result.rows.map((row) => row.enumlabel);
      };

      expect(await labels()).toContain('evidence_attachments');
      await database.db.insert(featureFlag).values({
        id: testId('flg'),
        name: 'evidence_attachments',
        enabled: false,
      });

      await database.pool.query(await readDownMigration(ATTACHMENT_FLAG_MIGRATION));
      expect(await labels()).not.toContain('evidence_attachments');
      const remaining = await database.pool.query(
        'select 1 from feature_flag where name::text = $1',
        ['evidence_attachments'],
      );
      expect(remaining.rowCount).toBe(0);

      await database.pool.query(await readMigration(ATTACHMENT_FLAG_MIGRATION));
      expect(await labels()).toContain('evidence_attachments');
    } finally {
      await database.dispose();
    }
  });
});
