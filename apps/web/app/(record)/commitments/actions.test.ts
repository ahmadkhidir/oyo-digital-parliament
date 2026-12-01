/**
 * The commitment status action's mapping (`C-045`, `C-001`, `screens/08-commitment-register.md`).
 *
 * The domain use case is doubled so this suite proves the action's own work: it resolves the staff
 * session and the response role at the boundary, refuses a post with no idempotency key, confirms
 * before writing, maps each `C-001` code onto the screen's state, carries the correlation and
 * rate-limit envelope, and revalidates the register, the ledger and the submission the commitment
 * answers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const holder = vi.hoisted(() => ({
  headers: new Headers(),
  access: { kind: 'signed_out' } as unknown,
  result: null as unknown,
  domainCalls: 0,
  revalidated: [] as string[],
}));

vi.mock('next/headers', () => ({
  headers: async () => holder.headers,
}));

vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => {
    holder.revalidated.push(path);
  },
}));

vi.mock('../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
}));

vi.mock('../../../lib/i18n/locale', () => ({
  resolveLocale: async () => 'en-NG',
}));

vi.mock('./_lib/runtime', () => ({
  getRecordRuntime: async () => ({ platform: {}, database: {}, reporting: {} }),
  commitmentPortsFor: () => ({}),
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return {
    ...actual,
    changeCommitmentStatus: async () => {
      holder.domainCalls += 1;
      return holder.result;
    },
  };
});

import { changeCommitmentStatusAction } from './actions';
import type { StatusChangeActionState } from './_lib/status-change';

/** A response staff session. */
const STAFF = {
  kind: 'ready',
  staff: { id: 'stf_01', role: 'response_staff' },
  session: { expiresAt: '2026-12-19T18:00:00Z' },
  token: 'token',
  startedAt: '2026-12-19T10:00:00Z',
};

/** One posted form, with the values a form of this screen sends. */
function form(overrides: Readonly<Record<string, string>> = {}): FormData {
  const values: Record<string, string> = {
    commitmentId: 'com_01',
    reference: 'ODP-004821',
    toStatus: 'delivered',
    reason: 'The ward borehole was commissioned on 3 December.',
    idempotencyKey: 'key-1',
    intent: 'record',
    ...overrides,
  };
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

/** Runs the action from the idle state. */
function run(data: FormData): Promise<StatusChangeActionState> {
  return changeCommitmentStatusAction({ status: 'idle', values: {} as never }, data);
}

describe('changeCommitmentStatusAction (C-045, C-001)', () => {
  beforeEach(() => {
    holder.headers = new Headers();
    holder.access = STAFF;
    holder.result = null;
    holder.domainCalls = 0;
    holder.revalidated = [];
  });

  it('confirms the change before it writes, and writes nothing on the first press', async () => {
    const state = await run(form({ intent: 'preview' }));

    expect(state.status).toBe('confirm');
    expect(state.values.toStatus).toBe('delivered');
    expect(holder.domainCalls).toBe(0);
  });

  it('refuses a missing reason as VALIDATION_FAILED with fields.reason', async () => {
    const state = await run(form({ intent: 'preview', reason: '' }));

    expect(state).toMatchObject({
      status: 'validation',
      fields: { reason: 'REQUIRED' },
      error: { code: 'VALIDATION_FAILED', fields: { reason: 'REQUIRED' } },
    });
    expect(state.meta?.correlationId).toMatch(/^req_[0-9A-Z]{4,32}$/);
    expect(state.meta?.rateLimit).toMatchObject({ limit: 120, remaining: 120 });
    expect(holder.domainCalls).toBe(0);
  });

  it('refuses a post with no idempotency key, as C-001 requires on every write', async () => {
    const state = await run(form({ idempotencyKey: '' }));

    expect(state).toMatchObject({
      status: 'validation',
      fields: { 'Idempotency-Key': 'REQUIRED' },
      error: { code: 'VALIDATION_FAILED', cause: 'IDEMPOTENCY_KEY_REQUIRED' },
    });
    expect(holder.domainCalls).toBe(0);
  });

  it('refuses a signed-in account without the response role without touching the store', async () => {
    holder.access = { ...STAFF, staff: { id: 'stf_02', role: 'moderator' } };

    const state = await run(form());

    expect(state).toMatchObject({
      status: 'refused',
      error: { code: 'FORBIDDEN_ROLE', cause: 'ROLE_NOT_PERMITTED' },
    });
    expect(holder.domainCalls).toBe(0);
  });

  it('maps a degraded staff session onto the Error state, not a role refusal', async () => {
    holder.access = { kind: 'degraded', cause: 'SESSION_STORE_UNAVAILABLE' };

    const state = await run(form());

    expect(state).toMatchObject({
      status: 'error',
      error: { code: 'SERVICE_DEGRADED', cause: 'SESSION_STORE_UNAVAILABLE' },
    });
    expect(holder.domainCalls).toBe(0);
  });

  it('maps the domain role refusal onto the Refused state', async () => {
    holder.result = {
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'ROLE_NOT_PERMITTED',
      message: 'refused',
      fields: {},
    };

    expect(await run(form())).toMatchObject({
      status: 'refused',
      error: { code: 'FORBIDDEN_ROLE' },
    });
  });

  it('maps a missing reason the domain names onto the Validation state', async () => {
    holder.result = {
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMITMENT_STATUS_CHANGE_INVALID',
      message: 'refused',
      fields: { reason: 'REQUIRED' },
    };

    expect(await run(form())).toMatchObject({
      status: 'validation',
      fields: { reason: 'REQUIRED' },
    });
  });

  it('maps STATUS_UNCHANGED onto the Error state with its own sentence', async () => {
    holder.result = {
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'STATUS_UNCHANGED',
      message: 'The commitment is already in that status.',
      fields: {},
    };

    expect(await run(form())).toMatchObject({
      status: 'error',
      error: { code: 'CONFLICT_ALREADY_DECIDED', cause: 'STATUS_UNCHANGED' },
    });
  });

  it('maps a store failure onto SERVICE_DEGRADED', async () => {
    holder.result = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'COMMITMENT_STORE_UNAVAILABLE',
      message: 'unavailable',
      fields: {},
    };

    expect(await run(form())).toMatchObject({
      status: 'error',
      error: { code: 'SERVICE_DEGRADED', cause: 'COMMITMENT_STORE_UNAVAILABLE' },
    });
  });

  it('reports the recorded status, a fresh key and the caches it revalidated', async () => {
    holder.result = {
      ok: true,
      commitment: {
        id: 'com_01',
        status: 'delivered',
        statusReason: 'The ward borehole was commissioned on 3 December.',
        updatedAt: '2026-12-19T10:00:00Z',
      },
      statusChange: {
        id: 'csc_01',
        commitmentId: 'com_01',
        fromStatus: 'committed',
        toStatus: 'delivered',
        reason: 'The ward borehole was commissioned on 3 December.',
        changedById: 'stf_01',
        changedAt: '2026-12-19T10:00:00Z',
      },
    };

    const state = await run(form());

    expect(state).toMatchObject({
      status: 'success',
      result: {
        status: 'delivered',
        statusReason: 'The ward borehole was commissioned on 3 December.',
      },
    });
    // The answer carries the record's new status, never the staff identifier or the movement history.
    expect(JSON.stringify(state)).not.toContain('stf_01');
    expect(JSON.stringify(state)).not.toContain('csc_01');
    expect(state.values.idempotencyKey).not.toBe('key-1');
    expect(holder.revalidated).toEqual(['/commitments', '/declined', '/s/ODP-004821']);
  });

  it('refuses a malformed correlation identifier before the session is read', async () => {
    holder.headers = new Headers({ 'x-correlation-id': 'not-a-correlation-id' });
    holder.access = {
      get kind(): string {
        throw new Error('session read must not happen');
      },
    };

    const state = await run(form());

    expect(state).toMatchObject({
      status: 'error',
      error: { code: 'VALIDATION_FAILED', cause: 'CORRELATION_ID_INVALID' },
    });
    expect(holder.domainCalls).toBe(0);
  });
});
