/**
 * `C-058` `recordAssistedIntake` tests (`FEAT-004`, `FEAT-015`, `screens/14-assisted-intake.md`).
 */
import { describe, expect, it } from 'vitest';
import { recordAssistedIntake, type IntakeCaller } from './publish';
import type { IntakePorts } from './ports';
import type { RecordAssistedIntakeInput } from './types';

const CALLER: IntakeCaller = { kind: 'staff', staffId: 'stf_TEST01', role: 'ward_organiser', secondFactorSatisfied: true, authorisedWardIds: ['wrd_1'] };

function baseInput(): RecordAssistedIntakeInput {
  return {
    clientRecordId: 'intake-1',
    resident: { fullName: 'Rukayat Bello', telephoneNumber: '+2348051234567', displayName: 'Rukayat B.', locale: 'en-NG', memberId: null, declaredAge: 28 },
    consent: { purpose: 'assisted_recording', granted: true, recordedAt: '2026-11-19T12:00:00Z' },
    submission: { type: 'issue', body: 'The drain behind the school floods every rainy season and the classrooms take water.', pillar: 'infrastructure', locationText: 'Behind Anglican Primary School', locationScope: 'in_state', containsNamedEntity: false, wardId: 'wrd_1', submittedAt: '2026-11-19T11:58:00Z' },
  };
}

function makePorts(overrides: Partial<IntakePorts> = {}): IntakePorts {
  const membersCreated: unknown[] = [];
  const consents: unknown[] = [];
  const submissions: unknown[] = [];
  const audits: unknown[] = [];
  const emitted: unknown[] = [];
  return {
    members: {
      findByTelephone: async () => [],
      get: async () => null,
      create: async (m: unknown) => { membersCreated.push(m); },
      updateProfile: async () => {},
      isDisplayNameTaken: async () => false,
      anonymise: async () => {},
      countAuthoredContent: async () => ({ submissions: 0, comments: 0 }),
    },
    consents: { listForMember: async () => [], latestForPurpose: async () => null, create: async (c: unknown) => { consents.push(c); }, withdraw: async () => {} },
    drafts: { findById: async () => null, create: async () => {}, update: async () => {}, discard: async () => true },
    submissions: { create: async (s: import('@odp/domain').NewSubmission) => { submissions.push(s); return { ...s, reference: 'ODP-000001' }; }, findByReference: async () => null, markWithdrawn: async () => true, countBackings: async () => 0, listForSimilarity: async () => [], listByWard: async () => ({ submissions: [], nextCursor: null }) },
    search: { indexPublished: async () => {}, remove: async () => {} },
    legalHolds: { findOpenForSubmission: async () => null, openForDeclaration: async () => 'lrv_1' },
    attachments: { listForDraft: async () => [], adoptForSubmission: async () => [] },
    attachmentRepository: {} as IntakePorts['attachmentRepository'],
    audit: { append: async (e: unknown) => { audits.push(e); return { sequence: 1 }; } },
    idempotency: { read: async () => null, record: async () => {} },
    clock: { now: () => new Date('2026-11-19T12:00:00Z') },
    identifiers: { next: (prefix: string) => `${prefix}_TEST01` },
    cache: { increment: async () => 1, get: async () => null, set: async () => {}, del: async () => {}, ...{} } as unknown as IntakePorts['cache'],
    cacheInvalidation: { invalidate: async () => ({ generation: 1 }) },
    telemetry: { emit: async (name: string, props: unknown) => { emitted.push({ name, props }); return { status: 'accepted' as const, eventId: 'evt_1', storedAt: '2026-11-19T12:00:00Z' }; } } as unknown as IntakePorts['telemetry'],
    platform: {} as IntakePorts['platform'],
    ...overrides,
  };
}

const readWardName = async () => 'Ward IV, Agbowo';

describe('recordAssistedIntake (C-058)', () => {
  it('publishes the resident as author and organiser as recorder, with consent recorded', async () => {
    const result = await recordAssistedIntake(CALLER, makePorts(), baseInput(), readWardName);
    expect(result.ok).toBe(true);
    if (result.ok && 'submission' in result.data) {
      expect(result.data.submission.source).toBe('assisted_intake');
      expect(result.data.submission.recorderId).toBe('stf_TEST01');
      expect(result.data.referenceSlip.reference).toBe('ODP-000001');
      expect(result.data.consent.purpose).toBe('assisted_recording');
      expect(result.data.account.created).toBe(true);
      expect(result.data.account.verificationMethod).toBe('organiser_attestation');
    } else throw new Error('expected published');
  });

  it('blocks publication when consent is not recorded (FEAT-004, CONSENT_NOT_RECORDED)', async () => {
    const input = baseInput();
    const result = await recordAssistedIntake(CALLER, makePorts(), { ...input, consent: { purpose: 'assisted_recording', granted: false, recordedAt: '2026-11-19T12:00:00Z' } }, readWardName);
    expect(result.ok).toBe(false);
    if (!result.ok) { expect(result.code).toBe('POLICY_VIOLATION'); expect(result.cause).toBe('CONSENT_NOT_RECORDED'); }
  });

  it('refuses a ward the organiser does not hold and names the authorised ward (WARD_NOT_AUTHORISED)', async () => {
    const input = baseInput();
    const result = await recordAssistedIntake(CALLER, makePorts(), { ...input, submission: { ...input.submission, wardId: 'wrd_other' } }, readWardName);
    expect(result.ok).toBe(false);
    if (!result.ok) { expect(result.cause).toBe('WARD_NOT_AUTHORISED'); expect((result.meta as { authorisedWardIds: string[] }).authorisedWardIds).toEqual(['wrd_1']); }
  });

  it('refuses a resident with no telephone number (TELEPHONE_NUMBER_REQUIRED)', async () => {
    const input = baseInput();
    const result = await recordAssistedIntake(CALLER, makePorts(), { ...input, resident: { ...input.resident, telephoneNumber: '' } }, readWardName);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.cause).toBe('TELEPHONE_NUMBER_REQUIRED');
  });

  it('attaches to an existing account and never creates a second one', async () => {
    const existing = { id: 'mbr_9', telephoneNumber: '+2348051234567', fullName: 'Rukayat Bello', displayName: 'Rukayat B.', declaredAge: 28, wardStatus: 'resolved' as const, identityState: 'checked' as const, verificationMethod: 'self_code' as const, locale: 'en-NG' as const, createdAt: '2026-01-01T00:00:00Z', wardId: 'wrd_1' };
    let created = false;
    const ports = makePorts({ members: { findByTelephone: async () => [existing], get: async () => existing, create: async () => { created = true; }, updateProfile: async () => {}, isDisplayNameTaken: async () => false, anonymise: async () => {}, countAuthoredContent: async () => ({ submissions: 0, comments: 0 }) } });
    const result = await recordAssistedIntake(CALLER, ports, baseInput(), readWardName);
    expect(result.ok).toBe(true);
    expect(created).toBe(false);
    if (result.ok && 'submission' in result.data) expect(result.data.submission.authorId).toBe('mbr_9');
  });

  it('refuses a non ward-organiser caller (FORBIDDEN_ROLE)', async () => {
    const result = await recordAssistedIntake({ ...CALLER, role: 'moderator' }, makePorts(), baseInput(), readWardName);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FORBIDDEN_ROLE');
  });

  it('replays on the same clientRecordId and creates nothing twice', async () => {
    const recorded = new Map<string, { fingerprint: string; result: unknown }>();
    const ports = makePorts({ idempotency: { read: async (k: string) => recorded.get(k) ?? null, record: async (k: string, a: { fingerprint: string; result: unknown }) => { recorded.set(k, a); } } });
    const first = await recordAssistedIntake(CALLER, ports, baseInput(), readWardName);
    const second = await recordAssistedIntake(CALLER, ports, baseInput(), readWardName);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
  });

  it('refuses to create a member when a real in-band declared age is not captured (FEAT-004); no age is invented', async () => {
    const input = baseInput();
    const created: unknown[] = [];
    const ports = makePorts({ members: { findByTelephone: async () => [], get: async () => null, create: async (m: unknown) => { created.push(m); }, updateProfile: async () => {}, isDisplayNameTaken: async () => false, anonymise: async () => {}, countAuthoredContent: async () => ({ submissions: 0, comments: 0 }) } });
    const missing = await recordAssistedIntake(CALLER, ports, { ...input, resident: { ...input.resident, declaredAge: null } }, readWardName);
    expect(missing.ok).toBe(false);
    expect(created).toHaveLength(0);
    const under = await recordAssistedIntake(CALLER, ports, { ...input, resident: { ...input.resident, declaredAge: 17 } }, readWardName);
    expect(under.ok).toBe(false);
    const over = await recordAssistedIntake(CALLER, ports, { ...input, resident: { ...input.resident, declaredAge: 36 } }, readWardName);
    expect(over.ok).toBe(false);
    expect(created).toHaveLength(0);
  });

  it('writes the resident’s real stated age, never a default or inferred one', async () => {
    const input = baseInput();
    const created: Array<{ declaredAge?: number }> = [];
    const ports = makePorts({ members: { findByTelephone: async () => [], get: async () => null, create: async (m: { declaredAge?: number }) => { created.push(m); }, updateProfile: async () => {}, isDisplayNameTaken: async () => false, anonymise: async () => {}, countAuthoredContent: async () => ({ submissions: 0, comments: 0 }) } });
    const result = await recordAssistedIntake(CALLER, ports, { ...input, resident: { ...input.resident, declaredAge: 31 } }, readWardName);
    expect(result.ok).toBe(true);
    expect(created[0]?.declaredAge).toBe(31);
  });
});
